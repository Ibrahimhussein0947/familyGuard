import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.factory';
import { PushService } from '../src/common/push.service';

export class FakePush {
  sent: { token: string; data: Record<string, string> }[] = [];
  notified: { token: string; title: string; body: string; data: Record<string, string> }[] = [];
  accept = false; // when true, the "provider" accepts pushes (moves commands to SENT)
  invalidTokens = new Set<string>(); // parent tokens the "provider" reports as unregistered
  async send(token: string, data: Record<string, string>) { this.sent.push({ token, data }); return this.accept; }
  async notify(token: string, title: string, body: string, data: Record<string, string> = {}) {
    this.notified.push({ token, title, body, data });
    return this.invalidTokens.has(token) ? ('INVALID_TOKEN' as const) : ('ACCEPTED' as const);
  }
}

/** Poll until a condition holds (push fan-out is fire-and-forget). */
export async function waitFor(check: () => boolean | Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await new Promise((r) => setTimeout(r, 25)); }
  return false;
}

export interface Ctx { app: INestApplication; prisma: PrismaClient; push: FakePush; http: () => ReturnType<typeof request>; emails: string[] }

export async function createCtx(configure: (b: TestingModuleBuilder) => TestingModuleBuilder = (b) => b): Promise<Ctx> {
  const push = new FakePush();
  const mod = await configure(Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PushService).useValue(push)).compile();
  const app = mod.createNestApplication();
  configureApp(app);
  await app.init();
  const prisma = new PrismaClient();
  const plans = await prisma.subscriptionPlan.count();
  if (!plans) await prisma.subscriptionPlan.create({ data: { code: 'FREE', name: 'Free', priceCents: 0, maxChildren: 1, features: { basicSafety: ['block_app'] } } });
  for (const key of ['social', 'games', 'video', 'education', 'other']) {
    await prisma.appCategory.upsert({ where: { key }, create: { key, name: key }, update: {} });
  }
  return { app, prisma, push, http: () => request(app.getHttpServer()), emails: [] };
}

export async function destroyCtx(ctx: Ctx) {
  // delete families first (users own them with RESTRICT), then users
  const users = await ctx.prisma.user.findMany({ where: { email: { in: ctx.emails } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await ctx.prisma.familyAccount.deleteMany({ where: { ownerId: { in: ids } } });
  await ctx.prisma.user.deleteMany({ where: { id: { in: ids } } });
  await ctx.prisma.$disconnect();
  await ctx.app.close();
}

export const PASSWORD = 'correct-horse-battery';

export async function registerParent(ctx: Ctx, name = 'Parent') {
  const email = `t-${randomUUID().slice(0, 10)}@test.dev`;
  ctx.emails.push(email);
  const res = await ctx.http().post('/v1/auth/register').send({ email, password: PASSWORD, displayName: name, guardianConfirmed: true }).expect(201);
  const me = await ctx.http().get('/v1/me').set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
  return { email, token: res.body.accessToken as string, refreshToken: res.body.refreshToken as string, userId: me.body.id as string, familyId: me.body.families[0].id as string };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** parent registers, adds a child, pairs one device; returns everything a test needs */
export async function familyWithDevice(ctx: Ctx, opts: { fcmToken?: string; tier?: 'BASIC' | 'STRONG'; allow?: boolean } = {}) {
  const p = await registerParent(ctx);
  const child = (await ctx.http().post(`/v1/families/${p.familyId}/children`).set(auth(p.token)).send({ displayName: 'Ali', birthYear: 2012 }).expect(201)).body;
  const pair = (await ctx.http().post(`/v1/children/${child.id}/pairings`).set(auth(p.token)).send({ guardianConsent: true, policyVersion: '2026-01' }).expect(201)).body;
  const dev = (await ctx.http().post('/v1/device/pair').send({
    code: pair.code, deviceName: "Ali's phone", model: 'Pixel', osVersion: '15', appVersion: '0.1.0',
    fcmToken: opts.fcmToken, enforcementTier: opts.tier ?? 'STRONG', consent: { accepted: true, policyVersion: '2026-01' },
  }).expect(200)).body;
  // most tests are about what happens once the child has allowed the controls; the consent step has its own spec
  if (opts.allow !== false) await ctx.http().post('/v1/device/controls/allow').set(auth(dev.accessToken)).expect(200);
  return { parent: p, child, device: dev as { deviceId: string; accessToken: string; refreshToken: string; serverPublicKey: string }, deviceAuth: auth(dev.accessToken) };
}
