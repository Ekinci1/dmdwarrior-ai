# DMDWarrior AI

Multilingual conversational AI assistant for DMDWarrior: finds the most relevant published DMDWarrior pages in 10 languages, answers with short source-grounded quotes (no generative medical advice) and localized source cards, and serves 10 independent indexable language landing pages.

- **Specification:** [PROJECT-SPECIFICATION.md](PROJECT-SPECIFICATION.md) (7 original phases, binding rules) + product-owner-approved Phase 8 and Phase 9 extensions
- **Current status:** [PROJECT-STATUS.md](PROJECT-STATUS.md)
- **Phase 1 report:** [docs/phases/PHASE-1-FEASIBILITY-REPORT.md](docs/phases/PHASE-1-FEASIBILITY-REPORT.md)
- **Phase 2 report:** [docs/phases/PHASE-2-INDEXING-REPORT.md](docs/phases/PHASE-2-INDEXING-REPORT.md)
- **Phase 3 report:** [docs/phases/PHASE-3-SEARCH-REPORT.md](docs/phases/PHASE-3-SEARCH-REPORT.md)
- **Phase 4 report:** [docs/phases/PHASE-4-INTEGRATION-REPORT.md](docs/phases/PHASE-4-INTEGRATION-REPORT.md)
- **Phase 5 report:** [docs/phases/PHASE-5-UI-REPORT.md](docs/phases/PHASE-5-UI-REPORT.md)
- **Phase 6 report:** [docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md](docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md)
- **Phase 7 report:** [docs/phases/PHASE-7-DEPLOYMENT-REPORT.md](docs/phases/PHASE-7-DEPLOYMENT-REPORT.md)
- **Phase 8 plan / UI-SEO report:** [docs/phases/PHASE-8-PLAN.md](docs/phases/PHASE-8-PLAN.md), [docs/phases/PHASE-8-UI-SEO-REPORT.md](docs/phases/PHASE-8-UI-SEO-REPORT.md)
- **Phase 9 plan / report / runbook:** [docs/phases/PHASE-9-PLAN.md](docs/phases/PHASE-9-PLAN.md), [docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md](docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md), [docs/deployment/AUTOMATED-INDEXING.md](docs/deployment/AUTOMATED-INDEXING.md)
- **Phase 9 live rollout runbook:** [docs/deployment/PHASE-9-LIVE-ROLLOUT.md](docs/deployment/PHASE-9-LIVE-ROLLOUT.md) (Hostinger resources verified from hPanel; owner-reported live `/health` 200 with snapshot `live-20261230T183009Z`; availability fix ready locally pending separate commit/push/deploy approval; Gate 9 remains conditional on scheduled cron + real content proof)
- **Phase 10 backlog (not started):** [docs/phases/PHASE-10-BACKLOG.md](docs/phases/PHASE-10-BACKLOG.md)
- **Multilingual SEO operations / Search Console checklist:** [docs/deployment/MULTILINGUAL-SEO.md](docs/deployment/MULTILINGUAL-SEO.md)

> Current stage: **Phase 9 code (`f6e36c9`), the production availability fix (`d7fb578`), the dry-run cache fix (`ba1a958`) and the approved multilingual SEO metadata update (`74a1492`) are deployed to production (Hostinger automatic deploy; latest live 30 December 2026 ~19:37 UTC). Live verification (low-volume, read-only): during initialization `/health` 503 `phase:"loading_model"` + `Retry-After: 5`, `/` 200 HTML (no raw JSON), `/api/search` 503 `service_initializing` + `Retry-After: 5`; after ready `/health` 200 on preserved snapshot `live-20261230T183009Z` (9,030 docs / 40,736 chunks, hybrid, `modelReady:true`); 10 localized SSR landings with approved title/description, OG/Twitter consistency, canonical/hreflang/H1 preserved, no meta keywords, robots/sitemap unchanged; static assets 200; search 200 with safe `excerpt` where a safe sentence exists; dry-run writes zero files. Gate 9 remains conditional pending scheduled Cron Job proof, real new/updated content discovery/search and live `excerpt` verification.** Full report: [docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md](docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md) §20–§21.
> The seven original phases are approved, completed and live; **Phase 8 code (initial commit `b0b73db` + Header & Brand Consistency Refinement commit `f733a0f`) was pushed to `origin/main` and deployed via Hostinger automatic deploy on 30 December 2026**. Live `https://ai.dmdwarrior.com` serves the conversational AI assistant, source-grounded brief replies, temporary in-memory follow-up context, 10 independent SSR/SEO landing URLs (`/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`), reference-aligned centered header (logo → H1 → description → rounded 10-language selector → localized nav + Light/Dark switch), robots/sitemap/noindex policy, on snapshot `phase4-full-v1` (9,030 docs / 40,736 chunks). Live verification: **`verify:live:phase8` 67/67 PASS**, 10/10 landing SEO checks, 10/10 live header checks, live response median **82.7 ms**. **Phase 9 local:** multilingual H1 correction (`AI-Powered Duchenne Information Assistant` + 9 approved translations), `DATA_DIR`/`MODEL_DIR`-aware incremental sync job with durable pending state, periodic reconciliation, staged snapshot validation + atomic activation, `LAST_GOOD` recovery + hot reload, safe removal/redirect rules, non-destructive seed + retention/log rotation, deterministic query intents/source selection, safe `excerpt`, localized follow-ups and `sourceType` filters. Local verification: **222/222 tests, `verify:phase9` 57/57, `verify:ui` 125/125, `verify:phase8` 119/119 + 40/40, `verify:e2e` 96/96 + 25/25, `verify:deploy-safety` PASS, security audit PASS**; final pre-deployment verification complete (reconciliation capacity 300 pages/run, LAST_GOOD runtime-only semantics, full-scale benchmark build 25.4s / 846 MB peak RSS, hot reload 760ms / 746 MB, new snapshot 158.2 MB; Phase 9 retrieval 180+40+25 re-run on new snapshot format). Remaining Phase 9 operational items: separate approval for deploy, live seed upload/import, Hostinger hPanel cron verification + 4-hour cron install, real new/updated content discovery + live search proof, live `excerpt` proof (new snapshot with sidecar), hPanel CPU/RAM/disk check (checklist in report §17.5). Cost **0 USD**. Phase 10+ is forbidden.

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
src/server/app.js           POST /api/search, GET /health, validation, rate limit, no-store, sanitized output,
                            Phase 6 CORS allowlist + CSP/security headers + kill switch + concurrency gate
