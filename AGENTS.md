# AGENTS.md — DMDWarrior AI working rules

These rules apply to every agent/session working in this repository and complement
`PROJECT-SPECIFICATION.md`, which is the binding master specification.

## Start of every session

1. Read `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, and the latest phase report in `docs/phases/`.
2. Check `git status` and the current directory; do not redo already completed work.
3. Work only on the current phase. The seven original phases are complete; Phase 8 is the product-owner-approved extension for Conversational AI Experience & Multilingual SEO. Phase 9 (Automated Knowledge Synchronization & Advanced Search Intelligence) is the product-owner-approved current extension (30 December 2026); Phase 10+ is forbidden — never add or skip phases.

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
- Deployment: Hostinger build command is `npm run build` (or `npm ci`) and start command is `npm run start`. Never use `npm run index:sample`, `fetch:sample`, `inventory`, `index:job`, or `index:build` as deployment build steps. Runtime data (`model-cache`, `DATA_DIR/index`, `DATA_DIR/content/records`, `DATA_DIR/content/checkpoint`, `DATA_DIR/inventory`, `DATA_DIR/jobs`) is uploaded separately via `npm run deploy:package` / `npm run sync:package` (seed) and referenced with `DATA_DIR`/`MODEL_DIR`; never commit `local-data/`, `model-cache/`, `runtime-package/`, or `runtime-seed/`. See `docs/deployment/HOSTINGER.md` and `docs/deployment/AUTOMATED-INDEXING.md`. Persistent DATA_DIR/MODEL_DIR must survive deployments; seed import is non-destructive unless `--overwrite-existing` is explicit.
- Results must come only from the loaded snapshot: `id, type, locale, title, description, url, isLanguageFallback` plus optional `updatedAt` / `nctIds`, (Phase 4) allowlisted `trial` (studyTitle, sponsor, status, statusUrl), `termName`, `relatedLinks` (max 3, verified `https://dmdwarrior.com` snapshot links), and (Phase 9) optional `excerpt` (one complete verbatim sentence from the best-matching verified chunk, ≤240 code points; omitted when no safe sentence exists). Never expose scores, vectors, `app_contract`, definitions, mutation analysis or internal debug data in public responses.
- App source adapters (`src/indexer/sources/adapters/`) are read-only data contracts: Clinical Trials metadata/dates only from published JSON-LD/payload (never invent NCT/eligibility/status), Dictionary term/definition from `DefinedTerm`, Exon Tool only published page metadata + inventory-verified related links (no mutation analysis). A broken/unavailable app page must never break other content types.
- UI (Phase 5/8): every visible string must come from `web/ui/locales/*.json` (all 10 locales, identical key sets, no empty strings, Arabic `dir: "rtl"`, `zh-Hans`/`pt-BR` BCP47 for `zh`/`pt`); dynamic content must be written with `textContent`/DOM APIs (no HTML injection); widget CSS must stay `.ddw-*` scoped so it never changes WordPress styles; result URLs must pass `https://dmdwarrior.com` client-side validation. The WordPress embed stays a single Custom HTML block + `/embed/loader.js`; never edit live WordPress theme/plugin/page files; widget must not modify existing canonical/hreflang/head tags except appending its own external style/link/script. Brand logos/assets come only from the owner-supplied originals (resize only; do not redesign/recolor).
- Security/performance (Phase 6): exact https CORS allowlist (`ALLOWED_ORIGINS`, no wildcard/path; same-origin always allowed), strict CSP/security headers, `KILL_SWITCH`, concurrency gate (`MAX_CONCURRENT_SEARCHES`/`MAX_QUEUE_SIZE`/`QUEUE_TIMEOUT_MS`), bounded rate limiter and server timeouts; UI/embed assets live under `web/` and are served by Express (never put them back under `public/`, which Hostinger Passenger serves directly and bypasses app headers/CORS). Keep all direct dependencies exact-pinned; preserve offline model loading and zero runtime outbound network. Never log queries/bodies; no first-party app cookies/third-party fonts or CDNs; the only third-party client request is the consent-gated GA4 integration documented in Phase 9 rules (nothing loads or is sent before explicit visitor opt-in; after opt-in only host-only basic GA cookies `_ga`/`_ga_*` may be set). Run `npm run verify:ui`, `npm run benchmark:phase6`, `npm run security:audit` for Phase 6 evidence; no live/staging load tests without explicit permission.
- Browser-dependent checks (`npm run verify:ui`) are optional local audits (Chrome/Edge DevTools Protocol, no new dependency); `npm test` must stay deterministic and offline.
- Exact identifiers are hard guardrails: different NCT numbers, exon numbers or drug aliases must never be substituted for each other.
- The assistant never generates free-text medical answers; advice-seeking queries carry a `notices: ["medical_advice"]` flag for the UI layer.
- Snapshot builds stage into a temp directory, write checksummed files, keep the previous snapshot, and swap `ACTIVE.json` only after a complete build.
- Search thresholds (`semanticMinByLocale`, `lexicalMin`, `relativeGap`, …) are calibrated values documented in the Phase 1 report and re-validated in Phase 3; Phase 4 type boosts (`definitionBoost`, `exonToolBoost`, `maxRelatedLinks`) are documented in the Phase 4 report; Phase 7 lexical grace/rescue, rare-title match gate/doc rescue/boost and lay-term retrieval-only expansion (`src/search/expansions.js`) are documented in the Phase 7 report. Re-validate on main 180 + holdout 40 + regression 25 sets instead of silently changing them; never let expansion alter guardrails or generate answer text.
- Phase 7 release/ops rules: run `npm run verify:e2e`, `npm run test:retrieval:regressions`, `npm run verify:ui`, `npm run security:audit` before release; after an explicitly approved deployment run `node scripts/verify/phase7-live-smoke.mjs` (read-only smoke, never a load test). Never run load tests against the live site; staging load tests need an identified staging target + explicit permission. Cron install, real WordPress staging embed/CWV, kill-switch/rollback live drills and any deploy require separate explicit product-owner approval; never log raw queries.
- Phase 8 conversational/SEO rules: the assistant is source-grounded only — no new LLM/paid inference, no free-text medical answers; brief replies quote only the best API result's published `excerpt` (Phase 9 safe sentence) or `description` (≤240 code points, no synthesis across unrelated sources) plus max 5 source cards; insufficient sources ask for clarification/rephrase. Follow-up context lives only in page JS memory (`web/ui/conversation-core.js`), clears on page reload/New Conversation/language change, never carries personal/health details, and preserves exact NCT/exon/drug tokens. **Only** `localStorage` keys `ddw-theme` (`light|dark|system`) and `ddw-analytics-consent` (`granted|denied`) are allowed; never store queries/chat/personal/health data in localStorage/sessionStorage/cookies/IndexedDB/server or logs (after explicit GA opt-in only host-only `_ga`/`_ga_*` analytics cookies are allowed); searches stay `POST /api/search` with no query/result URLs. Only the 10 canonical landing routes (`/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`) are indexable SSR pages with localized metadata/canonical/reciprocal hreflang/JSON-LD (strict CSP + SHA-256 hash, no `unsafe-inline`); `/en` 301 to `/`, trailing slash 301 canonical, valid legacy `?locale=` 301, invalid language paths real HTML 404, browser-language auto-redirect forbidden. `robots.txt` allows landing pages/CSS/JS and lists `Sitemap: https://ai.dmdwarrior.com/sitemap.xml` with no `Disallow` lines, so crawlers can read `X-Robots-Tag: noindex` on public non-landing URLs (Google Search Central compliant); `sitemap.xml` contains exactly the 10 canonical URLs; API/health/preview/embed/static/404 stay noindex. Run `npm run verify:phase8`, `npm run verify:ui`, `npm run verify:e2e`, `npm run security:audit` before release; after an explicitly approved Phase 8 deploy run `npm run verify:live:phase8` (read-only smoke, never a load test). Do not modify DMDWarrior.com sitemap/canonical/hreflang/WordPress SEO.
- Phase 9 automation/search rules: H1 = `AI-Powered Duchenne Information Assistant` + approved 9 localized equivalents, productName `DMDWarrior AI` retained, one H1, SSR/client identical, SEO Title/Meta Description updated 30 December 2026 with owner-approved multilingual metadata (canonical/hreflang/sitemap/robots/OG image/JSON-LD structure unchanged). All indexing scripts resolve `DATA_DIR`/`MODEL_DIR` via `src/config/paths.js`; never hardcode repo-local data paths in cron jobs. Durable record store + pending comparison against active snapshot must replay changes even when sitemap has no new change; periodic reconciliation (`reconcileAfterHours`, default 168h) never delays new/updated content; snapshot build -> validation -> atomic activation under index ops lock; LAST_GOOD.json recovery and hot reload must keep old engine on candidate failure; temporary/unverified redirects and 5xx/401/403 never delete content; permanent redirect removal only when target is verified in inventory; seed import is non-destructive. Job reports contain operational counters only (never raw queries/personal data) and logs rotate. `/api/search` accepts optional `sourceType` (`all|article|clinical_trial|dictionary|tool`, default `all`, backward compatible), optional response `excerpt`; filters and follow-ups in UI are in-memory only (no URL/storage), max 3 localized follow-ups, no suggestions from personal/health queries. Cron (every 4h initially), live seed upload, deploy, live config changes and tests against live require separate explicit approval; no live load test. Gate 9 is not complete until Hostinger cron is verified active, a real scheduled run discovers/indexes a real new or updated DMDWarrior content item, it becomes live without manual deployment, live search finds it, and Relevant Source Excerpts works live. Run `npm run verify:phase9`, `npm run verify:ui`, `npm run verify:e2e`, `npm run test:retrieval`, `npm run test:retrieval:holdout`, `npm run test:retrieval:regressions`, `npm run security:audit` before release. **GA4 (Phase 9 extension):** shared property `G-K8M49QXNXQ` from `data/google-analytics.json`; standalone canonical landing routes only (`https://ai.dmdwarrior.com`, https, no query/hash), never WordPress embed/preview/API/static; `GET /api/analytics-consent` is eligibility only (fail-closed on disabled/invalid config, `Sec-GPC:1`, `dmd_exclude_ga=1`, `GA_EXCLUDED_IPS`) and explicit localized visitor opt-in is required before `gtag.js` is created; choice is remembered in `localStorage` key `ddw-analytics-consent` (`granted|denied`) and the localized footer "Analytics settings" control must let visitors change it later (withdraw disables `ga-disable-G-...`, consent update denied, removes host-only `_ga`/`_ga_*` cookies); after opt-in only basic analytics cookies are allowed (`cookie_domain:'none'`, `cookie_flags:'SameSite=Lax;Secure'`), ad/personalization/functionality storage denied, Google signals/remarketing disabled; outside links are click-suppressed and standalone composer has no `<form>`/query URL so Enhanced Measurement cannot capture form/site-search/outbound-click/result-link data; single `send_page_view:false` config + one whitelisted manual `page_view` (canonical `page_location`, origin-only `page_referrer`, safe title, locale); CSP adds exact GA origins only on enabled landing pages with no `unsafe-inline`/`unsafe-eval`/`*`; never send queries, chat, health/genetic/exon/mutation data or result content. Run `npm run verify:analytics` (real gtag.js audit) and keep GA Admin Enhanced Measurement form/site-search/outbound-click + Ads/remarketing/signals review in the deploy checklist; if shared stream settings block safe measurement, request separate web data stream approval.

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
npm run sync:live -- --dry-run
npm run sync:status
npm run sync:package
npm run sync:import -- --seed runtime-seed --data-dir <DATA_DIR> --dry-run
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
npm run verify:analytics
npm run verify:phase8
npm run verify:phase9
npm run verify:deploy-safety
npm run benchmark:phase9
npm run verify:live:phase8   # only after approved deploy; read-only smoke
npm run verify:live:phase9   # only after approved Phase 9 deploy; read-only smoke
node scripts/verify/phase7-live-smoke.mjs   # historical Phase 7 live smoke; only after approved rollback/deploy
npm run benchmark
```
