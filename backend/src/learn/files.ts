/** Reading the files staff upload: Word, Excel, CSV and plain text. PDFs and pictures are read elsewhere. Pure. */
import { BadRequestException } from '@nestjs/common';
import { inflateRawSync } from 'node:zlib';

const MAX_UNZIPPED = 30_000_000; // a small file that unpacks into gigabytes is refused

/** The named entries of a zip (which is what .docx and .xlsx are). */
export function unzip(file: Buffer, wanted: (name: string) => boolean): Map<string, string> {
  const bad = (): never => { throw new BadRequestException('This file could not be opened. Is it damaged or password protected?'); };
  let end = file.length - 22;
  while (end >= 0 && file.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) bad();
  const out = new Map<string, string>();
  let total = 0;
  try {
    let at = file.readUInt32LE(end + 16);
    for (let i = 0, n = file.readUInt16LE(end + 10); i < n; i++) {
      if (file.readUInt32LE(at) !== 0x02014b50) bad();
      const method = file.readUInt16LE(at + 10);
      const packed = file.readUInt32LE(at + 20);
      const nameLength = file.readUInt16LE(at + 28);
      const local = file.readUInt32LE(at + 42);
      const name = file.toString('utf8', at + 46, at + 46 + nameLength);
      at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
      if (!wanted(name)) continue;
      const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
      const body = file.subarray(start, start + packed);
      const data = method === 0 ? body : inflateRawSync(body, { maxOutputLength: MAX_UNZIPPED });
      total += data.length;
      if (total > MAX_UNZIPPED) bad();
      out.set(name, data.toString('utf8'));
    }
  } catch { bad(); }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decodeXml = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) => {
  if (e[0] !== '#') return ENTITIES[e] ?? all;
  const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

/** The words of a Word document, one line per paragraph. Table cells are separated by tabs; pictures are not read. */
export function docxText(file: Buffer): string {
  const xml = unzip(file, (n) => n === 'word/document.xml').get('word/document.xml');
  if (!xml) throw new BadRequestException('This is not a Word document.');
  let out = '';
  for (const m of xml.matchAll(/<(?:w|m):t(?:\s[^>]*)?>([^<]*)<\/(?:w|m):t>|<w:(tab|br)\b[^>]*\/>|<\/w:(p|tc)>/g)) {
    if (m[1] !== undefined) out += decodeXml(m[1]);
    else if (m[2] === 'tab' || m[3] === 'tc') out += '\t';
    else out += '\n';
  }
  return out.replace(/\n\t/g, '\t').replace(/\t+\n/g, '\n').trim();
}

/** Each sheet of an Excel workbook as rows of cells. */
export function xlsxSheets(file: Buffer): string[][][] {
  const parts = unzip(file, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => decodeXml(m[1])).join('');
  const shared = [...(parts.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const names = [...parts.keys()].filter((n) => n.includes('worksheets')).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (!names.length) throw new BadRequestException('This is not an Excel workbook.');
  return names.map((name) => [...parts.get(name)!.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map((row) => {
    const cells: string[] = [];
    for (const c of (row[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+)\d+"/.exec(c[1])?.[1];
      const column = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
      if (column > 100) continue;
      const value = /<v>([^<]*)<\/v>/.exec(c[2] ?? '')?.[1];
      while (cells.length < column) cells.push('');
      cells[column] = /\bt="s"/.test(c[1]) ? (shared[Number(value)] ?? '') : /\bt="inlineStr"/.test(c[1]) ? texts(c[2] ?? '') : decodeXml(value ?? '');
    }
    return cells;
  }).filter((r) => r.some((v) => v.trim())));
}

export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim()));
}

export const MEDIA_DIR = () => process.env.MEDIA_DIR || 'media';

/** A video, sound or picture, known by its first bytes. */
export function sniffMedia(head: Buffer): { category: 'VIDEO' | 'AUDIO' | 'PICTURE'; mime: string; ext: string } {
  const hex = head.subarray(0, 4).toString('hex');
  const is = (category: 'VIDEO' | 'AUDIO' | 'PICTURE', mime: string, ext: string) => ({ category, mime, ext });
  if (hex.startsWith('ffd8ff')) return is('PICTURE', 'image/jpeg', 'jpg');
  if (hex === '89504e47') return is('PICTURE', 'image/png', 'png');
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') return head.subarray(8, 11).toString('latin1') === 'M4A' ? is('AUDIO', 'audio/mp4', 'm4a') : is('VIDEO', 'video/mp4', 'mp4');
  if (hex === '1a45dfa3') return is('VIDEO', 'video/webm', 'webm');
  if (hex.startsWith('494433') || hex.startsWith('fffb') || hex.startsWith('fff3')) return is('AUDIO', 'audio/mpeg', 'mp3');
  throw new BadRequestException('Upload an MP4 or WebM video, an MP3 or M4A recording, or a JPEG or PNG picture.');
}

export type FileKind = 'PDF' | 'DOCX' | 'XLSX' | 'CSV' | 'TEXT' | 'IMAGE';
export const MIME: Record<FileKind, string> = {
  PDF: 'application/pdf', DOCX: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', CSV: 'text/csv', TEXT: 'text/plain', IMAGE: 'image/*',
};

/** What a file really is, from its first bytes; the name only tells Word from Excel and CSV from text. */
export function sniff(file: Buffer, name: string): { kind: FileKind; mime: string } {
  const lower = name.toLowerCase();
  const is = (kind: FileKind, mime = MIME[kind]) => ({ kind, mime });
  if (file.subarray(0, 5).toString('latin1') === '%PDF-') return is('PDF');
  if (file.subarray(0, 3).toString('hex') === 'ffd8ff') return is('IMAGE', 'image/jpeg');
  if (file.subarray(0, 4).toString('hex') === '89504e47') return is('IMAGE', 'image/png');
  const zip = file.subarray(0, 4).toString('hex') === '504b0304';
  if (zip && lower.endsWith('.docx')) return is('DOCX');
  if (zip && lower.endsWith('.xlsx')) return is('XLSX');
  if (!zip && !file.includes(0) && lower.endsWith('.csv')) return is('CSV');
  if (!zip && !file.includes(0) && /\.(txt|md)$/.test(lower)) return is('TEXT');
  throw new BadRequestException('Upload a PDF, Word (.docx), Excel (.xlsx), CSV, text file, JPEG or PNG. Save old .doc and .xls files in the newer format first.');
}
