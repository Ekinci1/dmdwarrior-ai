/**
 * Local E5 embedder (intfloat/multilingual-e5-small, ONNX quantized via @huggingface/transformers).
 *
 * Runtime rules:
 *  - Remote model downloads are disabled; files are loaded from local model-cache only.
 *  - E5 expects "query: " prefixes for questions and "passage: " prefixes for documents.
 *  - Pooling: attention-mask-weighted mean over token embeddings, then L2 normalization.
 *  - One controlled inference instance per process; no per-request model loading.
 */
import path from 'node:path';
import { env, AutoTokenizer, AutoModel } from '@huggingface/transformers';

export const E5_MODEL_ID = 'Xenova/multilingual-e5-small';
export const E5_DIMENSIONS = 384;
export const E5_MAX_TOKENS = 512;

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
   */
  constructor({
    modelDir = 'model-cache',
    modelId = E5_MODEL_ID,
    dtype = 'q8',
    maxLength = E5_MAX_TOKENS,
    batchSize = 8,
  } = {}) {
    this.modelDir = modelDir;
    this.modelId = modelId;
    this.dtype = dtype;
    this.maxLength = maxLength;
    this.batchSize = batchSize;
    this.tokenizer = null;
    this.model = null;
    this.loadMs = null;
  }

  get isLoaded() {
    return this.model !== null && this.tokenizer !== null;
  }

  /** Load tokenizer + ONNX session once. Returns load time in ms. */
  async load() {
    if (this.isLoaded) return this.loadMs;
    configureLocalModelEnv(this.modelDir);
    const started = performance.now();
    this.tokenizer = await AutoTokenizer.from_pretrained(this.modelId, {
      local_files_only: true,
    });
    this.model = await AutoModel.from_pretrained(this.modelId, {
      dtype: this.dtype,
      local_files_only: true,
    });
    this.loadMs = performance.now() - started;
    return this.loadMs;
  }

  /**
   * Embed raw texts (no prefix added). Returns L2-normalized Float32Array vectors.
   * @param {string[]} texts
   * @param {{batchSize?: number}} [options]
   * @returns {Promise<Float32Array[]>}
   */
  async embedRaw(texts, { batchSize = this.batchSize } = {}) {
    if (!this.isLoaded) await this.load();
    if (!Array.isArray(texts) || texts.length === 0) return [];
    const out = [];
    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize);
      out.push(...(await this.#embedBatch(batch)));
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

  async #embedBatch(batch) {
    const inputs = await this.tokenizer(batch, {
      padding: true,
      truncation: false,
    });
    const tokenDims = inputs.input_ids?.dims || [];
    const tokenizedLength = tokenDims.length >= 2 ? Number(tokenDims[1]) : 0;
    assertTokenLengthWithinLimit(tokenizedLength, this.maxLength);
    const outputs = await this.model({
      input_ids: inputs.input_ids,
      attention_mask: inputs.attention_mask,
    });
    const hidden = outputs.last_hidden_state ?? outputs[0];
    const [batchCount, seqLen, dim] = hidden.dims;
    if (dim !== E5_DIMENSIONS) {
      throw new Error(`Unexpected embedding dimension ${dim}; expected ${E5_DIMENSIONS}`);
    }
    const hiddenData = hidden.data;
    const maskData = inputs.attention_mask.data;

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
    return vectors;
  }
}
