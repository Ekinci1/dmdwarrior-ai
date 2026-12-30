# DMDWarrior AI

Multilingual content assistant for DMDWarrior: finds the most relevant published DMDWarrior pages in 10 languages and returns short, source-derived result cards. It is **not** a conversational medical assistant and never generates free-text medical answers.

- **Specification:** [PROJECT-SPECIFICATION.md](PROJECT-SPECIFICATION.md) (7 phases, binding rules)
- **Current status:** [PROJECT-STATUS.md](PROJECT-STATUS.md)
- **Phase 1 report:** [docs/phases/PHASE-1-FEASIBILITY-REPORT.md](docs/phases/PHASE-1-FEASIBILITY-REPORT.md)
- **Phase 2 report:** [docs/phases/PHASE-2-INDEXING-REPORT.md](docs/phases/PHASE-2-INDEXING-REPORT.md)
- **Phase 3 report:** [docs/phases/PHASE-3-SEARCH-REPORT.md](docs/phases/PHASE-3-SEARCH-REPORT.md)
- **Phase 4 report:** [docs/phases/PHASE-4-INTEGRATION-REPORT.md](docs/phases/PHASE-4-INTEGRATION-REPORT.md)
- **Phase 5 report:** [docs/phases/PHASE-5-UI-REPORT.md](docs/phases/PHASE-5-UI-REPORT.md)

> Current stage: **Phase 5 — User Interface & WordPress Integration (COMPLETED, Gate 5 approved & deployed)**.
> Phases 1–5 are approved. `https://ai.dmdwarrior.com` is live: `/` serves the 10-locale search UI, `/embed/loader.js` + `/embed/widget.js` the lazy WordPress embed, `/preview/wordpress` the mock WordPress staging preview, and `/api/search` + `/health` run on `phase4-full-v1` (9,030 docs / 40,736 chunks). Phase 5 commit `4668e16`. Phase 6 has not started (awaiting kickoff); live WordPress embedding still needs Phase 6 CORS allowlist (`https://dmdwarrior.com`).

## Architecture

**Full content pipeline (active local snapshot `phase4-full-v1`):**

```
DMDWarrior public sitemaps (read-only, allowlisted, low rate)
  -> src/indexer/sources/sitemaps.js     sitemap reader (WP post/page, CT, 10-lang dictionary, tool)
  -> src/indexer/sources/inventory.js    URL -> {type, locale, source_id, translation_group_id, document_id}
       local-data/inventory/             inventory.json / entries.jsonl / inventory-summary.json
  -> scripts/index/run-job.mjs           full | incremental | dry-run | limit | resume | lock
       fetch: src/indexer/sources/fetch-page.js   retry/backoff + ok|removed|redirected|blocked|transient
       record: src/indexer/page-processor.js      metadata/chunks/NCT/canonical/content_hash
       app adapters: src/indexer/sources/adapters/  CT / Dictionary / Exon Tool data contracts
       store: src/indexer/records.js              local-data/content/records/{type}/{locale}/*.json (atomic)
       job: src/indexer/job.js                    checkpoint/resume + safe removal verification
  -> scripts/index/enrich-apps.mjs       enrich existing app records from cached public HTML (no live fetch)
  -> scripts/index/build-index.mjs       E5 q8 local embeddings -> versioned snapshot (atomic swap)
       local-data/index/snapshots/phase4-full-v1/
         9,030 docs · 40,736 chunks · documents.json + chunks.json + vectors.f32 + lexical.json/binary + manifest.json
  -> scripts/index/coverage.mjs          coverage + app-contract quality checks (12/12)
  -> scripts/index/rollback.mjs          verified rollback to a previous snapshot
```

**Phase 1 prototype (retained for comparison/rollback):** `phase1-sample-v1` — 100 docs / 468 chunks, built from `local-data/sample-corpus.jsonl` with `scripts/index/build-sample-index.mjs`.

**Search runtime + API (active local snapshot `phase4-full-v1`: 9,030 docs · 40,736 chunks):**

