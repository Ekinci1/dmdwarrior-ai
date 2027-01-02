# Phase 9 - Full-Content Indexing, Coverage & Regulatory Context Report

Date: 2 January 2027
Status: **Cron Job deleted by product owner via hPanel (Cron inactive; wrapper preserved; do not auto-create). Live code `186d71a` / deploy `01a2d692-3624-7591-bfc5-f68bb173eb6a`; snapshot `live-20270101T081714Z`; 300 durable adaptive upgrades, pending 300, 300 records/9,040. 15:17 run final `interrupted/deadline_exceeded` phase build, 838,377 ms total (overrun 538,377 ms = 838,377 - 300,000). CPU protection/precheck implementation, stage profile and 10/25/50/75/100 benchmark complete; normal migration benchmark running/pending; conditional production deploy approval applies only if all prechecks PASS. Gate 9 OPEN.**
Scope: local-only work on a production snapshot copy and local raw HTML cache; production app, record store, snapshot, Cron Job configuration, WordPress, Cloudflare, GA4 and the existing 12:22 automation were not modified. Cost impact: **0 USD** (no paid API/service/plan upgrade). Phase 10/11 not started; all 43 Phase 10 backlog items and the DeepSeek strategic feasibility scope preserved.

## 1. Executive summary

- **Root cause of the regulatory false negatives:** the previous fixed `maxChunks: 5` cap silently dropped article tails (for example the explicit "FDA ... EMA ... MHRA ... NMPA have all authorized AGAMREE" sentence), and `context-match.js` rejected coordinated agency lists by requiring the queried agency to be the single nearest agency to one action cue; it also inspected only the first matching topic sentence.
- **Fix implemented locally:**
  - deterministic adaptive full-content chunking (`adaptive-full-v1`) with boilerplate cleaning, sentence/paragraph boundaries, Chinese character budget, controlled overlap only on overlong segments, bounded safety cap with explicit truncation metadata;
  - per-record coverage metadata and `chunking_version` + `chunk_manifest_hash`; progressive, checkpointed migration detection even when sitemap `lastmod` is unchanged; vector reuse and existing atomic activation/LAST_GOOD/rollback protections preserved;
  - clause-level regulatory action evidence with coordinated agency lists, actor/drug/action association, negation/pending/assessment/rejection/opinion/approval/reimbursement/orphan/safety-alert separation; no hardcoded drug-specific solutions;
  - generic 10-locale regulatory patterns and validation; tightened safety-alert detection (generic side effects are not safety alerts).
- **Coverage audit (all 9,040 production snapshot documents, exact raw HTML):**
  - before: 40,785 chunks, compact coverage avg **65.63%**, min **5.01%**, **6,382** docs with meaningful truncation (6,382 by <98.5% threshold; 7,044 reached the 5-chunk cap), 20,646,651 chunk characters for 44,257,881 extracted main characters;
  - after: **84,307** chunks (+43,522), **100.00% coverage in all 9,040/9,040 documents**, **0 truncated**, max 93 chunks in a single article (within safety cap 128), 575,983 boilerplate characters removed (cleaning is explicit, not silent);
  - migration embedding estimate: **25,944 chunks reusable** from the active snapshot, **58,363 chunks need new embeddings** (30.77% reuse).
- **Storage/resource impact:** snapshot size estimate 218.22 MB -> 308.04 MB (+89.8 MB, mostly vectors +66.8 MB and larger chunks/excerpts/lexical index); storing normalized full main text in records would cost **+58.25 MB JSON** but is not needed because chunks cover 100% of cleaned content; actual built snapshot size and measured CPU/RAM/latency are in the resource benchmark artifact.
- **Gate 9 remains open:** scheduled post-deploy cron verification (`12:17` and `16:17` UTC on 2 January 2027) and explicit owner approval for commit/push/deploy/migration are still required.

## 2. Adaptive full-content chunking

Files: `src/indexer/normalize/chunk.js`, `src/indexer/page-processor.js`.

- `CHUNKING_VERSION = "adaptive-full-v1"`; `chunkTextFull()` returns dynamic chunks plus metadata:
  `chunking_version`, `main_text_chars`, `content_chars`, `indexed_chars`, `coverage_percentage`, `chunk_count`, `chunk_truncated`, `truncation_reason`, `max_chars`, `max_chunks_safety`, `overlap_chars`.
- Records store top-level equivalents (`chunking_version`, `chunk_manifest_hash`, `main_text_chars`, `raw_main_text_chars`, `removed_boilerplate_chars`, `content_chars`, `indexed_chars`, `coverage_percentage`, `chunk_count`, `chunk_truncated`, `truncation_reason`).
- Max characters: 700 (other locales), 420 (`zh`); safety cap 128 chunks (documented boundary; any residual truncation is reported, never silent); overlap only when splitting a single overlong unit (bounded to maxChars/3, default 80).
- Boilerplate cleaning removes share widgets, related-link brackets, navigation/table-of-contents headings, and anchored CTA/support/follow lines while preserving substantive sentences (tests cover words like "risk" and "donate" inside real sentences). Raw extracted length is retained for auditability.
- Sentence splitting is abbreviation-aware (`U.S.`, `U.K.`, `Dr.`, decimals) and supports all 10 locales' punctuation (`。！？؟।` etc.); Chinese chunks respect the 420-char budget and sentence boundaries.
- Legacy `chunkText(text, {maxChunks})` wrapper remains for backwards compatibility; production `processPageToRecord` uses `chunkTextFull` with the safety cap (no fixed 5-chunk loss).

## 3. Full 9,040-document coverage audit

- Script: `scripts/verify/phase9-content-coverage-audit.mjs`
- Artifact: `docs/phases/artifacts/phase9-content-coverage-audit.json`
- Input: production snapshot copy `live-20270101T081714Z` (9,040 docs / 40,785 chunks) + local raw HTML cache (9,030 pages) + 10 read-only fetched MAD dictionary pages stored in temp (exact source; not committed). No production writes.

