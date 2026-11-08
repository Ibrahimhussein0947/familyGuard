import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('pause now', () => {
  it('a guardian pauses the phone: signed policy carries the end time, a command goes to the device, and it is audited', async () => {
    const f = await familyWithDevice(ctx);
    const before = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(before.pausedUntil).toBeNull();

    const t0 = Date.now();
    const r = await ctx.http().put(`/v1/children/${f.child.id}/pause`).set(auth(f.parent.token)).send({ minutes: 30 }).expect(200);
    expect(r.body.commands).toHaveLength(1);
    expect(r.body.commands[0].type).toBe('UPDATE_PAUSE');
    const until = new Date(r.body.pausedUntil).getTime();
    expect(until).toBeGreaterThan(t0 + 29 * 60_000);
    expect(until).toBeLessThan(Date.now() + 31 * 60_000);

    const pol = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(pol.pausedUntil).toBe(r.body.pausedUntil);
    expect(pol.signature).toBeTruthy();
    const parentView = (await ctx.http().get(`/v1/children/${f.child.id}/policy`).set(auth(f.parent.token)).expect(200)).body;
    expect(parentView.pausedUntil).toBe(r.body.pausedUntil);

    const cmds = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body;
    const c = cmds.find((x: { type: string }) => x.type === 'UPDATE_PAUSE');
    expect(c.payload.policy.pausedUntil).toBe(r.body.pausedUntil);
    expect(c.signature).toBeTruthy();

    const audit = await ctx.prisma.auditLog.findFirst({ where: { action: 'PAUSE_STARTED', entityId: f.child.id } });
    expect(audit).not.toBeNull();
  });

  it('resume clears it, supersedes the pause command, and is harmless when nothing is paused', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/pause`).set(auth(f.parent.token)).send({ minutes: 60 }).expect(200);
    const r = await ctx.http().delete(`/v1/children/${f.child.id}/pause`).set(auth(f.parent.token)).expect(200);
    expect(r.body.pausedUntil).toBeNull();
    expect((await ctx.http().get('/v1/device/policy').set(f.deviceAuth)).body.pausedUntil).toBeNull();
    const open = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body.filter((x: { type: string }) => x.type === 'UPDATE_PAUSE');
    expect(open).toHaveLength(1); // the older pause was superseded; only the resume is left
    expect(open[0].payload.policy.pausedUntil).toBeNull();
    await ctx.http().delete(`/v1/children/${f.child.id}/pause`).set(auth(f.parent.token)).expect(200);
  });

  it('a pause in the past is never advertised as active', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { pausedUntil: new Date(Date.now() - 60_000) } });
    expect((await ctx.http().get('/v1/device/policy').set(f.deviceAuth)).body.pausedUntil).toBeNull();
  });

  it('length is bounded, and only a guardian of that child may pause', async () => {
    const f = await familyWithDevice(ctx);
    const h = auth(f.parent.token);
    for (const minutes of [0, 4, 481, 1.5, '30', null]) await ctx.http().put(`/v1/children/${f.child.id}/pause`).set(h).send({ minutes }).expect(400);
    await ctx.http().put(`/v1/children/${f.child.id}/pause`).set(h).send({ minutes: 30, extra: 1 }).expect(400);
    const other = await registerParent(ctx, 'Other');
    await ctx.http().put(`/v1/children/${f.child.id}/pause`).set(auth(other.token)).send({ minutes: 30 }).expect(404);
    await ctx.http().delete(`/v1/children/${f.child.id}/pause`).set(auth(other.token)).expect(404);
    await ctx.http().put(`/v1/children/${f.child.id}/pause`).send({ minutes: 30 }).expect(401);
    await ctx.http().put(`/v1/children/${f.child.id}/pause`).set(f.deviceAuth).send({ minutes: 30 }).expect(401); // a child's phone cannot pause itself
  });

  it('a child with no paired device still records the pause for when one pairs', async () => {
    const p = await registerParent(ctx);
    const child = (await ctx.http().post(`/v1/families/${p.familyId}/children`).set(auth(p.token)).send({ displayName: 'Mona', birthYear: 2015 }).expect(201)).body;
    const r = await ctx.http().put(`/v1/children/${child.id}/pause`).set(auth(p.token)).send({ minutes: 15 }).expect(200);
    expect(r.body.commands).toEqual([]);
    expect((await ctx.http().get(`/v1/children/${child.id}/policy`).set(auth(p.token)).expect(200)).body.pausedUntil).toBe(r.body.pausedUntil);
  });
});
