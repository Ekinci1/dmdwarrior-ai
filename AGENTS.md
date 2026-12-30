# AGENTS.md — DMDWarrior AI working rules

These rules apply to every agent/session working in this repository and complement
`PROJECT-SPECIFICATION.md`, which is the binding master specification.

## Start of every session

1. Read `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, and the latest phase report in `docs/phases/`.
2. Check `git status` and the current directory; do not redo already completed work.
3. Work only on the current phase. The seven original phases are complete; Phase 8 is the product-owner-approved extension for Conversational AI Experience & Multilingual SEO. Phase 9 is forbidden — never add or skip phases.

## Hard boundaries

- **No phase advance** without explicit product-owner approval at the phase gate.
- **No commit, push, merge, deploy, DNS change, GitHub repo creation, cron installation, or live WordPress/DB change** without explicit user approval. A remote exists (`origin` -> `https://github.com/Ekinci1/dmdwarrior-ai.git`); commit/push still require separate approval.
- **No paid API, paid service, credit, GPU or plan upgrade.** If a need arises, stop and report free alternatives. Never enable a paid fallback.
- Never log, write or commit secrets, passwords, tokens, patient data or raw user queries. Secrets live only in local `.env` (gitignored); `.env.example` holds placeholders only.
- Never modify live DMDWarrior content or existing applications. Source access is read-only, low-volume, allowlisted (`dmdwarrior.com`), HTTPS only.
- Never run load tests against the live site. Staging load tests need explicit permission.
- Do not invent URLs, database schemas, sitemap paths, multilingual URL codes or capacity numbers. Ask for safe exports or owner-provided facts instead.
- Do not ask users to paste credentials into chat.
- Communicate with the user in **Turkish**. Code identifiers, file names and technical terms may stay English.

## Technical conventions

