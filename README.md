# DMDWarrior AI

Multilingual content assistant for DMDWarrior: finds the most relevant published DMDWarrior pages in 10 languages and returns short, source-derived result cards. It is **not** a conversational medical assistant and never generates free-text medical answers.

- **Specification:** [PROJECT-SPECIFICATION.md](PROJECT-SPECIFICATION.md) (7 phases, binding rules)
- **Current status:** [PROJECT-STATUS.md](PROJECT-STATUS.md)
- **Phase 1 report:** [docs/phases/PHASE-1-FEASIBILITY-REPORT.md](docs/phases/PHASE-1-FEASIBILITY-REPORT.md)

> Current stage: **Phase 1 — Technical Feasibility & Performance Tests (READY FOR REVIEW, Gate 1 pending)**.
> Phases 2–7 have not started. No public API server exists yet.

## Architecture (Phase 1 prototype)

```
DMDWarrior public sources (read-only, low-volume)
  -> src/indexer/sources/http.js        allowlisted HTTPS fetcher + raw cache
  -> src/indexer/normalize/html.js      metadata / main text extraction
  -> src/indexer/normalize/chunk.js     deterministic chunking
  -> local-data/sample-corpus.jsonl     100 docs (10 locales x 10 docs)
  -> scripts/index/build-sample-index.mjs
       E5 embeddings (Xenova/multilingual-e5-small, ONNX q8, local files only)
  -> local-data/index/snapshots/phase1-sample-v1/
       documents.json + chunks.json + vectors.f32 + manifest.json (SHA-256)
  -> src/search/engine.js               BM25 + E5 cosine + RRF + exact-ID guardrails
```

Key source files:

| Path | Purpose |
|---|---|
| `src/search/text.js` | Query validation (<=250 code points), folding, Unicode/ICU tokenization, Chinese bigrams |
| `src/search/identifiers.js` | NCT ids, multilingual exon numbers/ranges, prototype drug alias groups, doc exon tagging |
| `src/search/guardrails.js` | Prototype medical-advice notice detection (10 languages) |
| `src/search/bm25.js` | In-memory BM25 with posting lists |
| `src/search/engine.js` | Hybrid search, hard exact-identifier filters, locale preference + labeled English fallback, relevance gate, lexical fallback |
| `src/model/embedder.js` | Local-only E5 embedder (`query: ` / `passage: `, mean pooling, L2 normalize) |
| `src/indexer/snapshot.js` | Checksum-verified snapshot loading + ACTIVE.json resolution |
| `src/security/url.js` | HTTPS + host allowlist + public-result URL validation |
| `tests/retrieval/queries.jsonl` | 120 labeled queries (10 locales x 12 categories) |
| `tests/retrieval/holdout-queries.jsonl` | 20 held-out queries not used for threshold calibration |
| `docs/phases/artifacts/` | Machine-readable Phase 1 evidence (eval, benchmark, verify, inventory) |

## Requirements

- Node.js **>= 24** (developed and measured with Node v24.18.0 on Windows 11 x64; `node:test` is used, no test framework dependency)
- npm (lockfile committed)
- Free disk space: ~140 MB for the local model cache, a few hundred MB for `node_modules`, ~2 MB for the sample snapshot
- No paid API, no GPU, no database required for Phase 1

## Setup

```bash
npm ci
# One-time development download of the pinned ONNX model (~134 MB) into model-cache/
node scripts/model/download-model.mjs
```

Notes:
- The model is fetched once during development from `Xenova/multilingual-e5-small` at pinned revision `761b726dd34fb83930e26aab4e9ac3899aa1fa78` and stored under `model-cache/` (gitignored). Runtime loading is **offline only** (`env.allowRemoteModels = false`).
- On the current development machine Node needs `NODE_USE_SYSTEM_CA=1` when downloading from huggingface.co (local TLS interception with a certificate trusted by the Windows store). PowerShell: `$env:NODE_USE_SYSTEM_CA='1'; node scripts/model/download-model.mjs`. Runtime inference does not need network access.

## Commands

