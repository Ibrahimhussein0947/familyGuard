import { parseClassification } from '../src/ai/vision.client';

describe('camera snapshot classification parsing (pure)', () => {
  it('accepts a well-formed answer, also inside a code fence', () => {
    const good = JSON.stringify({ kind: 'PERSON', confidence: 87.6, note: 'A person near the door' });
    expect(parseClassification(good)).toEqual({ kind: 'PERSON', confidence: 88, note: 'A person near the door' });
    expect(parseClassification('```json\n' + good + '\n```')).toEqual({ kind: 'PERSON', confidence: 88, note: 'A person near the door' });
  });

  it('clamps confidence into 0-100', () => {
    expect(parseClassification(JSON.stringify({ kind: 'MOTION', confidence: 500, note: 'x' }))?.confidence).toBe(100);
    expect(parseClassification(JSON.stringify({ kind: 'MOTION', confidence: -5, note: 'x' }))?.confidence).toBe(0);
  });

  it('rejects bad shapes, an unknown kind, a missing note, and a link in the note', () => {
    expect(parseClassification(null)).toBeNull();
    expect(parseClassification('not json')).toBeNull();
    expect(parseClassification(JSON.stringify({ kind: 'DOG', confidence: 90, note: 'x' }))).toBeNull();
    expect(parseClassification(JSON.stringify({ kind: 'PERSON', confidence: 90 }))).toBeNull();
    expect(parseClassification(JSON.stringify({ kind: 'PERSON', confidence: 90, note: '' }))).toBeNull();
    expect(parseClassification(JSON.stringify({ kind: 'PERSON', confidence: 90, note: 'see https://example.com' }))).toBeNull();
  });
});
