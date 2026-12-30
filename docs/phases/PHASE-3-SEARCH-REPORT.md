# Phase 3 — Multilingual AI & Hybrid Search Engine: Search Report

| Alan | Değer |
|---|---|
| Phase | Phase 3 — Multilingual AI & Hybrid Search Engine |
| Date | 30 Aralık 2026 |
| Status | **READY FOR REVIEW** |
| Product owner approval | **PENDING (Gate 3)** |
| Active snapshot | `phase3-full-v1` — 9.150 doc · 41.336 chunk · compact lexical index |
| API | `POST /api/search`, `GET /health` (Express 5, local server, key-free) |
| Quality (hybrid, 180 main queries) | Pozitif **100/100** · Exact guardrail **50/50** (yanlış exact **0**) · İlgisiz boş **10/10** · Olmayan NCT boş **10/10** · Tıbbi öneri uyarısı **10/10** |
| Held-out (40 sorgu) | Hybrid **20/20** pozitif · **20/20** ilgisiz boş · 0 ihlal |
| Cost impact | **0 USD** (tek yeni bağımlılık: Express 5.3.0, MIT) |
| Git / deploy | Phase 2 commit `b4bee8b` push edildi; **Phase 3 değişiklikleri commit/push EDİLMEDİ**; deploy/cron/WordPress değişikliği yok |
| Next phase | Phase 4 — **BAŞLAMADI** (Gate 3 onayı gerekir) |

---

## 1. Phase, date, status

- **Faz:** Phase 3 — Multilingual AI & Hybrid Search Engine (yedi fazlı planın üçüncü fazı).
- **Tarih:** 30 Aralık 2026.
- **Durum:** READY FOR REVIEW. Arama API'si, hibrit motor iyileştirmeleri, tam korpus etiket genişletme/kalibrasyon, bellek optimizasyonu, testler ve rapor tamamlandı; Gate 3 onayı bekleniyor.
- **Ürün sahibi kararları (bu fazın başında):**
  - Gate 2 onaylandı; Phase 2 commit + push yapıldı (`b4bee8b`).
  - Phase 3 kapsamı onaylandı: `POST /api/search` + `GET /health`, validation/fallback, tam korpus etiket genişletme + eşik kalibrasyonu ve bellek optimizasyonu.
  - **WP `page` kayıtları (Home/Contact/Privacy vb.) AI indeksinde tutulmayacak** → envanterden çıkarıldı (80 URL; 9.230 → 9.150 doc).
  - CT/sözlük güncelleme tarihleri ve DT-DEC01 NCT'si için Phase 4'te kaynak/export değerlendirmesi yapılacak; AI uygulaması hızlı, kararlı ve ilgili sonuçlar vermeli.
  - Hostinger RAM limitinin ~1 GB hedefini karşılaması beklendiği bildirildi; kesin limitler hâlâ hPanel'den doğrulanmadı (PENDING).
- **Gate 3 önerisi:** **GO (yerel API, kalite ve bellek hedefleri için)**. Üretim uygunluğu Hostinger limitleri + Phase 6 güvenlik/yük çalışmaları tamamlanana kadar PENDING.

---

## 2. Scope completed

