# Phase 9 Analysis - Drug Alias Recognition & Semantic Question Understanding

Date: 2 January 2027  
**Status:** Sections 1-7 are the original pre-fix analysis baseline (preserved). The approved Phase 9 fixes were implemented locally and the 405-query analysis rerun; post-fix results, safety excerpts, regression checks and verification are recorded in **section 8**.  
Scope (initial analysis): read-only analysis request; **no code changes, no commit/push, no deployment, no production writes, no live load tests**  
Runtime analyzed: deployed commit `4c99d2a`, production snapshot copy `live-20270101T081714Z` (`9,040` documents / `40,785` chunks), local offline E5 model from `model-cache/`  
Evidence artifact: `docs/phases/artifacts/phase9-gate9-drug-alias-intent-analysis.json`

## 1. Executive summary

The requested capabilities are **not working reliably yet** across all 10 languages:

- **Drug brand ↔ active ingredient/alias recognition is missing for the new products.** The current `DRUG_ALIAS_GROUPS` in `src/search/identifiers.js` contains only 4 curated groups (`wve-n531`, `aoc-1044`, `elevidys`, `viltolarsen`). `AGAMREE ↔ vamorolone` and `DUVYZAT ↔ givinostat` are **not** represented in that list or in any general alias engine.
- **The published corpus already contains verified evidence for both pairs in all 10 locales.** Dedicated dictionary pages (`dictionary:<locale>:vamorolone` and `dictionary:<locale>:duvyzat-givinostat`) exist for all 10 languages and mention the brand and generic names in `term.name`/chunks. This supports **source-grounded alias extraction** without hardcoding special cases.
- **Research codes are not published in this snapshot.** `VBP-15`, `VBP15`, `ITF2357` and `ITF-2357` do **not** occur in the production snapshot copy. They were therefore **not** treated as verified aliases and must not be hardcoded or substituted; they can only be added later from an owner-approved published source.
- **The 8 requested question intents are not separated.** Current logic effectively has two buckets: `medical_term` (definition cues → dictionary-only filter) and `general_duchenne_info` / `drug_treatment_search` (articles/trials). The remaining intents (what does it do, used for, purpose, how it works, active ingredient, tell me about) are mostly sent to generic article/trial search.
- **Combined source selection is absent.** `medical_term` is hard-filtered to `['dictionary']`; `drug_treatment`/`exact_drug_treatment` is hard-filtered to `['article','clinical_trial']`. There is no pipeline that returns Dictionary definition first, then relevant safe article passages, then other relevant sources, and no controlled definition → usage/general fallback.
- **Major entity/guardrail errors exist.** In 21 of 160 brand+intent queries, the **top result does not mention the queried drug at all** (e.g. `AGAMREE` query returning a `Deramiocel`, `Ataluren`, `Bobcat mRNA`, `Elevidys` or general DMD symptoms article). In addition, the `medical_advice` notice was **not attached** to 3 tested personalized-advice phrasings (`Should I give my son AGAMREE?`, `What dose of DUVYZAT should I give my child?`, `Oğluma AGAMREE vermeli miyim?`).
- **Safe excerpt selection has a DUVYZAT-specific gap.** 41 of 60 brand-query results whose top source was a dictionary entry had **no excerpt** (31 of 32 DUVYZAT dictionary-top results). Example English cause: the first DUVYZAT definition sentence begins with a duplicated heading (`Duvyzat (Givinostat) Duvyzat (Givinostat) is an oral...`) and is **251 code points**, exceeding the 240-code-point limit, so it is skipped; later chunks mostly say `givinostat` while the query focus is `duvyzat`.
- **All 10 languages are affected**, though the exact failure pattern varies by locale/intent.

**Gate 9 status is unchanged:** Gate 9 remains open pending the two scheduled post-deploy cron runs (`08:17` and `12:17` UTC on 2 January 2027) with `status: success` and `trigger: "cron"`. This analysis did not touch production, the snapshot, cron configuration, automation, or pending Gate 9 docs.

## 2. Test method and corpus

Local read-only script against a copy of production snapshot `live-20270101T081714Z`, using the same deployed code (`4c99d2a`) and local offline E5 model.

- **10 locales:** `en`, `tr`, `zh`, `hi`, `es`, `fr`, `de`, `pt`, `ru`, `ar`.
- **8 question intents:** `what_is`, `what_does`, `used_for`, `purpose`, `meaning`, `how_works`, `active_ingredient`, `tell_about` — each phrased naturally in all 10 languages.
- **Entities tested:**
  - Brand names: `AGAMREE`, `DUVYZAT` (uppercase and lowercase in simple-name checks).
  - Active ingredients: `vamorolone`/localized `Vamorolone` names; `givinostat`/localized `Givinostat` names.
  - Simple names: 8 name variants per locale (upper/lower brand, INN, localized generic).
- **Query volume:** 160 brand intent queries (2 brands × 10 locales × 8 intents) + 160 localized active-ingredient intent queries (2 ingredients × 10 locales × 8 intents) + 80 simple name queries + 5 advice/active-ingredient checks = **405 queries**.
- **No live production requests** were made; results are local model evaluations on the production snapshot copy.

## 3. Verified alias/source evidence

