/** Turns text into numbers that are close together when the meaning is close. Runs on the server's own Ollama. */
export const EMBEDDER = 'EMBEDDER';

export interface Embedder {
  readonly model: string;
  /** One vector for each text, or null when the model could not be reached. Never throws. */
  embed(texts: string[], kind: 'query' | 'document'): Promise<number[][] | null>;
}

export class OllamaEmbedder implements Embedder {
  constructor(readonly model: string, private readonly url = 'http://127.0.0.1:11434', private readonly timeoutMs = 60_000) {}

  /** Off unless EMBED_MODEL names a model; the tutor then finds lessons by their words only. */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): OllamaEmbedder | null {
    const model = env.EMBED_MODEL?.trim();
    return model ? new OllamaEmbedder(model, env.OLLAMA_URL?.trim().replace(/\/+$/, '') || undefined) : null;
  }

  async embed(texts: string[], kind: 'query' | 'document'): Promise<number[][] | null> {
    // this model was trained to be told which side of a search a text is on
    const prefix = this.model.startsWith('nomic-embed-text') ? `search_${kind}: ` : '';
    try {
      const res = await fetch(`${this.url}/api/embed`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({ model: this.model, input: texts.map((t) => prefix + t) }),
      });
      if (!res.ok) return null;
      const { embeddings } = (await res.json()) as { embeddings?: number[][] };
      return embeddings?.length === texts.length ? embeddings : null;
    } catch {
      return null;
    }
  }
}