src/server/index.js         Hostinger entry point: calls startServer() unconditionally
src/server/runtime.js       buildRuntime / startServer (binds port first, initializes runtime after), lexical fallback,
                            env parsing for CORS/kill switch/concurrency/timeouts
```

**Owner decision (Phase 3):** WordPress `page` records (Home/Contact/Privacy/etc.) are excluded from the AI index (`wp_page_excluded_by_owner`). **Phase 4 decision (Gate 4 approved):** 120 dictionary `categories/*` hub URLs without `DefinedTerm` data are excluded as `dictionary_category_page`. Active inventory: 9,030 content pages (4,180 articles · 520 clinical trials · 3,940 dictionary terms · 390 tool pages).

**Phase 5/8 UI + WordPress embed + multilingual SSR/SEO (Phase 8 local, Gate 8 pending):**

```
src/server/seo.js       Phase 8 route/hreflang maps, SSR landing HTML, JSON-LD, robots.txt, sitemap.xml, 404 HTML
src/server/app.js       Phase 8 10 canonical locale routes + 301 redirects + HTML/JSON 404 split;
                        existing API /health /preview /ui/* /embed/* + CSP/CORS/kill switch/concurrency
web/ui/                 index.html (noindex fallback), app.css (scoped .ddw-*), page.js, ui-app.js,
                        ui-core.js, conversation-core.js (grounded replies + follow-up), locales/*.json (10 x 71 keys),
                        brand/* (owner-supplied resized logos/favicons/assistant icon)
web/embed/              loader.js (lazy classic script + launcher icon), widget.js (module mount),
                        launcher.css, preview-wordpress.html + preview.css/js (mock WordPress staging preview)
```

- Canonical landing URLs: `/` (en), `/tr`, `/zh` (`zh-Hans`), `/hi`, `/es`, `/fr`, `/de`, `/pt` (`pt-BR`), `/ru`, `/ar` (RTL). Each is SSR with unique localized title/description, self canonical, 10 hreflang + x-default, OG/Twitter, single H1, 4 topic cards, welcome content, compact medical notice, JSON-LD (`WebApplication` + `Organization`) and strict CSP with SHA-256 hash.
- `/en` → 301 `/`; trailing slash → 301 canonical; valid legacy `?locale=` → 301 localized URL; invalid language paths (`/jp`, `/zh-cn`, `/pt-br`, `/foo`, `/tr/extra`) → real 404 HTML noindex. No browser-language auto redirect.
- Only the 10 landing pages are indexable (`X-Robots-Tag: index, follow`, meta robots, `public, max-age=300`); API/health/preview/embed/static/404 stay noindex and `robots.txt` has no `Disallow` lines so crawlers can read those noindex headers (Google Search Central). `robots.txt` allows crawling and points to `https://ai.dmdwarrior.com/sitemap.xml`; `sitemap.xml` contains exactly the 10 canonical URLs.
- UI: centralized welcome screen with original logo, rounded multiline composer + send arrow, 4 localized topic cards, user/assistant bubbles, source-grounded max-5 source cards, follow-up composer, New Conversation, Light/Dark/System theme selector, accessible loading/no_results/clarification/error+retry states, Arabic RTL, responsive 320/768/1280. Conversation state lives only in page memory; only `localStorage` key `ddw-theme` is allowed; no query/result URLs.
- WordPress snippet (staging prototype; no live WordPress/theme/plugin change):
  `<div data-dmdwarrior-ai data-locale="tr" data-lazy="interaction" data-theme="auto"></div><script src="https://ai.dmdwarrior.com/embed/loader.js" defer></script>`
- Guides: [docs/deployment/WORDPRESS-EMBED.md](docs/deployment/WORDPRESS-EMBED.md), [docs/deployment/MULTILINGUAL-SEO.md](docs/deployment/MULTILINGUAL-SEO.md). Local mock WordPress preview: `/preview/wordpress` (`?locale=tr`, `?locale=ar`).
- Rollback/risk: [docs/deployment/ROLLBACK.md](docs/deployment/ROLLBACK.md), [docs/deployment/RISK-REGISTER.md](docs/deployment/RISK-REGISTER.md).

**API (local):** `npm run start` → `POST /api/search` with `{query, locale?, limit?}` (limit 1–5, query ≤250 code points, JSON ≤8 KB); `GET /health`. Env: `PORT` (3000), `HOST` (127.0.0.1; use `0.0.0.0` behind a host proxy), `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED`, `SEARCH_MODE`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, `MAX_BODY_BYTES`, `TRUST_PROXY`, `ALLOWED_ORIGINS`, `KILL_SWITCH`, `MAX_CONCURRENT_SEARCHES`, `MAX_QUEUE_SIZE`, `QUEUE_TIMEOUT_MS`, `REQUEST_TIMEOUT_MS`, `HEADERS_TIMEOUT_MS`, `KEEP_ALIVE_TIMEOUT_MS`. No query logging, `Cache-Control: no-store`, model failure → honest `mode:"lexical"` + `modelFallback:true`; kill switch → `503 service_disabled` and `/health status:"disabled"`.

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
| `src/server/seo.js` | Phase 8 route/hreflang maps, SSR landing HTML, JSON-LD, robots.txt, sitemap.xml, HTML 404 |
| `web/ui/` | Conversational assistant UI: shared widget component, pure helpers, grounded reply + follow-up core, scoped CSS, 10 locale JSON files (71 keys), owner-supplied brand assets |
| `web/ui/brand/` | Original DMDWarrior light/dark logos, favicons and assistant icon (resized only; design/colors unchanged) |
| `web/embed/` | Lazy WordPress loader (favicon launcher), widget entry module, mock WordPress staging preview page + preview assets |
| `scripts/benchmark/phase6-benchmark.mjs` | Phase 6/8 local resource/concurrency/static-asset/dry-run-job benchmark |
| `scripts/verify/phase8-e2e.mjs` | Phase 8 local E2E: 10 URL/SSR/SEO, redirect/404, sitemap/robots, noindex, CORS/API, 40 topic queries, follow-up, perf -> `phase8-e2e-report.json` |
| `scripts/verify/ui-browser-audit.mjs` | Phase 8 browser audit (Chrome/Edge CDP): 10 locales/RTL/responsive, conversation/follow-up/New Conversation, privacy, widget lazy, LCP/CLS/INP, screenshots |
| `scripts/verify/phase6-security-audit.mjs` | Dependency pin/license/audit, secret scan, gitignore/offline/no-tracker checks + cost control artifact |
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
| `npm test` | yes | 221 deterministic unit/integration/security/retrieval-fixture/UI tests incl. Phase 8 conversation/SEO and Phase 9 indexing/pending/validation/excerpts/intents/ops (no network, no model needed) |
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
| `npm run sync:live -- --dry-run` | yes | Phase 9 live sync dry-run (uses `DATA_DIR`/`MODEL_DIR`; no writes, no network-free? dry-run fetches sitemap read-only) |
| `npm run sync:status -- --data-dir <DATA_DIR>` | yes | Monitoring summary: active snapshot, LAST_GOOD, pending, last success/failure, resources, cron log |
| `npm run sync:package` | yes | Build non-destructive `runtime-seed/` (records + inventory + SHA-256 manifest, gitignored) |
| `npm run sync:import -- --seed runtime-seed --data-dir <DATA_DIR> [--dry-run]` | yes | Non-destructive seed import: copy missing, skip identical, preserve conflicting live files unless `--overwrite-existing` |
| `npm run verify:phase9` | yes | Phase 9 local E2E: localized H1 + preserved SEO, `sourceType` filtering, excerpt sanitization, filters/follow-ups locales -> `phase9-e2e-report.json` |
| `npm run verify:deploy-safety` | yes | Confirms build/seed packaging does not alter persistent DATA_DIR/MODEL_DIR data; writes `phase9-deployment-safety.json` |
| `npm run index:verify` | yes | Verify active snapshot checksums, URLs, vectors, duplicates |
| `npm run verify:model` | yes | Verify local model loading, dimension, normalization and sanity similarities |
| `npm run verify:apps` | yes | Phase 4 app smoke: 40 real queries across CT/Dictionary/Tool in 10 locales via local API -> `docs/phases/artifacts/phase4-app-smoke.json` |
| `npm run verify:ui` | yes | Phase 8 browser audit (Chrome/Edge headless via DevTools Protocol): 10 locales URL/RTL/SSR hydration, 320/768/1280 overflow, theme + storage privacy, Enter/Shift+Enter, loading, grounded replies, follow-up, New Conversation, topic cards, language switch, Arabic RTL conversation, WordPress lazy widget, LCP/CLS/INP, CSP errors -> `phase8-ui-browser-audit.json` + `phase8-preview-*.png` |
| `npm run verify:phase8` | yes | Phase 8 local E2E: 10 language SSR/SEO/HTTP, redirect/404, sitemap/robots/X-Robots, CORS/API/security, exact NCT/exon, all 40 localized topic queries, real-engine follow-up, CPU/RAM/asset sizes -> `phase8-e2e-report.json` |
| `npm run verify:live:phase8` | yes | **Only after an explicitly approved Phase 8/9 deploy**: read-only low-volume live smoke (10 landings, redirects/404, robots/sitemap, CORS/static, exact NCT/exon, 25 regressions) -> `phase8-live-smoke.json`; never a load test |
| `npm run verify:live:phase9` | yes | **Only after an explicitly approved Phase 9 deploy**: read-only low-volume Phase 9 live smoke (10-language H1/header/SEO, Phase 9 locale keys, `sourceType` API filter/validation, advice/absent NCT, privacy) -> `phase9-live-smoke.json`; never a load test |
| `npm run benchmark:ui` | yes | UI asset/lazy-loading byte comparison -> `phase5-ui-benchmark.json` (historical) |
| `npm run benchmark:phase6` | yes | Local resource baseline (cold/warm/concurrency/memory/CPU/static assets/dry-run job) -> `phase6-resource-benchmark.json` |
| `npm run benchmark:phase9` | yes | Full-scale local resource benchmark on the real 9,030-doc/40,736-chunk dataset (incremental build, validation, hot reload, fresh restart; no live load test) -> `phase9-resource-benchmark.json` |
| `npm run security:audit` | yes | Dependency pin/license/`npm audit`, secret scan, gitignore/tracked-file, offline-model/no-outbound/no-tracker checks -> `phase6-security-audit.json` + `phase6-cost-control.json` |
| `npm run test:retrieval` | yes | Evaluate 180 labeled queries in hybrid/lexical/semantic modes; writes `docs/phases/artifacts/phase7-eval-summary.json` |
| `npm run test:retrieval:regressions` | yes | Evaluate the 25 Phase 7 user-regression queries (Ali Taghizadeh, ENDEAVOR 10 locales, 10-locale constipation lay phrases) -> `phase7-regression-eval-summary.json` |
| `npm run test:retrieval:holdout` | yes | Evaluate the 40 held-out queries (hybrid/lexical/semantic) |
| `npm run verify:e2e` | yes | End-to-end local regression (96 checks: API/UI/Phase 8 SSR SEO/redirect/404/robots/sitemap/security/CORS/10 locales/4 sources/25 user regressions/cron dry-run/rollback/verify) -> `phase7-e2e-report.json` |
| `npm run benchmark` | yes | Cold/warm/concurrency/fallback benchmark -> `docs/phases/artifacts/phase1-benchmark.json` |
| `npm run build` | yes | Safe deployment build check (Node/deps/sources only; never builds an index, needs no local-data/model-cache) |
| `npm run deploy:package` | yes | Package active snapshot + local E5 model into git-ignored `runtime-package/` for server upload (`--out <dir>`) |
| `npm run start` | yes | Start the local API server (default 127.0.0.1:3000) with active snapshot + local E5 model; lexical fallback if model unavailable |

Useful direct scripts: `node scripts/benchmark/evaluate.mjs --semantic-min 0.85 --relative-gap 0.5` (threshold experiments), `node scripts/verify/smoke-search.mjs` (sample outputs).

## Phase 9 measured results (summary — local implementation complete; live Gate 9 pending approval)

- **H1:** 10 locales (`en` exact `AI-Powered Duchenne Information Assistant`, 9 approved localized equivalents); `productName` `DMDWarrior AI` preserved; single H1; SSR/client match; header order/logo/RTL/theme/language selector preserved; SEO title/description/canonical/hreflang/sitemap/robots/JSON-LD unchanged.
- **Automatic indexing:** `DATA_DIR`/`MODEL_DIR` path contract (`src/config/paths.js`), `sync-live` pipeline (lock, batch `--max-pages 300`, timeout/retry/backoff, checkpoint/resume, durable pending replay, periodic reconciliation 168h — 5.17 days full pass at 4h cron with 3,570 pages/week new-content headroom, safe removal/permanent redirect verification), staged snapshot build with vector reuse + `excerpts` sidecar, candidate validation (schema/checksum/URL/metadata/vectors/duplicates/coverage/embedding), atomic activation (LAST_GOOD updated only by running runtime after verified load), hot reload without restart, retention/log rotation/job reports. `sync:package` + non-destructive `import-seed`; `verify:deploy-safety` PASS.
- **Search intelligence:** deterministic 11-class query intent, bounded source-selection boosts, safe verbatim `excerpt` (one complete sentence ≤240 code points), max 3 localized follow-up suggestions (personal queries excluded), optional `sourceType` API filter (`all` default, backward compatible) + compact localized UI filters (in-memory only, no URL/storage).
- **Tests:** `npm test` **222/222 PASS**, lint 0, build OK; `verify:phase9` **57/57**; `verify:ui` **125/125** (10 locales, filters/follow-ups, RTL, responsive, storage privacy, LCP 32 ms / CLS 0 / INP 16 ms); `verify:phase8` **119/119 + 40/40**; `verify:e2e` **96/96 + 25/25**; `verify:deploy-safety` PASS; `security:audit` PASS; retrieval re-run with Phase 9 code on the new `phase9-eval-v1` snapshot format (`has_excerpts:true`): main 180 **100/100 + 50/50 + 10/10 + 10/10 + 10/10**, holdout **20/20 + 20/20**, regressions **25/25** (`phase9-*-eval-summary.json`).
- **Full-scale benchmark (`phase9-resource-benchmark.json`, real 9,030 docs / 40,736 chunks, 1 updated doc, local only):** build 25.4s + validation 1.26s, build RSS peak 846 MB / CPU 27.1s (40,735 vectors reused, 1 embedded); hot reload 760ms / RSS peak 746MB; fresh restart 2.33s / RSS 613MB; new snapshot 158.2MB (excerpts 28.3MB). Production readiness checklist (Hostinger RAM/CPU/disk/cron/DATA_DIR/MODEL_DIR) is in the report §17.5 and awaits hPanel verification.
- **Phase 9 live rollout state:** Hostinger kaynakları doğrulandı (RAM 6.144 MB, disk 211 GB boş, cron max 30 dk, Node 24 `/opt/alt/alt-nodejs24/root/bin/node`; mevcut cron'lar değiştirilmeyecek; yeni cron `17 */4 * * *`). Canlı `/health` 200 / `modelReady:true` / hybrid / snapshot `live-20261230T183009Z`. **Availability fix `d7fb578` (rapor §20) canlıda:** cold start'ta `/` ham `service_unavailable` JSON'u sorunu için tek Express app + readiness fazları + 503 `service_initializing`/`Retry-After` + 10 dilde hazırlanıyor UI + sınırlı retry + hot reload koruması; deploy geçişi canlıda yakalandı ve doğrulandı (init'te `/` 200 HTML, `/api/search` 503 `service_initializing`; ready sonrası `/health` 200, 10 dil SSR, statikler, arama). **Dry-run cache fix `ba1a958`:** `sync-live --dry-run` artık `DATA_DIR/raw/sitemaps` cache meta yazmıyor; 27.737 dosya hash karşılaştırması 0 fark. **Multilingual SEO metadata optimization `74a1492` (rapor §21) canlıda:** 10 dilde onaylı title/description; canonical/hreflang/sitemap/robots/OG görselleri/Schema yapısı/H1 korundu; canlı doğrulama 7/7 PASS. `npm test` 233/233, `verify:phase9` 57/57, `verify:phase8` 119/119, `verify:e2e` 96/96, `verify:ui` 125/125, `verify:deploy-safety` PASS, `security:audit` PASS. Cron/gerçek içerik Gate 9 kanıtı ve Cron Job durumunun hPanel'den kontrolü bekliyor.
- **Pending live Gate 9 (separate approvals):** live seed upload/import + Hostinger cron install (final approval), real new/updated DMDWarrior content discovered by a scheduled run and found in live search without manual deployment, live `excerpt` verification (new snapshot with sidecar; current `phase4-full-v1` lacks sidecar), live rollback/kill-switch drill. Full report: [docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md](docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md).

## Phase 8 measured results (summary — local, Gate 8 pending)

- **UX:** conversational assistant (welcome, hero, rounded multiline composer + send arrow, 4 topic cards, user/assistant bubbles, source-grounded brief quote + max 5 source cards, follow-up composer, New Conversation, Light/Dark/System selector, Arabic RTL, 320/768/1280 responsive, reduced motion, accessible loading/no_results/clarification/error+retry). Original owner logos/favicon used unchanged (resized only); brand primary `#c10000`.
- **Grounding & privacy:** no new model/API; replies quote only top published `description` (≤240 code points) plus sanitized source cards; follow-up context in JS memory only with 10-language patterns, exact NCT/exon/drug preservation, personal/health carry-over guard; only `localStorage` key `ddw-theme` allowed; queries stay POST-only, not logged, no URL/result state.
- **Multilingual SEO:** 10 SSR landing URLs `/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`; unique localized title/description, self canonical, 10 hreflang + x-default, OG/Twitter, single H1, 4 topic cards, JSON-LD (verified `WebApplication` + `Organization`, no ratings/reviews), strict CSP + JSON-LD SHA-256 hash; `/en` 301 `/`, trailing slash 301 canonical, valid `?locale=` 301, invalid language paths real HTML 404, no browser-language auto redirect; only 10 landings indexable, API/health/preview/embed/static/404 noindex; `robots.txt` + `sitemap.xml` (exact 10 canonical URLs, no fake lastmod).
- **Tests:** `npm test` **194/194**, lint 0, build OK; `npm run verify:phase8` **119/119 + 40/40 topic queries**; `npm run verify:ui` **88/88**; `npm run verify:e2e` **96/96 + 25/25 regressions**; `npm run verify:apps` **40/40**; `security:audit` PASS (`npm audit` 0); retrieval main 180 **100/100 / 50/50 / 10/10 / 10/10 / 10/10**, holdout 40 **20/20 + 20/20**, regressions 25 **25/25**.
- **Performance (local):** LCP **44–76 ms**, CLS **0**, INP **24–48 ms**, CSP/JS errors 0; SSR HTML **10,344 B raw / 2,897 B gzip**; landing SSR p50 ~1.0–1.9 ms / p95 ~2.0–3.0 ms; warm API p50 7.2–13.2 ms; concurrency 16 p95 118.7 ms (0 errors); RSS 569–628 MB / maxRSS 586–689 MB (same model/snapshot; local variance). WordPress lazy initial remains loader + tiny launcher CSS (+ favicon icon) only, widget assets load on click.
- **Live publication (30 December 2026):** initial Phase 8 commit `b0b73db`, docs `5ff4f15`, then Header & Brand Consistency Refinement commit `f733a0f` pushed + Hostinger automatic deploy; live smoke **67/67 PASS** (`phase8-live-smoke.json`); live 10-locale SEO check **allOk=true** (`phase8-live-seo-report.json`); live header **10/10 PASS** (`phase8-live-header-report.json`); `/health` 200 on `phase4-full-v1`; latest live response times min 72.2 ms / median 82.7 ms / max 281.6 ms (first cold request), not a load test. Hostinger hPanel CPU/RAM metrics are not exposed by HTTP and remain a manual panel check; Hostinger edge WAF returns 403 to spoofed Googlebot/Bingbot UAs from unverified IPs, so real Googlebot access is to be confirmed in Search Console. Full report: [docs/phases/PHASE-8-UI-SEO-REPORT.md](docs/phases/PHASE-8-UI-SEO-REPORT.md).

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
- **Deployment:** commit `4668e16` pushed; Hostinger deploy `01a2c6f0-ccf4-7581-bd90-82d407b7b165` successful. Live `https://ai.dmdwarrior.com/` 200 (noindex), `/preview/wordpress` 200, `/robots.txt` `Disallow: /`, 10 locale files and lazy embed assets reachable; live smoke **34/34 PASS** (`phase5-live-smoke.json`), process RSS ~461 MB. Note: at Phase 5 time Hostinger Passenger served `public/` static assets directly (platform 7-day cache; app `X-Robots-Tag` not applied on those static responses—`robots.txt` + HTML/API noindex cover SEO); **Phase 6 moves these to `web/` so Express serves them with app headers/CORS/cache after deploy**.