| Command | Supported | Description |
|---|---|---|
| `npm ci` | yes | Reproducible install from lockfile |
| `npm test` | yes | 58 deterministic unit/integration/security/retrieval-fixture tests (no network, no model needed) |
| `npm run lint` | yes | ESLint 10 flat config (`eslint.config.js`) |
| `npm run discover:sources` | yes | Read-only sitemap + WP REST discovery -> `local-data/discovery/` |
| `npm run fetch:sample` | yes | Low-volume fetch of the 100-doc sample corpus -> `local-data/sample-corpus.jsonl` |
| `npm run index:sample` | yes | Build versioned sample snapshot with local E5 embeddings (offline) |
| `npm run index:verify` | yes | Verify active snapshot checksums, URLs, vectors, duplicates |
| `npm run verify:model` | yes | Verify local model loading, dimension, normalization and sanity similarities |
| `npm run test:retrieval` | yes | Evaluate 120 labeled queries in hybrid/lexical/semantic modes; writes `docs/phases/artifacts/phase1-eval-summary.json` |
| `npm run test:retrieval:holdout` | yes | Evaluate the 20 held-out queries (hybrid) |
| `npm run benchmark` | yes | Cold/warm/concurrency/fallback benchmark -> `docs/phases/artifacts/phase1-benchmark.json` |
| `npm run start` | **not implemented** | Public HTTP API is Phase 3; no server exists in Phase 1 |

Useful direct scripts: `node scripts/benchmark/evaluate.mjs --semantic-min 0.85 --relative-gap 0.5` (threshold experiments), `node scripts/verify/smoke-search.mjs` (sample outputs).

## Phase 1 measured results (summary)

- Model: `Xenova/multilingual-e5-small`, ONNX `q8` (`model_quantized.onnx`, 118,308,185 bytes, SHA-256 `f80102d3…f98c193`), 384 dims, MIT-licensed upstream `intfloat/multilingual-e5-small`. Model cache total 140,463,462 bytes.
- Labeled evaluation (120 queries, 10 locales): hybrid **70/70** positive top-5 hits, **20/20** exact NCT/exon guardrail cases with **0** wrong exact matches, **10/10** irrelevant queries empty, **10/10** absent NCT empty, **10/10** medical-advice notices, **0** locale/URL/limit/duplicate invariant violations.
- Held-out mini set (20 queries): hybrid **10/10** positives, **10/10** irrelevant empty.
- Lexical-only fallback (no model): positive 69/70, exact 20/20, irrelevant empty 7/10 (degraded, as expected).
- Local benchmark (i7-11800H, 16 logical CPUs, 15.75 GB RAM, Node 24.18.0): cold ready ~1.2 s median (model load ~1.1 s), warm hybrid p50 ~4.1 ms / p95 ~6.5 ms, peak RSS ~450 MB (single process, model + sample index). Concurrency 1/5/10: no errors/timeouts; p95 grows 6.7 → 28.7 → 84 ms; throughput stays ~210–245 qps (single-process ONNX inference serializes CPU work).

Full numbers and limitations are in the [Phase 1 feasibility report](docs/phases/PHASE-1-FEASIBILITY-REPORT.md).

## Data, privacy and cost rules

- `local-data/`, `model-cache/`, `.env*` (except `.env.example`) are gitignored and must never be committed.
- Only public, published, allowlisted `https://dmdwarrior.com` pages are fetched, at low request rate, with response-size and timeout limits; HTML is treated as data (scripts are never executed).
- No query logging, no analytics, no third-party inference, no paid services. The E5 model runs locally on CPU.
- Titles, descriptions and URLs in results come only from the loaded index snapshot; the engine never generates links or medical answers.

## License notes

Project code is private. Third-party dependencies remain under their own licenses: `@huggingface/transformers` (Apache-2.0), `onnxruntime-node` (MIT), ESLint tooling (MIT), upstream E5 model weights (MIT). The `Xenova/multilingual-e5-small` repository card has no license field; it is a derivative of the MIT-licensed intfloat model. See the report for the full list.
