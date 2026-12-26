export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export const AI_CLIENT = 'AI_CLIENT';

/** What the AI service needs to be asked to write something. Kept tiny so tests can fake it. */
export interface TextWriter {
  readonly model: string;
  /** A small model on our own machine: students get only English from it, and none of the questions it writes. */
  readonly local?: boolean;
  /** The text the model wrote, or null when the call failed for any reason (never throws). */
  write(system: string, user: string, maxTokens: number, timeoutMs?: number): Promise<string | null>;
  /** The same about one picture (JPEG or PNG) or PDF. Absent when the writer cannot read pictures. */
  see?(system: string, imageBase64: string, mediaType: string, user: string, maxTokens: number): Promise<string | null>;
}

/**
 * Minimal Anthropic Messages API client (no SDK dependency). The key comes from ANTHROPIC_API_KEY and exists only on the
 * server. It never throws for provider problems and never logs the prompt or the answer: they describe a child.
 */
export class ClaudeClient implements TextWriter {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly http: Fetch = (url, init) => fetch(url, init) as ReturnType<Fetch>,
    private readonly timeoutMs = 20_000,
  ) {}

  static fromEnv(key = process.env.ANTHROPIC_API_KEY, model = process.env.AI_MODEL): ClaudeClient | null {
    const k = key?.trim();
    return k ? new ClaudeClient(k, model?.trim() || 'claude-haiku-5-5') : null;
  }

  write(system: string, user: string, maxTokens: number, timeoutMs = this.timeoutMs): Promise<string | null> {
    return this.send(system, user, maxTokens, timeoutMs);
  }

  see(system: string, imageBase64: string, mediaType: string, user: string, maxTokens: number): Promise<string | null> {
    const block = mediaType === 'application/pdf' ? 'document' : 'image';
    return this.send(system, [{ type: block, source: { type: 'base64', media_type: mediaType, data: imageBase64 } }, { type: 'text', text: user }], maxTokens, block === 'document' ? 120_000 : 60_000);
  }

  private async send(system: string, content: string | object[], maxTokens: number, timeoutMs: number): Promise<string | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await this.http('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: this.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] }),
        signal: ctl.signal,
      });
      if (!res.ok) return null;
      const body = await res.json();
      const text = (body?.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === 'text')?.text;
      return typeof text === 'string' ? text : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }
}
