/**
 * Local E5 embedder (intfloat/multilingual-e5-small, ONNX quantized via @huggingface/transformers).
 *
 * Runtime rules:
 *  - Remote model downloads are disabled; files are loaded from local model-cache only.
 *  - E5 expects "query: " prefixes for questions and "passage: " prefixes for documents.
 *  - Pooling: attention-mask-weighted mean over token embeddings, then L2 normalization.
 *  - One controlled inference instance per process; no per-request model loading.
 *  - Public search keeps the default runtime policy. Indexer background jobs use
 *    INDEXER_EMBEDDING_POLICY (explicit ONNX session options: 1 intra/inter thread,
 *    sequential execution, embedding concurrency 1) to avoid oversubscribing shared hosting CPUs.
 */
import path from 'node:path';
import { env, AutoTokenizer, AutoModel } from '@huggingface/transformers';

export const E5_MODEL_ID = 'Xenova/multilingual-e5-small';
export const E5_DIMENSIONS = 384;
export const E5_MAX_TOKENS = 512;

/**
 * CPU-protection policy for background indexer/snapshot work only.
 * These settings are passed explicitly to ONNX Runtime session_options; setting
 * environment variables alone is intentionally not relied upon.
 */
export const INDEXER_EMBEDDING_POLICY = Object.freeze({
  embeddingConcurrency: 1,
  intraOpNumThreads: 1,
  interOpNumThreads: 1,
  executionMode: 'sequential',
  batchSize: 8,
});

/**
 * Fail loudly instead of silently truncating an embedding input. The chunker
 * and pre-deployment token audit guarantee every indexed passage fits within
 * E5_MAX_TOKENS; this guard ensures future content cannot be silently cut.
 */
export function assertTokenLengthWithinLimit(sequenceLength, maxLength = E5_MAX_TOKENS) {
  const len = Number(sequenceLength);
  if (!Number.isFinite(len) || len < 1) {
    throw new Error(`Invalid tokenized sequence length: ${sequenceLength}`);
  }
  if (len > maxLength) {
    throw new Error(`Embedding input token length ${len} exceeds E5 limit ${maxLength}; refusing silent token truncation`);
  }
  return true;
}

export function embeddingDeadlineError() {
  const err = new Error('deadline_exceeded');
  err.code = 'deadline_exceeded';
  return err;
}

function checkEmbeddingDeadline(deadlineAt) {
  if (deadlineAt !== null && deadlineAt !== undefined && Date.now() >= deadlineAt) {
    throw embeddingDeadlineError();
  }
}

/** Configure transformers.js for offline, local-only model loading. */
export function configureLocalModelEnv(modelCacheDir) {
  const root = path.resolve(modelCacheDir);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.useFSCache = false;
  env.localModelPath = root.endsWith(path.sep) ? root : root + path.sep;
}

/** Cosine similarity for L2-normalized vectors equals dot product. */
export function dotProduct(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

export function l2Norm(a) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * a[i];
  return Math.sqrt(sum);
}

export class E5Embedder {
  /**
   * @param {object} [options]
   * @param {string} [options.modelDir] Directory that contains `Xenova/multilingual-e5-small`.
   * @param {string} [options.modelId]
   * @param {'q8'|'fp16'|'q4f16'|'fp32'} [options.dtype]
   * @param {number} [options.maxLength]
   * @param {number} [options.batchSize]
   * @param {object|null} [options.sessionOptions] Explicit ONNX Runtime session options
   * @param {number} [options.embeddingConcurrency] Must stay 1 (sequentially processed batches)
   * @param {Function} [options.tokenizerFactory] Optional loader injection for tests
   * @param {Function} [options.modelFactory] Optional loader injection for tests
   */
  constructor({
    modelDir = 'model-cache',
    modelId = E5_MODEL_ID,
    dtype = 'q8',
    maxLength = E5_MAX_TOKENS,
    batchSize = 8,
    sessionOptions = null,
    embeddingConcurrency = 1,
    tokenizerFactory = null,
    modelFactory = null,
  } = {}) {
    this.modelDir = modelDir;
    this.modelId = modelId;
    this.dtype = dtype;
    this.maxLength = maxLength;
    this.batchSize = batchSize;
    this.sessionOptions = sessionOptions && typeof sessionOptions === 'object'
      ? { ...sessionOptions }
      : null;
    this.embeddingConcurrency = Number.isFinite(Number(embeddingConcurrency)) && Number(embeddingConcurrency) >= 1
      ? Math.trunc(Number(embeddingConcurrency))
      : 1;
    this.tokenizerFactory = tokenizerFactory;
    this.modelFactory = modelFactory;
    this.tokenizer = null;
    this.model = null;
    this.loadMs = null;
    this.loadingPromise = null;
  }

