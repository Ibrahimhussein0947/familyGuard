export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export const VISION_CLIENT = 'VISION_CLIENT';

/** The three kinds FamilyGuard ever shows for a camera snapshot. Never a guess at who someone is. */
export type CameraEventKind = 'PERSON' | 'MOTION' | 'UNKNOWN';

export interface Classification { kind: CameraEventKind; confidence: number; note: string }

/** What the camera service needs to classify one snapshot. Kept tiny so tests can fake it. */
export interface ImageClassifier {
  readonly model: string;
  /** `imageBase64` is one JPEG/PNG frame. Returns null when the call failed for any reason (never throws). */
  classify(imageBase64: string, mediaType: string): Promise<Classification | null>;
}

/** Describe only what is visible, nothing more. Never identifies a specific person, never speculates about intent. */
export const VISION_SYSTEM_PROMPT =
  'You classify one snapshot from a home security camera for a parent. Reply with ONLY a JSON object: ' +
  '{"kind":"PERSON"|"MOTION"|"UNKNOWN","confidence":0-100,"note":"..."}. ' +
  'kind is PERSON if a person is visible, MOTION if something moved or changed but no person is clearly visible, ' +
  'UNKNOWN if the image is unclear or you cannot tell. note is at most 15 words describing ONLY what is visible in the frame ' +
  '(for example "A person standing near the front door" or "A vehicle in the driveway"). ' +
  'Never guess who the person is, their age, their intent, or anything not visible in the image. ' +
  'Never mention a name, never speculate, never add advice. This is the only task: classify the image, nothing else.';

/** Parses and sanity-checks the model's answer. Anything that does not fit this exact shape is thrown away. */
export function parseClassification(raw: string | null): Classification | null {
  if (!raw) return null;
  const match = raw.match(/\{[\s\S]*\}/); // tolerate a code fence around the JSON, like the text model does
  if (!match) return null;
  let obj: unknown;
  try { obj = JSON.parse(match[0]); } catch { return null; }
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  if (o.kind !== 'PERSON' && o.kind !== 'MOTION' && o.kind !== 'UNKNOWN') return null;
  if (typeof o.confidence !== 'number' || !Number.isFinite(o.confidence)) return null;
  if (typeof o.note !== 'string' || o.note.length === 0) return null;
  const note = o.note.length > 200 ? o.note.slice(0, 200) : o.note;
  if (/https?:\/\//i.test(note)) return null; // a classification note never carries a link
  return { kind: o.kind, confidence: Math.max(0, Math.min(100, Math.round(o.confidence))), note };
}

/**
 * Minimal Anthropic Messages API client for image classification (no SDK dependency, mirrors ClaudeClient).
 * The key comes from ANTHROPIC_API_KEY and exists only on the server. Never throws for provider problems and
 * never logs the image or the answer: the image is a photo of whoever was in frame.
 */
export class ClaudeVisionClient implements ImageClassifier {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly http: Fetch = (url, init) => fetch(url, init) as ReturnType<Fetch>,
    private readonly timeoutMs = 20_000,
  ) {}

  static fromEnv(key = process.env.ANTHROPIC_API_KEY, model = process.env.AI_VISION_MODEL): ClaudeVisionClient | null {
    const k = key?.trim();
    return k ? new ClaudeVisionClient(k, model?.trim() || 'claude-haiku-5-5') : null;
  }

  async classify(imageBase64: string, mediaType: string): Promise<Classification | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const res = await this.http('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: this.model, max_tokens: 200, system: VISION_SYSTEM_PROMPT,
          messages: [{
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
              { type: 'text', text: 'Classify this snapshot.' },
            ],
          }],
        }),
        signal: ctl.signal,
      });
      if (!res.ok) return null;
      const body = await res.json();
      const text = (body?.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === 'text')?.text;
      return parseClassification(text ?? null);
    } catch { return null; } finally { clearTimeout(timer); }
  }
}
