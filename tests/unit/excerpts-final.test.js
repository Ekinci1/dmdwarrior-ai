import test from 'node:test';
import assert from 'node:assert/strict';
import { selectAnswerPassage } from '../../src/search/excerpts.js';

function focus(tokens) {
  return { hasFocus: true, focusTokens: tokens, allTokens: tokens, phrases: [] };
}

test('safe excerpt removes repeated heading/prefix while preserving a verbatim complete sentence and 240 limit', () => {
  const chunk = 'Share via WhatsApp Category : DMD Treatment and Therapeutic Approaches Duvyzat (Givinostat) Duvyzat (Givinostat) is an oral, nonsteroidal medicine for Duchenne muscular dystrophy (DMD) that inhibits histone deacetylase (HDAC) enzymes and aims to slow disease progression without correcting the underlying genetic mutation.';
  const excerpt = selectAnswerPassage([chunk], focus(['duvyzat', 'givinostat']), {
    locale: 'en',
    intent: 'definition',
    definitionQuery: true,
    brandAliases: ['Duvyzat'],
    genericAliases: ['Givinostat'],
    fallbackTokens: ['duvyzat', 'givinostat'],
  });
  assert.ok(excerpt);
  assert.ok(excerpt.startsWith('Duvyzat (Givinostat) is an oral'));
  assert.ok([...excerpt].length <= 240);
  assert.ok(chunk.includes(excerpt));
  assert.ok(/[.!?]$/.test(excerpt));

  const articleChunk = 'Compartir por WhatsApp Categoría : Tratamiento de la DMD y enfoques terapéuticos Vamorolona La vamorolona es un corticosteroide modificado utilizado para tratar la distrofia muscular de Duchenne (DMD).';
  const articleExcerpt = selectAnswerPassage([articleChunk], focus(['vamorolona']), {
    locale: 'es',
    intent: 'definition',
    definitionQuery: true,
    brandAliases: ['AGAMREE'],
    genericAliases: ['Vamorolona'],
    fallbackTokens: ['vamorolona'],
  });
  assert.equal(articleExcerpt, 'La vamorolona es un corticosteroide modificado utilizado para tratar la distrofia muscular de Duchenne (DMD).');
  assert.ok(articleChunk.includes(articleExcerpt));
});

test('an overlong definition does not fall back to an unrelated trial sentence (safe null fallback)', () => {
  const overlong = `Duvyzat (Givinostat) es un medicamento oral no esteroideo para la distrofia muscular de Duchenne (DMD) que inhibe las enzimas histona desacetilasas y tiene como objetivo ralentizar la progresión de la enfermedad ${'con datos clínicos verificados '.repeat(6)}sin corregir la mutación genética subyacente.`;
  const chunk = `${overlong} Los participantes recibieron givinostat o placebo durante 72 semanas.`;
  const excerpt = selectAnswerPassage([chunk], focus(['duvyzat', 'givinostat']), {
    locale: 'es',
    intent: 'definition',
    definitionQuery: true,
    brandAliases: ['Duvyzat'],
    genericAliases: ['Givinostat'],
    fallbackTokens: ['duvyzat', 'givinostat'],
  });
  assert.equal(excerpt, null);
});

test('intent-aware gating selects mechanism and active-ingredient passages without unrelated trial snippets', () => {
  const chunk = '• Givinostat inhibe las histona desacetilasas, enzimas implicadas en la regulación de la expresión génica. Los participantes recibieron givinostat o placebo durante 72 semanas.';
  const mechanism = selectAnswerPassage([chunk], focus(['givinostat']), {
    locale: 'es',
    intent: 'mechanism',
    brandAliases: ['Duvyzat'],
    genericAliases: ['Givinostat'],
    fallbackTokens: ['givinostat'],
  });
  assert.equal(mechanism, 'Givinostat inhibe las histona desacetilasas, enzimas implicadas en la regulación de la expresión génica.');
  assert.ok(chunk.includes(mechanism));

  const definitionChunk = 'Duvyzat (Givinostat) es un medicamento oral no esteroideo para la distrofia muscular de Duchenne (DMD). Los participantes recibieron givinostat o placebo durante 72 semanas.';
  const active = selectAnswerPassage([definitionChunk], focus(['duvyzat', 'givinostat']), {
    locale: 'es',
    intent: 'active_ingredient',
    brandAliases: ['Duvyzat'],
    genericAliases: ['Givinostat'],
    fallbackTokens: ['duvyzat', 'givinostat'],
  });
  assert.equal(active, 'Duvyzat (Givinostat) es un medicamento oral no esteroideo para la distrofia muscular de Duchenne (DMD).');

  const onlyTrial = 'Los participantes recibieron givinostat o placebo durante 72 semanas.';
  const noRelation = selectAnswerPassage([onlyTrial], focus(['duvyzat', 'givinostat']), {
    locale: 'es',
    intent: 'active_ingredient',
    brandAliases: ['Duvyzat'],
    genericAliases: ['Givinostat'],
    fallbackTokens: ['duvyzat', 'givinostat'],
  });
  assert.equal(noRelation, null);
});