```
src/indexer/snapshot.js     loadRuntimeSnapshot: verify all checksums, keep docs+vectors+lexical only
src/search/lexical-index.js compact precomputed BM25 (lexical.json + lexical.bin, per-locale typed arrays)
src/search/intents.js       definition / exon-tool intent cues for type-aware ranking (Phase 4)
src/search/engine.js        weighted fusion (semantic cosine + 0.003*normalized lexical + NCT/drug trial boost
                            + small dictionary/tool intent boosts), exact NCT/exon/drug-alias hard guardrails,
                            locale fallback, calibrated per-locale semanticMin, lexical-only fallback gate,
                            Phase 4 trial/termName/relatedLinks output from snapshot metadata
src/model/embedder.js       local-only E5 q8 (offline; ~884 ms load)
src/server/app.js           POST /api/search, GET /health, validation, rate limit, no-store, sanitized output
src/server/index.js         Hostinger entry point: calls startServer() unconditionally
src/server/runtime.js       buildRuntime / startServer (binds port first, initializes runtime after), lexical fallback
```

**Owner decision (Phase 3):** WordPress `page` records (Home/Contact/Privacy/etc.) are excluded from the AI index (`wp_page_excluded_by_owner`). **Phase 4 decision (Gate 4 approved):** 120 dictionary `categories/*` hub URLs without `DefinedTerm` data are excluded as `dictionary_category_page`. Active inventory: 9,030 content pages (4,180 articles · 520 clinical trials · 3,940 dictionary terms · 390 tool pages).

**Phase 5 UI + WordPress embed (live, approved):**

```
public/ui/        index.html, app.css, page.js, ui-app.js, ui-core.js + locales/*.json (10)
public/embed/     loader.js (lazy classic script), widget.js (module mount), preview-wordpress.html
src/server/app.js serves / (UI), /ui/*, /embed/*, /robots.txt, /preview/wordpress + existing API
                  X-Robots-Tag: noindex, nofollow, noarchive on every response
```

- Standalone page: `GET /?locale=tr` (or `ar` for RTL). All visible strings come from locale JSON (42 keys x 10).
- WordPress snippet (staging prototype; requires Phase 6 CORS before real cross-origin embedding):
  `<div data-dmdwarrior-ai data-locale="tr" data-lazy="interaction" data-theme="auto"></div><script src="https://ai.dmdwarrior.com/embed/loader.js" defer></script>`
- Guide: [docs/deployment/WORDPRESS-EMBED.md](docs/deployment/WORDPRESS-EMBED.md). Local mock WordPress preview: `/preview/wordpress` (`?locale=tr`, `?locale=ar`). No live WordPress/theme/plugin change.

**API (local):** `npm run start` → `POST /api/search` with `{query, locale?, limit?}` (limit 1–5, query ≤250 code points, JSON ≤8 KB); `GET /health`. Env: `PORT` (3000), `HOST` (127.0.0.1; use `0.0.0.0` behind a host proxy), `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED`, `SEARCH_MODE`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, `MAX_BODY_BYTES`, `TRUST_PROXY`. No query logging, `Cache-Control: no-store`, model failure → honest `mode:"lexical"` + `modelFallback:true`.

Key source files:

| Path | Purpose |
|---|---|
| `src/search/text.js` | Query validation (<=250 code points), folding, Unicode/ICU tokenization, Chinese bigrams |
| `src/search/identifiers.js` | NCT ids, multilingual exon numbers/ranges, prototype drug alias groups, doc exon tagging |
| `src/search/guardrails.js` | Prototype medical-advice notice detection (10 languages) |
| `src/search/bm25.js` | In-memory BM25 with posting lists |
| `src/search/engine.js` | Hybrid search, hard exact-identifier filters, locale preference + labeled English fallback, relevance gate, lexical fallback, Phase 4 app metadata output |
| `src/search/intents.js` | Definition / exon-tool query intent cues used for small type-aware ranking boosts |
| `src/indexer/sources/adapters/` | Read-only data contracts for Clinical Trials, Dictionary and Exon Tool pages (pure, failure-isolated) |
| `public/ui/` | Standalone search UI: shared widget component, pure helpers, scoped CSS, 10 locale JSON files |
| `public/embed/` | Lazy WordPress loader, widget entry module, mock WordPress staging preview page |
| `src/model/embedder.js` | Local-only E5 embedder (`query: ` / `passage: `, mean pooling, L2 normalize) |
| `src/indexer/snapshot.js` | Checksum-verified snapshot loading + ACTIVE.json resolution |
| `src/security/url.js` | HTTPS + host allowlist + public-result URL validation |
| `tests/retrieval/queries.jsonl` | 180 labeled queries (10 locales x 18 categories, including all 3 app sources) |
| `tests/retrieval/holdout-queries.jsonl` | 40 held-out queries not used for threshold calibration |
| `tests/fixtures/apps/` | Real public page fixture snippets for the 3 app adapters |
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
| `npm test` | yes | 154 deterministic unit/integration/security/retrieval-fixture/UI tests (no network, no model needed) |
| `npm run lint` | yes | ESLint 10 flat config (`eslint.config.js`) |
| `npm run discover:sources` | yes | Read-only sitemap + WP REST discovery -> `local-data/discovery/` |
| `npm run fetch:sample` | yes | Low-volume fetch of the 100-doc sample corpus -> `local-data/sample-corpus.jsonl` |
| `npm run index:sample` | yes | Dispatcher: builds the Phase 1 100-doc sample snapshot when `local-data/sample-corpus.jsonl` exists locally; on a fresh clone/deployment (no local-data) runs the safe build check instead. Explicit dev builder: `npm run index:sample:dev` |
| `npm run inventory` | yes | Build full content inventory from fresh public sitemaps -> `local-data/inventory/` |
| `npm run index:job -- --mode incremental --dry-run` | yes | Plan a full/incremental indexing job without fetching pages or writing records |
| `npm run index:job -- --mode incremental` | yes | Execute an incremental content job (fetch changed/new pages, verify removals, checkpoint/resume, lock) |
| `npm run enrich:apps` | yes | Enrich CT / Dictionary / Tool records with Phase 4 app-adapter metadata from cached public HTML (no live fetch; `--dry-run` supported) |
| `npm run index:build -- --version phase4-full-v1 --reuse-from phase3-full-v1` | yes | Build a versioned full-site snapshot from `local-data/content/records` (local E5 embeddings; reuse vectors from previous snapshot) |
| `npm run index:coverage` | yes | Coverage + data-quality + app-contract report vs inventory and active snapshot (`phase4-coverage.json`) |
| `npm run index:rollback -- --list` / `-- --to <snapshot>` | yes | List snapshots or activate a verified previous snapshot |
| `npm run cron:dry-run` | yes | Dry-run plan suitable for a future cron job (no cron installed) |
| `npm run index:verify` | yes | Verify active snapshot checksums, URLs, vectors, duplicates |
| `npm run verify:model` | yes | Verify local model loading, dimension, normalization and sanity similarities |
| `npm run verify:apps` | yes | Phase 4 app smoke: 40 real queries across CT/Dictionary/Tool in 10 locales via local API -> `docs/phases/artifacts/phase4-app-smoke.json` |
| `npm run verify:ui` | yes | Phase 5 browser audit (Chrome/Edge headless via DevTools Protocol): 10 locales, 320/768/1280 overflow, keyboard, states, lazy widget, RTL -> `phase5-ui-browser-audit.json` + screenshots (needs local snapshot/model and Chrome/Edge) |
| `npm run benchmark:ui` | yes | Phase 5 UI asset/lazy-loading byte comparison -> `phase5-ui-benchmark.json` |
| `npm run test:retrieval` | yes | Evaluate 180 labeled queries in hybrid/lexical/semantic modes; writes `docs/phases/artifacts/phase4-eval-summary.json` |
| `npm run test:retrieval:holdout` | yes | Evaluate the 40 held-out queries (hybrid) |
| `npm run benchmark` | yes | Cold/warm/concurrency/fallback benchmark -> `docs/phases/artifacts/phase1-benchmark.json` |
| `npm run build` | yes | Safe deployment build check (Node/deps/sources only; never builds an index, needs no local-data/model-cache) |
| `npm run deploy:package` | yes | Package active snapshot + local E5 model into git-ignored `runtime-package/` for server upload (`--out <dir>`) |
| `npm run start` | yes | Start the local API server (default 127.0.0.1:3000) with active snapshot + local E5 model; lexical fallback if model unavailable |

Useful direct scripts: `node scripts/benchmark/evaluate.mjs --semantic-min 0.85 --relative-gap 0.5` (threshold experiments), `node scripts/verify/smoke-search.mjs` (sample outputs).

## Phase 1 measured results (summary)