| Metric | Before (deployed) | After (`adaptive-full-v1`) |
|---|---:|---:|
| Documents audited (exact raw HTML) | 9,040 | 9,040 |
| Estimated/no raw source | 0 | 0 |
| Total chunks | 40,785 | 84,307 |
| Chunk text chars | 20,646,651 | 43,572,583 |
| Raw extracted main chars | 44,257,881 | 44,257,881 |
| Cleaned indexable main chars | - | 43,682,514 |
| Compact content chars (non-whitespace) | 44,257,881 raw | 37,572,942 |
| Indexed compact chars | ~29,047,000 (see artifact) | 37,572,942 |
| Coverage avg (compact) | 65.63% | 100.00% |
| Coverage min | 5.01% | 100.00% |
| Full coverage docs | - | 9,040 / 9,040 |
| Truncated docs (<98.5% compact) | 6,382 | 0 |
| Reached 5-chunk cap | 7,044 | n/a (max 93 chunks, cap 128) |
| Max chunks per document | 5 (cap) | 93 (`article:fr:psychological-support-in-duchenne-muscular-dystrophy`, 55,553 cleaned chars) |
| Removed boilerplate chars | - | 575,983 |

Per-locale coverage (all exact raw HTML, 904 docs per locale):

| Locale | Before chunks | Before truncated docs | Before avg coverage | Before min coverage | After chunks | After avg/min | After truncated |
|---|---:|---:|---:|---:|---:|---:|---:|
| ar | 4,000 | 617 | 72.43% | 7.14% | 7,245 | 100% / 100% | 0 |
| de | 4,177 | 706 | 59.69% | 5.37% | 9,387 | 100% / 100% | 0 |
| en | 4,088 | 661 | 65.83% | 5.62% | 8,092 | 100% / 100% | 0 |
| es | 4,173 | 703 | 58.83% | 5.08% | 9,539 | 100% / 100% | 0 |
| fr | 4,193 | 710 | 57.66% | 5.01% | 9,801 | 100% / 100% | 0 |
| hi | 4,111 | 671 | 64.44% | 5.63% | 8,661 | 100% / 100% | 0 |
| pt | 4,150 | 687 | 61.56% | 5.55% | 9,063 | 100% / 100% | 0 |
| ru | 4,171 | 694 | 61.20% | 5.28% | 9,309 | 100% / 100% | 0 |
| tr | 4,128 | 671 | 63.34% | 5.61% | 8,675 | 100% / 100% | 0 |
| zh | 3,594 | 262 | 91.35% | 12.83% | 4,535 | 100% / 100% | 0 |

By source type: articles 4,180 docs (before 17,959 chunks / 2,339 truncated -> after 41,259 chunks, 0 truncated); clinical trials 520 docs (2,538 / 418 -> 4,244 / 0); dictionary 3,950 docs (19,606 / 3,625 -> 38,124 / 0); tools 390 docs (682 / 0 -> 680 / 0). Full per locale × source cells (`by_locale_type`) include total, exact/estimated, fully/partially indexed docs, indexed/uncovered compact chars, avg/min coverage, cap/truncated counts, before/after chunks, max chunks per doc and full-text storage JSON bytes. Every cell has `after.fully_indexed_docs = documents`, `after.partially_indexed_docs = 0`, `after.uncovered_chars = 0`, `after.coverage_avg = 100`, `after.coverage_min = 100`, `after.truncated_docs = 0`, `exact_raw_html = documents`, `estimated_no_raw = 0`.

## 4. Storage and resource impact

### 4.1 Normalized full main text in the record store
- Measured JSON cost if `main_text` were duplicated in every record: **61,080,310 bytes (~58.25 MB)** across 9,040 records (plus record serialization overhead).
- Decision: **do not duplicate normalized full main text** in the record store. Kept chunks cover 100% of cleaned main content and coverage metadata proves it; this avoids roughly +58 MB resident disk and extra JSON parse/write cost during every atomic record update. The measured impact is documented here for traceability and can be revisited if owner prefers full-text storage.

### 4.2 Snapshot/chunk growth estimates (from audit)
- Vectors (f32 runtime, 384 dims): 62,645,760 bytes -> **129,495,552 bytes (123.5 MB)** (+66.8 MB).
- Chunks JSON estimate: **~87.7 MB** (from 43.0 MB) — chunks text bytes 29.66 MB -> 60.43 MB.
- Excerpts sidecar estimate: **~60.4 MB** (from 29.7 MB).
- Lexical index estimate: **~34.6 MB** (from 17.0 MB).
- Estimated snapshot total: **~308.0 MB** vs **~218.2 MB** (+~89.8 MB, +41%).
- Embedding plan: **25,944 / 84,307 (30.77%)** active vectors reusable by `sha256(title + "\n" + chunk.text)`; **58,363 new embeddings** required if migrated in one full pass.
- **Measured actual impact** (`docs/phases/artifacts/phase9-full-coverage-resource-benchmark.json`, local isolated child processes, no live/staging load test):
  - Snapshot disk: **158.48 MB -> 313.91 MB** (+155.43 MB; local snapshot copy sizes; vectors/chunks/excerpts/lexical all grew with 84,307 chunks); record store disk: **55.85 MB -> 101.34 MB** (+45.49 MB) because records now store the full chunk list; **no duplicate normalized full main text**.
  - One-changed-chunk incremental build + validation + promotion: **19.7 s -> 34.6 s**; build RSS peak **835 -> 1,183 MB**. Cold start: **1.29 s -> 1.71 s**, RSS peak **537 -> 717 MB**. Hot reload: **315 -> 727 ms**.
  - Search latency (120 fixed multilingual queries x2): p50 **26.1 -> 36.5 ms**, p95 **63.8 -> 162.8 ms**, p99 **134.6 -> 253.2 ms**. Concurrent search during an incremental sync build: p95 **86.6 -> 209.8 ms**; combined two-process peak RSS **1,549 -> 2,028 MB**, below the **6,144 MB** Hostinger Cloud Professional RAM limit.
  - Full migration build (one-shot, not recommended): **1,851,092 ms (~30.85 min)** total: 58,363 new embeddings **1,827,070 ms**, lexical build **11.86 s**, records load 1.8 s, stage/verify 1.7 s, model load 3.2 s; validation **26/26 PASS**; phase RSS peak ~788 MB; cost **0 USD**. Because the one-shot embedding pass exceeds the 5-minute cron budget, progressive migration (and/or explicit owner-approved batch sizing) is required; interrupted batches keep durable records/checkpoint and resume.

## 5. Production-safe migration plan (not executed in production)

Safety invariants preserved: no production writes during this work; snapshot/records/checkpoints/LAST_GOOD/rollback untouched; migration requires separate product-owner approval.

