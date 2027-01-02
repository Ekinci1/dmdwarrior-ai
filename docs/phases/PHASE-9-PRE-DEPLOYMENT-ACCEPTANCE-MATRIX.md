# Phase 9 Pre-Deployment Acceptance Matrix

Date: 2 January 2027
Status: **Gate 9A PASS (12:17 + 13:17 UTC); live code `186d71a` / deploy `01a2d692-3624-7591-bfc5-f68bb173eb6a`; snapshot `live-20270101T081714Z`; 300 durable upgraded records, pending 300. Cron Job deleted by owner via hPanel (inactive; wrapper preserved; do not auto-create). 15:17 UTC run 1 final interrupted/deadline_exceeded phase build: 838,377 ms total vs 300,000 ms deadline = 538,377 ms exact overrun; root causes confirmed (ONNX thread pool, ineffective in-block deadline, no durable cache). Local CPU protection/prechecks: tests 372/372, stage profile + 10/25/50/75/100 benchmark complete; normal migration benchmark pending. Conditional deploy only after all 2.1–2.6 prechecks PASS; first scheduled recovery run requires separate owner approval. Gate 9 OPEN.**

No manual sync, force rebuild, seed import, Cloudflare change or production load test was performed. Post-deploy evidence is recorded in `docs/phases/artifacts/phase9-gate9a-deployment-2027-01-02T1326Z.json`.

## 1. Pre-deployment gates

| # | Gate | Status | Evidence / detail |
|---|------|--------|-------------------|
| 1 | Cloudflare SBFM sitemap exception active (no Cloudflare changes) | PASS | Rule `258e80493aad437f99f40f52892dac87` owner-created/verified active; settings not modified. |
| 2 | Coverage measurement consistency (same normalized source, overlap/whitespace/boilerplate not misleading) | PASS | `phase9-coverage-method-check.json`: before same-method avg 64.84%, min 4.49%, 6,581 truncated; after union coverage 100%, 0 mismatches; boilerplate 575,983 chars explicit; overlap 2,284 chars / 28 docs excluded from union coverage. |
| 3 | Embedding token coverage with real E5 tokenizer (10 locales, no silent truncation) | PASS | `phase9-embedding-token-coverage.json`: 84,307 chunks, max 372 tokens ≤ 512, 0 over limit; embedder `truncation:false` + `assertTokenLengthWithinLimit`. |
| 4 | Snapshot retention bounded during progressive migration | PASS | 70-run simulation: max 7 live snapshots (5 + ACTIVE + LAST_GOOD), protected baselines preserved; peak live ~2,197 MB. |
| 5 | Migration loop protection and permanent coverage exceptions | PASS | Current-version truncated/coverage<100/empty records not re-queued; remain visible in `migration_progress.coverage_exceptions`, not counted as migrated; `coverage_gate_ready` false; critical defects block Gate 9. |
| 6 | Transient vs permanent fetch error handling / blocked halt | PASS | 404/410 permanent unavailable; 503 transient keep; 403 blocked keep; ≥5 blocked migration fetches halt safely with no partial snapshot activation. |
| 7 | Regulatory context attribution and no_results wording | PASS | 213/213 regulatory validation; EMA assessment vs CHMP opinion vs EC authorization separated; ambiguous attribution not promoted; 10 locales no_results scoped to DMDWarrior sources. |
| 8 | Rollback targets verified | PASS | For the upcoming deploy primary code rollback target is current live `186d71a` / deploy `01a2d692-3624-7591-bfc5-f68bb173eb6a`; separate wrapper rollback copy preserved. Historical previous targets: `4c99d2a` / `01a2d4e7-cc4f-76c0-9884-0407a1648d72` and secondary `25695ca` / `01a2cd8a-4114-77fb-8321-6e9044355cd5`; compatibility verified in `phase9-rollback-compatibility.json`. |
| 9 | Hostinger account disk quota verified and sufficient | PASS | **Product-owner-provided Hostinger hPanel evidence:** total quota 250 GB; current usage 8.79 GB; available 241.21 GB; inode limit 3,000,000; used 152,021; available 2,847,979. Conservative AI peak estimate ~3,239 MB (~3.16 GB), far below available space/inodes. Recorded in `phase9-gate9-pre-deploy-baseline.json` (`accountDiskQuota.verified=true`). |
| 10 | Approved start config, Cron state and sync deadline | PASS | Owner-approved start config: max-pages 50, migration-max-pages 50, fetch concurrency 1, embedding concurrency 1, rate-ms 500, embedding batch 8, ONNX intra/inter 1, sequential, max-duration 300000 ms, embedding budget 50 docs/600 chunks/75k tokens/120s. Cron interval metadata will match hourly `17 * * * *` on re-creation. **Cron Job deleted by product owner via hPanel (inactive)**; wrapper `phase9-cron.sh` preserved; other Cron Jobs untouched. Historical 300 batch instructions superseded outside historical logs. |
| 11 | Resource and budget limits | PASS | Temporary RAM capacity 12,288 MB is not a permanent requirement; permanent RAM acceptance limit **6,144 MB**; hosting upgrades disabled; additional monthly budget **0 USD**; no production load testing. |
| 12 | Phase scope preserved | PASS | All 43 Phase 10 backlog items and DeepSeek feasibility scope preserved; no Phase 10/11 implementation. |
| 13 | Pre-deployment safety checks | PASS | `phase9-pre-deployment-safety.json`: **16/16 PASS** (including disk quota verification). |
| 14 | Local automated verification | PASS | `npm test` 372/372, lint 0, build OK; stage CPU profile, 10/25/50/75/100 pending-recovery benchmark, retrieval/regression checks PASS; final precheck battery rerun before conditional deploy. |
| 15 | Dynamic pre-deployment baseline refresh and backup integrity | PENDING (at approved deploy time) | Baseline is preliminary; immediately before backup/deploy refresh ACTIVE/LAST_GOOD, commit/deploy IDs, record count (do not assume 9,040), disk/inode usage; create record-store backup and verify count/checksum/tar listing against actual production inventory. |
| 16 | Scheduled Cron run 1 (12:17 UTC) | PASS | Read-only verified 12:22 UTC: job `sync-2027-01-02T12-17-01-699Z-oz5e`, `trigger:"cron"`, `status:"success"`, `error_class:null`, no HTTP 403; 9,040 skip, pending 0, deadline not exceeded. (Earlier 08:17 UTC cron failed HTTP 403 so 12:17 alone was not two consecutive.) |
| 17 | Scheduled Cron run 2 (13:17 UTC accelerated) | PASS | Job `sync-2027-01-02T13-17-01-933Z-z8gp`: `trigger:"cron"`, `status:"success"`, `error_class:null`, 9,040 skip, pending 0, deadline not exceeded, no HTTP 403; fine with 12:17 UTC PASS (Gate 9A). |