Full numbers, acceptance criteria and limitations: [Phase 5 UI report](docs/phases/PHASE-5-UI-REPORT.md).

## Phase 6 measured results (summary — approved & deployed)

- **Security hardening:** exact `https` CORS allowlist (`ALLOWED_ORIGINS`; same-origin POST allowed; disallowed API origin `403 origin_not_allowed`; preflight `204`), strict CSP + security headers/HSTS, kill switch (`KILL_SWITCH=true` → `503 service_disabled`, `/health status:"disabled"`), bounded concurrency gate (4 active + 16 queue; `503 server_busy`/`service_timeout`), bounded rate-limit memory, HTTP request/header/keep-alive timeouts, `TRUST_PROXY` strictly `true` only. `public/` → `web/` so Express serves `/ui/*` and `/embed/*` with CSP/CORS/X-Robots/cache headers; embed launcher CSS is external (`web/embed/launcher.css`, CSP-safe, no inline style).
- **Privacy/supply chain:** 15 new security tests (CORS, CSP, kill switch, backpressure, XSS/SQLi/SSRF/CRLF, logging/no-store/no cookies, body/type/schema); `npm audit` **0** vulnerabilities across 209 deps; all direct deps exact pinned; secret scan 0 hits; no runtime outbound network; model offline; no third-party trackers/fonts.
- **Tests/audit:** `npm test` **169/169 PASS**, lint 0, build OK; `npm run verify:ui` **116/116 PASS** (strict CSP ihlali 0); `npm run security:audit` all pass.
- **Local performance baseline (`phase6-resource-benchmark.json`):** cold `buildRuntime` ready ~1.41 s (lexical ~286 ms); HTTP warm p50 11.1 ms / p95 15.1 ms; concurrency 1/4/8/16 all 0 errors (p95 12.8 → 101.7 ms, ~102–117 qps); RSS ~539 MB, peak ~632 MB; lexical fallback ~253 MB; dry-run job + 6 queries all 200 in ~9–13 ms (job 2.97 s).
- **Web Vitals (`phase6-web-vitals.json`, local Chrome):** desktop FCP/LCP 44 ms, CLS 0; mobile 320 results FCP/LCP 44 ms, CLS 0.0247; WP preview lazy FCP/LCP 52 ms, CLS 0.0199 (after widget results 0.0938).
- **Live deployment:** commit `1b39006` + `c0c17e8`; deploy `01a2c708-9b5f-7743-a9a7-7342e2705602`; live smoke **43/43 PASS** (29 route + 14 browser; CORS preflight/ACAO, strict CSP no violations, static headers/cache, preview lazy + widget, canonical/hreflang preserved).
- **Cost:** **0 USD**; no paid service; direct licenses Apache-2.0/MIT; risk register (20 risks) and rollback runbook delivered. Staging load test permission granted but no separate staging target exists; live was never load-tested — local benchmark only.