1. **Deploy code first (approved deploy only):** new code writes `chunking_version=adaptive-full-v1` for any new/updated record; existing records remain untouched until refreshed. No snapshot activation happens at deploy time.
2. **Affected content detection:** `needsChunkingUpgrade(record)` flags published records whose `chunking_version` differs from `adaptive-full-v1`, or `chunk_truncated=true`, or `coverage_percentage < 100`, or missing chunks. `planIndexJob` emits `refresh:chunking_version_upgrade` even when sitemap `lastmod` is unchanged.
3. **Progressive & resumable progress:** overall cron batch `maxPages=300` and **progressively capped migration batch is 300 documents per run by app default (product-owner approved 2 January 2027; do not increase beyond 300)**; production wrapper `--max-pages 300` and current 4-hour Cron schedule are unchanged through Gate 9A/deploy. New content (`add`) and real updates keep priority 0/1 ahead of migration (priority 2), so new/updated pages consume the shared page budget first; the unchanged sync deadline still bounds execution. 9,040 docs / 300 per run = ~31 runs (~**5.2 days** at 4-hour cron; ~**31 hours / ~1.3 days** under the separately approved temporary post-deploy hourly schedule `17 * * * *`, actual ETA recalculated from first three hourly runs). Each successful page atomically writes its new record (durable checkpoint) and advances; interrupted/deadline-approached runs checkpoint remaining work and resume from remaining records during the next scheduled Cron Job, with no partial snapshot activation. Records already on the current chunking version are not re-queued solely for permanent safety-cap truncation or <100% coverage (no refresh loop); repeated blocked migration fetches (>=5 in a run) halt migration safely with `migration_halted_repeated_blocked` and no partial snapshot activation; transient vs blocked vs permanent 404/410 failures are reported separately; permanent coverage exceptions remain visible and are not counted as migrated.
4. **Only affected content is fetched:** unaffected records with current version and 100% coverage skip by existing lastmod logic. `pending` comparison detects version/chunk manifest/chunk count differences so a snapshot is built even when sitemap lastmod is unchanged; existing durable pending state replays after build/validation failures without waiting for new sitemap change.
5. **Embedding reuse:** `buildIncrementalSnapshot` reuses vectors by `sha256(title + "\n" + chunk.text)`; unchanged chunks from existing documents retain vectors; only new/changed chunks are embedded. Across the full migration, ~30.8% of new chunks can be reused (higher where chunk boundaries stayed identical); each per-batch run reuses most of the previous snapshot.
6. **Atomic activation & rollback:** candidate snapshot is staged, checksum-verified, validated (schema, vectors, URLs, counts, duplicate/count/drop limits, excerpts, embedding compatibility), then promoted and `ACTIVE.json` swapped under `index.ops` lock. Runtime hot reload replaces engine only after successful load; failed/corrupt candidates keep previous engine/snapshot. `LAST_GOOD.json` is only updated by a runtime after loading the new snapshot; previous snapshots remain for rollback; `scripts/index/rollback.mjs` unchanged.
7. **No overlap:** sync uses `sync.lock`; promotion/activation and cold/hot runtime takeover use `index.ops` lock; migration uses the same sync path/locks as cron, so manual migration and cron cannot overlap; interrupted or lock-busy runs report and leave durable state for the next run.
8. **Batch sizing note from measured benchmark:** total new embeddings 58,363 took **30.85 min** locally (~31 ms wall/embedding at q8 on this machine, ~0.24 s CPU/chunk). The approved migration batch is **300 documents per run** (approved 2 January 2027; ~1,938 new chunks average, ~60 s embed locally + ~35 s build/validation + ~105 s fetch ≈ **3.3 min local**); this is app-enforced via `migrationMaxPages=300` while respecting the existing total `maxPages=300` and unchanged sync deadline. Hostinger shares resources with 9 sites and local benchmarks are not capacity guarantees; monitor the first three migration runs (CPU, peak RSS, total hosting RAM consumption, sync/embedding duration, migrated/remaining docs, pending, disk, search availability, HTTP errors) and stop safely with a lower batch recommendation if resource consumption/execution time becomes unsafe; do not increase beyond 300. The one-shot full migration (9,040 pages in one run) is **not approved/recommended** (fetch + 30.85 min embedding exceeds the deadline).
9. **Suggested owner-approved rollout (after deploy):**
   - local verification only until approval (done);
   - optionally trigger/allow one approved sync batch and inspect `report.migration` (`planned_upgrades`, deferred) + `report.plan.reasons["refresh:chunking_version_upgrade"]` + snapshot validation/pending/counters; do not force-rebuild/seed;
   - monitor each run's RSS/CPU/duration, snapshot size, pending count, `LAST_GOOD`/`ACTIVE` consistency, failures; expected per-run incremental build ~seconds to tens of seconds with all old vectors reused, plus fetch time for 300 pages (~2-3 minutes at 350 ms spacing), below the 6,144 MB Hostinger RAM limit and 4-hour interval;
   - verify target false negatives (`AGAMREE EMA approval`, `AGAMREE MHRA approval`) live after the relevant target article record is refreshed (or after migration completes for all 10 locales) with low-volume read-only checks;
   - stop/rollback if validation fails, RSS/CPU or pending grows unexpectedly; rollback code/snapshot to recorded targets.

## 6. Regulatory context matching improvements