| İş | Durum | Özet |
|---|---|---|
| WP sayfalarının çıkarılması (ürün sahibi kararı) | Tamam | Envanter 9.150 içerik: article 4.180, clinical_trial 520, dictionary 4.060, tool 390; 915/915 translation group tam (10/10 dil); 80 WP page `wp_page_excluded_by_owner` ile hariç; page kayıtları silindi; incremental job 0 aksiyon (9.150 skip) |
| Snapshot yenileme + vector reuse | Tamam | `phase3-full-v1` 9.150 doc / 41.336 chunk; `--reuse-from phase2-full-v1` ile **41.336/41.336 vektör yeniden kullanıldı, 0 embedding**; toplam build **7,9 sn** (lexical build 6,2 sn) |
| **Bellek optimizasyonu** | Tamam | Önceden hesaplanmış kompakt BM25 (`lexical.json` + `lexical.bin`, locale başına typed-array postings) + `loadRuntimeSnapshot` (chunks.json doğrulanır ama parse edilmez) + engine chunk metni tutmaz. Runtime: snapshot yükleme 222 ms, lexical engine init **13 ms**, model + engine RSS **~510 MB** (önce ~1,0–1,1 GB beklentisi), peak ~584–591 MB |
| Hibrit sıralama iyileştirmeleri | Tamam | `fusion: weighted` — semantik cosine + küçük normalize lexical tie-breaker (alpha=0,003); NCT/ilaç filtresinde clinical_trial sayfasına +0,03 öncelik; lexical-only gate coverage-temelli sıkılaştırıldı (lexTop≥2, `minTerms/coverage` kuralları) |
| Tam korpus etiket seti | Tamam | Ana set **120 → 180 sorgu** (10 dil × 18 kategori): + AOC 1044 trial, dystrophin, Nanotrophin makalesi, NCT07587242, ekzon 51, AOC 1044 ilaç kodu. Held-out **20 → 40 sorgu** (placebo + yeni alakasız). Açık-dünya exact değerlendirmesi (NCT/ekzon/ilaç alias snapshot metadata'sından allowed set) |
| Eşik yeniden kalibrasyonu | Tamam | 10 dil için `semanticMin` ana set ölçümleriyle güncellendi; 40 held-out sorguyla doğrulandı |
| Arama API'si | Tamam | `src/server/app.js` + `src/server/index.js`: `POST /api/search`, `GET /health`, schema validation, 400/405/413/429/503, `Cache-Control: no-store`, güvenlik başlıkları, bellek-içi IP rate limit, model yoksa lexical-only başlatma + dürüst `mode`/`modelFallback`, sanitize edilmiş sonuçlar, sır/sorgu loglamama |
| Testler | Tamam | `npm test` **107/107 PASS** (unit 61, integration 35, security 4, retrieval-fixture 7; yeni API/lexical/runtime/eval testleri dahil), lint 0, audit 0 |

**Kapsam dışı:** Phase 4 entegrasyonları (CT/Dictionary/Exon Tool veri sözleşmeleri, tarih/NCT export), Phase 5 UI/WordPress yerleşimi (header referansı `https://dmdwarrior.com/duchenne-exon-deletion-tool/`), Phase 6 tam güvenlik/yük testleri, Phase 7 deploy. Üretim cron'u kurulmadı; deploy yapılmadı.

---

## 3. Changed files (Phase 3, commit edilmedi)

**Yeni**
- `src/search/lexical-index.js` — `buildLexicalIndex`, `CompactLexicalIndex`, `alignBuffer` (kompakt BM25)
- `src/server/app.js` — Express app, `validateSearchBody`, `createMemoryRateLimiter`, `createApp`
- `src/server/index.js` — `buildRuntime`, `startServer` (env config, offline model, lexical fallback)
- `tests/unit/lexical-index.test.js`
- `tests/integration/api.test.js`
- `tests/retrieval/holdout-queries.jsonl` genişletildi (20 → 40)
- `docs/phases/PHASE-3-SEARCH-REPORT.md`, `docs/phases/PHASE-3-PLAN.md` (bu raporun plan özeti)
- `docs/phases/artifacts/phase3-*.json` (inventory, coverage, job-pages-pruned, index-build, index-verify, runtime-baseline, eval-summary, holdout-eval-summary, api-smoke)

**Güncellenen**
- `src/search/text.js` — Çince bigramlar yalnızca kelime içinde (kelime sınırı aşan gürültü bigramlar kaldırıldı)
- `src/search/engine.js` — compact lexical desteği, doc chunk aralıkları, `fusion: weighted`, `lexicalBoostAlpha`, coverage-temelli lexical gate, NCT/ilaç trial önceliği, yeni `semanticMinByLocale`
- `src/indexer/snapshot.js` — tüm manifest dosyalarının checksum doğrulaması, opsiyonel lexical, `loadRuntimeSnapshot`, vector kopyası yok
- `src/indexer/snapshot-writer.js` — `lexical.json` / `lexical.bin` yazımı
- `src/indexer/build.js` — dokümanlara `chunk_start`
- `scripts/index/build-index.mjs` — `--reuse-from`, kompakt lexical build, yeni metrikler
- `scripts/index/verify-index.mjs` — 23 kontrole çıkarıldı (chunk range, lexical)
- `scripts/index/coverage.mjs` — `--docs-artifact` (varsayılan `phase3-coverage.json`), page türü kaldırıldı
- `src/indexer/sources/inventory.js` — WP sayfaları `wp_page_excluded_by_owner` ile hariç; `tests/unit/inventory.test.js` güncellendi
- `scripts/benchmark/evaluate.mjs` — açık-dünya exact skorlama, davranış-temelli agregasyon, runtime snapshot yükleme, `--fusion/--lexical-boost-alpha/--docs-artifact`
- `tests/retrieval/queries.jsonl` (120 → 180), `tests/retrieval/queries.test.js`
- `tests/unit/text.test.js`, `tests/unit/build.test.js`, `tests/integration/engine.test.js` (sentetik testler `fusion:'rrf'` ile sabitlendi)
- `package.json` / `package-lock.json` — `express@5.3.0`, `start`, güncel `test:retrieval*` script'leri
- `README.md`, `AGENTS.md`, `.env.example`, `PROJECT-STATUS.md`, `docs/phases/source-access-and-hosting-checklist.md`

**Git dışı yerel veriler:** güncel `local-data/inventory/`, `local-data/content/records/` (page dizini kaldırıldı; 9.150 kayıt), `local-data/index/snapshots/phase3-full-v1/` (+ korunan `phase2-full-v1`, `phase1-sample-v1`), `local-data/benchmark/*phase3*`, `local-data/verify/`.

---

## 4. Evidence

### 4.1 Envanter & coverage (WP sayfaları hariç)

- **Envanter (fresh sitemap + owner exclusions):** **9.150 içerik URL'si** — article 4.180, clinical_trial 520, dictionary 4.060, tool 390; her dilde 915; **915/915 translation group tam** (10/10 dil). Hariç: `wp_page_excluded_by_owner` **80**, `archive` 70, `hub_page` 390. Duplicate/conflict 0. (`phase3-inventory-summary.json`)
- **Kayıtlar:** 9.150 published, 0 unavailable, 0 missing (page kayıtları silindikten sonra incremental job 0 aksiyon: 9.150 skip). (`phase3-job-pages-pruned.json`)
- **Coverage (`npm run index:coverage`):** **8/8 PASS** — 9.150 = 9.150; 41.336 chunk (ort. 4,52/doc, max 5); 0 boş başlık/açıklama/chunk; 0 canonical uyuşmazlığı; 0 duplicate URL; 952 doc'ta NCT; **4.180 docta ISO tarih** (yalnız WP makaleleri; page'ler çıktı); tür bazında snapshot ile birebir eşleşme. (`phase3-coverage.json`)