  get isLoaded() {
    return this.model !== null && this.tokenizer !== null;
  }

  /** Load tokenizer + ONNX session once. Returns load time in ms. */
  async load() {
    if (this.isLoaded) return this.loadMs;
    if (this.loadingPromise) return this.loadingPromise;
    this.loadingPromise = (async () => {
      configureLocalModelEnv(this.modelDir);
      const started = performance.now();
      this.tokenizer = this.tokenizerFactory
        ? await this.tokenizerFactory(this.modelId, { local_files_only: true })
        : await AutoTokenizer.from_pretrained(this.modelId, { local_files_only: true });
      const modelOptions = { dtype: this.dtype, local_files_only: true };
      if (this.sessionOptions && Object.keys(this.sessionOptions).length > 0) {
        modelOptions.session_options = { ...this.sessionOptions };
      }
      this.model = this.modelFactory
        ? await this.modelFactory(this.modelId, modelOptions)
        : await AutoModel.from_pretrained(this.modelId, modelOptions);
      this.loadMs = performance.now() - started;
      return this.loadMs;
    })();
    try {
      return await this.loadingPromise;
    } finally {
      this.loadingPromise = null;
    }
  }

  /** Runtime policy actually passed to model loading (for audit/reports). */
  runtimePolicy() {
    return {
      intraOpNumThreads: this.sessionOptions?.intraOpNumThreads ?? null,
      interOpNumThreads: this.sessionOptions?.interOpNumThreads ?? null,
      executionMode: this.sessionOptions?.executionMode ?? null,
      embeddingConcurrency: this.embeddingConcurrency,
      batchSize: this.batchSize,
      sessionOptionsApplied: Boolean(this.sessionOptions && Object.keys(this.sessionOptions).length > 0),
    };
  }