File: `src/search/context-match.js` (no drug-specific branches; 10-locale patterns; deterministic/offline).
- **Coordinated agency lists:** sentence clause-level extraction associates every agency in a coordinated list ("FDA ..., EMA ..., MHRA ..., NMPA have all authorized") with the shared action; Swissmedic approval + incidental EMA assessment remains rejected for EMA approval.
- **All relevant sentences:** scans all sentences/clauses of every chunk and collects the best qualifying evidence/passage, not just the first match.
- **Action taxonomy:** distinguishes `final_authorization`, `positive_opinion` (CHMP/EMA recommendation), `assessment` (evaluation/review), `pending` (submission/priority review/conditional/intermediate step), `rejection` (rejected/negative opinion/not approved), `orphan_designation`, `reimbursement`, `safety_alert`, generic `safety`, `distribution`, `clinical_trial`. EC final authorization requires EC actor; EMA recommendation is not accepted as EC final decision; pending/rejected/assessment classes do not satisfy approval queries; dedicated queries (`pending approval`, `regulatory rejection`, `regulatory assessment`, `CHMP positive opinion`, `EMA assessment`) select their own class.
- **Negation & agency/drug mixing:** negation windows per clause prevent "not approved" from satisfying approval; clause/action/drug association prevents another drug's agency decision from satisfying the queried drug; multi-drug sentences with conflicting actions are separated by nearest action/agency association.
- **Safety alert tightening:** generic risk/side-effect mentions stay in generic `safety`; `safety_alert` requires alert/warning/update/recall/monitoring advice, so `AGAMREE safety alert` remains a true negative. Localized paraphrase variants (e.g., "mise à jour sur la sécurité des médicaments", "обновление информации о безопасности", "تحديث هام بشأن سلامة الأدوية") are recognized, and explicit primary title/description metadata is also evaluated as a source-grounded context statement (question-like metadata excluded; primary-only evidence never becomes an excerpt).
- **Regulator guidance vs marketing approval:** NICE/HTA-style recommendations are classified as `recommendation`, accepted for regulator-only guidance queries but never as marketing approval.
- **Reimbursement precision:** procedural future text ("once authorization is granted, decisions about price and reimbursement will take place at Member State level") and geographic "covered by the approval/agreement" wording are rejected; reimbursement requires an actual reimbursement/reimbursement-plan/insurance-coverage statement. Standard negative forms such as "unmet need" (Turkish `karşılanmamış`) do not match reimbursement.
- **Safe excerpts:** context passage is chosen only from an accepted evidence sentence that is a complete verbatim sentence <=240 code points within a single chunk; if no safe sentence exists (for example the 285-code-point coordinated sentence and no shorter MHRA-specific sentence), the source is returned with safe `null` excerpt instead of a wrong-agency or synthesized sentence. Direct-title matches receive a small context-score boost so a country/agency-specific source (e.g., UK approval article) is preferred over an incidental description mention.

## 7. False-negative validation (7 no_results scenarios)

Script/artifact: `scripts/verify/phase9-gate9-false-negative-validation.mjs` -> `docs/phases/artifacts/phase9-gate9-false-negative-validation.json`. **7/7 scenarios pass; 0 false positive, 0 false negative.**

- `no_results` results are never auto-passed: every scenario is classified using before (deployed snapshot) / after (full-coverage snapshot) engine results and an independent source-existence scan (all en documents mentioning a verified drug alias are context-evaluated).
- Classifications include `true_positive`, `true_negative`, `false_positive`, `false_negative`, `insufficient_indexed_coverage`, `ambiguous_regulatory_context`.

| Scenario | Before (deployed) | After (full coverage) | Classification before -> after |
|---|---|---|---|
| `AGAMREE EMA approval` | no_results | **ok** target article `article:en:what-is-agamree-vamorolone-what-is-agamree-used-for`, excerpt `[Source: EMA ] AGAMREE is currently approved...` | insufficient_indexed_coverage -> true_positive |
| `AGAMREE MHRA approval` | no_results | **ok** target article, safe null excerpt (only MHRA sentence is 285 code points > 240 limit) | insufficient_indexed_coverage -> true_positive |
| `DUVYZAT orphan designation` | no_results | **ok** `dictionary:en:orphan-drug-designation`, excerpt `The FDA granted givinostat orphan designation for Duchenne and Becker muscular dystrophies on April 12, 2013.` | insufficient_indexed_coverage -> true_positive |
| `AGAMREE PMDA approval` | no_results | no_results | true_negative -> true_negative |
| `AGAMREE safety alert` | no_results | no_results | true_negative -> true_negative |
| `AGAMREE reimbursement France` | no_results | no_results | true_negative -> true_negative |
| `DUVYZAT reimbursement` | no_results | no_results | true_negative -> true_negative |

**Important re-evaluation correction:** the earlier audit assumed `DUVYZAT orphan designation` had no valid source because the old truncated dictionary index did not expose the page tail. Full raw-HTML coverage shows the published `dictionary:en:orphan-drug-designation` page contains an explicit verified sentence ("The FDA granted givinostat orphan designation for Duchenne and Becker muscular dystrophies on April 12, 2013."), plus localized equivalents (verified in fr/tr too). Leaving it as `no_results` would be a false negative caused by insufficient indexed coverage. The engine now confirms chunk-only drug context for a generic Dictionary term when the matched clause itself contains drug + topic (while preserving primary-mention requirements for drug/agency article queries), and the source and verbatim excerpt are returned. The remaining 4 scenarios are true negatives (0 source matches in the full-corpus scan).
- Before: 3 `insufficient_indexed_coverage` + 4 `true_negative`. After: 3 `true_positive` + 4 `true_negative`; `false_positive = 0`, `false_negative = 0`, `ambiguous_regulatory_context = 0`.

## 8. Local validation & regression results

All tests/validations ran locally/offline on the simulated full-coverage snapshot (`full-coverage-v1`, 9,040 docs/84,307 chunks) or the existing local regression snapshot; **no live/staging load test** and **no production write**.