Full details: [Phase 6 security & performance report](docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md).

## Phase 7 measured results (summary — approved & live)

- **User-reported search fixes (verified live):** `ali taghizadeh` finds the WordPress post (en/tr, top-1); `ENDEAVOR` returns the official trial page `clinical_trial:{locale}:elevidys-endeavor-phase-1-clinical-trial` in **all 10 locales** (top-5; top-1 in zh/ar; live `en` 2nd, `tr` 2nd) and `ENDEAVOR klinik çalışması` includes it; `oğlum kabız oldu` / `kabızlığın çözümü` return the tr constipation page (top-1), with 10-locale lay-term expansion for constipation phrases. Live smoke **35/35 PASS** (`phase7-live-smoke.json`).
- **Mechanism (retrieval only):** narrow lexical grace/rescue (`semanticLexicalGrace 0.02`, `lexicalRescueMin 0.8`, `lexicalRescueSemanticGrace 0.05`), rare-title match gate/doc rescue/boost (`titleMatchMaxDocs 5`, `titleGateSemanticGrace 0.08`, `titleDocSemanticGrace 0.1`, `titleMatchBoost 0.01`), curated lay-term expansion (`src/search/expansions.js`). No answer text is generated; exact identifier guardrails unchanged.
- **Tests:** `npm test` **176/176 PASS** (7 new Phase 7 tests), lint 0, build OK; `npm run verify:e2e` **93/93 PASS** + user regressions **25/25** (`phase7-e2e-report.json`); `verify:apps` 40/40; `verify:ui` 116/116; `security:audit` all pass.
- **Retrieval:** main 180 hybrid **100/100** pos, **50/50** exact (0 wrong), **10/10** irrelevant empty, **10/10** absent NCT, **10/10** advice; holdout 40 **20/20 + 20/20**; regressions 25/25; no regression from Phase 6.
- **Ops readiness:** `DEPLOYMENT.md`, `MAINTENANCE.md` (24–72h monitoring plan, no raw query logs, 0 USD), `ROLLBACK.md` (kill switch/model fallback/snapshot/app/WordPress rollback), `RISK-REGISTER.md` (22 risks), `phase7-live-smoke.mjs` ready for post-deploy.
- **Deployment:** commit `27d5b79` pushed; Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60` successful; live smoke **35/35 PASS** (`phase7-live-smoke.json`), console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`.
- **Operational follow-ups (separate approvals/targets):** 24–72h monitoring execution (`MAINTENANCE.md`), staging load test (no staging target yet), real WordPress staging/CWV, Hostinger cron install, live kill-switch/rollback drill. Cost **0 USD**.