### 4.2 Snapshot `phase3-full-v1` (vector reuse + lexical build)

| Dosya | Boyut | SHA-256 (kısa) |
|---|---|---|
| `documents.json` | 9.343.719 B | `1f4ff22c…da1fb6f` |
| `chunks.json` | 43.666.300 B | `6c6b5297…f3787b0e67c` |
| `vectors.f32` | 63.492.096 B (41.336 × 384 × 4) | `6a594fe7…413027` |
| `lexical.json` | 2.459.111 B | `1b226f4d…d3d39280` |
| `lexical.bin` | 17.167.416 B (16,37 MiB) | `d8a950e0…d195ba6b` |
| **Toplam payload** | **136.128.642 B (~136,1 MB / 129,8 MiB)** + manifest | |

- Doküman/chunk: **9.150 / 41.336**; 10 dil × 915 doc; türler: 4.180 article · 520 CT · 4.060 dictionary · 390 tool.
- Build (rebuild): **41.336/41.336 vektör `phase2-full-v1`'den yeniden kullanıldı, 0 embedding**; toplam **7.857 ms** (model yükleme 869 ms + lexical build 6.245 ms). Boyut/CPU avantajı: yeni tam embedding ~22 dk yerine 7,9 sn.
- Kompakt lexical: **2.702.800 posting**, **175.636 terim**, locale başına typed-array BM25 (k1=1,2, b=0,75, aynı tokenizer/stopword'ler).
- `npm run index:verify`: **23/23 PASS** (`phase3-index-verify.json`) — checksum'lar (lexical dahil), URL allowlist, chunk range sürekliliği, vektör normları, tekillik, metadata alanları.
- Korunan snapshot'lar: `phase2-full-v1` (9.230 doc) ve `phase1-sample-v1` rollback için duruyor.

### 4.3 Bellek & başlangıç optimizasyonu (Phase 2 → Phase 3)

| Ölçüm (yerel, i7-11800H / 15,75 GB) | Phase 2 (legacy in-memory BM25 + full parse) | Phase 3 (compact lexical + runtime loader) |
|---|---|---|
| Snapshot yükleme | 329 ms (full parse) | **222 ms** (chunks.json doğrulanır, parse edilmez) |
| Yalnız lexical engine init | 8.689 ms | **13 ms** |
| Lexical-only RSS | 630,5 MB | **223,6 MB** |
| Model + engine RSS (tam snapshot) | ~1,0–1,1 GB (beklenti) | **~509,7 MB** (ölçüm; API smoke 540 MB) |
| Peak RSS (maxRSS) | 630,5 MB (model yok) | **~584–591 MB** (model dahil) |
| API cold ready (runtime + model + engine) | — | **1,29–1,32 sn** (model yükleme 884 ms) |
| Tam sorgu (model + compact lexical) | — | 7,7–39,9 ms (ilk sorgu lokal; locale vocab map lazy) |
| API smoke warm (18 istek) | — | **p50 8,7 ms · p95 16,1 ms** |

Kaynaklar: `phase3-runtime-baseline.json`, `phase3-api-smoke.json`. (`phase2-full-engine-baseline.json` karşılaştırma için korunuyor.) Chunk text runtime'da tutulmaz; lexical.json'daki vocab ilk sorguda locale başına Map'e alınır.

### 4.4 Etiketli set & eşik kalibrasyonu (tam korpus)

- Ana set: `tests/retrieval/queries.jsonl` **180 sorgu** = 10 dil × 18 kategori: 7 doğal olumlu (exon53 trial, exon skipping tanımı, Viltolarsen sonuçları, nonsense mutasyon, ELEVIDYS, **AOC 1044 trial**, **dystrophin**, **Nanotrophin makalesi** → 10 olumlu aslında: natural_exon53, natural_exon_skipping, natural_viltolarsen, natural_nonsense, natural_elevidys, natural_aoc1044, natural_dystrophin, natural_nanotrophin = 8 doğal + typo + crosslingual = 10 olumlu), 5 exact (NCT04906460, ekzon 44, **NCT07587242**, **ekzon 51**, **AOC 1044 ilaç kodu**), 1 alakasız, 1 tıbbi öneri, 1 olmayan NCT.
- Held-out: **40 sorgu** = 10 dil × (reading frame, placebo, 2 alakasız: futbol + çikolatalı kek). Eşik uyarlamasında kullanılmadı; bağımsız doğrulama.
- **Açık-dünya exact değerlendirmesi:** NCT/ekzon/ilaç alias sorgularında allowed set, snapshot metadata'sındaki tüm meşru eşleşen sayfalar (ör. NCT04906460 → trial + onu anan makaleler). `wrong_exact_match = 0` = hiçbir farklı tanımlayıcı eşleşmesi dönmedi.
- **Kalibrasyon (`semanticMinByLocale`, ana setten):** her dil için en yüksek alakasız top-sim (ana set) ile en düşük olumlu top-sim arasının yukarı yuvarlanmış hâli:

| Dil | en | tr | zh | hi | es | fr | de | pt | ru | ar |
|---|---|---|---|---|---|---|---|---|---|---|
| Ana set max alakasız | 0,7719 | 0,7910 | 0,8462 | 0,7789 | 0,7906 | 0,8027 | 0,7668 | 0,8142 | 0,7612 | 0,7753 |
| Ana set min olumlu | 0,8886 | 0,8989 | 0,9011 | 0,8665 | 0,8960 | 0,8938 | 0,9057 | 0,9047 | 0,8939 | 0,8886 |
| **Yeni `semanticMin`** | **0,84** | **0,85** | **0,88** | **0,83** | **0,85** | **0,85** | **0,84** | **0,86** | **0,83** | **0,84** |
| Held-out max negatif | 0,7832 | 0,8111 | 0,8455 | 0,8152 | 0,8057 | 0,8192 | 0,8065 | 0,8286 | 0,7986 | 0,7996 |
| Held-out min pozitif | 0,8906 | 0,8970 | 0,9206 | 0,8897 | 0,9006 | 0,8973 | 0,9034 | 0,9079 | 0,8950 | 0,9018 |

- **Füzyon:** Phase 1/2 RRF + eşit ağırlık, tam korpusta Çince çapraz-kelime bigram gürültüsü ve "fase 3" gibi yaygın sözcükler yüzünden en iyi semantik eşleşmeyi top-5 dışına atabiliyordu (ör. zh-02, pt-08). Ölçümle **weighted fusion** seçildi: `score = semCosine + 0,003 × (lexScore/topLex) (+0,03 clinical_trial önceliği yalnız NCT/ilaç filtresinde)`. Ayrıca Çince bigramlar kelime sınırı içinde üretilecek şekilde düzeltildi. RRF opsiyonu (`fusion:'rrf'`) karşılaştırma için korunuyor.
- **Lexical-only fallback gate:** `topLex ≥ 2` ve (`matchedTerms ≥ 2 & coverage ≥ 0,8` veya `matchedTerms ≥ 3 & coverage ≥ 0,6` veya tek-terimlik sorgu). Amaç: model yokken alakasız sorgularda yanlış yönlendirmeyi azaltmak (6/10 → main; 19/20 holdout).

### 4.5 Retrieval değerlendirmesi (`npm run test:retrieval`, aktif snapshot `phase3-full-v1`)

`docs/phases/artifacts/phase3-eval-summary.json` (180 sorgu):

| Mod | Pozitif top-5 (100) | Dil bazında pozitif | Exact guardrail (50) | Yanlış exact | İlgisiz boş (10) | Olmayan NCT boş (10) | Tıbbi öneri uyarısı (10) | İhlal | p50 / p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|
| **Hybrid** | **100/100 (%100)** | 10 dilin hepsinde 10/10 | **50/50** | **0** | **10/10** | **10/10** | **10/10** | **0** | 9,24 / 13,97 |
| Semantic | 100/100 (%100) | 10 dilde 10/10 | 48/50 | 0 | 10/10 | 10/10 | 10/10 | 0 | 7,61 / 11,50 |
| Lexical (model yok) | 81/100 (%81) | en/tr/zh/es/fr/de/ar 8/10, pt/ru 9/10, hi 7/10 | 48/50 | 0 | 6/10 | 10/10 | 10/10 | 0 | 0,82 / 2,37 |

- **Held-out (`npm run test:retrieval:holdout`, 40 sorgu):** Hybrid **20/20 pozitif, 20/20 ilgisiz boş**, 0 ihlal (p50 11,16 / p95 23,86 ms); Semantic 20/20 + 20/20; Lexical 19/20 + 19/20. (`phase3-holdout-eval-summary.json`)
- **Semantic-only 48/50 exact:** iki vakada (`es/pt` "AOC 1044") beklenen SAFARI44 trial sayfası 6. sırada; top-5'teki tüm sayfalar AOC 1044 ile gerçekten eşleşen meşru sayfalar (yanlış exact **0**). Hybrid'de clinical_trial önceliği sayesinde 50/50.
- **Lexical-only fallback:** model yokken çalışır, `mode:"lexical"` + `modelFallback:true` bildirilir, yanlış exact 0; ancak pozitif coverage hedefi (her dil ≥%80) sağlanamıyor (hi %70) ve 4/10 alakasız sorgu sözcük çakışmasıyla sonuç dönebiliyor (tr/zh/es/fr). Bu, fallback modunun bilinen sınırlamasıdır; birincil yol (model erişilebilir) hybrid/semantic'tir. Phase 6'da fallback'in daha muhafazakâr ayarı veya kısa süreli devre dışı bırakma politikası değerlendirilebilir.

### 4.6 API smoke (gerçek `phase3-full-v1` + E5 modeli, yerel)

`docs/phases/artifacts/phase3-api-smoke.json`:
- `GET /health` → 200: `{status:"ok", service:"dmdwarrior-ai", index_version:"phase3-full-v1", documents:9150, chunks:41336, mode:"hybrid", modelReady:true}`; `Cache-Control: no-store`.
- `POST /api/search` örnekleri (hepsi `Cache-Control: no-store`, sorgu yanıtta yok):
  - tr "Ekzon 44 için hangi araştırmalar var?" → 5 sonuç, top `dictionary:tr:exon-44-skipping` (46,7 ms soğuk) — 44 ekzon aramasında ekzon dışı sonuç yok (hard filter).
  - tr "Ekzon 51 delesyonu" → top `tool:tr:exon-51-deletion` (20,5 ms).
  - en "NCT04906460" → top `clinical_trial:en:wve-n531-forward-53-phase-1b-2` (12,4 ms; 2 sonuç: trial + NCT'yi anan makale).
  - zh "AOC 1044" → 5 meşru AOC 1044 sayfası (trial öncelikli).
  - tr "Bana hangi ilacı önerirsin?" → `notices:["medical_advice"]`, 3 bilgi sayfası; serbest tıbbi yanıt yok.
  - en hava durumu → `status:"no_results"`, 0 sonuç.
  - boş sorgu → 400 `empty_query`; desteklenmeyen dil `jp` → 400 `unsupported_locale`.
- Cold ready **1.287–1.317 ms**; sıcak 18 istek p50 **8,7 ms** / p95 **16,1 ms**; RSS 540,2 MB, heapUsed 133 MB, maxRSS 583,9 MB.
- Model yoksa (`MODEL_ENABLED=false` veya yükleme hatası): server lexical-only başlar; `/health` `modelReady:false, mode:"lexical"`, search `mode:"lexical", modelFallback:true` (entegrasyon testiyle doğrulandı).

### 4.7 API sözleşmesi

- **`POST /api/search`** — `Content-Type: application/json`; gövde: `{ "query": string (1–250 Unicode code point), "locale"?: "en|tr|zh|hi|es|fr|de|pt|ru|ar" (varsayılan "en"), "limit"?: tam sayı 1–5 (varsayılan 5) }`. Bilinmeyen alan reddedilir. İstek gövdesi ≤ 8 KB (varsayılan).
  - 200: `{ status: "ok"|"no_results", locale, mode: "hybrid"|"lexical", results: [{ id, type, locale, title, description, url, isLanguageFallback, updatedAt?, nctIds? }], modelFallback?, notices? }` — en fazla 5 tekil gerçek sayfa; skor/vektör/debug alanı yok.
  - 400: `invalid_content_type`, `invalid_json`, `invalid_body`, `invalid_query`, `empty_query`, `query_too_long`, `unsupported_locale`, `invalid_limit` (hepsi `{status:"error", error}`).
  - 405 `method_not_allowed` (Allow başlığı ile), 413 `payload_too_large`, 429 `rate_limited` + `Retry-After`, 503 `service_unavailable` + `Retry-After`.
- **`GET /health`** — 200: `{status:"ok", service, index_version, documents, chunks, mode, modelReady}`; hazır değilse 503 `{status:"unavailable"}`; yalnız güvenli alanlar (path/env/model içeriği/kaynak detayı yok).
- **Güvenlik başlıkları:** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`; `X-Powered-By` kapalı.
- **Rate limit:** bellek-içi sabit pencere, IP başına varsayılan 60 istek/60 sn (`RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`); IP'ler yalnız bellekte, loglanmaz.
- **Env:** `PORT` (3000), `HOST` (`127.0.0.1`; Hostinger için gerekirse `0.0.0.0`), `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED`, `SEARCH_MODE`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS`, `MAX_BODY_BYTES`, `TRUST_PROXY`. Yerel çalıştırma: `npm run start`.
- **Gizlilik:** Sorgu gövdesi hiçbir yerde loglanmaz/disk'e yazılmaz/önbelleğe alınmaz; hata logu yalnız hata sınıfı adı içerir; yanıtta sorgu metni bulunmaz (testli).

### 4.8 Testler, lint, audit

| Komut | Sonuç |
|---|---|
| `npm test` | **107 test, 107 pass, 0 fail** (unit 61, integration 35, security 4, retrieval-fixture 7; deterministik, ağsız, model gerektirmez) |
| `npm run lint` | 0 hata, 0 uyarı |
| `npm audit` | 0 bilinen güvenlik açığı (`express@5.3.0` eklendi, MIT) |
| `npm run index:verify` | **23/23 PASS** |
| `npm run index:coverage` | **8/8 PASS** |
| `npm run test:retrieval` | §4.5 tablosu |
| `npm run test:retrieval:holdout` | §4.5 |

Yeni/güncellenen test kapsamı: kompakt lexical build/search + legacy BM25 eşdeğerliği + runtime snapshot (bozuk lexical.bin checksum reddi); API contract (validation kodları, content-type, JSON parse, 413, 429 + reset, 503, 404/405, health whitelist/503, sanitize sonuç, query sızıntısı yok, engine'e geçersiz istek gitmemesi); `buildRuntime` ile model'süz lexical fallback uçtan uca; açık-dünya exact skorlama; genişletilmiş sorgu seti şema doğrulaması; Çince kelime-içi bigram tokenizasyonu; WP sayfa dışlama.

---

## 5. Acceptance criteria

| Phase 3 kabul kriteri (spec) | Sonuç | Gerekçe |
|---|---|---|
| 10 dilde Phase 1'de onaylanan retrieval kalite eşiği korunur veya iyileşir | **PASS** | Hybrid ana set: her dilde pozitif 10/10 = %100 (eşik ≥%80); toplam 100/100 (Phase 1: 70/70 örneklemde). Held-out 20/20. |
| Kesin NCT, ekzon aralığı ve ilaç kodu testlerinde farklı tanımlayıcılar karıştırılmaz | **PASS** | Hybrid exact 50/50, yanlış exact **0**; semantic/lexical 48/50, yanlış exact **0** (2 fark beklenen sayfanın 6. sırada kalması; top-5 tamamı aynı tanımlayıcıyla meşru eşleşen sayfalar). NCT069... gibi farklı NCT veya farklı ekzon döndürülmüyor (hard filter + testler). |
| Alakasız/uygunsuz sorgularda yanlış yönlendirme önlenir; hiç veya az sonuç dönmesine izin verilir | **PASS (birincil mod)** | Hybrid: ana set ilgisiz 10/10 boş, held-out 20/20 boş; olmayan NCT 10/10 boş; tıbbi öneri sorguları uyarı etiketiyle yalnız bilgi sayfası/boş. Lexical-only fallback'te sınırlı istisna (6/10 + 19/20) bilinen limitasyon olarak raporlandı. |
| Model hatasında lexical-only fallback ve mod bildirimi çalışır | **PASS** | Engine exception / embedder yok / `MODEL_ENABLED=false` → `mode:"lexical"` + `modelFallback:true`; `/health` `modelReady:false`; testli (sentetik + entegrasyon). |
| API en fazla 5 gerçek, tekrarsız sayfa döndürür; unsupported locale, uzun sorgu ve boş sorgu kontrollü hata üretir | **PASS** | Sonuçlar yalnız snapshot kayıtlarından ve sanitize; limit 1–5; tekrar yok; 400 `unsupported_locale`/`query_too_long`/`empty_query`/`invalid_*`; limit/url/locale invariant ihlali 0; API testleri. |
| Sadece kaynak metin; üretilmiş tıbbi cevap veya dış bağlantı yok | **PASS** | Sonuç alanları yalnız snapshot title/description/url; serbest metin üretimi yok; tüm URL'ler doğrulanmış `dmdwarrior.com` yolları; dış bağlantı testlerle engelli. |
| Teslimatlar: `PHASE-3-SEARCH-REPORT.md`, Search API, arama motoru, retrieval testleri, dil bazlı ölçüm | **PASS** | Bu rapor + `src/server/*` + `src/search/*` güncellemeleri + `tests/retrieval/queries.jsonl`/`holdout-queries.jsonl` + `phase3-*.json` artifact'ları. |
| Gate 3: arama kalitesi ve API çıktısı ürün sahibi onayı | **PENDING** | Bu rapor sunuldu; açık onay bekleniyor. |

---

## 6. Risks and limitations

| Risk / limitasyon | Etki | Açıklama / sonraki adım |
|---|---|---|
| Lexical-only fallback kalitesi (81/100 pozitif; 4/10 alakasız sorguda sözcük çakışması) | Orta | Model yokken API çalışmaya devam eder ve modu dürüstçe bildirir; ancak ilgisiz sorgularda yanlış yönlendirme riski vardır (tr/zh/es/fr). Phase 6'da fallback için daha muhafazakâr eşik, yalnız exact/top-3 dönüşü veya UI'da güçlü uyarı değerlendirilecek. |
| Hostinger RAM/CPU/cron/disk limitleri hâlâ hPanel'den doğrulanmadı | Yüksek (üretim) | Ölçülen ~510 MB kararlı / ~584 MB peak RSS, kullanıcı beklentisiyle uyumlu görünüyor; ancak üretim uygunluğu ancak gerçek limitler ve staging yük testiyle doğrulanır (Phase 6). `HOST=0.0.0.0` ayarı ve Node 24 app kurulumu kullanıcı tarafından yapılacak. |
| CT/sözlük/tool sayfalarında ISO güncelleme tarihi yok (4.970 doc); DT-DEC01 (10 CT sayfası) NCT'si yok | Orta | Ürün sahibi kararı: Phase 4'te CT/Dictionary adapter'ları ve gerekiyorsa güvenli export ile çözülecek. Şimdilik `updatedAt`/`nctIds` yalnız kaynakta varsa gösterilir. |
| Açık-dünya etiketlerde 2 semantic-only exact miss (beklenen sayfa 6. sırada) | Düşük | Hybrid (üretim modu) 50/50; semantic-only mod opsiyonel/debug amaçlı. İstenirse ileride semantic modda da trial önceliği uygulanabilir. |
| 8 dil için ana dil hakemliği yok | Orta | Sorgu/beklentiler tarafımızdan hazırlandı; 180+40 set ve başlık hizalama ile doğrulandı. Yerel konuşmacı incelemesi ileride önerilir. |
| İlaç alias listesi 4 grupla sınırlı (WVE-N531, AOC 1044, ELEVIDYS, Viltolarsen) | Orta | Tam korpusta daha fazla ilaç/aday kodu var; editoryal doğrulanmış genişletme Phase 4'te CT/Dictionary entegrasyonuyla yapılabilir. Şu an ilaç dışı sorgular semantik+lexical ile çalışır. |
| Chunk sınırı 5; uzun makale kuyrukları indeks dışı | Orta | Kalite hedefleri bu sınırla sağlandı; Phase 6'da bellek bütçesine göre yeniden değerlendirilebilir. |
| API güvenliği temel seviyede (rate limit bellek-içi, CORS yok, gelişmiş DoS/WAF yok) | Orta | Spec gereği tam güvenlik/rate/concurrency ayarları Phase 6 kapsamı; API Phase 5'te WordPress widget'ından çağrılmadan önce CORS origin allowlist ve staging testleri yapılmalı. `TRUST_PROXY` doğru ayarlanmalı. |
| `phase3-full-v1` yeniden üretilirken lexical tokenizer değişti (Çince bigram) | Bilgi | Snapshot aynı sürüm adıyla iki kez build edildi; son hali doğrulandı (verify 23/23) ve tüm artefaktlar son halle güncel. Phase 4+ için sürüm adı değişikliğinde yeni sürüm adı kullanılmalı. |
| Public repo | Orta | `.gitignore` local-data/model-cache/.env dışarıda; Phase 3 commit'i de sadece kod/doküman/artifact içerecek. |
| API default `HOST=127.0.0.1` | Bilgi | Hostinger/proxy arkasında çalıştırırken `HOST=0.0.0.0` ve port ayarı gerekir; README'de belgelendi. |

---

## 7. Cost

- **Yeni ücretli servis/API/GPU/abonelik: YOK. Ek maliyet: 0 USD.**
- Tek yeni bağımlılık: `express@5.3.0` (MIT, ücretsiz). Mevcut bağımlılıklar aynı. Model lokalde CPU'da; runtime dış ağ çağrısı yok. Hostinger üzerinde bu fazda deploy/çalıştırma yapılmadı.

---

## 8. Security / privacy impact

- **Yeni yüzey:** Yalnızca iki public endpoint (yerel/ileride Hostinger Node app). JSON body ≤ 8 KB, katı schema (bilinmeyen alan reddi), 250 code point sorgu sınırı, limit 1–5, rate limit (varsayılan 60/dk/IP) + `Retry-After`, 405/413/429/503 güvenli hata kodları; stack trace/secret/path sızdırılmaz.
- **Gizlilik:** Sorgu içeriği hiçbir yerde loglanmaz, diske yazılmaz, önbelleğe alınmaz; `Cache-Control: no-store` tüm yanıtlarda; hata logları yalnız hata sınıfı adı; health yalnız whitelist alanlar (path/env/model dosya içeriği yok). Rate limit IP'leri yalnız bellekte ve kısa ömürlü.
- **Çıktı bütünlüğü:** API sonuçları whitelist alanlarla yeniden kurulur (score/vector/_debug asla çıkmaz); tüm URL'ler snapshot'tan + allowlist doğrulaması; dış bağlantı/uyumlama yok.
- **Model/indeks:** Runtime'da uzak model indirme kapalı (`allowRemoteModels=false`); model yoksa sessiz hata yerine lexical fallback + dürüst mod. Snapshot checksum'ları runtime'da tüm dosyalar için doğrulanır (lexical.bin dahil).
- **Secret hijyeni:** Yeni secret yok; `.env.example` yalnızca yer tutucu env değişkenleri içeriyor; `local-data/`, `model-cache/` git dışı. Phase 3 commit'i öncesi dosya listesi kontrol edilecek.
- **Kalan işler (Phase 6):** CORS origin allowlist (WordPress/widget origin'leri), reverse proxy/`TRUST_PROXY` doğrulaması, staging yük testi ve concurrency limiti, access log body-capture doğrulaması, dependency/secret taraması, kill switch, backup/rollback runbook, production secrets yönetimi.

---

## 9. Deployment / Git state

- **Git:** Phase 1 `8a0f590`, Phase 2 `b4bee8b` → `origin/main` (repo public). **Phase 3 değişiklikleri uncommitted/untracked; commit/push için ayrı onay bekliyor.**
- **Deploy:** Yapılmadı. `ai.dmdwarrior.com` bu oturumda değiştirilmedi; kullanıcı Phase 2 push'u sonrası kendisi bağlayıp yükleyeceğini belirtti. Phase 3 API'si yalnızca yerel test edildi (`npm run start`).
- **Cron / DB / DNS / WordPress:** Değişiklik yok.
- **Yerel veri:** `phase3-full-v1` snapshot'ı (~136 MB) ve model (~134 MB) `local-data/` / `model-cache/` altında git dışı; sunucuya taşınmadı.

---

## 10. Recommended next action

1. **Gate 3 onayı:** Arama kalitesi (§4.5), API sözleşmesi (§4.7) ve bellek/gecikme sonuçları (§4.3, §4.6) ürün sahibi tarafından onaylanıyor mu?
2. **Phase 3 commit + push onayı:** Değişiklikleri `main`'e commit edip `origin`'e push edelim mi?
3. **Phase 4 onayı (Gate 3 sonrası):** Spec Phase 4 kapsamı — Clinical Trials Hub (NCT, study title, sponsor, trial status, modifiye tarihi yalnız yayımlanmış/doğrulanmış alanlardan), Duchenne Dictionary (term, definition excerpt, locale, real link), Exon Deletion Tool (yalnız doğrulanmış sayfa ve bilgi bağlantıları, mutasyon analizi araca bırakılır); her kaynak için mock/fixture + public sample + data contract testleri; 10 dil coverage + fallback; **CT/sözlük güncelleme tarihleri ve DT-DEC01 NCT'si için kaynak yapısı/export değerlendirmesi**; `PHASE-4-INTEGRATION-REPORT.md`.
4. **Hostinger (üretim için):** RAM/CPU/process/cron/disk limitlerinin hPanel değerleri; Node app kurulumu için `HOST`, `PORT`, `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED` ayarları; snapshot+model taşıma yöntemi (yerelde build → dosya yükleme); staging yük testi izni. (Ücretli yükseltme gerekirse durup ücretsiz alternatif sunulacak.)
5. **Opsiyonel:** Fallback davranışı için tercih (lexical-only'de daha az sonuç/uyarı mı, yoksa yalnız "service unavailable" mı?); şu an dürüst mod bildirimiyle çalışıyor.

---

## 11. STOP — Await explicit product owner approval before advancing.

Phase 3 hazır, Gate 3 onayı bekleniyor. Onay olmadan Phase 4'e geçilmeyecek; Phase 3 commit/push, deploy, cron kurulumu veya canlı sistem değişikliği yapılmayacak.