## 2. Post-deploy / Gate 9 closure gates (not yet reached)

| # | Gate | Status |
|---|------|--------|
| 18 | Approved deploy, low-volume smoke, no production load test | PENDING |
| 19 | Progressive migration (approved start 50 docs/run) completes; first scheduled recovery run needs separate owner approval; report first runs (CPU/RSS/embedding/sync duration, migrated/remaining, pending, disk, search, HTTP errors) | PENDING |
| 20 | All records migrated or explicitly reported as permanent coverage exceptions; no unresolved critical coverage defects; `coverage_gate_ready=true` | PENDING |
| 21 | Automatic new-content discovery/indexing live and using `adaptive-full-v1` | PENDING |
| 22 | 10-language low-volume live search and medical-safety verification | PENDING |
| 23 | Resource consumption safe (≤6,144 MB permanent acceptance limit; stop and recommend lower batch if unsafe) | PENDING |
| 24 | Final product-owner Gate 9 approval | PENDING |

## 3. Post-deploy execution record (2 January 2027, 13:26 UTC)

- **Gate 9A:** 12:17 UTC job `sync-2027-01-02T12-17-01-699Z-oz5e` and 13:17 UTC job `sync-2027-01-02T13-17-01-933Z-z8gp` both `trigger:"cron"`, `status:"success"`, `error_class:null`, no HTTP 403.
- **Backup:** `records-pre-fullcoverage-20270102T1322Z.tar.gz` (13,582,960 bytes, sha256 `df8326e951748bac5fdffc14f5f1af6cb575cb472844b332d578b41d56b65cb7`); 9,040 source/tar/extracted records; all checksums verified; existing backups preserved.
- **Deployment:** commit `186d71ad6f25ae6ace9c4efb1dd92d23b18410ee` pushed to `origin/main`; Hostinger deploy `01a2d692-3624-7591-bfc5-f68bb173eb6a` completed; `/health` status ok, snapshot `live-20270101T081714Z`, 9,040 docs, 40,785 chunks, mode hybrid, modelReady true. Rollback targets: primary `4c99d2a` / `01a2d4e7-cc4f-76c0-9884-0407a1648d72`; secondary `25695ca` / `01a2cd8a-4114-77fb-8321-6e9044355cd5`.
- **Smoke:** `verify:live:phase8` 66/67 and `verify:live:phase9` 30/31; the single failure in each is the stale hard-coded health count expectation (9030 docs/40736 chunks) versus actual 9040 docs/40785 chunks matching the active snapshot; all other checks passed. No critical production failure.
- **Cron:** owner-confirmed hourly `17 * * * *` with `/bin/sh /home/u574320886/dmdwarrior-ai-runtime/phase9-cron.sh` already active; no new Cron Job created and no repeat change request. Next scheduled run: `2027-01-02T14:17:00Z`; restore `17 */4 * * *` after migration + validation.
- **Remaining:** hourly migration first-three-run monitoring, coverage/validation/live checks, 4-hour schedule restoration, final product-owner Gate 9 approval. Deployment guard status: `deployed` (no second deployment).