- `npm test`: **353/353 PASS** (including new chunking/coverage, migration, context-match, last-20%-tail tests); `npm run lint`: **0**; `npm run build`: **OK**.
- 405 drug queries (`docs/phases/artifacts/phase9-full-coverage-drug-analysis.json`, full-coverage snapshot): **405/405** — brand intents 160/160 dictionary top-1, active-ingredient intents 160/160, simple names 80/80, advice 5/5; all present excerpts valid (352/400 queries have excerpt, 48 safe null fallbacks; excerpt count improved vs old 310/400); no forbidden public fields.
- Regulatory context (`docs/phases/artifacts/phase9-gate9-regulatory-context-validation.json`, full-coverage snapshot): **213/213 PASS** — matrix 160/160, localized agency checks 33/33, personalized advice 20/20 (all carry `medical_advice`, 0 excerpts); all 112 present excerpts safe/verbatim. EMA/MHRA target queries now pass in all 10 locales; Duvyzat reimbursement remains true negative; Duvyzat orphan dictionary example passes.
- MAD/SAD (`docs/phases/artifacts/phase9-gate9-mad-sad-full-coverage.json`, full-coverage snapshot): MAD **30/30** top-1, 30/30 single source, 29/30 safe excerpt, 30/30 no SAD/unrelated; SAD **10/10** top, 10/10 no MAD/unrelated; all excerpts valid. (Old live FAIL baseline 21/30 top in live-search artifact; current code passes 30/30 locally and earlier live acceptance artifact shows 30/30 after deploy.)
- Retrieval main: hybrid/lexical/semantic positives **100/100** each, exact 50/50 each, irrelevant 10/10 (lexical 7/10 existing), absent NCT 10/10, advice 10/10. Holdout: **20/20 positives + 20/20 irrelevant** in all three modes. Phase 7 regressions: **25/25** all three modes.
- Answer quality: dev **120/120**, holdout **60/60**. Concepts: dev **320/320**, holdout **108/110** (existing FR/DE gap). Relevance audit **310/310** (0 date/false-positive/missed), consistency **80 queries / 8 groups / 8 passed**.
- `verify:phase9`: **55/55**; `verify:phase8`: **119/119**; `verify:e2e`: **96/96 + 25/25** (dry-run check updated to accept either migration refresh for legacy records or no-op skip after migration); `verify:ui`: **126/126** (LCP 52 ms, CLS 0, INP 32 ms); `security:audit`: PASS (0 vulnerabilities/secrets/third-party/outbound; 0 USD); `verify:deploy-safety`: `allPass: true`, `unchanged: true`.
- Resource benchmark: `docs/phases/artifacts/phase9-full-coverage-resource-benchmark.json` (numbers in section 4).
- Coverage audit artifact: `docs/phases/artifacts/phase9-content-coverage-audit.json` (all 9,040 documents exact raw HTML, audit_sha256 recorded).

## 9. Scheduled Cron verification

**PENDING — Gate 9 remains open.** The two scheduled Cron Job runs after the owner-created Cloudflare SBFM exception are `12:17` and `16:17` UTC on 2 January 2027. They must be verified read-only on production after their scheduled times: both reports must have `trigger: "cron"` and `status: "success"`, sitemap index/child/public content accessible (no HTTP 403), source IP consistent, snapshot integrity/ACTIVE/LAST_GOOD unchanged or correctly advanced, and automatic discovery/indexing behavior proven. The existing 12:22 automation must remain untouched. A separate session wake-up check was scheduled for **16:22 UTC** (session automation only; no production cron change); the existing 12:22 automation will wake the session for the 12:17 check. No production sync, force rebuild, cron config/Cloudflare change, deploy or migration was performed in this session.

## 10. Pre-deployment safety checks (local, 2 January 2027)

Artifacts: `phase9-coverage-method-check.json`, `phase9-embedding-token-coverage.json`, `phase9-pre-deployment-safety.json` (16/16 checks PASS, including verified hPanel disk quota), `phase9-rollback-compatibility.json` (PASS), `phase9-pre-deployment-acceptance-matrix.json` (pre-deployment checks PASS; Cron runs pending).

- **Coverage measurement consistency:** apples-to-apples cleaned-normalized-source comparison preserves the conclusion: before Method B (cleaned old chunks / cleaned main) avg **64.84%**, min **4.49%**, 6,581 truncated docs; original Method A avg 65.63%, min 5.01%, 6,382 truncated; nominal-with-whitespace before avg 65.27%, min 4.99%. After compact union coverage **100.00%** min, 0 metadata/audit/chunk-count mismatches. Boilerplate removal (575,983 chars) is explicit and accounted for; overlap excess is only **2,284 chars across 28 docs** (max 198) and is excluded by union/source-span coverage — a naive chunk-sum metric would incorrectly exceed 100% on those 28 docs. Whitespace/nominal after min 91.62% is solely newline/space collapse for Chinese, not missing content.
- **Embedding token coverage:** real local E5 tokenizer (including `passage: ` prefix and special tokens, `truncation:false`) checked all **84,307** chunks across 10 locales — max input **372 tokens** (limit 512), max chunk-only 333 tokens, **0 over limit**; per-locale maxima 345-372. Embedder now uses `truncation:false` and a `assertTokenLengthWithinLimit` guard that throws instead of silently truncating; `npm test` covers the guard.
- **Snapshot retention:** simulated 70 progressive migration runs with keep=5; max live snapshots kept **7** (5 non-protected + ACTIVE + LAST_GOOD), protected baseline snapshots preserved, stale temp dirs removed; estimated live snapshot ceiling ~**2,197 MB** at 313.91 MB/snapshot plus protected baselines. Conservative total peak storage estimate **~3,239 MB (~3.16 GB)** including snapshots, record store, backups, model cache, temp staging and runtime extras. **Hostinger account disk quota verified via product-owner-provided hPanel evidence (2 January 2027):** total quota 250 GB, current usage 8.79 GB, available 241.21 GB, inode limit 3,000,000, used inodes 152,021, available 2,847,979 — sufficient for the estimated peak (headroom ~238 GB); recorded in `phase9-gate9-pre-deploy-baseline.json` with `accountDiskQuota.verified=true`. The shared-host `df` 8.9 TB value remains distinct and is not used as account quota.
- **Migration loop protection & permanent coverage exceptions:** current-version records with permanent safety-cap truncation, coverage<100 or empty chunks are not re-queued (no refresh loop); legacy version mismatch refreshes once; CPU-protected progressive migration default cap 50 (emergency start config supersedes earlier 300; total-page limit and new-content priority verified); repeated blocked fetches halt migration safely without snapshot activation or data loss; 404/410 permanent removal, 503 transient keep, 403 blocked keep are separated and reported. **Coverage exceptions remain visible** in `migration_progress.coverage_exceptions` (`document_id`, `reason`, `coverage_percentage`, `chunk_truncated`, `truncation_reason`, `chunk_count`) and are counted as `coverage_exception_documents` / `unresolved_documents` / `blocking_coverage_exceptions`; they are **not** counted in `migrated_documents`/`fully_covered_documents`; `coverage_gate_ready` stays false until none remain. Unresolved critical coverage defects block final Gate 9 acceptance.
- **Regulatory context & no_results wording:** EMA assessment rejected for EMA approval; CHMP opinion/recommendation rejected for EC final authorization while accepted for EMA-named queries; EC final authorization only satisfies EC/approval; ambiguous Swissmedic+EMA assessment attribution not promoted to EMA approval. All 10 locale `noResultsTitle` and `assistantNoResults` now explicitly scope no_results to DMDWarrior sources/content (not a worldwide absence claim).
- **Runbook corrections (2 January 2027):** primary rollback target is the actual preceding working production deployment `4c99d2a` / `01a2d4e7-cc4f-76c0-9884-0407a1648d72` (secondary emergency only `25695ca` / `01a2cd8a-...`), with code/snapshot/record-store compatibility verified locally (`phase9-rollback-compatibility.json`); pre-deployment baseline is now explicitly preliminary and must be refreshed immediately before backup/deploy (do not assume 9,040 records; verify backup integrity against actual production inventory); migration batch updated to **300 documents/run** (2 January 2027 approval; do not increase beyond 300), Cron 4h, sync deadline unchanged, temporary RAM 12,288 MB, permanent RAM acceptance limit 6,144 MB, additional monthly budget 0 USD, 43 Phase 10 backlog items and DeepSeek feasibility scope preserved; wait for both scheduled Cron verification results before any production write.

