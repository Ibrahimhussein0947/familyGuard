import { ClaudeClient, Fetch } from '../src/ai/claude.client';
import { aiFromEnv, OllamaClient } from '../src/ai/ollama.client';
import { mustBeEnglish } from '../src/learn/tutor';

describe('Ollama client', () => {
  const sent: { url: string; body: any }[] = [];
  const reply = (status: number, content: string): Fetch => async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: status === 200, status, json: async () => ({ message: { content } }) };
  };

  it('sends the instructions and question to the local model and never throws', async () => {
    const ai = new OllamaClient('qwen2.5:3b', 'http://127.0.0.1:11434', undefined, 1000, reply(200, 'Four.'));
    expect(await ai.write('Teach.', '2+2?', 50)).toBe('Four.');
    expect(sent[0]).toMatchObject({ url: 'http://127.0.0.1:11434/api/chat', body: { model: 'qwen2.5:3b', stream: false, options: { num_predict: 50 }, messages: [{ role: 'system', content: 'Teach.' }, { role: 'user', content: '2+2?' }] } });
    expect(ai.see).toBeUndefined();
    expect(await new OllamaClient('q', undefined, undefined, 1000, reply(500, 'x')).write('a', 'b', 5)).toBeNull();
    expect(await new OllamaClient('q', undefined, undefined, 1000, async () => { throw new Error('down'); }).write('a', 'b', 5)).toBeNull();
  });

  it('reads pictures only with a vision model, and is chosen only when asked for', async () => {
    const ai = new OllamaClient('q', undefined, 'qwen2.5vl:3b', 1000, reply(200, 'A cell.'));
    expect(await ai.see!('s', 'aGk=', 'image/png', 'u', 5)).toBe('A cell.');
    expect(sent.at(-1)!.body).toMatchObject({ model: 'qwen2.5vl:3b', messages: [{}, { images: ['aGk='] }] });
    expect(await ai.see!('s', 'aGk=', 'application/pdf', 'u', 5)).toBeNull();
    expect(aiFromEnv({ AI_PROVIDER: 'ollama' })).toBeInstanceOf(OllamaClient);
    expect(aiFromEnv({ ANTHROPIC_API_KEY: 'k' })).toBeInstanceOf(ClaudeClient);
    expect(aiFromEnv({})).toBeNull();
  });
});

describe('limits on a local model', () => {
  it('is only asked for English', () => {
    const ai = new OllamaClient('q');
    expect(() => mustBeEnglish(ai, 'am')).toThrow('English');
    expect(() => mustBeEnglish(ai, 'en')).not.toThrow();
    expect(() => mustBeEnglish({}, 'om')).not.toThrow();
  });
});
