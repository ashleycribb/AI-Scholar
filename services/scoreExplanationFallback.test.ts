import { describe, expect, test } from 'bun:test';
import { buildHonestScoreExplanation, honestScoreInputs } from './scoreExplanationFallback';

// Dec. 22, 2026: dead rerank 40/54/6 weights must never display; the
// fallback shows only weights that produced the query-match number.
describe('honest score explanation fallback', () => {
  test('semantic stage is exactly 70/30/0', () => {
    const w = honestScoreInputs({ scoreSource: 'semantic', rawSemanticSimilarity: 80, keywordMatch: 50 }).map(i => i.weight);
    expect(w).toEqual(['70%', '30%', '0%']);
  });
  test('keyword stage is 100% with meaning loading', () => {
    const kw = honestScoreInputs({ scoreSource: 'keyword', semanticScore: 42, keywordMatch: 42 });
    expect(kw[0].weight.startsWith('100%')).toBe(true);
    expect(kw[0].value).toBe('42%');
    expect(kw[1].isLoading).toBe(true);
  });
  test('unscored invents no split', () => {
    expect(honestScoreInputs({})[0].value).toBe('Calculating…');
  });
  test('dead 40/54/6 weights never appear in any stage', () => {
    for (const p of [{}, { scoreSource: 'keyword' as const, semanticScore: 1 },
      { scoreSource: 'semantic' as const, rawSemanticSimilarity: 1, keywordMatch: 2 }]) {
      const all = JSON.stringify(honestScoreInputs(p));
      expect(all).not.toContain('40%');
      expect(all).not.toContain('54%');
      expect(all).not.toContain('6%');
      expect(all).not.toContain('Tie-breaker');
    }
  });
  test('unknown components labelled loading, never fabricated', () => {
    const unk = honestScoreInputs({ scoreSource: 'semantic' });
    expect(unk[0].value).toBe('Calculating…');
    expect(unk[1].value).toBe('Calculating…');
  });
  test('matched terms and passage preserved', () => {
    const ex = buildHonestScoreExplanation(
      { title: 'Fading scaffolds', abstract: 'We study fading in literature review tools. Other sentence here.',
        scoreSource: 'semantic', rawSemanticSimilarity: 90, keywordMatch: 60 },
      'fading literature');
    expect(ex.matchedTerms.some(t => t.term === 'fading')).toBe(true);
    expect(ex.topPassage).toContain('fading');
  });
});