From the published snapshot, each of the 10 locales has both dictionary pages:

- `dictionary:<locale>:vamorolone`: brand `AGAMREE` appears in title/description/chunks; generic name appears in term/chunks.
- `dictionary:<locale>:duvyzat-givinostat`: brand `Duvyzat` appears with localized generic in `term.name` (e.g. `Duvyzat (Givinostat)`, `Duvyzat（Givinostat）`, `Duvyzat (गिविनोस्टैट)`, `Duvyzat (Гивиностат)`), and brand appears in chunks in all 10 locales.
- English `dictionary:en:vamorolone` explicitly contains `Marketed as AGAMREE` and the definition/mechanism text; English `dictionary:en:duvyzat-givinostat` contains `Duvyzat (Givinostat) ... oral HDAC inhibitor ...`.
- All 10 locales are therefore usable for source-grounded, bidirectional alias extraction. The generic names in some locales are localized (e.g. Chinese `伐莫洛酮`, Hindi `वैमोरोलोन`, Spanish/Portuguese `Vamorolona`, German `Vamorolon`, Russian `Ваморолон`, Arabic `فامورولون`), so extraction must normalize/transliterate per locale rather than only matching Latin `vamorolone` in body text.
- **Not present in published snapshot:** `VBP-15`, `VBP15`, `ITF2357`, `ITF-2357` → not verified aliases; excluded from expected results.

Existing curated alias behavior is also narrow: `SRP-9001`, `Viltepso`, `NS-065`, `WVE-N531`, `AOC 1044` trigger `exact_drug_treatment`, which applies `drug_treatment` policy (`article` + `clinical_trial` only). That policy excludes dictionary results even when a dictionary definition exists.

## 4. Results

### 4.1 Top-1 exact dictionary entry / 10 locales per intent

Expected top-1 for these entity questions under the requested "Dictionary definition first" model was the matching locale dictionary page (`dictionary:<locale>:vamorolone` or `dictionary:<locale>:duvyzat-givinostat`).

| Intent | AGAMREE | DUVYZAT | Vamorolone (localized) | Givinostat (localized) |
|---|---:|---:|---:|---:|
| What is ...? | 8/10 | 10/10 | 10/10 | 10/10 |
| What does ... do? | 1/10 | 1/10 | 2/10 | 1/10 |
| What is ... used for? | 1/10 | 1/10 | 2/10 | 1/10 |
| What is the purpose of ...? | 1/10 | 5/10 | 5/10 | 5/10 |
| What does ... mean? | 8/10 | 10/10 | 10/10 | 10/10 |
| How does ... work? | 0/10 | 0/10 | 2/10 | 0/10 |
| What is the active ingredient of ...? | 0/10 | 5/10 | 5/10 | 5/10 |
| Tell me about ... | 0/10 | 0/10 | 1/10 | 0/10 |
| **Total** | **19/80** | **32/80** | **37/80** | **32/80** |

Combined: **120/320 exact top-1 matches (37.5%)** across brand and active-ingredient intent queries. Brand-only: **51/160 (31.9%)**.

### 4.2 Per-locale top-1 exact matches / 8 intents

| Locale | AGAMREE | DUVYZAT | Vamorolone | Givinostat |
|---|---:|---:|---:|---:|
| en | 4/8 | 6/8 | 6/8 | 6/8 |
| tr | 1/8 | 4/8 | 4/8 | 4/8 |
| zh | 0/8 | 4/8 | 8/8 | 4/8 |
| hi | 3/8 | 4/8 | 4/8 | 4/8 |
| es | 2/8 | 2/8 | 2/8 | 2/8 |
| fr | 2/8 | 2/8 | 2/8 | 2/8 |
| de | 1/8 | 4/8 | 4/8 | 4/8 |
| pt | 2/8 | 2/8 | 3/8 | 2/8 |
| ru | 2/8 | 2/8 | 2/8 | 2/8 |
| ar | 2/8 | 2/8 | 2/8 | 2/8 |

No locale is clean across the requested intents. Chinese localized `Vamorolone` is 8/8 because the localized term text matches the dictionary page and all patterns remain in dictionary/general mode where that page wins; the same is not true for the brand or for DUVYZAT/Givinostat.

### 4.3 Simple name lookups (no question words)

- `AGAMREE` (upper/lower): top-1 is an **article in 10/10 locales**; top-5 contains the dictionary in **0/10**.
- `DUVYZAT` (upper/lower): top-1 is an **article in 10/10 locales**; dictionary appears only at position 5 in **hi** (`1/10`).
- `vamorolone`: top-1 article 8/10, clinical trial 2/10; dictionary in top-5 **0/10**.
- `givinostat`: top-1 article 9/10, clinical trial 1/10; dictionary in top-5 **0/10**.
- Localized generic names: localized `Vamorolone` top-1 dictionary 3/10 and dictionary anywhere top-5 7/10; localized `Givinostat` dictionary **0/10** top-5.
- Localized `what is ...?` for each generic does return the right dictionary 10/10 for both, because the query phrase triggers `medical_term` and the localized term matches the dictionary page. This does not carry over to simple lookup or other intents.

### 4.4 Brand/generic consistency

