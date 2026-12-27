import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns';
import { createWriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { get as http } from 'node:http';
import { get as https } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const LINK_FETCHER = 'LINK_FETCHER';
export interface Downloaded { path: string; size: number; contentType: string; url: string }
/** Saves what the address holds to a temporary file, which the caller removes. */
export type LinkFetcher = (url: string, maxBytes: number) => Promise<Downloaded>;

// the server must never be made to read its own network for somebody
const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !inside.check(address, 'ipv4');
  // of IPv6 only ordinary global addresses; mapped and tunnelled forms that could carry a private IPv4 are refused
  return isIP(address) === 6 && /^[23]/.test(address) && !/^200[12]:/i.test(address);
}

/** Video sites do not allow their videos to be copied. */
const VIDEO_SITES = /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|facebook\.com|instagram\.com|vimeo\.com)$/i;

export function checkLink(raw: string): URL {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new BadRequestException('Enter a full link, starting with https://'); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) {
    throw new BadRequestException('Only ordinary web links can be imported.');
  }
  if (VIDEO_SITES.test(host)) throw new BadRequestException('Video sites do not allow copying. Upload a video file you may use, or paste its transcript as a lesson.');
  if (isIP(host) && !isPublicAddress(host)) throw new BadRequestException('That address is not on the public internet.');
  return url;
}

const refused = () => new BadRequestException('The link could not be downloaded.');

function once(url: URL, path: string, maxBytes: number): Promise<{ next: string } | Downloaded> {
  return new Promise((done, fail) => {
    const request = (url.protocol === 'https:' ? https : http)(url, {
      headers: { 'user-agent': 'FamilyGuard-lesson-import', accept: '*/*' },
      // checked on the address actually connected to, so a name cannot change its answer in between
      lookup: (name, options, callback) => lookup(name, { ...options, all: true }, (err, found) => {
        if (err || !found.length || found.some((a) => !isPublicAddress(a.address))) return (callback as (e: Error) => void)(new Error('not public'));
        return (options as { all?: boolean }).all ? (callback as any)(null, found) : callback(null, found[0].address, found[0].family);
      }),
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) { res.resume(); return done({ next: new URL(res.headers.location, url).toString() }); }
      if (status !== 200) { res.resume(); return fail(new BadRequestException(`The link answered with error ${status}.`)); }
      const tooBig = () => { request.destroy(); fail(new BadRequestException(`That is larger than ${Math.round(maxBytes / 1_000_000)} MB.`)); };
      if (Number(res.headers['content-length']) > maxBytes) return tooBig();
      let size = 0;
      const out = createWriteStream(path);
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > maxBytes) tooBig(); });
      res.on('error', () => fail(refused()));
      res.on('aborted', () => fail(refused()));
      out.on('error', () => fail(refused()));
      out.on('finish', () => done({ path, size, contentType: String(res.headers['content-type'] ?? ''), url: url.toString() }));
      res.pipe(out);
    });
    const limit = setTimeout(() => request.destroy(new Error('slow')), 120_000);
    request.on('close', () => clearTimeout(limit));
    request.on('error', () => fail(refused()));
  });
}

export const fetchLink: LinkFetcher = async (raw, maxBytes) => {
  const path = join(tmpdir(), `link-${randomUUID()}`);
  try {
    let url = checkLink(raw);
    for (let hops = 0; hops < 4; hops++) {
      const got = await once(url, path, maxBytes);
      if (!('next' in got)) return got;
      url = checkLink(got.next);
    }
    throw new BadRequestException('The link redirects too many times.');
  } catch (e) {
    await unlink(path).catch(() => {});
    throw e;
  }
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** The readable words of a web page, without its menus and scripts. */
export function pageText(html: string): { title: string; text: string } {
  const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const body = /<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i.exec(html)?.[2] ?? html;
  const text = decode(body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|nav|header|footer|aside|form|svg|noscript|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|section|h[1-6]|li|tr|table|ul|ol|blockquote)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
  return { title, text };
}