- Model: `Xenova/multilingual-e5-small`, ONNX `q8` (`model_quantized.onnx`, 118,308,185 bytes, SHA-256 `f80102d3…f98c193`), 384 dims, MIT-licensed upstream `intfloat/multilingual-e5-small`. Model cache total 140,463,462 bytes.
- Labeled evaluation (120 queries, 10 locales, 100-doc sample snapshot): hybrid **70/70** positive top-5 hits, **20/20** exact NCT/exon guardrail cases with **0** wrong exact matches, **10/10** irrelevant queries empty, **10/10** absent NCT empty, **10/10** medical-advice notices, **0** locale/URL/limit/duplicate invariant violations. Held-out 20 queries: **10/10** positives, **10/10** irrelevant empty.
- Lexical-only fallback (no model): positive 69/70, exact 20/20, irrelevant empty 7/10 (degraded, as expected).
- Local benchmark (i7-11800H, 16 logical CPUs, 15.75 GB RAM, Node 24.18.0): cold ready ~1.2 s median (model load ~1.1 s), warm hybrid p50 ~4.1 ms / p95 ~6.5 ms, peak RSS ~450 MB (single process, model + sample index). Concurrency 1/5/10: no errors/timeouts; p95 grows 6.7 → 28.7 → 84 ms; throughput stays ~210–245 qps (single-process ONNX inference serializes CPU work).

Full numbers and limitations are in the [Phase 1 feasibility report](docs/phases/PHASE-1-FEASIBILITY-REPORT.md).

## Phase 2 measured results (summary)

- **Inventory:** 9,230 published content URLs across 10 locales — 4,180 articles, 80 WordPress pages, 520 clinical trials, 4,060 dictionary terms, 390 tool pages; 923 complete translation groups (10/10 locales); 390 hub + 70 archive URLs excluded by rule.
- **Full fetch:** 9,230 / 9,230 records fetched (`published`), 0 failures, 0 unavailable, 0 missing; 41,731 chunks (avg 4.52/doc). 0 empty titles/descriptions/chunks, 0 canonical mismatches, 0 duplicate URLs. Coverage checks **8/8 PASS**.
- **Snapshot:** active `phase2-full-v1` — 9,230 docs / 41,731 chunks; `documents.json` 9.2 MB, `chunks.json` 44.1 MB, `vectors.f32` 64.1 MB (117.43 MB total payload); embedding 22 min 31 s (~30.9 chunks/s); `index:verify` **21/21 PASS**; previous `phase1-sample-v1` retained for rollback.
- **Incremental/idempotency:** live incremental run after the full fetch: 0 actions, 9,230 pages skipped (`lastmod_unchanged`), 0 network fetches, 12.75 s. Full/incremental/dry-run/limit/resume/removal-safety/rollback covered by tests (94/94 pass).
- **Known production risk:** full snapshot runtime memory — lexical engine alone uses ~630 MB RSS (BM25 build ~8.7 s); with the E5 model expect ~1.0–1.1 GB RSS. Must be optimized / verified against Hostinger limits in Phase 3/6.

Full numbers, evidence and limitations are in the [Phase 2 indexing report](docs/phases/PHASE-2-INDEXING-REPORT.md).

## Phase 3 measured results (summary)

- **Active snapshot `phase3-full-v1`:** 9,150 docs / 41,336 chunks (WP pages excluded per owner decision); rebuilt with vector reuse from Phase 2: 41,336/41,336 vectors reused, 0 embeddings, **7.9 s** total build; compact BM25 `lexical.bin` 17.2 MB + `lexical.json` 2.5 MB (2.70M postings, 175.6k terms). `index:verify` **23/23 PASS**; coverage **8/8 PASS** (9,150/9,150).
- **Memory/startup optimization:** runtime snapshot load 222 ms; compact lexical engine init **13 ms** (was 8,689 ms legacy BM25); model + engine RSS **~510 MB** (was projected ~1.0–1.1 GB); peak RSS ~584–591 MB; API cold ready **~1.3 s**.
- **Retrieval (180 labeled queries, 10 locales, open-world exact scoring):** hybrid **100/100** positives (100% in every locale), **50/50** exact guardrail (0 wrong exact), **10/10** irrelevant empty, **10/10** absent NCT empty, **10/10** medical-advice notice, 0 invariant violations; latency p50 9.2 ms / p95 14.0 ms. Semantic 100/100 + 48/50 exact (0 wrong). Lexical-only fallback 81/100 + 6/10 irrelevant empty (degraded, documented). **Held-out 40 queries:** hybrid 20/20 positives + 20/20 irrelevant empty (semantic same; lexical 19/20 + 19/20).
- **API smoke (real snapshot + model):** `/health` OK; warm p50 8.7 ms / p95 16.1 ms; medical-advice notice, no_results and 400 validation behaviors verified; no query echoed/logged.