## 12. Updated Phase 9 status table and roadmap (2 January 2027, 16:40 UTC)

| Area | Current status | Evidence / notes |
|------|----------------|------------------|
| Live code | **LIVE** — commit `186d71a`; Hostinger deploy `01a2d692-3624-7591-bfc5-f68bb173eb6a` | Deploy log `2027-01-02_13-23-57_deploy.log`; build OK; health 200 |
| Live snapshot | **ACTIVE** — `live-20270101T081714Z` (9,040 docs / 40,785 chunks, hybrid, modelReady true) | ACTIVE/LAST_GOOD consistent; retention 5; wrapper sha256 unchanged |
| Cron | **DELETED by product owner via hPanel — Cron inactive; wrapper preserved** | Do not auto-create Cron; other Cron Jobs untouched; exact wrapper command/schedule to be provided for owner re-creation after deploy + smoke; first scheduled recovery run needs separate owner approval |
| Gate 9A | **PASS** | 12:17 UTC `sync-2027-01-02T12-17-01-699Z-oz5e` + 13:17 UTC `sync-2027-01-02T13-17-01-933Z-z8gp`: trigger cron, success, error null, no 403 |
| Production backup | **PASS** | 9,040/9,040 records verified with sha256; `records-pre-fullcoverage-20270102T1322Z.tar.gz` (13,582,960 B, `df8326...`) |
| URL inventory scope audit | **PASS (local)** | 9,040 unique URLs; 0 hyphenless article slugs; 0 uppercase/underscore/encoded/query/fragment; max path 204; 10 tool index URLs; patterns documented (`phase9-url-inventory-scope-audit-2027-01-02.json`) |
| Cloudflare expanded rule | **PASS (low-volume tests)** | Rule `80dc25fd04e5481e98c030deaa5422ec` v2/ruleset 101; prior 6 URLs 6/6 HTTP 200; 50 URL test 50/50 HTTP 200, 0 challenge, 50/50 parsed; cache 20 HIT / 30 DYNAMIC (no MISS); rule scope still limited test, not full 9,040 proof |
| Hourly migration run 1 (15:17 UTC) | **INTERRUPTED — DEADLINE_EXCEEDED / CPU PROTECTION STOP** | Final job `sync-2027-01-02T15-17-01-662Z-u1d4` finished 15:31:00.040Z interrupted/deadline_exceeded phase build; duration 838,377 ms vs 300,000 ms → exact overrun **538,377 ms**; fetch 300/300 0 failures/0 HTTP 403/429; 300 records durable upgraded (migration 3.32%, legacy 8,740), pending 300; snapshot not built/activated; ACTIVE/LAST_GOOD `live-20270101T081714Z`; CPU user 5,494,412.8 ms + system 24,560.2 ms; peak RSS 957.6 MB; no orphan/stale lock/temp |
| Migration run 1 (14:17 UTC, historical) | **CRITICAL STOP — BLOCKED** | `migration_halted_repeated_blocked`; 6 fetched all 403; 0 upgraded; 9,040 legacy; pending 0; snapshot not activated; ACTIVE/LAST_GOOD unchanged |
| Smoke test fix | **LOCAL FIX PREPARED — NOT YET DEPLOYED** | `active-snapshot-expectations.mjs` loads expected doc/chunk counts from verified active snapshot manifest; hard-coded 9,030/40,736 removed; health not loosened; `npm test` 372/372; lint 0 |
| CPU protection optimization | **LOCAL IMPLEMENTED / TESTED / BENCHMARKED — PENDING PRECHECK PASS + DEPLOY APPROVAL** | Explicit indexer ONNX session_options 1/1 sequential (search unchanged), durable cache + tokenizer/preprocessing fingerprint + corrupt/meta reset + compaction/128MB cap, embedding budget, supervisor worker hard-kill deadline, progress/no-progress reporting, 50/50/1/1/500 defaults, pending pause; benchmark 10/25/50/75/100 recovered 300 pending each (1,857 new embeddings) with no run >300s; artifacts `phase9-embedding-cpu-benchmark.json`, `phase9-cpu-stage-profile.json` |
| Gate 9 final closure | **OPEN** | Cron Job deleted/inactive; precondition tests/profile/benchmark pending/finalizing; conditional production deploy (baseline/backup/tests/commit/push/deploy/wrapper update/smoke/state verify) only if all 2.1–2.6 prechecks PASS; first scheduled recovery run needs separate owner approval; final Gate 9 requires migration completion, validation, 4-hour schedule restore and owner approval |

### Current roadmap
1. **Critical stop resolved locally (not deployed):** 15:17 run exceeded deadline (838,377 ms final; overrun 538,377 ms) due to unconstrained ONNX thread pool (nproc 64 vs 7.92 cgroup quota), ineffective in-block deadline, missing durable cache. Stage profile: peak CPU 100ms 390.1%, 1s 358.6% only during startup/JIT warmup; sustained embedding avg 104.0%, lexical 131.8%, short stage/validation bursts 148–173%; 5s rolling peak 186.2%. Local fixes implemented/tested/benchmarked; Cron Job deleted by owner (inactive); conditional deploy awaits all 2.1–2.6 prechecks PASS; start config 50/50/1/1/500, budget 50 docs/600 chunks/75k tokens/120s.
2. Preserve durable records/pending 300 and ACTIVE/LAST_GOOD `live-20270101T081714Z`; do not manually sync/rebuild/change Cloudflare or Cron. Once remediation approved, use validated Cloudflare rule and 300/300/300000ms safeguards; recalculate ETA from actual completed runs (no ETA trust until job report exists).
3. Monitor first completed runs for metrics, safety stop conditions, pending, ACTIVE/LAST_GOOD and resource usage; only resume hourly if safe.
4. Continue until all eligible legacy records are migrated with 100% coverage, no silent truncation and no unresolved blocking coverage exceptions; verify snapshot integrity and automatic new-content indexing.
5. Complete low-volume production live validation: 10-language search, regulatory context, medical advice notice, safe excerpts, health/manifest/smoke checks using the locally fixed smoke expectations after an approved deployment; restore/verify `17 */4 * * *` and next scheduled run success.
6. Present final Gate 9 acceptance report to product owner; only after explicit approval may Phase 10 planning begin. Preserve all 43 Phase 10 backlog items and DeepSeek feasibility scope; Phase 10/11 not started; budget 0 USD.

