import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeQueryConcepts, createConceptMatcher } from '../../src/search/concepts.js';
import { lightStem, tokensRelated } from '../../src/search/query-focus.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('frozen concept dev/holdout query sets keep their counts, locales and hashes', async () => {
  const freeze = JSON.parse(await readFile(path.join(ROOT, 'docs/phases/artifacts/phase9-concept-freeze.json'), 'utf8'));
  for (const key of ['dev', 'holdout']) {
    const info = freeze.files[key];
    const buffer = await readFile(path.join(ROOT, info.path));
    assert.equal(createHash('sha256').update(buffer).digest('hex'), info.sha256, key);
    const lines = buffer.toString('utf8').trim().split(/\r?\n/).filter(Boolean);
    assert.equal(lines.length, info.rows, key);
    const byLocale = {};
    for (const line of lines) {
      const row = JSON.parse(line);
      byLocale[row.locale] = (byLocale[row.locale] || 0) + 1;
    }
    assert.deepEqual(byLocale, info.byLocale, key);
  }
});

test('concept detection handles canonical phrasing in all 10 locales', () => {
  const cases = [
    ['en', 'learning difficulties'],
    ['tr', 'öğrenme güçlüğü'],
    ['zh', '学习困难'],
    ['hi', 'सीखने में कठिनाई'],
    ['es', 'dificultades de aprendizaje'],
    ['fr', "difficultés d'apprentissage"],
    ['de', 'Lernschwierigkeiten'],
    ['pt', 'dificuldades de aprendizagem'],
    ['ru', 'трудности обучения'],
    ['ar', 'صعوبات التعلم'],
  ];
  for (const [locale, query] of cases) {
    const info = analyzeQueryConcepts(query, locale);
    assert.deepEqual(info.families, ['learning_difficulty'], `${locale}: ${query}`);
  }
});

test('Turkish and Latin evidence morphology relates inflected forms without changing the index tokenizer', () => {
  assert.equal(tokensRelated('güçlük', 'güçlüğü', 'tr'), true);
  assert.equal(tokensRelated('güçlük', 'güçlükleri', 'tr'), true);
  assert.equal(tokensRelated('sorun', 'sorunu', 'tr'), true);
  assert.equal(lightStem('güçlüğü', 'tr'), lightStem('güçlük', 'tr'));
  assert.equal(tokensRelated('difficulty', 'difficulties', 'en'), true);
  assert.equal(tokensRelated('disability', 'disabilities', 'en'), true);
});

test('shared generic heads stay contextual: learning difficulty is not swallowing difficulty', () => {
  const learning = analyzeQueryConcepts("DMD'de öğrenme güçlüğü", 'tr');
  assert.deepEqual(learning.families, ['learning_difficulty']);
  const swallowing = analyzeQueryConcepts("DMD'de yutma güçlüğü", 'tr');
  assert.deepEqual(swallowing.families, ['swallowing_difficulty']);

  const matcher = createConceptMatcher(learning, 'tr');
  assert.ok(matcher.scoreText('Duchenne Kas Distrofisinde Öğrenme Güçlükleri').families.learning_difficulty);
  assert.equal(matcher.scoreText('Duchenne Musküler Distrofisinde Yutma Güçlüğü').families.learning_difficulty, undefined);
});

test('negation marks the negated concept and keeps only the positive contrast concept', () => {
  const cases = [
    ['tr', 'öğrenme güçlüğü değil yutma güçlüğü', 'swallowing_difficulty', 'learning_difficulty'],
    ['en', 'not a swallowing difficulty but a learning disability', 'learning_difficulty', 'swallowing_difficulty'],
    ['es', 'no es dificultad para tragar sino dificultad de aprendizaje', 'learning_difficulty', 'swallowing_difficulty'],
    ['fr', "pas une difficulté à avaler mais une difficulté d’apprentissage", 'learning_difficulty', 'swallowing_difficulty'],
    ['zh', '不是学习困难而是吞咽困难', 'swallowing_difficulty', 'learning_difficulty'],
  ];
  for (const [locale, query, positive, negated] of cases) {
    const info = analyzeQueryConcepts(query, locale);
    assert.deepEqual(info.families, [positive], `${locale}: ${query}`);
    assert.ok(info.positiveConceptIds.includes(positive), `${locale}: positive`);
    assert.ok(info.negatedConceptIds.includes(negated), `${locale}: negated`);
    assert.equal(info.positiveConceptIds.includes(negated), false, `${locale}: no negated positive`);
  }
});

test('multi-concept and comparison queries preserve every concept family or child concept', () => {
  const tr = analyzeQueryConcepts('DMD hastalarında öğrenme ve konuşma güçlükleri', 'tr');
  assert.deepEqual(new Set(tr.families), new Set(['learning_difficulty', 'speech_difficulty']));

  const en = analyzeQueryConcepts('swallowing and breathing problems', 'en');
  assert.deepEqual(new Set(en.families), new Set(['swallowing_difficulty', 'breathing_difficulty']));

  const comparison = analyzeQueryConcepts('difference between dyslexia and dyscalculia', 'en');
  assert.deepEqual(comparison.families, ['learning_difficulty']);
  assert.ok(comparison.positiveConceptIds.includes('dyslexia'));
  assert.ok(comparison.positiveConceptIds.includes('dyscalculia'));
});

test('typos and missing Turkish characters still resolve while domain phrases do not fuzzy-match other concepts', () => {
  assert.deepEqual(analyzeQueryConcepts('ogrenme guclugu', 'tr').families, ['learning_difficulty']);
  assert.deepEqual(analyzeQueryConcepts('lernig difficulties', 'en').families, ['learning_difficulty']);

  assert.equal(analyzeQueryConcepts('¿Se puede circuncidar a un niño con distrofia muscular de Duchenne?', 'es').hasConcepts, false);
  assert.deepEqual(analyzeQueryConcepts('disfagia', 'es').families, ['swallowing_difficulty']);
  assert.deepEqual(analyzeQueryConcepts('disgrafia', 'es').families, ['learning_difficulty']);
  assert.equal(analyzeQueryConcepts('进行性肌营养不良', 'zh').hasConcepts, false);
  assert.equal(analyzeQueryConcepts("DMD'de anestezi riski", 'tr').hasConcepts, false);
  assert.equal(analyzeQueryConcepts('من فاز بمباراة كرة القدم أمس؟', 'ar').hasConcepts, false);
});

test('concept evidence scores title/description evidence per family without replacing retrieval', () => {
  const info = analyzeQueryConcepts('öğrenme güçlüğü', 'tr');
  const matcher = createConceptMatcher(info, 'tr');
  const title = matcher.scoreText('Duchenne Kas Distrofisinde Öğrenme Güçlükleri', { title: true });
  assert.ok(title.families.learning_difficulty.score >= 0.75);
  assert.equal(title.anyHit, true);
  assert.equal(matcher.scoreText('Duchenne Musküler Distrofisinde Beslenme Tüpleri').anyHit, false);
});