- Node.js >= 24, ESM (`"type": "module"`), plain JavaScript + JSDoc; no build step.
- Tests use `node:test` and must be deterministic, offline and fixture-based (`npm test`). Real-model evaluation is `npm run test:retrieval` / `npm run test:retrieval:holdout`; benchmarks are `npm run benchmark`.
- Keep dependencies minimal and pinned; verify licenses and `npm audit` for new packages.
- Model files and index snapshots are local only: `model-cache/` and `local-data/` are gitignored. Runtime model loading must stay offline (`env.allowRemoteModels = false`); if the model is missing, fall back to lexical-only and report `mode: "lexical"` + `modelFallback: true`.
- Deployment: Hostinger build command is `npm run build` (or `npm ci`) and start command is `npm run start`. Never use `npm run index:sample`, `fetch:sample`, `inventory`, `index:job`, or `index:build` as deployment build steps. Runtime data (`model-cache` + `local-data/index`) is uploaded separately via `npm run deploy:package` and referenced with `DATA_DIR`/`MODEL_DIR`; never commit `local-data/`, `model-cache/` or `runtime-package/`. See `docs/deployment/HOSTINGER.md`.
- Results must come only from the loaded snapshot: `id, type, locale, title, description, url, isLanguageFallback` plus optional `updatedAt` / `nctIds`, and (Phase 4) allowlisted `trial` (studyTitle, sponsor, status, statusUrl), `termName`, and `relatedLinks` (max 3, verified `https://dmdwarrior.com` snapshot links). Never expose scores, vectors, `app_contract`, definitions, mutation analysis or internal debug data in public responses.
- App source adapters (`src/indexer/sources/adapters/`) are read-only data contracts: Clinical Trials metadata/dates only from published JSON-LD/payload (never invent NCT/eligibility/status), Dictionary term/definition from `DefinedTerm`, Exon Tool only published page metadata + inventory-verified related links (no mutation analysis). A broken/unavailable app page must never break other content types.
- UI (Phase 5/8): every visible string must come from `web/ui/locales/*.json` (all 10 locales, identical key sets, no empty strings, Arabic `dir: "rtl"`, `zh-Hans`/`pt-BR` BCP47 for `zh`/`pt`); dynamic content must be written with `textContent`/DOM APIs (no HTML injection); widget CSS must stay `.ddw-*` scoped so it never changes WordPress styles; result URLs must pass `https://dmdwarrior.com` client-side validation. The WordPress embed stays a single Custom HTML block + `/embed/loader.js`; never edit live WordPress theme/plugin/page files; widget must not modify existing canonical/hreflang/head tags except appending its own external style/link/script. Brand logos/assets come only from the owner-supplied originals (resize only; do not redesign/recolor).
- Security/performance (Phase 6): exact https CORS allowlist (`ALLOWED_ORIGINS`, no wildcard/path; same-origin always allowed), strict CSP/security headers, `KILL_SWITCH`, concurrency gate (`MAX_CONCURRENT_SEARCHES`/`MAX_QUEUE_SIZE`/`QUEUE_TIMEOUT_MS`), bounded rate limiter and server timeouts; UI/embed assets live under `web/` and are served by Express (never put them back under `public/`, which Hostinger Passenger serves directly and bypasses app headers/CORS). Keep all direct dependencies exact-pinned; preserve offline model loading and zero runtime outbound network. Never log queries/bodies; no cookies/analytics/third-party fonts or CDNs. Run `npm run verify:ui`, `npm run benchmark:phase6`, `npm run security:audit` for Phase 6 evidence; no live/staging load tests without explicit permission.
- Browser-dependent checks (`npm run verify:ui`) are optional local audits (Chrome/Edge DevTools Protocol, no new dependency); `npm test` must stay deterministic and offline.
- Exact identifiers are hard guardrails: different NCT numbers, exon numbers or drug aliases must never be substituted for each other.
- The assistant never generates free-text medical answers; advice-seeking queries carry a `notices: ["medical_advice"]` flag for the UI layer.
- Snapshot builds stage into a temp directory, write checksummed files, keep the previous snapshot, and swap `ACTIVE.json` only after a complete build.
- Search thresholds (`semanticMinByLocale`, `lexicalMin`, `relativeGap`, …) are calibrated values documented in the Phase 1 report and re-validated in Phase 3; Phase 4 type boosts (`definitionBoost`, `exonToolBoost`, `maxRelatedLinks`) are documented in the Phase 4 report; Phase 7 lexical grace/rescue, rare-title match gate/doc rescue/boost and lay-term retrieval-only expansion (`src/search/expansions.js`) are documented in the Phase 7 report. Re-validate on main 180 + holdout 40 + regression 25 sets instead of silently changing them; never let expansion alter guardrails or generate answer text.
- Phase 7 release/ops rules: run `npm run verify:e2e`, `npm run test:retrieval:regressions`, `npm run verify:ui`, `npm run security:audit` before release; after an explicitly approved deployment run `node scripts/verify/phase7-live-smoke.mjs` (read-only smoke, never a load test). Never run load tests against the live site; staging load tests need an identified staging target + explicit permission. Cron install, real WordPress staging embed/CWV, kill-switch/rollback live drills and any deploy require separate explicit product-owner approval; never log raw queries.
- Phase 8 conversational/SEO rules: the assistant is source-grounded only — no new LLM/paid inference, no free-text medical answers; brief replies quote only the best API result's published `description` (≤240 code points, no synthesis across unrelated sources) plus max 5 source cards; insufficient sources ask for clarification/rephrase. Follow-up context lives only in page JS memory (`web/ui/conversation-core.js`), clears on page reload/New Conversation/language change, never carries personal/health details, and preserves exact NCT/exon/drug tokens. **Only** `localStorage` key `ddw-theme` (`light|dark|system`) is allowed; never store queries/chat/personal/health data in localStorage/sessionStorage/cookies/IndexedDB/server or logs; searches stay `POST /api/search` with no query/result URLs. Only the 10 canonical landing routes (`/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`) are indexable SSR pages with localized metadata/canonical/reciprocal hreflang/JSON-LD (strict CSP + SHA-256 hash, no `unsafe-inline`); `/en` 301 to `/`, trailing slash 301 canonical, valid legacy `?locale=` 301, invalid language paths real HTML 404, browser-language auto-redirect forbidden. `robots.txt` allows landing pages/CSS/JS and lists `Sitemap: https://ai.dmdwarrior.com/sitemap.xml` with no `Disallow` lines, so crawlers can read `X-Robots-Tag: noindex` on public non-landing URLs (Google Search Central compliant); `sitemap.xml` contains exactly the 10 canonical URLs; API/health/preview/embed/static/404 stay noindex. Run `npm run verify:phase8`, `npm run verify:ui`, `npm run verify:e2e`, `npm run security:audit` before release; after an explicitly approved Phase 8 deploy run `npm run verify:live:phase8` (read-only smoke, never a load test). Do not modify DMDWarrior.com sitemap/canonical/hreflang/WordPress SEO.

## End of every session

Update `PROJECT-STATUS.md` (current phase, checkpoint, approval status, completed work, pending tests, known issues, next safe step) and report in Turkish: changed files, test counts, pass/fail, measurements, risks, cost impact, and an explicit STOP awaiting approval when a gate is reached.

## Useful commands

```bash
npm test
npm run lint
npm run discover:sources
npm run fetch:sample
npm run index:sample
npm run inventory
npm run index:job -- --mode incremental --dry-run
npm run index:job -- --mode incremental
npm run enrich:apps
npm run index:build -- --version <new-version> --reuse-from phase4-full-v1
npm run index:coverage
npm run index:rollback -- --list
npm run cron:dry-run
npm run index:verify
npm run verify:model
npm run verify:apps
npm run verify:ui
npm run benchmark:ui
npm run benchmark:phase6
npm run security:audit
npm test
npm run lint
npm run start   # local API on 127.0.0.1:3000 (use HOST=0.0.0.0 behind a host proxy)
npm run build   # safe deployment build check; NEVER use index:sample as a deploy build
npm run deploy:package  # local runtime-package/ for server upload (git-ignored)
npm run test:retrieval
npm run test:retrieval:regressions
npm run test:retrieval:holdout
npm run verify:e2e
npm run verify:phase8
npm run verify:live:phase8   # only after approved deploy; read-only smoke
node scripts/verify/phase7-live-smoke.mjs   # historical Phase 7 live smoke; only after approved rollback/deploy
npm run benchmark
```