### Hourly restart sequence (2 January 2027, 15:10 UTC)

- Owner approved hourly `17 * * * *`; first migration run expected **15:17 UTC / 18:17 TSİ**. Pre-run 50-URL test completed 15:10:29 UTC: 50/50 HTTP 200, 0 challenge, 0 403/429, 20 HIT / 30 DYNAMIC, no Cron overlap (`phase9-cloudflare-50-url-test-2027-01-02T1510Z.json`).
- Read-only monitoring: run 1 at 15:25 UTC (`aut_2d695256300247p3N9O9KZZkUY`), run 2 at 16:25 UTC (`aut_2d6952565001oiNaHrLEL5RzF5`), run 3 at 17:25 UTC (`aut_2d6f432b3001Vk3TzSf7WkFP4b`); 16:22 UTC fallback preserved. Stop/report on critical conditions; preserve 300/300/300000ms/6144MB/0 USD; no manual sync/force-rebuild; Gate 9 open.


## 13. Critical CPU/deadline incident and CPU protection (2 January 2027)

- **Production run 1 final:** `sync-2027-01-02T15-17-01-662Z-u1d4` finished 15:31:00Z `status:"interrupted"` / `error_class:"deadline_exceeded"` (phase `build`), duration **838,377 ms** vs 300,000 ms limit; CPU 5,494,412.8 ms user + 24,560.2 ms system; peak RSS **957.6 MB**; observed 642% CPU and 12m+ elapsed while running. Fetch/checkpoint 300/300 clean (0 HTTP 403/429 failures); **300 records upgraded** to adaptive-full-v1 (migration 3.32%, remaining legacy 8,740), pending **300**, snapshot not built/activated, ACTIVE/LAST_GOOD **live-20270101T081714Z**, health ok, no orphan/stale lock/temp.
- **Root cause (confirmed):** ONNX Runtime default thread pool not constrained (production reports 64 CPUs under 7.92-core cgroup quota), deadline checks only between 1000-chunk native inference blocks (event loop blocked), and no durable embedding cache (≈1,857 new chunks needed for the 300 pending records; 40,534 reusable from active snapshot; failed build discarded computed vectors). Not a full-corpus re-embed, reuse mismatch, multiple session, or validation/lexical cost.
- **Local implementation (not deployed/committed/pushed):** explicit indexer-only ONNX session_options `intraOpNumThreads:1`, `interOpNumThreads:1`, `executionMode:"sequential"` passed to `AutoModel.from_pretrained`; public search defaults untouched; durable append-only embedding cache at `DATA_DIR/content/embedding-cache` with per-micro-batch fsync + crash-tail truncation; embedding budget (50 docs/600 chunks/75k tokens/120s defaults); supervisor child worker hard-killed at work deadline with temp cleanup; 5,000 ms deadline reserve; defaults `max-pages 50`, `migration-max-pages 50`, fetch concurrency 1, embedding concurrency 1, rate 500ms; legacy migration paused while current-version pending backlog exists. Production wrapper still passes 300/2/350 and needs separate approval to change.
- **Verification:** `npm test` 372/372 PASS, lint 0; benchmark 10/25/50/75/100 completed; all batches recovered the 300 pending updates (1,857 new embeddings total; durable cache prevented recomputation); results table below. Safe rollout requires owner pause/restore of Cron, separate deploy approval, budgeted pending-300 recovery, monitoring, then controlled legacy migration; all original safeguards/cost limits remain.


### CPU protection benchmark results (2 January 2027)

| Batch (docs) | Recovery runs | Total wall ms | Avg wall/run ms | CPU total ms | Avg CPU % | Peak sampled CPU % | Peak RSS MB | New embeddings | Cache reused (final) | Final embed ms | Final build ms | Validation ms | Search p50/p95 ms | Snapshot MB | Est. hourly total runs |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 30 | 305129 | 10171 | 395671 | 129.7 | 531.6 | 982.7 | 1857 | 1848 | 759 | 14198 | 1425 | 53.78/226.08 | 165.48 | 904 |
| 25 | 12 | 240441 | 20036.8 | 293424 | 122 | 437.3 | 1032.9 | 1857 | 1780 | 6477 | 20016 | 993 | 54.66/212.86 | 165.48 | 362 |
| 50 | 7 | 224748 | 32106.9 | 262624 | 116.9 | 456 | 976.3 | 1857 | 1848 | 911 | 13101 | 1276 | 51.63/262.35 | 165.47 | 182 |
| 75 | 4 | 182803 | 45700.8 | 204485 | 111.9 | 422.6 | 1045.9 | 1857 | 1383 | 44884 | 57323 | 1048 | 51.84/221.84 | 165.47 | 121 |
| 100 | 4 | 203386 | 50846.5 | 227970 | 112.1 | 439.6 | 957.3 | 1857 | 1852 | 427 | 12939 | 904 | 68.74/236.45 | 165.48 | 92 |

- **Yorum:** Tüm batch değerleri 300 pending update recovery'yi tamamladı; durable cache sayesinde toplam yeni embedding tüm senaryolarda aynı (~1.857 chunk) kaldı ve önceki run'larda hesaplanan vektörler tekrar hesaplanmadı. Batch büyüdükçe run sayısı azalırken tek run süresi/CPU/RSS arttı; explicit 1/1 sequential thread policy + supervisor hard deadline sayesinde hiçbir run 300s deadline'ı aşmadı. Production için başlangıç değeri olarak 50 doc/batch (veya daha muhafazakâr) önerilir; nihai seçim ürün sahibinin deploy onayına bağlıdır.
- **Artifact:** `docs/phases/artifacts/phase9-embedding-cpu-benchmark.json`. Local lexical-search latency ölçümüdür; production load testi değildir.

