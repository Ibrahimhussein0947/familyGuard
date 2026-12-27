import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLink, fetchLink, isPublicAddress, LINK_FETCHER, LinkFetcher, pageText } from '../src/learn/link-import';
import { auth, createCtx, Ctx, destroyCtx, PASSWORD, registerParent } from './helpers';

describe('importing a lesson from a link', () => {
  it('refuses anything that points inside the server network', async () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '2002:7f00:1::']) expect(isPublicAddress(a)).toBe(false);
    for (const a of ['8.8.8.8', '2606:4700:4700::1111']) expect(isPublicAddress(a)).toBe(true);
    for (const u of ['file:///etc/passwd', 'http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'https://user:pw@example.org/', 'https://example.org:8443/', 'https://www.youtube.com/watch?v=x']) expect(() => checkLink(u)).toThrow();
    // a name, rather than a number, is checked when it is looked up
    await expect(fetchLink('http://localhost/', 1000)).rejects.toThrow('could not be downloaded');
  });

  it('keeps the words of a page and drops its menus and scripts', () => {
    expect(pageText('<html><head><title>Cells &amp; life</title><script>bad()</script></head><body><nav>Home</nav><h1>Cells</h1><p>All living things are made of cells.</p></body></html>'))
      .toEqual({ title: 'Cells & life', text: 'Cells\n\nAll living things are made of cells.' });
  });

  describe('through the admin panel', () => {
    let ctx: Ctx;
    const two = process.env.ADMIN_TWO_STEP;
    const run = `Link ${Date.now()}`;
    const fake: LinkFetcher = async (url) => {
      const path = join(tmpdir(), `test-${Date.now()}`);
      const html = `<html><head><title>${run}</title></head><body><p>${run}: water boils at one hundred degrees at sea level.</p></body></html>`;
      await writeFile(path, html);
      return { path, size: html.length, contentType: 'text/html', url };
    };
    beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx((b) => b.overrideProvider(LINK_FETCHER).useValue(fake)); });
    afterAll(async () => { await ctx.prisma.eduResource.deleteMany({ where: { title: run } }); process.env.ADMIN_TWO_STEP = two; await destroyCtx(ctx); });

    it('stores the page as text to be checked', async () => {
      const p = await registerParent(ctx);
      await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
      const admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
      const made = (await ctx.http().post('/v1/admin/dataset/link').set(admin).send({
        url: 'https://example.org/water', title: run, country: 'Ethiopia', curriculum: 'Test', grade: '6', subject: 'science', category: 'HANDOUT', rights: 'PERMISSION_PENDING', language: 'en',
      }).expect(201)).body;
      expect(made.media).toBe(false);
      await ctx.http().post(`/v1/admin/dataset/resources/${made.id}/process`).set(admin).send({}).expect(200);
      const r = (await ctx.http().get(`/v1/admin/dataset/resources/${made.id}`).set(admin).expect(200)).body;
      expect(r.status).toBe('NEEDS_REVIEW');
      expect(r.preview[0].text).toContain('water boils at one hundred degrees');
    });
  });
});
