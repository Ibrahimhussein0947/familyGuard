import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const view = async (f: F) => (await ctx.http().get(`/v1/children/${f.child.id}/call-controls`).set(auth(f.parent.token)).expect(200)).body;
const share = (f: F, body: object) => ctx.http().put('/v1/device/contacts').set(f.deviceAuth).send(body);
const childBlocks = (f: F, numbers: object[]) => ctx.http().put('/v1/device/blocked-numbers').set(f.deviceAuth).send({ numbers });
const parentBlocks = (f: F, numbers: object[]) => ctx.http().put(`/v1/children/${f.child.id}/blocked-numbers`).set(auth(f.parent.token)).send({ numbers });

describe('contacts the child shares, and numbers the child blocks', () => {
  it('shows contacts to the parent only while the child shares them', async () => {
    const f = await familyWithDevice(ctx);
    expect((await view(f)).contacts).toEqual([]);
    await share(f, { share: true, contacts: [{ name: 'Abel', phone: '0911223344' }, { name: 'Sara', phone: '+251922334455' }] }).expect(200);
    const v = await view(f);
    expect(v.contacts.map((c: { name: string }) => c.name)).toEqual(['Abel', 'Sara']);
    expect(v.contactsSharedAt).not.toBeNull();
    await share(f, { share: false }).expect(200);
    const after = await view(f);
    expect(after.contacts).toEqual([]);
    expect(after.contactsSharedAt).toBeNull();
    expect(await ctx.prisma.phoneContact.count({ where: { childId: f.child.id } })).toBe(0);
  });

  it('lets the child add and remove their own blocks without touching the parent\'s', async () => {
    const f = await familyWithDevice(ctx);
    await parentBlocks(f, [{ name: 'Spam', phone: '+251933445566' }]).expect(200);
    await childBlocks(f, [{ name: 'Abel', phone: '0911223344' }]).expect(200);
    expect((await view(f)).blocked.map((b: { name: string; addedByChild: boolean }) => [b.name, b.addedByChild])).toEqual([['Spam', false], ['Abel', true]]);
    // The parent saving the list again, including a local number the child chose, keeps who blocked it.
    await parentBlocks(f, [{ name: 'Spam', phone: '+251933445566' }, { name: 'Abel', phone: '0911223344' }]).expect(200);
    await childBlocks(f, []).expect(200);
    expect((await view(f)).blocked.map((b: { name: string }) => b.name)).toEqual(['Spam']);
  });

  it('does not let the child block a number the parent trusts', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/trusted-contacts`).set(auth(f.parent.token)).send({ enabled: false, contacts: [{ name: 'Mum', phone: '+251911000000' }] }).expect(200);
    await childBlocks(f, [{ name: 'Mum', phone: '0911000000' }]).expect(400);
  });
});
