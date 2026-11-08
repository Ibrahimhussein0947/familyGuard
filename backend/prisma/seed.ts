/**
 * Example seed data (local development only).
 * Demo login: sara@example.com / the DEMO_PASSWORD constant below (a test value, never reuse it).
 */
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { createHash, randomUUID } from 'node:crypto';

const prisma = new PrismaClient();
const DEMO_PASSWORD = 'demo-password-123';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const day = (offset: number) => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
};

async function main() {
  // This script creates an ADMIN account with a published password and wipes plans and categories.
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to run the demo seed with NODE_ENV=production');
  // Idempotent reset of seeded demo data only
  await prisma.user.deleteMany({ where: { email: { in: ['sara@example.com', 'omar@example.com', 'admin@example.com'] } } });
  await prisma.subscriptionPlan.deleteMany({});
  await prisma.appCategory.deleteMany({});

  // Plans (basic safety is never gated: see features.basicSafety)
  const basicSafety = ['usage_monitoring', 'daily_limit', 'bedtime', 'block_app'];
  const [free, family] = await Promise.all([
    prisma.subscriptionPlan.create({ data: { code: 'FREE', name: 'Free', priceCents: 0, maxChildren: 1,
      features: { basicSafety, reports: 'basic', history_days: 7 } } }),
    prisma.subscriptionPlan.create({ data: { code: 'FAMILY', name: 'Family', priceCents: 499, maxChildren: 5,
      features: { basicSafety, reports: 'detailed', advanced_scheduling: true, history_days: 90 } } }),
    prisma.subscriptionPlan.create({ data: { code: 'PREMIUM', name: 'Premium', priceCents: 899, maxChildren: 8,
      features: { basicSafety, reports: 'extended', advanced_scheduling: true, ai: true, history_days: 365 } } }),
    prisma.subscriptionPlan.create({ data: { code: 'BUSINESS', name: 'Business / School', priceCents: 0, maxChildren: 100,
      features: { basicSafety, reports: 'institutional', group_management: true, admin_console: true, history_days: 365 } } }),
  ]);

  // Categories
  const cats: Record<string, string> = {};
  for (const [key, name] of [['social', 'Social media'], ['games', 'Games'], ['video', 'Video & streaming'],
    ['education', 'Education'], ['communication', 'Communication'], ['other', 'Other']]) {
    cats[key] = (await prisma.appCategory.create({ data: { key, name } })).id;
  }

  const passwordHash = await hash(DEMO_PASSWORD, { algorithm: 2 /* Argon2id */ });
  const sara = await prisma.user.create({ data: { email: 'sara@example.com', passwordHash, timezone: 'Africa/Cairo',
    parentProfile: { create: { displayName: 'Sara Ahmed', guardianConfirmedAt: new Date() } } } });
  const omar = await prisma.user.create({ data: { email: 'omar@example.com', passwordHash, timezone: 'Africa/Cairo',
    parentProfile: { create: { displayName: 'Omar Ahmed', guardianConfirmedAt: new Date() } } } });
  await prisma.user.create({ data: { email: 'admin@example.com', passwordHash, role: 'ADMIN' } });

  const fam = await prisma.familyAccount.create({ data: { name: 'Ahmed family', ownerId: sara.id,
    members: { create: [{ userId: sara.id, role: 'OWNER' }, { userId: omar.id, role: 'GUARDIAN' }] } } });
  await prisma.subscription.create({ data: { familyId: fam.id, planId: family.id, status: 'ACTIVE' } });
  void free;

  const ali = await prisma.childProfile.create({ data: { familyId: fam.id, displayName: 'Ali', birthYear: 2012 } });
  const mona = await prisma.childProfile.create({ data: { familyId: fam.id, displayName: 'Mona', birthYear: 2015 } });

  const aliPhone = await prisma.device.create({ data: { childId: ali.id, name: "Ali's phone", model: 'Pixel 8',
    osVersion: '15', appVersion: '0.1.0', enforcementTier: 'STRONG', lastSeenAt: new Date(), lastSyncAt: new Date() } });
  await prisma.device.create({ data: { childId: mona.id, name: "Mona's tablet", model: 'Galaxy Tab A9', osVersion: '14',
    appVersion: '0.1.0', enforcementTier: 'BASIC', lastSeenAt: new Date(Date.now() - 40 * 60_000) } });

  await prisma.consentRecord.createMany({ data: [
    { childId: ali.id, userId: sara.id, kind: 'GUARDIAN_CONSENT', policyVersion: '2026-01' },
    { childId: ali.id, deviceId: aliPhone.id, kind: 'CHILD_ACKNOWLEDGEMENT', policyVersion: '2026-01' },
  ] });
  await prisma.devicePairing.create({ data: { childId: mona.id, createdBy: sara.id, codeHash: sha('483921'),
    expiresAt: new Date(Date.now() + 10 * 60_000) } });

  const apps: [string, string, string][] = [
    ['com.zhiliaoapp.musically', 'TikTok', 'social'], ['com.google.android.youtube', 'YouTube', 'video'],
    ['com.roblox.client', 'Roblox', 'games'], ['org.khanacademy.android', 'Khan Academy', 'education'],
  ];
  await prisma.installedApplication.createMany({ data: apps.map(([packageName, label, c]) =>
    ({ deviceId: aliPhone.id, packageName, label, categoryId: cats[c] })) });

  const minutes: Record<string, number[]> = { // last 7 days, oldest first
    'com.zhiliaoapp.musically': [40, 55, 35, 60, 30, 70, 48],
    'com.google.android.youtube': [50, 62, 45, 58, 40, 90, 52],
    'com.roblox.client': [25, 30, 20, 35, 22, 60, 31],
    'org.khanacademy.android': [20, 25, 30, 15, 28, 10, 24],
  };
  for (const [pkg, arr] of Object.entries(minutes)) {
    for (let i = 0; i < 7; i++) {
      await prisma.applicationUsage.create({ data: { deviceId: aliPhone.id, usageDate: day(i - 6), packageName: pkg,
        foregroundMs: BigInt(arr[i] * 60_000), launchCount: 3 + i } });
    }
  }

  await prisma.screenTimeLimit.createMany({ data: [
    { childId: ali.id, scope: 'DEVICE', weekdayMinutes: 180, weekendMinutes: 240 },
    { childId: ali.id, scope: 'CATEGORY', categoryId: cats.social, weekdayMinutes: 45, weekendMinutes: 60 },
    { childId: ali.id, scope: 'CATEGORY', categoryId: cats.games, weekdayMinutes: 30, weekendMinutes: 60 },
  ] });
  await prisma.applicationRestriction.create({ data: { childId: ali.id, packageName: 'com.zhiliaoapp.musically',
    reason: 'School nights', createdBy: sara.id } });
  await prisma.websiteRestriction.createMany({ data: [
    { childId: ali.id, mode: 'BLOCK', domain: 'example-games.com', createdBy: sara.id },
    { childId: ali.id, mode: 'ALLOW', domain: 'khanacademy.org', createdBy: sara.id },
  ] });
  await prisma.schedule.createMany({ data: [
    { childId: ali.id, type: 'BEDTIME', daysMask: 127, startMinute: 21 * 60 + 30, endMinute: 6 * 60, timezone: 'Africa/Cairo' },
    { childId: ali.id, type: 'STUDY', daysMask: 31, startMinute: 19 * 60, endMinute: 21 * 60, timezone: 'Africa/Cairo' },
  ] });

  // A command that went through the whole lifecycle, with its log
  const cmd = await prisma.remoteCommand.create({ data: { deviceId: aliPhone.id, childId: ali.id, issuedBy: sara.id,
    type: 'BLOCK_APPLICATION', targetPackage: 'com.zhiliaoapp.musically', idempotencyKey: randomUUID(),
    createdAt: new Date(Date.now() - 55_000), // must precede sentAt/completedAt or command-health shows negative latency
    status: 'EXECUTED', attempts: 1, sentAt: new Date(Date.now() - 50_000), receivedAt: new Date(Date.now() - 40_000),
    completedAt: new Date(Date.now() - 38_000), expiresAt: new Date(Date.now() + 86_400_000),
    result: { tier: 'STRONG', detail: 'SUSPENDED_VERIFIED' } } });
  await prisma.commandExecutionLog.createMany({ data: [
    { commandId: cmd.id, status: 'PENDING', source: 'SERVER' }, { commandId: cmd.id, status: 'SENT', source: 'SERVER' },
    { commandId: cmd.id, status: 'RECEIVED', source: 'DEVICE' },
    { commandId: cmd.id, status: 'EXECUTED', source: 'DEVICE', detail: { tier: 'STRONG', detail: 'SUSPENDED_VERIFIED' } },
  ] });

  await prisma.additionalTimeRequest.create({ data: { childId: ali.id, deviceId: aliPhone.id, requestedMinutes: 30,
    reason: 'Finishing my group project video.', expiresAt: new Date(Date.now() + 3_600_000) } });
  await prisma.notification.createMany({ data: [
    { userId: sara.id, type: 'TIME_REQUEST', title: 'Ali asked for more time', body: 'Ali requested 30 more minutes.' },
    { userId: sara.id, type: 'RESTRICTION_APPLIED', title: 'TikTok blocked', body: "Confirmed on Ali's phone." },
  ] });
  await prisma.aiRecommendation.create({ data: { childId: ali.id, kind: 'ENTERTAINMENT_TREND', severity: 'NOTICE',
    message: 'Entertainment time rose compared with last week, mostly on Saturday evening.',
    evidence: { window: 'last 7 days', category: 'video+games', source: 'application_usage' } } });
  await prisma.auditLog.create({ data: { actorUserId: sara.id, familyId: fam.id, action: 'RESTRICTION_CREATED',
    entity: 'application_restrictions', metadata: { package: 'com.zhiliaoapp.musically' } } });

  console.log('Seed complete: 3 users, 1 family, 2 children, 2 devices, 4 plans.');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
