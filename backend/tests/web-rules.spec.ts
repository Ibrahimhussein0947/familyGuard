import { AI_MIN_CONFIDENCE, enabledCategories, normalizeDomain, parseListLine, parseVerdicts, policyBlock } from '../src/web-protection/web-rules';

describe('normalizeDomain', () => {
  it('accepts plain domains, lowercases, drops a trailing dot', () => {
    expect(normalizeDomain('Example.COM')).toBe('example.com');
    expect(normalizeDomain('shop.example.co.uk.')).toBe('shop.example.co.uk');
  });
  it('rejects IPs, paths, local names, junk and non-strings', () => {
    for (const bad of ['1.2.3.4', 'example.com/path', 'http://example.com', 'localhost', 'a.local', 'x.invalid', 'no_underscore.com', '', ' ', 'a'.repeat(300) + '.com']) expect(normalizeDomain(bad)).toBeNull();
    expect(normalizeDomain(42)).toBeNull();
    expect(normalizeDomain(undefined)).toBeNull();
  });
});

describe('parseListLine', () => {
  it('reads hosts, adblock and bare-domain lines', () => {
    expect(parseListLine('0.0.0.0 bad.example.com')).toBe('bad.example.com');
    expect(parseListLine('127.0.0.1\tBad.Example.com  # note')).toBe('bad.example.com');
    expect(parseListLine('||ads.example.net^')).toBe('ads.example.net');
    expect(parseListLine('||ads.example.net^$third-party')).toBe('ads.example.net');
    expect(parseListLine('plain.example.org')).toBe('plain.example.org');
  });
  it('skips comments, blanks, localhost and lines that are not a single domain', () => {
    for (const skip of ['', '   ', '# comment', '! adblock comment', '[Adblock Plus 2.0]', '127.0.0.1 localhost', '0.0.0.0 0.0.0.0', 'two words here', '||*.wild.com^', '||example.com/path^']) expect(parseListLine(skip)).toBeNull();
  });
});

describe('parseVerdicts', () => {
  const asked = ['casino-fun.com', 'wikipedia.org', 'sketchy.example.net'];
  it('keeps confident categories and maps NONE to null', () => {
    const v = parseVerdicts(JSON.stringify({ results: [{ domain: 'casino-fun.com', category: 'GAMBLING', confidence: 95 }, { domain: 'wikipedia.org', category: 'NONE', confidence: 99 }] }), asked);
    expect(v.get('casino-fun.com')).toEqual({ category: 'GAMBLING', confidence: 95 });
    expect(v.get('wikipedia.org')).toEqual({ category: null, confidence: 99 });
  });
  it(`treats anything under ${AI_MIN_CONFIDENCE} confidence as "not sure", which means allowed`, () => {
    const v = parseVerdicts(JSON.stringify({ results: [{ domain: 'sketchy.example.net', category: 'HARMFUL', confidence: 79 }] }), asked);
    expect(v.get('sketchy.example.net')).toEqual({ category: null, confidence: 79 });
  });
  it('ignores domains nobody asked about, duplicates, bad categories and bad confidence', () => {
    const v = parseVerdicts(JSON.stringify({ results: [
      { domain: 'google.com', category: 'ADULT', confidence: 100 }, // not asked: a manipulated answer cannot add a block
      { domain: 'casino-fun.com', category: 'GAMBLING', confidence: 90 }, { domain: 'casino-fun.com', category: 'ADULT', confidence: 90 },
      { domain: 'wikipedia.org', category: 'WEAPONS', confidence: 90 }, { domain: 'sketchy.example.net', category: 'HARMFUL', confidence: '90' },
    ] }), asked);
    expect([...v.keys()]).toEqual(['casino-fun.com']);
    expect(v.get('casino-fun.com')?.category).toBe('GAMBLING');
  });
  it('survives prose around the JSON, and garbage, null or the wrong shape', () => {
    expect(parseVerdicts('Here you go:\n```json\n{"results":[{"domain":"casino-fun.com","category":"GAMBLING","confidence":90}]}\n```', asked).size).toBe(1);
    for (const bad of [null, '', 'no json', '{"results": 5}', '{"results":[null]}', '{broken']) expect(parseVerdicts(bad, asked).size).toBe(0);
  });
});

describe('settings helpers', () => {
  it('lists enabled categories and builds the policy block; nothing configured means everything off', () => {
    expect(enabledCategories(null)).toEqual([]);
    expect(enabledCategories({ blockAdult: true, blockGambling: false, blockHarmful: true, blockDangerous: false, safeSearch: false, aiCheck: false })).toEqual(['ADULT', 'HARMFUL']);
    expect(policyBlock(null)).toEqual({ adult: false, gambling: false, harmful: false, dangerous: false, safeSearch: false, aiCheck: false });
  });
});