  /** Count actual (non-padding) tokens for passages using the real tokenizer. */
  async countTokens(texts, { batchSize = this.batchSize } = {}) {
    if (!this.isLoaded) await this.load();
    if (!Array.isArray(texts) || texts.length === 0) return 0;
    let total = 0;
    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize);
      const inputs = await this.tokenizer(batch, { padding: true, truncation: false });
      const tokenDims = inputs.input_ids?.dims || [];
      const tokenizedLength = tokenDims.length >= 2 ? Number(tokenDims[1]) : 0;
      assertTokenLengthWithinLimit(tokenizedLength, this.maxLength);
      const mask = inputs.attention_mask?.data;
      if (!mask) throw new Error('Tokenizer did not return attention mask');
      for (let i = 0; i < mask.length; i++) if (Number(mask[i]) !== 0) total++;
    }
    return total;
  }

  /**
   * Embed raw texts (no prefix added). Returns L2-normalized Float32Array vectors.
   * @param {string[]} texts
   * @param {{batchSize?: number, deadlineAt?: number|null, onBatch?: Function}} [options]
   * @returns {Promise<Float32Array[]>}
   */
  async embedRaw(texts, { batchSize = this.batchSize, deadlineAt = null, onBatch = null } = {}) {
    if (!this.isLoaded) await this.load();
    if (!Array.isArray(texts) || texts.length === 0) return [];
    const out = [];
    const size = Math.max(1, Math.trunc(Number(batchSize) || this.batchSize));
    for (let start = 0; start < texts.length; start += size) {
      checkEmbeddingDeadline(deadlineAt);
      const batch = texts.slice(start, start + size);
      const { vectors, tokens } = await this.#embedBatch(batch, { deadlineAt });
      out.push(...vectors);
      if (typeof onBatch === 'function') {
        await onBatch({ start, count: batch.length, tokens, deadlineAt });
      }
      // Yield between batches so timers/abort signals can fire between native calls.
      await new Promise((resolve) => setImmediate(resolve));
    }
    return out;
  }

  /** Embed search queries with the E5 `query: ` prefix. */
  async embedQueries(queries, options) {
    return this.embedRaw(
      queries.map((q) => `query: ${q}`),
      options,
    );
  }

  /** Embed documents/chunks with the E5 `passage: ` prefix. */
  async embedPassages(passages, options) {
    return this.embedRaw(
      passages.map((p) => `passage: ${p}`),
      options,
    );
  }

  async #embedBatch(batch, { deadlineAt = null } = {}) {
    checkEmbeddingDeadline(deadlineAt);
    const inputs = await this.tokenizer(batch, {
      padding: true,
      truncation: false,
    });
    const tokenDims = inputs.input_ids?.dims || [];
    const tokenizedLength = tokenDims.length >= 2 ? Number(tokenDims[1]) : 0;
    assertTokenLengthWithinLimit(tokenizedLength, this.maxLength);
    const maskData = inputs.attention_mask.data;
    let tokens = 0;
    for (let i = 0; i < maskData.length; i++) if (Number(maskData[i]) !== 0) tokens++;
    checkEmbeddingDeadline(deadlineAt);
    const outputs = await this.model({
      input_ids: inputs.input_ids,
      attention_mask: inputs.attention_mask,
    });
    // Do not drop a completed batch at the deadline boundary: the caller
    // persists it to the durable cache, then checks the deadline before the
    // next expensive step.
    const hidden = outputs.last_hidden_state ?? outputs[0];
    const [batchCount, seqLen, dim] = hidden.dims;
    if (dim !== E5_DIMENSIONS) {
      throw new Error(`Unexpected embedding dimension ${dim}; expected ${E5_DIMENSIONS}`);
    }
    const hiddenData = hidden.data;

    const vectors = [];
    for (let b = 0; b < batchCount; b++) {
      const vec = new Float32Array(dim);
      let count = 0;
      const maskOffset = b * seqLen;
      for (let t = 0; t < seqLen; t++) {
        if (Number(maskData[maskOffset + t]) === 0) continue;
        count++;
        const srcOffset = (b * seqLen + t) * dim;
        for (let d = 0; d < dim; d++) vec[d] += hiddenData[srcOffset + d];
      }
      if (count === 0) throw new Error('Tokenizer produced an all-zero attention mask');
      let normSq = 0;
      for (let d = 0; d < dim; d++) {
        vec[d] /= count;
        normSq += vec[d] * vec[d];
      }
      const norm = Math.sqrt(normSq) || 1;
      for (let d = 0; d < dim; d++) vec[d] /= norm;
      vectors.push(vec);
    }
    return { vectors, tokens };
  }
}

/** Create the CPU-protected embedder used by background indexer/snapshot jobs. */
export function createIndexerEmbedder({
  modelDir = 'model-cache',
  dtype = 'q8',
  batchSize = INDEXER_EMBEDDING_POLICY.batchSize,
  sessionOptions = null,
} = {}) {
  const mergedSession = {
    intraOpNumThreads: INDEXER_EMBEDDING_POLICY.intraOpNumThreads,
    interOpNumThreads: INDEXER_EMBEDDING_POLICY.interOpNumThreads,
    executionMode: INDEXER_EMBEDDING_POLICY.executionMode,
    ...(sessionOptions || {}),
  };
  return new E5Embedder({
    modelDir,
    dtype,
    batchSize,
    embeddingConcurrency: INDEXER_EMBEDDING_POLICY.embeddingConcurrency,
    sessionOptions: mergedSession,
  });
}
