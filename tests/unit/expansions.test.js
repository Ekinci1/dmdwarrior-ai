import test from 'node:test';
import assert from 'node:assert/strict';
import { expandQuery } from '../../src/search/expansions.js';

test('expandQuery appends the locale canonical term for Turkish lay constipation phrases', () => {
  assert.deepEqual(expandQuery('oğlum kabız oldu', 'tr'), { query: 'oğlum kabız oldu kabızlık', expanded: true, extraTerms: ['kabızlık'] });
  assert.deepEqual(expandQuery('kabızlığın çözümü', 'tr'), { query: 'kabızlığın çözümü kabızlık', expanded: true, extraTerms: ['kabızlık'] });
  // Same Turkish lay phrase queried with English locale maps to the English canonical term.
  assert.deepEqual(expandQuery('oğlum kabız oldu', 'en'), { query: 'oğlum kabız oldu constipation', expanded: true, extraTerms: ['constipation'] });
});

test('expandQuery supports lay constipation phrases across locales', () => {
  const cases = [
    ['my son is constipated', 'en', 'constipation'],
    ['mon fils est constipé', 'fr', 'constipation'],
    ['mein Sohn ist verstopft', 'de', 'verstopfung'],
    ['mi hijo está estreñido', 'es', 'estreñimiento'],
    ['meu filho está constipado', 'pt', 'constipação'],
    ['ابني يعاني من الإمساك', 'ar', 'الإمساك'],
    ['我的儿子便秘', 'zh', '便秘'],
    ['मेरा बेटा कब्ज से पीड़ित है', 'hi', 'कब्ज'],
    ['мой сын страдает запором', 'ru', 'запор'],
  ];
  const hasStandalone = (text, term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}])${escaped}($|[^\\p{L}])`, 'iu').test(text);
  };
  for (const [query, locale, canonical] of cases) {
    const result = expandQuery(query, locale);
    if (hasStandalone(query, canonical)) {
      assert.equal(result.expanded, false, `${locale} already has canonical term`);
    } else {
      assert.equal(result.expanded, true, `${locale} should expand`);
      assert.ok(result.query.includes(canonical), `${locale} expansion includes ${canonical}`);
      assert.deepEqual(result.extraTerms, [canonical]);
    }
  }
  // Inflected Russian "запором" is not the canonical standalone "запор" token:
  // expand so lexical retrieval can match the published canonical term.
  const ru = expandQuery('мой сын страдает запором', 'ru');
  assert.equal(ru.expanded, true);
  assert.ok(ru.extraTerms.includes('запор'));
});

test('expandQuery leaves unrelated and exact-identifier queries untouched', () => {
  for (const q of ['ENDEAVOR', 'NCT04906460', 'exon 44 deletion', 'ali taghizadeh', 'What is exon skipping?', 'weather tomorrow']) {
    assert.deepEqual(expandQuery(q, 'en'), { query: q, expanded: false, extraTerms: [] });
  }
  assert.deepEqual(expandQuery('', 'tr'), { query: '', expanded: false, extraTerms: [] });
  assert.deepEqual(expandQuery(null, 'tr'), { query: '', expanded: false, extraTerms: [] });
});
