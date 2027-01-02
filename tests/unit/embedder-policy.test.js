import test from 'node:test';
import assert from 'node:assert/strict';
import {
  E5_DIMENSIONS,
  E5Embedder,
  INDEXER_EMBEDDING_POLICY,
  createIndexerEmbedder,
} from '../../src/model/embedder.js';

function fakeFactories(capture) {
  const tokenizer = async (texts) => {
    const n = texts.length;
    const seq = 3;
    return {
      input_ids: { dims: [n, seq] },
      attention_mask: { data: Array.from({ length: n * seq }, () => 1) },
    };
  };
  const tokenizerFactory = async (modelId, options) => {
    capture.tokenizer = { modelId, options };
    return tokenizer;
  };
  const modelFactory = async (modelId, options) => {
    capture.model = { modelId, options };
    return async ({ input_ids }) => {
      const [n, seq] = input_ids.dims;
      const data = new Float32Array(n * seq * E5_DIMENSIONS);
      data.fill(1);
      return { last_hidden_state: { dims: [n, seq, E5_DIMENSIONS], data } };
    };
  };
  return { tokenizerFactory, modelFactory };
}

test('indexer embedder policy explicitly applies ONNX session options', async () => {
  const e = createIndexerEmbedder({ modelDir: 'unused-model-dir' });
  const policy = e.runtimePolicy();
  assert.equal(policy.intraOpNumThreads, 1);
  assert.equal(policy.interOpNumThreads, 1);
  assert.equal(policy.executionMode, 'sequential');
  assert.equal(policy.embeddingConcurrency, 1);
  assert.equal(policy.sessionOptionsApplied, true);
  assert.equal(INDEXER_EMBEDDING_POLICY.embeddingConcurrency, 1);

  const capture = {};
  const { tokenizerFactory, modelFactory } = fakeFactories(capture);
  const probed = new E5Embedder({
    modelDir: 'unused-model-dir',
    sessionOptions: {
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
      executionMode: 'sequential',
    },
    tokenizerFactory,
    modelFactory,
  });
  await probed.load();
  assert.deepEqual(capture.model.options.session_options, {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    executionMode: 'sequential',
  });
  assert.equal(capture.model.options.local_files_only, true);
  assert.equal(capture.tokenizer.options.local_files_only, true);
  const vecs = await probed.embedPassages(['alpha', 'beta'], { batchSize: 2 });
  assert.equal(vecs.length, 2);
  assert.equal(vecs[0].length, E5_DIMENSIONS);
  const norm = Math.hypot(...vecs[0]);
  assert.ok(Math.abs(norm - 1) < 1e-4);
  assert.equal(await probed.countTokens(['alpha', 'beta']), 6);
});

test('default E5Embedder does not inject indexer session policy (search runtime separation)', () => {
  const searchEmbedder = new E5Embedder({ modelDir: 'unused-model-dir' });
  assert.equal(searchEmbedder.runtimePolicy().sessionOptionsApplied, false);
  assert.equal(searchEmbedder.runtimePolicy().intraOpNumThreads, null);
});

test('embedding deadline stops before a native batch starts and reports deadline_exceeded', async () => {
  let modelCalls = 0;
  const tokenizerFactory = async () => async (texts) => ({
    input_ids: { dims: [texts.length, 2] },
    attention_mask: { data: Array.from({ length: texts.length * 2 }, () => 1) },
  });
  const modelFactory = async () => async () => {
    modelCalls++;
    return { last_hidden_state: { dims: [1, 2, E5_DIMENSIONS], data: new Float32Array(2 * E5_DIMENSIONS) } };
  };
  const e = new E5Embedder({ modelDir: 'unused-model-dir', tokenizerFactory, modelFactory });
  await e.load();
  await assert.rejects(
    () => e.embedPassages(['late'], { deadlineAt: Date.now() - 1 }),
    (err) => err.code === 'deadline_exceeded',
  );
  assert.equal(modelCalls, 0);
});
