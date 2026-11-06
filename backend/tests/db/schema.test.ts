import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const tag = randomUUID().slice(0, 8);
let userId: string, familyId: string, childId: string, deviceId: string;

const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: Error) => re.test(e.message));
const cmd = (over: Record<string, unknown> = {}) => prisma.remoteCommand.create({
  data: { deviceId, childId, issuedBy: userId, type: 'REQUEST_USAGE_SYNC', idempotencyKey: randomUUID(),
    expiresAt: new Date(Date.now() + 3_600_000), ...over } as never });

before(async () => {
  const u = await prisma.user.create({ data: { email: `t-${tag}@test.dev`, passwordHash: 'x' } });
  userId = u.id;
  const f = await prisma.familyAccount.create({ data: { name: 'T', ownerId: userId,
    members: { create: { userId, role: 'OWNER' } } } });
  familyId = f.id;
  childId = (await prisma.childProfile.create({ data: { familyId, displayName: 'C', birthYear: 2013 } })).id;
  deviceId = (await prisma.device.create({ data: { childId, name: 'D' } })).id;
});

after(async () => {
  await prisma.familyAccount.deleteMany({ where: { id: familyId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

test('seed: four plans and basic safety is never gated', async () => {
  const plans = await prisma.subscriptionPlan.findMany();
  assert.equal(plans.length, 4);
  for (const p of plans) assert.ok((p.features as { basicSafety: string[] }).basicSafety.includes('block_app'));
});

test('users: email must be lowercase', async () => {
  await rejects(prisma.user.create({ data: { email: `UPPER-${tag}@test.dev`, passwordHash: 'x' } }), /users_email_lowercase|check/i);
});

test('family: only one OWNER per family', async () => {
  const other = await prisma.user.create({ data: { email: `o-${tag}@test.dev`, passwordHash: 'x' } });
  await rejects(prisma.familyMember.create({ data: { familyId, userId: other.id, role: 'OWNER' } }), /family_members_one_owner|unique/i);
  await prisma.user.delete({ where: { id: other.id } });
});

test('limits: minutes range and scope/target consistency', async () => {
  await rejects(prisma.screenTimeLimit.create({ data: { childId, scope: 'DEVICE', weekdayMinutes: 2000, weekendMinutes: 10 } }), /limits_minutes_range|check/i);
  await rejects(prisma.screenTimeLimit.create({ data: { childId, scope: 'APP', weekdayMinutes: 10, weekendMinutes: 10 } }), /limits_scope_target|check/i);
  await prisma.screenTimeLimit.create({ data: { childId, scope: 'DEVICE', weekdayMinutes: 180, weekendMinutes: 240 } });
  await rejects(prisma.screenTimeLimit.create({ data: { childId, scope: 'DEVICE', weekdayMinutes: 60, weekendMinutes: 60 } }), /unique|limits_one_device_limit/i);
});

test('schedules and website rules are validated', async () => {
  await rejects(prisma.schedule.create({ data: { childId, type: 'BEDTIME', daysMask: 0, startMinute: 10, endMinute: 20, timezone: 'UTC' } }), /schedules_days_mask|check/i);
  await rejects(prisma.schedule.create({ data: { childId, type: 'BEDTIME', daysMask: 127, startMinute: 30, endMinute: 30, timezone: 'UTC' } }), /schedules_minutes_range|check/i);
  await prisma.schedule.create({ data: { childId, type: 'BEDTIME', daysMask: 127, startMinute: 1290, endMinute: 360, timezone: 'UTC' } }); // overnight is valid
  await rejects(prisma.websiteRestriction.create({ data: { childId, mode: 'BLOCK', domain: 'https://bad.com/path' } }), /website_domain_shape|check/i);
});

test('usage: upsert is idempotent and bounded', async () => {
  const key = { deviceId_usageDate_packageName: { deviceId, usageDate: new Date('2026-01-05'), packageName: 'com.x' } };
  const data = { deviceId, usageDate: new Date('2026-01-05'), packageName: 'com.x' };
  await prisma.applicationUsage.upsert({ where: key, create: { ...data, foregroundMs: 1000n }, update: { foregroundMs: 1000n } });
  await prisma.applicationUsage.upsert({ where: key, create: { ...data, foregroundMs: 2000n }, update: { foregroundMs: 2000n } });
  assert.equal(await prisma.applicationUsage.count({ where: { deviceId } }), 1);
  await rejects(prisma.applicationUsage.create({ data: { ...data, packageName: 'com.y', foregroundMs: 90_000_000n } }), /usage_foreground_range|check/i);
});

test('commands: duplicate idempotency key is rejected', async () => {
  const key = randomUUID();
  await cmd({ idempotencyKey: key });
  await rejects(cmd({ idempotencyKey: key }), /unique/i);
});

test('commands: block requires a target package', async () => {
  await rejects(cmd({ type: 'BLOCK_APPLICATION' }), /cmd_target_required|check/i);
});

test('commands: state machine is forward-only and terminal states are final', async () => {
  const c = await cmd({ type: 'BLOCK_APPLICATION', targetPackage: 'com.z' });
  await prisma.remoteCommand.update({ where: { id: c.id }, data: { status: 'SENT', sentAt: new Date() } });
  await prisma.remoteCommand.update({ where: { id: c.id }, data: { status: 'RECEIVED', receivedAt: new Date() } });
  await rejects(prisma.remoteCommand.update({ where: { id: c.id }, data: { status: 'SENT' } }), /backwards/i);
  await rejects(prisma.remoteCommand.update({ where: { id: c.id }, data: { status: 'EXECUTED' } }), /cmd_terminal_has_completion|check/i);
  await prisma.remoteCommand.update({ where: { id: c.id }, data: { status: 'EXECUTED', completedAt: new Date() } });
  await rejects(prisma.remoteCommand.update({ where: { id: c.id }, data: { status: 'PENDING' } }), /cannot change/i);
  await rejects(prisma.remoteCommand.update({ where: { id: c.id }, data: { status: 'FAILED', completedAt: new Date() } }), /cannot change/i);
});

test('logs are append-only', async () => {
  const log = await prisma.auditLog.create({ data: { familyId, action: 'TEST', entity: 'x' } });
  await rejects(prisma.auditLog.update({ where: { id: log.id }, data: { action: 'TAMPER' } }), /append-only/i);
});

test('audit logs survive family deletion (FK nulled) but cannot be edited', async () => {
  const u = await prisma.user.create({ data: { email: `a-${tag}@test.dev`, passwordHash: 'x' } });
  const f = await prisma.familyAccount.create({ data: { name: 'Aud', ownerId: u.id } });
  const log = await prisma.auditLog.create({ data: { familyId: f.id, actorUserId: u.id, action: 'KEEP', entity: 'x' } });
  await prisma.familyAccount.delete({ where: { id: f.id } });
  await prisma.user.delete({ where: { id: u.id } });
  const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: log.id } });
  assert.equal(after.familyId, null);
  assert.equal(after.actorUserId, null);
  assert.equal(after.action, 'KEEP');
  await rejects(prisma.auditLog.update({ where: { id: log.id }, data: { familyId: f.id } }), /append-only|foreign key/i);
});

test('time requests: one pending at a time, decisions need a decider', async () => {
  const mk = () => prisma.additionalTimeRequest.create({ data: { childId, deviceId, requestedMinutes: 30, expiresAt: new Date(Date.now() + 3_600_000) } });
  const r = await mk();
  await rejects(mk(), /unique|time_req_one_pending/i);
  await rejects(prisma.additionalTimeRequest.update({ where: { id: r.id }, data: { status: 'APPROVED' } }), /time_req_decided|check/i);
  await prisma.additionalTimeRequest.update({ where: { id: r.id }, data: { status: 'APPROVED', decidedAt: new Date(), decidedBy: userId, grantedMinutes: 30 } });
});

test('pairing: an unused code hash cannot be duplicated', async () => {
  const mk = () => prisma.devicePairing.create({ data: { childId, createdBy: userId, codeHash: `h-${tag}`, expiresAt: new Date(Date.now() + 600_000) } });
  await mk();
  await rejects(mk(), /unique|device_pairings_active_code/i);
});

test('cascade: deleting a family removes children, devices, usage and commands', async () => {
  const u = await prisma.user.create({ data: { email: `c-${tag}@test.dev`, passwordHash: 'x' } });
  const f = await prisma.familyAccount.create({ data: { name: 'Del', ownerId: u.id } });
  const ch = await prisma.childProfile.create({ data: { familyId: f.id, displayName: 'X', birthYear: 2014 } });
  const d = await prisma.device.create({ data: { childId: ch.id, name: 'X' } });
  await prisma.applicationUsage.create({ data: { deviceId: d.id, usageDate: new Date('2026-01-01'), packageName: 'a', foregroundMs: 1n } });
  const c = await prisma.remoteCommand.create({ data: { deviceId: d.id, childId: ch.id, issuedBy: u.id, type: 'REQUEST_USAGE_SYNC', idempotencyKey: randomUUID(), expiresAt: new Date(Date.now() + 1000) } });
  await prisma.commandExecutionLog.create({ data: { commandId: c.id, status: 'PENDING', source: 'SERVER' } });
  await prisma.familyAccount.delete({ where: { id: f.id } });
  assert.equal(await prisma.childProfile.count({ where: { id: ch.id } }), 0);
  assert.equal(await prisma.device.count({ where: { id: d.id } }), 0);
  assert.equal(await prisma.applicationUsage.count({ where: { deviceId: d.id } }), 0);
  assert.equal(await prisma.remoteCommand.count({ where: { id: c.id } }), 0);
  assert.equal(await prisma.commandExecutionLog.count({ where: { commandId: c.id } }), 0);
  await prisma.user.delete({ where: { id: u.id } });
});