Full numbers, contract and limitations: [Phase 3 search report](docs/phases/PHASE-3-SEARCH-REPORT.md).

## Phase 4 measured results (summary)

- **Active local snapshot `phase4-full-v1`:** 9,030 docs / 40,736 chunks (52 CT · 394 dictionary · 39 tool per locale, plus 418 articles); 40,736/40,736 vectors reused from `phase3-full-v1`, 0 embeddings, **9.0 s** build; lexical 2.67M postings / 175,616 terms. `index:verify` **23/23 PASS**; coverage **12/12 PASS** (including 4 app-contract checks).
- **App data contracts:** Clinical Trials 520/520 (510 with published NCT; DT-DEC01 pages have no NCT in source, kept empty), Dictionary 3,940/3,940 (term + definition), Tool 390/390 (380 with related links, 980/980 links verified in inventory). 0 contract failures; 120 dictionary category hubs excluded (`dictionary_category_page`, pending Gate 4 confirmation). CT `updatedAt` is read from the published `lastUpdated` date; no eligibility or status is inferred.
- **Ranking/API:** small type-aware boosts for definition queries (dictionary +0.01) and exon deletion/duplication queries (tool +0.015), keeping all exact-identifier guardrails and semantic gate unchanged. `/api/search` adds sanitized `trial`, `termName`, `relatedLinks` (max 3, verified `https://dmdwarrior.com` links); internals never exposed.
- **Tests:** **128/128 PASS**, lint 0, `npm audit` 0. New adapter fixtures (real public snippets + mock contracts) and app-integration tests (ranking, fallback, metadata isolation, sanitization).
- **Retrieval:** 180 main queries hybrid **100/100** positives, **50/50** exact (0 wrong), **10/10** irrelevant empty, **10/10** absent NCT, **10/10** medical-advice notice; held-out 40: **20/20 + 20/20**. No regression vs Phase 3.
- **App smoke (`npm run verify:apps`):** **40/40 PASS** (CT 20, Dictionary 10, Tool 10) over 10 locales; p50 10.9 ms / p95 48.6 ms.
- **Deployment:** commit `df7ff27` pushed; runtime `phase4-full-v1` uploaded with SHA-256 verification; Hostinger deploy `01a2c6db-6bc8-7574-93d8-be572dda5d59` successful. Live `GET /health` 200 (`phase4-full-v1`, 9030 docs, 40736 chunks, hybrid, modelReady:true); live smoke **11/11 PASS** (`phase4-live-smoke.json`); live RSS ~480 MB.

Full details: [Phase 4 integration report](docs/phases/PHASE-4-INTEGRATION-REPORT.md).

## Phase 5 measured results (summary)

- **UI:** Vanilla HTML/CSS/ES modules, no new dependency; brand red `#a30000`; light/dark theme + `data-theme` override; Arabic RTL via logical CSS; skip link, focus management, aria-live/alert, 44–48 px targets, reduced-motion/contrast support.
- **Locales:** 10 files x 42 keys, identical key sets + placeholders, no empty visible strings; Arabic `dir: "rtl"`; loader launcher labels match locale files; language selector on standalone page.
- **Result cards:** title link, short description, localized type badge, optional update date, NCT chips, trial sponsor/status, dictionary term name, verified related links (max 3), language-fallback note; medical notice always visible + advice notice (`role="alert"`).
- **Tests:** **154/154 PASS** (26 new UI tests), lint 0, `npm run build` OK. Browser audit (`npm run verify:ui`): **112/112 PASS** — 10 locales complete, 320/768/1280 no horizontal overflow, keyboard Tab/Enter, results/empty/error/advice states, WordPress preview lazy-loading + RTL widget + canonical/hreflang preserved.
- **Lazy loading / performance:** standalone initial 52,957 B raw (14,043 B gzip); embed before click **9,017 B raw (3,091 B gzip) = only `loader.js`**; after open 60,833 B raw (16,510 B gzip). Lazy initial is 85.2% smaller than full widget raw; local browser preview load ~49 ms, standalone FCP ~64 ms (local Chrome, cache cleared).
- **SEO:** `/robots.txt` `Disallow: /`, `X-Robots-Tag: noindex, nofollow, noarchive` everywhere, meta robots, POST-only search without URL/query state, widget leaves canonical/hreflang/URL untouched.
- **WordPress:** single Custom HTML block + `/embed/loader.js`; local mock WordPress staging preview `/preview/wordpress`; no live theme/plugin change. Real cross-origin WordPress embedding requires Phase 6 CORS allowlist (`https://dmdwarrior.com`) and a staging WordPress page test.
- **Deployment:** commit `4668e16` pushed; Hostinger deploy `01a2c6f0-ccf4-7581-bd90-82d407b7b165` successful. Live `https://ai.dmdwarrior.com/` 200 (noindex), `/preview/wordpress` 200, `/robots.txt` `Disallow: /`, 10 locale files and lazy embed assets reachable; live smoke **34/34 PASS** (`phase5-live-smoke.json`), process RSS ~461 MB. Note: Hostinger Passenger serves `public/` static assets directly (platform 7-day cache; app `X-Robots-Tag` not applied on those static responses—`robots.txt` + HTML/API noindex cover SEO; cache-busting/purge is a Phase 6/7 item).

