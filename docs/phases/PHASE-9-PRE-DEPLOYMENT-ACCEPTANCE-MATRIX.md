# Phase 9 Pre-Deployment Acceptance Matrix

Date: 2 January 2027
Status: **pre-deployment checks PASS; production deployment still BLOCKED pending two consecutive successful scheduled Cron Job runs.**

Conditional production approval applies only after both scheduled Cron runs pass read-only verification and all pre-deployment checks remain green. No production write, backup, deploy, manual sync, force rebuild, seed import or load test has been performed.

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
| 8 | Rollback targets verified (primary + secondary emergency) | PASS | Primary `4c99d2a` / deploy `01a2d4e7-cc4f-76c0-9884-0407a1648d72`; secondary `25695ca` / deploy `01a2cd8a-4114-77fb-8321-6e9044355cd5`; code/snapshot/record-store compatibility PASS in `phase9-rollback-compatibility.json`. |
| 9 | Hostinger account disk quota verified and sufficient | PASS | **Product-owner-provided Hostinger hPanel evidence:** total quota 250 GB; current usage 8.79 GB; available 241.21 GB; inode limit 3,000,000; used 152,021; available 2,847,979. Conservative AI peak estimate ~3,239 MB (~3.16 GB), far below available space/inodes. Recorded in `phase9-gate9-pre-deploy-baseline.json` (`accountDiskQuota.verified=true`). |
| 10 | Migration batch limit, Cron and sync deadline safety | PASS | Batch limit **300 documents/run** (do not increase beyond 300), sync deadline unchanged (`--max-duration-ms 300000`), new/updated content prioritized, deadline-approached runs checkpoint/resume. Original Cron `17 */4 * * *` was temporarily changed by product owner in Hostinger hPanel to hourly **`17 * * * *`** to accelerate Gate 9/migration; original 4-hour schedule must be restored after migration + validation. Owner-provided hPanel evidence confirms Cron type Custom/Shell and command **`/bin/sh /home/u574320886/dmdwarrior-ai-runtime/phase9-cron.sh`** (incorrect Node.js prefix removed). |
| 11 | Resource and budget limits | PASS | Temporary RAM capacity 12,288 MB is not a permanent requirement; permanent RAM acceptance limit **6,144 MB**; hosting upgrades disabled; additional monthly budget **0 USD**; no production load testing. |
| 12 | Phase scope preserved | PASS | All 43 Phase 10 backlog items and DeepSeek feasibility scope preserved; no Phase 10/11 implementation. |
| 13 | Pre-deployment safety checks | PASS | `phase9-pre-deployment-safety.json`: **16/16 PASS** (including disk quota verification). |
| 14 | Local automated verification | PASS | `npm test` 359/359, lint 0, build OK, `verify:phase9` 55/55; broader suites previously PASS (retrieval, regulatory, false-negative, answer quality, concepts, relevance, e2e, security). |
| 15 | Dynamic pre-deployment baseline refresh and backup integrity | PENDING (at approved deploy time) | Baseline is preliminary; immediately before backup/deploy refresh ACTIVE/LAST_GOOD, commit/deploy IDs, record count (do not assume 9,040), disk/inode usage; create record-store backup and verify count/checksum/tar listing against actual production inventory. |
| 16 | Scheduled Cron run 1 (12:17 UTC) | PASS | Read-only verified 12:22 UTC: job `sync-2027-01-02T12-17-01-699Z-oz5e`, `trigger:"cron"`, `status:"success"`, `error_class:null`, no HTTP 403; 9,040 skip, pending 0, deadline not exceeded. (Earlier 08:17 UTC cron failed HTTP 403 so 12:17 alone was not two consecutive.) |
| 17 | Scheduled Cron run 2 (13:17 UTC accelerated) | PENDING | Hourly schedule `17 * * * *` and corrected command `/bin/sh /home/u574320886/dmdwarrior-ai-runtime/phase9-cron.sh` confirmed by owner-provided hPanel screenshot. Must verify actual 13:17 UTC job evidence (`trigger:"cron"`, `status:"success"`, `error_class:null`, no HTTP 403) plus ACTIVE/LAST_GOOD, record store, pending 0 and unchanged wrapper. Read-only verification automation `aut_2d67ad811001VM7Xy15uflExl8` scheduled 13:22 UTC; 16:22 UTC fallback `aut_2d6095e31001R0u5z0heUmSzKP` preserved; single-flight deploy guard prevents duplicate deployment. Both 12:17 and 13:17 must succeed before any production write/deploy. |

## 2. Post-deploy / Gate 9 closure gates (not yet reached)

| # | Gate | Status |
|---|------|--------|
| 18 | Approved deploy, low-volume smoke, no production load test | PENDING |
| 19 | Progressive migration (300/run) completes; report first three runs (CPU, peak RSS, total hosting RAM, sync/embedding duration, migrated/remaining, pending, disk, search availability, HTTP errors) | PENDING |
| 20 | All records migrated or explicitly reported as permanent coverage exceptions; no unresolved critical coverage defects; `coverage_gate_ready=true` | PENDING |
| 21 | Automatic new-content discovery/indexing live and using `adaptive-full-v1` | PENDING |
| 22 | 10-language low-volume live search and medical-safety verification | PENDING |
| 23 | Resource consumption safe (≤6,144 MB permanent acceptance limit; stop and recommend lower batch if unsafe) | PENDING |
| 24 | Final product-owner Gate 9 approval | PENDING |

## 3. Stop rules

Stop safely and report on: resource limit violations, repeated HTTP 403, repeated sync deadline failures, unexpected pending growth, snapshot validation failure, data loss, search degradation, unexpected disk/inode growth, or unsafe execution time. Do not increase batch beyond 300; do not change Cron schedule; do not extend sync deadline; do not perform production load testing; do not permanently upgrade hosting resources.
