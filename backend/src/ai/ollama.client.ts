import { ClaudeClient, Fetch, TextWriter } from './claude.client';

/**
 * The same job as ClaudeClient, done by a model running in Ollama (Qwen by default) on a machine you control, so nothing
 * about a child leaves it. Never throws for provider problems and never logs the prompt or the answer.
 */
export class OllamaClient implements TextWriter {
  /** Only with a vision model set. Ollama reads pictures, not PDFs. */
  see?: TextWriter['see'];
  readonly local = true;

  constructor(
    readonly model: string,
    private readonly url = 'http://127.0.0.1:11434',
    visionModel?: string,
    private readonly timeoutMs = 180_000,
    private readonly http: Fetch = (u, init) => fetch(u, init) as ReturnType<Fetch>,
  ) {
    if (visionModel) {
      this.see = async (system, imageBase64, mediaType, user, maxTokens) =>
        mediaType.startsWith('image/') ? this.send(visionModel, system, user, maxTokens, this.timeoutMs, [imageBase64]) : null;
    }
  }

  // a model on an ordinary computer is far slower than a hosted one, so a caller's shorter limit is not used
  write(system: string, user: string, maxTokens: number, timeoutMs = 0): Promise<string | null> {
    return this.send(this.model, system, user, maxTokens, Math.max(timeoutMs, this.timeoutMs));
  }

  private async send(model: string, system: string, user: string, maxTokens: number, timeoutMs: number, images?: string[]): Promise<string | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await this.http(`${this.url}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model, stream: false,
          // without num_ctx Ollama silently cuts long textbook passages off
          options: { num_predict: maxTokens, num_ctx: 8192, temperature: 0.2 },
          messages: [{ role: 'system', content: system }, { role: 'user', content: user, ...(images ? { images } : {}) }],
        }),
        signal: ctl.signal,
      });
      if (!res.ok) return null;
      const text = (await res.json())?.message?.content;
      return typeof text === 'string' && text.trim() ? text : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }
}

/** AI_PROVIDER=ollama uses the local model; otherwise Claude, when ANTHROPIC_API_KEY is set. */
export function aiFromEnv(env: NodeJS.ProcessEnv = process.env): TextWriter | null {
  if (env.AI_PROVIDER?.trim().toLowerCase() !== 'ollama') return ClaudeClient.fromEnv(env.ANTHROPIC_API_KEY, env.AI_MODEL);
  return new OllamaClient(
    env.OLLAMA_MODEL?.trim() || 'qwen2.5:3b', env.OLLAMA_URL?.trim().replace(/\/+$/, '') || undefined,
    env.OLLAMA_VISION_MODEL?.trim() || undefined, Number(env.OLLAMA_TIMEOUT_MS) || undefined,
  );
}