Full details: [Phase 7 deployment report](docs/phases/PHASE-7-DEPLOYMENT-REPORT.md).

## Deployment (Hostinger) — quick reference

**Do NOT use `npm run index:sample` as a deployment build command.** It is a Phase 1 dev/demo tool that needs `local-data/sample-corpus.jsonl` and the local ONNX model, both intentionally git-ignored (spec §7). The production API does not use the 100-doc sample.

- **Hostinger Build command:** `npm run build` (safe prerequisite check; needs no `local-data/` or `model-cache/`) or `npm ci`.
- **Hostinger Start command:** `npm run start` (`node src/server/index.js`). Node.js 24. The entry file calls `startServer()` unconditionally and binds the port immediately (`503 initializing` until runtime ready), as required by Hostinger's 3-second `listen()` rule.
- **Runtime data (not in git):** locally run `npm run deploy:package` → `runtime-package/` (`model-cache/` + `local-data/index/ACTIVE.json` + active snapshot). Upload it to the server's persistent storage (outside the git-cloned app folder) and set `DATA_DIR` and `MODEL_DIR` to it. Phase 9 adds `DATA_DIR/content/records`, `content/checkpoint`, `inventory/`, `jobs/` (seed via `npm run sync:package` + non-destructive `import-seed` after separate approval); `runtime-seed/` is gitignored. Deploy/build must not delete or overwrite persistent DATA_DIR/MODEL_DIR (`verify:deploy-safety`).
- **Required env:** `HOST=0.0.0.0`, `PORT` (hosting-provided), `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED=true`, `SEARCH_MODE=hybrid`; optional `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, `MAX_BODY_BYTES`, `TRUST_PROXY`.
- **Phase 9 live status:** **Deployed** (`f6e36c9` code, availability fix `d7fb578`, dry-run cache fix `ba1a958`, multilingual SEO metadata optimization `74a1492`, Hostinger automatic deploy 30 December 2026; latest live ~19:37 UTC). Current live state: `/health` 200, `modelReady:true`, hybrid search, preserved snapshot **`live-20261230T183009Z`**; init window captured live with `/health` 503 `phase:"loading_model"` + `Retry-After: 5`, `/` **200 HTML (no raw JSON)**, `/api/search` 503 `service_initializing` + `Retry-After: 5`; 10 localized SSR landings with approved SEO metadata, OG/Twitter consistency, canonical/hreflang/H1 preserved, no meta keywords, robots/sitemap unchanged (live SEO metadata check **7/7 PASS**). **Availability fix:** single Express app from first request, readiness phases, localized preparing status with bounded auto-retries (max 2) then error+retry, hot-reload old-engine preservation. **Dry-run cache fix:** `sync-live --dry-run` writes zero files (27,737 files before/after identical). Local verification: `npm test` **233/233**, lint 0, build OK, `verify:phase9` 57/57, `verify:phase8` 119/119, `verify:e2e` 96/96, `verify:ui` 125/125, `verify:deploy-safety` PASS, `security:audit` PASS. **Gate 9 not complete yet:** scheduled Hostinger 4-hour Cron Job proof, real new/updated content discovery/search proof, live excerpt verification and owner hPanel check of Cron Job status remain pending. Phase 10 backlog recorded (`docs/phases/PHASE-10-BACKLOG.md`), not started.
- **Current live state:** `https://ai.dmdwarrior.com` runs **Phase 9 code (commit `74a1492`; Hostinger automatic deploy)** on `live-20261230T183009Z` (9,030 docs / 40,736 chunks): 10-language H1 (`AI-Powered Duchenne Information Assistant` + localized equivalents), 10 SSR landing URLs (`/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`; `/en`→301 `/`) with approved multilingual SEO title/description, reference-aligned centered header with localized nav + Light/Dark switch, conversational assistant UI with localized source filters and follow-up suggestions, `/preview/wordpress` mock staging preview, `/embed/loader.js` + `/embed/launcher.css` + `/embed/widget.js` lazy embed, `/robots.txt` with only `Allow: /` + `Sitemap:`, `/sitemap.xml` with exactly 10 canonical URLs. `/ui/*` + `/embed/*` are served by Express from `web/` with CSP/X-Robots/CORS/cache headers; CORS allowlist (`ALLOWED_ORIGINS=https://dmdwarrior.com`), kill switch, concurrency/timeout envs are active. Rollback targets: Phase 8 code `f733a0f`, Phase 9 availability öncesi `f6e36c9`, Phase 7 code `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60`; snapshots `phase4-full-v1`, `phase3-full-v1` retained.
- **Verify current live:** `GET /health` → `200` with `index_version:"live-20261230T183009Z"`, `documents:9030`, `chunks:40736`, `mode:"hybrid"`, `modelReady:true`. Live smoke evidence: deploy-time `docs/phases/artifacts/phase8-live-smoke.json` (**67/67 PASS**), `phase9-live-smoke.json` (**29/29 PASS**), `phase8-live-seo-report.json`, `phase8-live-header-report.json`; post-deploy availability/SEO metadata checks verified locally with low-volume read-only checks (see report §20–§21).
- **Phase 6 env (live defaults):** `ALLOWED_ORIGINS=https://dmdwarrior.com`, `KILL_SWITCH=false`, `MAX_CONCURRENT_SEARCHES=4`, `MAX_QUEUE_SIZE=16`, `QUEUE_TIMEOUT_MS=10000`, `REQUEST_TIMEOUT_MS=15000`, `HEADERS_TIMEOUT_MS=10000`, `KEEP_ALIVE_TIMEOUT_MS=5000` (see `.env.example`).
- Full step-by-step guides (Turkish): [docs/deployment/DEPLOYMENT.md](docs/deployment/DEPLOYMENT.md), [HOSTINGER.md](docs/deployment/HOSTINGER.md), [AUTOMATED-INDEXING.md](docs/deployment/AUTOMATED-INDEXING.md), [MAINTENANCE.md](docs/deployment/MAINTENANCE.md), [ROLLBACK.md](docs/deployment/ROLLBACK.md); WordPress embed: [WORDPRESS-EMBED.md](docs/deployment/WORDPRESS-EMBED.md).

## Data, privacy and cost rules

- `local-data/`, `model-cache/`, `.env*` (except `.env.example`) are gitignored and must never be committed.
- Only public, published, allowlisted `https://dmdwarrior.com` pages are fetched, at low request rate, with response-size and timeout limits; HTML is treated as data (scripts are never executed).
- No query logging, no analytics, no third-party inference, no paid services. The E5 model runs locally on CPU.
- Titles, descriptions and URLs in results come only from the loaded index snapshot; the engine never generates links or medical answers.

## License notes

Project code is private. Third-party dependencies remain under their own licenses: `@huggingface/transformers` (Apache-2.0), `onnxruntime-node` (MIT), ESLint tooling (MIT), upstream E5 model weights (MIT). The `Xenova/multilingual-e5-small` repository card has no license field; it is a derivative of the MIT-licensed intfloat model. See the report for the full list.