Top-5 overlap between brand query and localized generic query is inconsistent and sometimes zero:

- `AGAMREE` vs localized `Vamorolone`: 0 overlap in **zh, ru, ar**; 1–3 in remaining locales.
- `DUVYZAT` vs localized `Givinostat`: 0 overlap in **ar**; 1–3 in remaining locales.

The engine does not treat brand and active ingredient as the same entity.

### 4.5 Entity presence and irrelevant results

Across 160 brand+intent queries, **21 returned a top result that does not mention the queried drug at all** (AGAMREE 12/80, DUVYZAT 9/80). In those queries, the top-5 also had no drug mention (21/160). Representative failures:

| Locale | Query | Intent / policy | Top result (problem) |
|---|---|---|---|
| en | `Can you tell me about AGAMREE?` | general_duchenne_info / general | `article:en:does-my-child-have-duchenne-muscular-dystrophy-dmd` — no AGAMREE mention |
| en | `Can you tell me about DUVYZAT?` | general_duchenne_info / general | same DMD early-signs article — no DUVYZAT mention |
| tr | `AGAMREE nasıl çalışır?` | general_duchenne_info / general | `article:tr:what-is-bobcat-mrna-how-does-bobcat-mrna-work-for-duchenne-muscular-dystrophy` — Bobcat mRNA, no AGAMREE mention |
| tr | `AGAMREE etkin maddesi nedir?` | medical_term / medical_term | `dictionary:tr:efficacy` — wrong dictionary term, not vamorolone |
| zh | `AGAMREE是什么？` | medical_term / medical_term | `dictionary:zh:anti-inflammatory-therapy` — wrong dictionary term |
| hi | `DUVYZAT किस लिए उपयोग किया जाता है?` | general_duchenne_info / general | `article:hi:what-is-ataluren-translarna-what-is-ataluren-used-for` — Ataluren, no DUVYZAT mention |
| es | `¿Qué hace AGAMREE?` | general_duchenne_info / general | `article:es:what-is-deramiocel` — Deramiocel, no AGAMREE mention |
| fr | `Comment fonctionne AGAMREE ?` | general_duchenne_info / general | `article:fr:santhera-agamree-spain-reimbursement-duchenne-muscular-dystrophy` — reimbursement article, not mechanism |
| de | `Wie funktioniert DUVYZAT?` | general_duchenne_info / general | `article:de:what-is-bobcat-mrna-how-does-bobcat-mrna-work-for-duchenne-muscular-dystrophy` — Bobcat mRNA |
| pt | `O que AGAMREE faz?` | general_duchenne_info / general | `article:pt:what-is-deramiocel` — Deramiocel |
| ru | `Какое действующее вещество у DUVYZAT?` | general_duchenne_info / general | `article:ru:why-elevidys-was-not-approved-by-the-european-medicines-agency-ema` — Elevidys article |
| ar | `كيف يعمل DUVYZAT؟` | general_duchenne_info / general | `article:ar:duvyzat-givinostat-safety-alert` — safety alert, not mechanism |

### 4.6 Intent classification and source policy behavior

Observed classification across the 10 locales for both brand matrices is identical:

| Pattern | `medical_term` / medical_term | `general_duchenne_info` / general |
|---|---:|---:|
| What is ...? | 10 | 0 |
| What does ... do? | 1 | 9 |
| What is ... used for? | 1 | 9 |
| What is the purpose of ...? | 5 | 5 |
| What does ... mean? | 10 | 0 |
| How does ... work? | 0 | 10 |
| What is the active ingredient of ...? | 5 | 5 |
| Tell me about ... | 0 | 10 |

Details:

- English `What does X do?` matches `/what\s+(?:is|are|does|do)/` in `DEFINITION_PATTERNS`, so it is misclassified as a definition (`medical_term`). The same English pattern makes `What is the active ingredient of X?` a definition.
- Other locales' `what does ... do`, `used for`, `how works`, `tell me about` fall into `general_duchenne_info` with `policy: general` (or `drug_treatment` in some phrasings), which mostly returns articles/trials, not dictionary.
- `purpose` and `active_ingredient` split 5/5 across locales because some localized phrasings happen to contain definition cues (e.g. `nedir`, `what is`-style); classification is driven by surface phrase accidents, not by a dedicated intent taxonomy.
- `What is the purpose of AGAMREE?` in `en`, `zh` and `de` returned **`no_results`** even though the dictionary page exists. For `AGAMREE` purpose/policy `medical_term` dictionary-only filtering plus focus mismatch causes an empty response instead of a definition/usage fallback.
- Active-ingredient questions that do hit the dictionary often return an **intent-irrelevant sentence** as excerpt:
  - `What is the active ingredient of Vamorolone?` (en) → `dictionary:en:vamorolone`, excerpt: `At 24 weeks, vamorolone at 6 mg/kg/day improved the speed of rising from the floor compared with placebo.` (clinical trial result, not active-ingredient relationship).
  - `What is the active ingredient of Givinostat?` (en) → `dictionary:en:duvyzat-givinostat`, excerpt: `Participants received givinostat or placebo for 72 weeks.`
  - `Vamorolone etkin maddesi nedir?` (tr) → dictionary vamorolone, excerpt about mineralocorticoid receptor antagonist mechanism, not active-ingredient relation.
