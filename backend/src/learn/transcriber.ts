import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const TRANSCRIBER = 'TRANSCRIBER';

export interface Said { start: number; end: number; text: string }

export interface Transcriber {
  /** What is spoken and when, or null when it could not be done. Never throws. */
  transcribe(path: string, language: string): Promise<Said[] | null>;
  /** The picture on screen at each second, as JPEG; null where there is none. Never throws. */
  frames(path: string, seconds: number[]): Promise<(Buffer | null)[]>;
}

/** Whisper on the server itself (scripts/transcribe.py). Off unless WHISPER_PYTHON names a Python that has faster-whisper. */
export function transcriberFromEnv(env: NodeJS.ProcessEnv = process.env): Transcriber | null {
  const python = env.WHISPER_PYTHON?.trim();
  if (!python) return null;
  const script = resolve(__dirname, '../../scripts/transcribe.py');
  const model = env.WHISPER_MODEL?.trim() || 'base';
  const run = (args: string[]) => new Promise<string | null>((done) => {
    execFile(python, [script, ...args], { timeout: 2 * 3600_000, maxBuffer: 20_000_000, encoding: 'utf8' }, (error, stdout) => done(error ? null : stdout));
  });
  return {
    async transcribe(path, language) {
      const out = await run(['speech', path, language, model]);
      try { return out === null ? null : out.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Said); } catch { return null; }
    },
    async frames(path, seconds) {
      const folder = await mkdtemp(join(tmpdir(), 'frames-'));
      try {
        await run(['frames', path, folder, ...seconds.map(String)]);
        return await Promise.all(seconds.map((_, i) => readFile(join(folder, `${i}.jpg`)).catch(() => null)));
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  };
}