### 2.1–2.6 Pre-deployment validation status

- **2.1 Peak CPU:** stage profile artifact `phase9-cpu-stage-profile.json`: total 157,458 ms span / 169,702 ms CPU avg 107.8%; 100ms peak 373.8% and 1s rolling peak 335.5% at 784ms are during `records_load` (712 ms avg 285.3%, parallel async file reads/JSON parse); 5s rolling peak 222.3% near finalization; sustained embedding/tokenization 145,133 ms avg **104.1%** (~single core), lexical build 6,624 ms avg 132.3%, snapshot stage 882 ms avg 148.9%, validation 918 ms avg 185.5%, model init 1,201 ms avg 111.9%, isolated tokenization 36,493 tokens 234 ms wall/297 ms CPU. Indexer ONNX policy runtime verified: sessionOptionsApplied true; A/B 40 chunks 251 ms CPU vs 765 ms default CPU. Peaks are short load/serialization/validation bursts; no sustained high CPU; GC not separately measurable via process.cpuUsage (included in phase totals).
- **2.2 Hard deadline:** 5s reserve; sitemap/fetch/build worker/lexical/validation/activation/cleanup/final report covered; supervisor kills only own worker child; whole-job test leaves ACTIVE/pending intact, no staged temp/orphan/stale lock; validation check gates activation.
- **2.3 Durable cache:** crash-tail truncation, corrupt meta reset, SIGKILL-safe fsync batches, model/dtype/dim + tokenizer/preprocessing fingerprint mismatch safe reject/reset, 128MB cap, activation retention/compaction PASS.
- **2.4 Pending recovery:** `embedding_progress` fields (newly_embedded_chunks, cache_reused_chunks, remaining_embedding_chunks, processed_document_count, pending_before/after, snapshot_activated) + `expected_progress`; zero-progress budget run fails as `embedding_budget_no_progress`; pending 300 may remain constant until activation while embedding cache/remaining counts show true progress.
- **2.5 Normal migration benchmark (local production copy/fixtures, rateMs=0, no production load test):** 50 legacy refresh success (63.7s wall, 28.9% avg CPU, peak RSS 716.2MB, 312 new embeddings, snapshot 159.66MB/41,053 chunks, validation 26/26); new content + legacy success (64.5s, new content present, snapshot 159.67MB/41,054 chunks); 75 legacy refresh success (82.1s, 501 new embeddings, 160.39MB/41,216 chunks); 100 legacy refresh safely hit scaled 150k token budget after 94 docs/712 chunks with expected_progress true, 40 chunks remaining durable cache, snapshot not activated (controlled budget behavior, not failure); late-stage snapshot growth success (31.99s, 44 new embeddings, peak RSS 1,292.4MB, snapshot 312.77MB/84,039 chunks); final full-coverage snapshot 313.90MB/84,307 chunks; concurrent hybrid search during supervised build: 0 errors baseline and during build (local p50/p95 67.9/166.83 ms idle vs 43.04/57.34 ms during worker build; not production guarantee). Artifact: `phase9-normal-migration-benchmark.json`.
- **2.6 Doc corrections:** Cron Job deleted/inactive; 838,377 - 300,000 = **538,377 ms** overrun; 42,390 production total vs 42,391 local copy (+1 chunk 0.002%, likely one live-vs-cached page chunk boundary difference; does not alter root cause or ~1,857 estimate); 13:17 UTC PASS in acceptance matrix; 50 start config supersedes historical 300 for current operations; live code 186d71a and next-deploy primary rollback 186d71a / 01a2d692... recorded.

### Normal migration benchmark results (2.5)

| Scenario | Status | Wall ms | Avg CPU % | Peak RSS MB | New embeddings | Snapshot MB | Chunks | Pending after |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 50 legacy refresh | success | 63,709 | 28.9 | 716.2 | 312 | 159.66 | 41,053 | 0 |
| New content + legacy | success | 64,477 | 27.9 | 858.4 | 312 | 159.67 | 41,054 | 0 |
| 75 legacy refresh | success | 82,079 | 21.4 | 879.5 | 501 | 160.39 | 41,216 | 0 |
| 100 legacy refresh | expected budget pause | 83,586 | 12.7 | 815.9 | 712 progress / 40 remaining | — | — | 100 |
| Late-stage snapshot growth | success | 31,987 | 54.8 | 1,292.4 | 44 | 312.77 | 84,039 | 0 |
| Final full-coverage snapshot | reference | — | — | — | — | 313.90 | 84,307 | — |
| Concurrent hybrid search during build | 0 errors | — | — | — | build budget pause expected | — | — | local latency idle 67.9/166.83 vs during 43.04/57.34 ms |

100 legacy refresh safely exercised embedding_budget_exhausted with durable progress (94 docs processed, 712 chunks embedded, 40 remaining in cache; snapshot not activated). Local fixtures/rateMs=0; not a production load test. Precheck consolidated evidence: `phase9-pre-deploy-cpu-validation.json` (2.1–2.6 all PASS).

## 11. Risks / limitations / pending approvals

- Full-coverage snapshot built locally is a simulation for validation; production still uses `live-20270101T081714Z` (9,040 docs / 40,785 chunks, truncated tails). Actual production record count must be re-verified immediately before deployment.
- Production migration will increase snapshot disk (~+90 MB estimate; exact measured in artifact) and requires progressive refresh of 9,040 pages; must be approved and monitored. Hostinger account disk quota verified via product-owner hPanel evidence (250 GB total / 241.21 GB available / 2,847,979 available inodes vs ~3.16 GB peak estimate, sufficient; see §10). Pre-deployment acceptance matrix: `PHASE-9-PRE-DEPLOYMENT-ACCEPTANCE-MATRIX.md`.
- MHRA target article has no <=240-code-point complete sentence naming MHRA; source is returned with safe null excerpt unless a shorter verified sentence exists in that locale.
- Source-tag lines (`[Source: EMA]`) may be dropped by sentence splitting in locales where a chunk boundary separates the label from the next sentence; safe null excerpt fallback applies; context evidence still comes from explicit agency sentences.
- SHIP/commit/push/deploy/migration/Cloudflare/Cron config changes require explicit product-owner approval; Gate 9 not closed.