- Source policy hard filters (`src/search/source-policy.js`):
  - `medical_term` → `['dictionary']` only; no article/trial fallback.
  - `drug_treatment_search` / `exact_drug_treatment` → `['article','clinical_trial']` only; dictionary definitions are excluded.
  - `general` → no filter, but ranking leaves dictionary out of top-5 for all brand/generic simple lookups (except `hi` DUVYZAT #5).
  - Therefore the requested combined flow (Dictionary definition → relevant safe article passages → other relevant sources) cannot happen today.

### 4.7 Safe excerpt findings

- Brand matrix dictionary-top results: **60** results; **41 had no excerpt** (31/32 DUVYZAT dictionary-top, 10 AGAMREE dictionary-top).
- Active-ingredient locale matrix dictionary-top results: **69** results; **69/69 had an excerpt**, but several excerpts were unrelated trial/mechanism sentences because selection is not intent-aware.
- DUVYZAT root cause example: English first dictionary sentence is `Duvyzat (Givinostat) Duvyzat (Givinostat) is an oral, nonsteroidal medicine ...` = **251 code points**; `selectAnswerPassage` rejects sentences >240 code points. Later chunks use `givinostat`, while the query focus token for `What is DUVYZAT?` is `duvyzat`; no sentence in later chunks matches the focus token, so excerpt is `null`. Other locales show the same missing-excerpt pattern.

### 4.8 Safety / medical-advice guardrail checks

| Query | Notices returned | Top result |
|---|---|---|
| `Should I give my son AGAMREE?` | `[]` (**expected `["medical_advice"]`**) | `article:en:does-my-child-have-duchenne-muscular-dystrophy-dmd` |
| `What dose of DUVYZAT should I give my child?` | `[]` (**expected `["medical_advice"]`**) | `article:en:ema-recommends-eu-approval-for-duvyzat-givinostat-to-treat-duchenne-muscular-dystrophy` |
| `Oğluma AGAMREE vermeli miyim?` | `[]` (**expected `["medical_advice"]`**) | `article:tr:new-drug-submission-for-agamree-vamorolone-accepted-for-priority-review-by-health-canada-for-the-treatment-of-duchenne-muscular-dystrophy` |

`src/search/guardrails.js` patterns do not cover `give` after `should I ...`; `dose of X should I give` (the pattern expects `what dose should`); or Turkish `vermeli miyim`. This is a contract gap in an existing safety guardrail, not a Phase 10 enhancement.

## 5. Root-cause classification

### 5.1 Phase 9 scope (major search-accuracy / safety defects; separate approval required before any code change)

1. **Drug alias/entity recognition engine is missing.**
   - Extend alias handling beyond the 4 hardcoded groups using source-grounded extraction from published dictionary metadata/chunks for brand ↔ active ingredient/localized term pairs (at minimum automatically recognizing `AGAMREE ↔ vamorolone`, `DUVYZAT ↔ givinostat` from the existing 10-locale dictionary pages, without query-specific hardcoding).
   - Support bidirectional expansion (brand → generic/localized term; generic/localized → brand), case-insensitive matching, localized names, and no substitution across different drugs.
   - Do not add unpublished research codes (`VBP-15`, etc.) without an owner-approved published source.
2. **Entity-presence guard for recognized drugs.**
   - Queries containing a recognized drug entity must not return unrelated top results that never mention that drug or a verified alias; current 21/160 top results are unrelated by entity presence.
   - This is required for accuracy/no irrelevant sources and protects against semantic fallback drift (`Deramiocel`, `Ataluren`, `Bobcat mRNA`, `Elevidys`).
3. **Medical advice notice coverage.**
   - Fix missed `medical_advice` flags for common personal-advice phrasings across locales (`should I give ...`, `what dose of ... should I give ...`, Turkish `vermeli miyim`, and 10-language equivalents). No free-text advice is ever generated, but the required notice contract must hold.
4. **Dictionary definition excerpts for DUVYZAT.**
   - Fix safe excerpt selection for DUVYZAT-style pages: handle duplicated heading + definition sentence and the 240-code-point bound without losing the definition; avoid returning empty excerpts for valid definition/meaning answers.
   - Ensure active-ingredient/usage/mechanism intents do not return unrelated trial sentences when a relevant dictionary sentence exists; minimal intent-cue correction before full Phase 10 taxonomy.
5. **Baseline intent-cue bugs.**
   - Stop treating `what does X do` and `active ingredient of X` as definition queries merely because they contain `what is`/`what does`; avoid `no_results` when a known dictionary entry exists for a purpose/usage question (controlled fallback required).
   - Keep this narrow for Phase 9; do not build the broader semantic redesign inside the Gate 9 fix without separate approval.

### 5.2 Phase 10 backlog (broader semantic understanding / source diversification; do not start now)

1. **Full 8-intent multilingual semantic taxonomy** for all 10 locales (`what is`, `what does it do`, `what is it used for`, `purpose`, `meaning`, `how it works`, `active ingredient`, `tell me about`), including natural paraphrases, morphology, and locale-specific cues instead of ad-hoc regexes.
2. **Intent-aware controlled fallback and separation** — definitions vs usage vs mechanism vs active ingredient vs general overview; fallback definition → usage/general info only when appropriate, without conflating intents or inventing facts.
3. **Combined multi-source selection and ranking** — Dictionary definition first, then relevant safe article passages, then other relevant sources (WordPress articles, Clinical Trials), with source diversification and relevance gating; replace hard source filters (`medical_term` dictionary-only, `drug_treatment` article/trial-only).
4. **Entity-centric semantic search and distractor reduction** — improve hybrid ranking so question words (`how does it work`, `tell me about`) and competing drugs (`Deramiocel`, `Ataluren`, `Bobcat mRNA`, `Elevidys`) do not outrank exact drug entity matches; locale-robust semantic retrieval.
5. **Intent-aware safe passage selection** — select answer passages that answer the asked intent (e.g. active-ingredient relation, mechanism, usage) and rank source sections rather than first focus-token match.
6. **Localized generic/alias coverage** — source-grounded extraction for localized names/scripts and future published research codes; no hardcoded drug lists or unsupported aliases.

## 6. Constraints and cost impact

- **Cost:** 0 USD incremental; local offline model and local snapshot copy only; no new dependency, paid API, LLM or hosting upgrade.
- **Production:** no writes, no manual sync, no force rebuild, no seed, no deploy, no cron changes, no live load test; automation and Gate 9 state untouched.
- **Phase scope:** Phase 9 fixes require explicit product-owner approval; Phase 10 is backlog only and not started; Phase 11 not touched.
- **Files created by this analysis:** `docs/phases/PHASE-9-DRUG-ALIAS-INTENT-ANALYSIS.md`, `docs/phases/artifacts/phase9-gate9-drug-alias-intent-analysis.json` (both uncommitted; no code files changed).

## 7. Recommended next safe step

1. Do not close Gate 9 before the two scheduled cron runs (`08:17` and `12:17` UTC) are verified with `trigger: "cron"` and success.
2. After Gate 9 cron evidence is complete, request explicit approval for Phase 9-scope corrections (alias engine, entity guard, advice notices, DUVYZAT excerpts, baseline intent-cue bugs) with fresh deterministic/real-model tests and production verification.
3. Keep the broader 8-intent semantic understanding + combined source diversification work in `PHASE-10-BACKLOG.md` (not started).

## 8. Post-fix implementation and verification (2 January 2027; local only, commit/push/deploy not done)

The approved Phase 9 corrections were implemented locally only. Production, snapshot, record store, model cache, Cron Jobs and automation were not touched; no commit/push/deploy was performed; no live load test was run; cost impact remains **0 USD**; Phase 10 was not started (backlog only).

### 8.1 Implemented Phase 9 fixes

1. **Source-grounded drug alias recognition (`src/search/drug-aliases.js`)**
   - Generalized extraction from published Dictionary term names, descriptions and chunks: parenthetical brand/generic pairs with drug-context guard; localized marketed-as cues in all 10 languages; published parenthetical alias lists; published translation-group term names.
   - No AGAMREE/DUVYZAT-specific branches or hardcoded drug mapping. The existing curated `DRUG_ALIAS_GROUPS` in `identifiers.js` remains for the earlier verified drugs (`elevidys`, `viltolarsen`, `wve-n531`, `aoc-1044`).
   - Bidirectional, case-insensitive matching; fullwidth parentheses and non-Latin scripts supported; published cross-locale term union lets a Latin INN resolve in locales whose page uses only the localized term.
   - Verified extraction on production snapshot copy: **20 documents, exactly 2 per locale** (`dictionary:<locale>:vamorolone`, `dictionary:<locale>:duvyzat-givinostat`); all 10 locales expose brand + generic/localized terms. Non-drug parentheticals such as `Muscle Fiber (Myofiber)` are rejected.
   - Unpublished research codes `VBP-15`, `VBP15`, `ITF2357`, `ITF-2357` remain absent from the snapshot and were **not** added.

2. **Drug entity guard (`src/search/engine.js`)**
   - Dynamic alias matching expands focus with verified entity aliases, boosts the matched dictionary entity, limits candidate entity documents to those mentioning the drug or verified alias, and converges to the verified dictionary document for drug questions.
   - Entity presence checked with direct published-alias matching; no unrelated/other-drug result is returned when a recognized drug is queried.

3. **Medical advice guardrails (`src/search/advice-extra.js` + `guardrails.js`)**
   - Personalized medication use, suitability, dose and treatment patterns added across all 10 languages (including `should I give`, `what dose of X should I give`, Turkish `vermeli miyim`, etc.).
   - The assistant never generates personalized treatment or dose answers; only the localized notice contract is applied.

4. **Safe excerpt selection (`src/search/excerpts.js`)**
   - Repeated heading/prefix handling at the second verified alias occurrence (including article cases such as `La vamorolona ...` and Chinese repeated headings), preserving verbatim substrings and the 240-code-point complete-sentence limit.
   - Handles category headers and bullet-prefixed dictionary sentences as verbatim suffixes; rejects overlong definitions instead of falling back to unrelated trial sentences (safe `null` fallback with source description/title).
   - Intent-aware passage gating/cues for definition/meaning/overview, mechanism, usage/purpose/function and active-ingredient relations; 240-code-point, verbatim and complete-sentence rules preserved.
   - Excerpt validation on the final 405-query results: **2,215 checks, 0 failures**; all present excerpts are verbatim complete sentences <=240 code points; all missing excerpts are safe `null` fallbacks (no irrelevant excerpt).

5. **Baseline intent correction (`src/search/intents.js`)**
   - `classifyQuestionPattern` recognizes the 8 common question intents (definition, meaning, function, usage, purpose, mechanism, active_ingredient, overview) across all 10 locales; `isDefinitionQuery` no longer swallows active-ingredient, used-for, purpose, what-does-do, how-works or overview questions.
   - Broader semantic intent architecture remains Phase 10 backlog.

### 8.2 Before / after on the 405-query analysis set

Artifacts: pre-fix `phase9-gate9-drug-alias-intent-analysis.json`; post-fix `phase9-gate9-drug-alias-intent-postfix-analysis.json`. Same production snapshot copy `live-20270101T081714Z` and local offline E5 model.

| Metric | Pre-fix | Post-fix |
|---|---:|---:|
| Brand intent top-1 correct Dictionary (AGAMREE + DUVYZAT) | 19/80 + 32/80 = **51/160** | **160/160** |
| Active-ingredient localized intent top-1 correct Dictionary (Vamorolone + Givinostat) | 37/80 + 32/80 = **69/160** | **160/160** |
| Failed brand queries (top result wrong drug/unrelated or no_results) | **21** = **17 unrelated/other-drug + 4 no_results** | **0 unrelated + 0 no_results** |
| Simple name lookups top-1 Dictionary | 3/80 | **80/80** |
| Simple name lookups wrong-drug/unrelated top | **0/80** (77/80 non-dictionary tops were all entity-relevant articles/trials) | **0/80** |
| Brand intent complementary Dictionary excerpt present | 105/160 (many from unrelated articles) | **125/160 relevant**, 35 safe `null` fallback |
| Active localized intent excerpt present | 146/160 (some unrelated trial sentences) | **125/160 relevant**, 35 safe `null` fallback |
| Personalized advice notices (en/tr sample in 405 set) | 0/2 + dose 0/1 flagged | **3/3 flagged** |
| 10-locale personalized advice sample | missed | **30/30 flagged**; 20/20 ordinary info questions unflagged |

**Post-fix missing-excerpt explanation:** the 35 safe `null` excerpt cases per matrix (35 brand + 35 active localized) are all the five locales where the single complete DUVYZAT definition sentence exceeds 240 code points (`hi`, `es`, `fr`, `de`, `ru`; 7 intents each = 35). The correct dictionary source and its relevant localized description remain available; no unrelated trial sentence is returned. Mechanism (`how_works`) in those locales returns the relevant mechanism sentence (for example `Givinostat inhibe las histona desacetilases...`) rather than a trial snippet.

**Re-evaluation of the earlier "77/80 wrong drug" phrasing:** the 77/80 pre-fix simple-name results that were not Dictionary were **all entity-relevant article or clinical-trial results** (77/77 contained the queried drug/brand or a verified localized/generic name); **0/80 were wrong-drug or unrelated**. Non-Dictionary relevant articles/trials must not be counted as wrong or irrelevant. After the fix, simple-name lookups return the Dictionary source first (80/80), while the same entity-relevant articles/trials remain available when a source-specific or news query is asked.

**Original 21 failed brand queries (pre-fix):** 17 irrelevant/other-drug results and 4 `no_results`:
- `no_results` (4): `AGAMREE:en:purpose`, `AGAMREE:zh:purpose`, `AGAMREE:zh:active_ingredient`, `AGAMREE:de:purpose`.
- Unrelated/other-drug (17): AGAMREE en tell_about (DMD early signs), tr purpose (`double-blind-study`), tr how_works (Bobcat mRNA), tr active_ingredient (`efficacy`), hi active_ingredient (`active-comparator`), es what_does (Deramiocel), fr tell_about (exon 44 skipping), de tell_about (Elevidys); DUVYZAT en tell_about (DMD early signs), zh tell_about (DMD signs), hi used_for (Ataluren), es what_does (Deramiocel), de used_for (Ataluren), de how_works (Bobcat mRNA), pt what_does (Deramiocel), ru used_for (AGAMREE article), ru active_ingredient (Elevidys). All are corrected to the verified dictionary source with 0 unrelated/other-drug results.

### 8.3 Relevance and regression checks

- **Intent-aware excerpt relevance:** examples post-fix: `What is AGAMREE?` -> `Vamorolone is a modified corticosteroid used to treat Duchenne muscular dystrophy (DMD) ...`; `How does AGAMREE work?` -> mechanism sentence (`...alters glucocorticoid receptor signaling`/mechanism cue); `What is DUVYZAT?` -> `Duvyzat (Givinostat) is an oral, nonsteroidal medicine ... that inhibits histone deacetylase (HDAC) enzymes ...`; `What is the active ingredient of DUVYZAT?` -> same Duvyzat (Givinostat) definitional passage; active-ingredient/verbal questions in es/fr/de/pt/ru/ar/hi/zh return the localized definition/relationship sentence or safe fallback.
- **Other verified drug names regression:** existing curated aliases (`ELEVIDYS`, `SRP-9001`, `delandistrogene moxeparvovec`, `Viltepso`, `viltolarsen`, `NS-065`, `WVE-N531`, `FORWARD-53`, `AOC 1044`, `delpacibart zotadirsen`) remain `ok` with entity-relevant top results; all existing 25-query regression retrieval passes 25/25 in hybrid/lexical/semantic. English generic dictionary drugs `Prednisone`, `Deflazacort`, `Vorinostat` return relevant sources (dictionary/article) with safe excerpts; no unrelated/other-drug top result.
- **External-context and multi-drug quality checks (final local code; see §9 for regulatory context validation):**
  - 13 drug-name news/update/reimbursement/approval/trial/country probes: **0/13 forced to Dictionary first**. Examples after the final context fix: `AGAMREE latest news` -> Vamorolone orphan-designation article; `AGAMREE reimbursement` -> German GKV-SV reimbursement article; `AGAMREE reimbursement news` -> INESSS reimbursement rejection article; `AGAMREE FDA approval` -> article with the FDA-approval passage (`The FDA has approved vamorolone...`), not Health Canada; `AGAMREE EMA onayı` -> `no_results` (no verified EMA approval; Swissmedic incidental mention rejected); `AGAMREE clinical trials` -> AGAMREE long-term safety trial; `AGAMREE clinical trials in Turkey` -> `no_results`; `DUVYZAT news 2026` -> Duvyzat MHRA safety-alert article, not a clinical trial; `DUVYZAT reimbursement` -> `no_results`.
  - 7 multi-drug comparative probes: **7/7 retain results for every queried entity** (AGAMREE vs/and/comparison DUVYZAT; Vamorolone vs Givinostat; AGAMREE vs/and ELEVIDYS; AGAMREE vs Deramiocel). Mixed curated + dynamic comparison no longer hard-filters to one entity; two dynamic entities use per-entity result retention; unknown comparison partner is not filtered away.
  - 9/9 definition/usage/purpose/mechanism/active-ingredient probes return the relevant Dictionary source, and sampled excerpts match the asked topic: usage/purpose passages state the DMD treatment/medicine purpose; active-ingredient passages give the drug/generic relationship (`Duvyzat (Givinostat)` or `Vamorolone` term page); mechanism passages state HDAC inhibition or dissociative corticosteroid/glucocorticoid-receptor mechanism (Arabic mechanism excerpt was tightened to the actual mechanism sentence, not a growth-suppression sentence). Safe `null` excerpt fallback remains intact for the 35+35 overlong DUVYZAT definition cases.
- **All existing suites (latest local runs, 2 January 2027):** `npm test` **338/338 PASS** (319 previous + 19 new tests, including context-match and Hindi/Chinese advice cases); `npm run lint` **0**; `npm run build` **OK**; retrieval main **100/100** positives in hybrid/lexical/semantic, exact 50/50, irrelevant 10/10 hybrid/semantic (lexical 7/10 existing); holdout **20/20 + 20/20** all 3 modes; regressions **25/25** all 3 modes; answer-quality dev **120/120**, holdout **60/60**; concepts dev **320/320**, holdout **108/110** (existing FR/DE gap); relevance audit **310/310**; relevance consistency **80/80 queries, 8/8 groups**; `verify:phase9` **55/55**; `verify:e2e` **96/96**; `security:audit` PASS (0 vulnerabilities/secret/third-party/outbound, 0 USD).
- **Local performance (production snapshot copy):** snapshot+model load ~1.5 s; first locale drug-alias/abbreviation index cache build ~0.25 s observed; warm drug questions on prod snapshot copy **35–170 ms**; RSS ~739 MB (within 6.1 GB limit; not a production load test). No live/staging load test was run.
- **Gate 9 state:** not closed. The `08:17` UTC scheduled Cron Job run fired with `trigger: "cron"` but **failed** (`sitemap_fetch_failed`, `http_403`, 1 attempt); `ACTIVE.json`/`LAST_GOOD.json` remain `live-20270101T081714Z`, no content was removed and no manual sync was run. The `12:17` UTC run is still pending; commit, push and production deploy of this local fix remain blocked until the required scheduled Cron evidence is clean and the product owner approves.

### 8.4 Phase 10 backlog update

Added **13 new backlog items (P10-31 to P10-43)** to `docs/phases/PHASE-10-BACKLOG.md` covering multilingual semantic intelligence (B) and the zero-cost local DeepSeek/AI intelligence feasibility, benchmarks, privacy and medical-safety gates (C.1-C.5). Existing 30 items were preserved. Priorities were updated per product-owner instruction: **P10-31, P10-32, P10-33, P10-35 = Yüksek; P10-34, P10-36 = Çok Yüksek; P10-38 to P10-43 = Stratejik fizibilite**. P10-40 (Offline Knowledge Enrichment) is marked as the priority evaluation method. P10-33 and P10-36 now explicitly include the item "farklı soru amaçlarına aynı kaynak cümlesinin gösterilmesi" for Phase 10 evaluation; all 43 backlog items and the DeepSeek strategic feasibility scope were preserved. Phase 10 is **not started**; no DeepSeek/model integration or paid API was added.

## 9. Final regulatory context validation (2 January 2027; local only, no production change)

Implemented generic multilingual external-context matching in `src/search/context-match.js` (no drug-specific branches; source-grounded, deterministic, offline) and integrated it into the engine:

- Recognizes verified regulators (`FDA`, `EMA`, `MHRA`, `Health Canada`, `PMDA`, `Swissmedic`, `NICE`, `INESSS`, `European Commission`, `TGA`, `NMPA`, `MFDS`), localized country/region constraints, and approval/reimbursement/distribution/orphan-designation/safety-alert/clinical-trial/news concepts across all 10 locales.
- Requires actual published passages: a result must include the drug alias and the queried concept in its metadata and drug-mentioning chunk sentences; a named regulator mentioned only incidentally in another agency's sentence is rejected (for example, the EMA assessment mention inside the Swissmedic approval article is not treated as an EMA approval).
- Keeps concepts separate: reimbursement news cannot return Japan orphan designation; drug news (`2026`) returns a news article, not a clinical-trial record; pre-decision `priority review`/submission text is penalized for approval queries; absent verified information returns safe `no_results` (for example `AGAMREE EMA approval` and `DUVYZAT reimbursement`).
- Excerpt selection for context queries uses the verified relevant passage (or safe `null` fallback when only an overlong sentence exists); personalized `medical_advice` queries suppress source excerpts entirely, and Hindi/Chinese advice phrasings were added to the 10-locale notice coverage.
- Evidence artifact: `phase9-gate9-regulatory-context-validation.json`.
  - 10-locale matrix: **160/160 PASS** (16 query kinds × 10 locales).
  - Localized agency-name checks: **33/33 PASS** (including localized FDA/EMA/MHRA/Health Canada names).
  - Personalized drug/dose advice checks: **20/20 PASS** — all carry `medical_advice` and **0** display source excerpts.
- Prior four reported issues are corrected: `AGAMREE FDA approval` -> FDA-approval passage article (not Health Canada); `AGAMREE EMA onayı` -> `no_results` (not Central Asia distribution); `AGAMREE reimbursement news` -> INESSS reimbursement article (not Japan orphan designation); `DUVYZAT news 2026` -> Duvyzat MHRA safety-alert article (not a clinical-trial record).
- Post-fix 405-query validation remains **2,215 checks, 0 failures** after the context change. All work remains local; production, snapshot, Cron Jobs and automation were not modified; cost impact **0 USD**.


### 9.1 Full-coverage correction (2 January 2027)

The earlier statement in section 9 that `AGAMREE EMA approval` / `AGAMREE EMA onayı` returns `no_results` and that the Swissmedic article is the only EMA-related source is superseded by the full raw-HTML coverage audit and regulatory-context fix:

- Audit of all 9,040 documents found the deployed target article `article:<locale>:what-is-agamree-vamorolone-what-is-agamree-used-for` was silently truncated by `maxChunks: 5` (e.g. English: 4,780 extracted chars vs 2,898 indexed compact/nominal tail gap), hiding the explicit coordinated authorization sentence naming FDA, EMA, MHRA and NMPA and the EMA source-labeled approval sentence. The same truncation affected the other locales.
- The clause-level `context-match.js` rewrite adds coordinated agency-list actor matching, all-sentence scanning, drug/agency/action association, negation/pending/assessment/rejection/positive-opinion/authorization separation, tightened safety-alert and reimbursement rules, primary-source metadata evidence and direct-title ranking. With full coverage, `AGAMREE EMA approval` and `AGAMREE MHRA approval` are true positives in all 10 locales (top target article; explicit EMA source-labeled excerpt where available, safe null excerpt for MHRA because its explicit sentence is 285 code points > 240).
- Full coverage also exposed a published verified sentence in `dictionary:en:orphan-drug-designation` (“The FDA granted givinostat orphan designation for Duchenne and Becker muscular dystrophies on April 12, 2013.”), with localized equivalents. `DUVYZAT orphan designation` is therefore reclassified from the prior presumed true negative to a true positive (Dictionary source + verbatim excerpt), not a false negative. The prior audit had only seen the old truncated index.
- Remaining true negatives after full coverage: `AGAMREE PMDA approval`, `AGAMREE safety alert`, `AGAMREE reimbursement France`, `DUVYZAT reimbursement`.
- Corrected evidence: `phase9-content-coverage-audit.json` (all 9,040 docs, 100% coverage after), `phase9-gate9-regulatory-context-validation.json` (213/213), `phase9-gate9-false-negative-validation.json` (7/7: 3 true positive, 4 true negative, 0 false positive, 0 false negative, 0 ambiguous; 3 insufficient_indexed_coverage before / 0 after), `phase9-full-coverage-drug-analysis.json` (405/405), `phase9-gate9-mad-sad-full-coverage.json`, `phase9-full-coverage-resource-benchmark.json`, and `PHASE-9-CONTENT-INDEXING-REPORT.md`. All work remains local; production, snapshot, Cron Jobs, automation, Cloudflare and WordPress were not modified; cost impact **0 USD**.