Full numbers, acceptance criteria and limitations: [Phase 5 UI report](docs/phases/PHASE-5-UI-REPORT.md).

## Deployment (Hostinger) — quick reference

**Do NOT use `npm run index:sample` as a deployment build command.** It is a Phase 1 dev/demo tool that needs `local-data/sample-corpus.jsonl` and the local ONNX model, both intentionally git-ignored (spec §7). The production API does not use the 100-doc sample.

- **Hostinger Build command:** `npm run build` (safe prerequisite check; needs no `local-data/` or `model-cache/`) or `npm ci`.
- **Hostinger Start command:** `npm run start` (`node src/server/index.js`). Node.js 24. The entry file calls `startServer()` unconditionally and binds the port immediately (`503 initializing` until runtime ready), as required by Hostinger's 3-second `listen()` rule.
- **Runtime data (not in git):** locally run `npm run deploy:package` → `runtime-package/` (`model-cache/` + `local-data/index/ACTIVE.json` + active snapshot). Upload it to the server's persistent storage (outside the git-cloned app folder) and set `DATA_DIR` and `MODEL_DIR` to it.
- **Required env:** `HOST=0.0.0.0`, `PORT` (hosting-provided), `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED=true`, `SEARCH_MODE=hybrid`; optional `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, `MAX_BODY_BYTES`, `TRUST_PROXY`.
- **Current live state:** `https://ai.dmdwarrior.com` runs `phase4-full-v1` (9,030 docs / 40,736 chunks) behind the Phase 5 UI/embed (commit `4668e16`); `/` serves the search UI (`?locale=tr`, `?locale=ar`), `/preview/wordpress` the mock staging preview, `/embed/loader.js` the lazy WordPress loader; `/robots.txt` disallows all. Server keeps `phase3-full-v1` for rollback. Live WordPress embedding still awaits Phase 6 CORS allowlist.
- **Verify current live:** `GET /health` → `200` with `index_version:"phase4-full-v1"`, `documents:9030`, `chunks:40736`, `mode:"hybrid"`, `modelReady:true`. Live smoke evidence: `docs/phases/artifacts/phase5-live-smoke.json` (UI/embed) and `phase4-live-smoke.json` (API).
- Full step-by-step guide (Turkish): [docs/deployment/HOSTINGER.md](docs/deployment/HOSTINGER.md); WordPress embed guide: [docs/deployment/WORDPRESS-EMBED.md](docs/deployment/WORDPRESS-EMBED.md).

## Data, privacy and cost rules

- `local-data/`, `model-cache/`, `.env*` (except `.env.example`) are gitignored and must never be committed.
- Only public, published, allowlisted `https://dmdwarrior.com` pages are fetched, at low request rate, with response-size and timeout limits; HTML is treated as data (scripts are never executed).
- No query logging, no analytics, no third-party inference, no paid services. The E5 model runs locally on CPU.
- Titles, descriptions and URLs in results come only from the loaded index snapshot; the engine never generates links or medical answers.

## License notes

Project code is private. Third-party dependencies remain under their own licenses: `@huggingface/transformers` (Apache-2.0), `onnxruntime-node` (MIT), ESLint tooling (MIT), upstream E5 model weights (MIT). The `Xenova/multilingual-e5-small` repository card has no license field; it is a derivative of the MIT-licensed intfloat model. See the report for the full list.