## 4. Critical CPU/deadline incident (2 January 2027, 15:17 UTC run 1)

- **Final job evidence:** `sync-2027-01-02T15-17-01-662Z-u1d4` — `status:"interrupted"`, `error_class:"deadline_exceeded"`, phase `build`, duration **838,377 ms** vs 300,000 ms → **exact overrun 538,377 ms** (838,377 - 300,000); CPU user 5,494,412.8 ms + system 24,560.2 ms; peak RSS 957.6 MB; fetch 300/300 clean (0 HTTP 403/429), 300 records durable upgraded, pending 300, legacy 8,740, snapshot not built/activated, ACTIVE/LAST_GOOD `live-20270101T081714Z`, health ok; no orphan/stale lock/temp.
- **Root cause:** indexer ONNX Runtime default thread pool unconstrained on shared host (`nproc=64`, cgroup quota 7.92 cores; observed 642% CPU); deadline only between 1000-chunk native inference blocks (event loop blocked); no durable embedding cache (~1,857 new chunks for 300 pending; 40,534 reused from active snapshot). 42,390 production total_chunks vs 42,391 local copy (+1 chunk, 0.002%, likely one live-vs-cached HTML chunk boundary difference; production report authoritative; no impact on root cause or ~1,857 estimate).
- **Local fixes prepared (not deployed):** explicit indexer ONNX session_options `intraOpNumThreads:1`, `interOpNumThreads:1`, `executionMode:"sequential"`; durable `DATA_DIR/content/embedding-cache`; embedding budget; supervisor child worker hard-killed at deadline + temp cleanup; defaults max-pages 50 / migration-max-pages 50 / fetch concurrency 1 / embedding concurrency 1 / rate 500ms; pending current-version backlog pauses further legacy migration. Evidence: `phase9-critical-cpu-inspection-and-rca.json`, `phase9-embedding-cpu-benchmark.json`.
- **Prechecks 2.1–2.6:** stage CPU profile shows 100ms peak 390.1% / 1s rolling 358.6% only startup/JIT warmup; sustained embedding avg 104.0%, lexical 131.8%, short stage 147.9% (0.9s), validation 172.6% (0.93s); ONNX session policy runtime A/B 251ms CPU vs 765ms default (applied). Hard-deadline supervisor tests PASS; durable cache crash/corrupt/incompatible/retention tests PASS; pending progress/no-progress reporting PASS; normal migration benchmark pending; docs corrected. **Cron Job deleted by owner (inactive); first scheduled recovery run needs separate owner approval.** 0 USD, no load test, no manual sync/force-rebuild/seed, Cloudflare/WordPress/other Cron untouched.

## 5. Stop rules

Stop safely and report on: resource limit violations, repeated HTTP 403, repeated sync deadline failures, unexpected pending growth, snapshot validation failure, data loss, search degradation, unexpected disk/inode growth, or unsafe execution time. Approved start batch is 50 docs/run; do not increase without separate owner approval; Cron Job is deleted/inactive and must not be auto-created; do not extend sync deadline; do not perform production load testing; do not permanently upgrade hosting resources.
