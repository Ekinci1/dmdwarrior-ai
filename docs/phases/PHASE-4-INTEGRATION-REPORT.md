# Phase 4 — Clinical Trials, Dictionary & Exon Tool Integration Report

| Alan | Değer |
|---|---|
| Phase | Phase 4 — Clinical Trials, Dictionary & Exon Tool Integration |
| Date | 30 Aralık 2026 |
| Status | **COMPLETED — APPROVED & DEPLOYED** |
| Product owner approval | **APPROVED (Gate 4, 30 Aralık 2026)** |
| Active snapshot (local) | `phase4-full-v1` — 9.030 doc · 40.736 chunk · compact lexical index |
| Live API (`ai.dmdwarrior.com`) | **`phase4-full-v1` deployed** (9.030 doc / 40.736 chunk / hybrid / modelReady:true); live smoke **11/11 PASS** (`phase4-live-smoke.json`); `phase3-full-v1` retained for rollback |
| Sources | Clinical Trials Hub (520) · Duchenne Dictionary (3.940 terms) · Exon Deletion Tool (390) · Articles (4.180) |
| Contracts | CT **520/520**, Dictionary **3.940/3.940**, Tool **390/390** (0 failures, 0 fallbacks invented) |
| App smoke (10 locales × apps) | **40/40 PASS** (CT 20, Dictionary 10, Tool 10) · p50 10,9 ms / p95 48,6 ms |
| Retrieval regression | Main 180 queries: hybrid **100/100** positives · **50/50** exact · **10/10** irrelevant empty · **10/10** absent NCT · **10/10** medical advice; held-out 40: **20/20 + 20/20** |
| Cost impact | **0 USD** (no new dependency, no paid API/GPU; read-only public cached pages only) |
| Git / deploy | Phase 4 commit `df7ff27` pushed to `origin/main`; Hostinger deploy `01a2c6db-6bc8-7574-93d8-be572dda5d59` succeeded; runtime `phase4-full-v1` uploaded & checksum-verified; no DNS, cron or live WordPress/DB change |
| Next phase | Phase 5 — **NOT STARTED** (awaiting product-owner kickoff) |

---

## 1. Phase, date, status

- **Faz:** Phase 4 — Clinical Trials, Dictionary & Exon Tool Integration (yedi fazlı planın dördüncü fazı).
- **Tarih:** 30 Aralık 2026.
- **Durum:** COMPLETED — Gate 4 ürün sahibi tarafından onaylandı (30 Aralık 2026); commit `df7ff27` push edildi ve canlıya deploy edildi. Üç uygulamanın veri sözleşmeleri (adapter), fixture + gerçek public sample + data-contract testleri, zenginleştirme, yeni snapshot, coverage, API entegrasyonu, smoke ve canlı doğrulama tamamlandı.
- **Ön koşul:** Gate 3 ürün sahibi tarafından onaylandı; Phase 4 ürün sahibi talebiyle başladı (`Gate 3 onaylıyorum. Phase 4'e geçelim.`).
- **Ürün sahibi kararları:**
  - CT güncelleme tarihleri (`lastUpdated`) ve sözlük yayın tarihleri yalnızca yayımlanmış sayfa verisinden okunur; tahmin edilmez.
  - DT-DEC01 klinik araştırmasının yayımlanmış sayfasında NCT numarası yoktur (10 dil sürümü de aynı); adapter NCT üretmez, `nctIds` boş kalır. Bu sayfalar NCT filtresiyle değil başlık/ilaç/konu aramasıyla bulunur.
  - Sözlük `categories/*` sayfaları (12 kategori × 10 dil = 120 URL) sözlük terimi değil kategori hub sayfasıdır ve `DefinedTerm` JSON-LD içermez; `dictionary_category_page` kuralıyla envanterden çıkarıldı (envanter 9.150 → **9.030 doc**). Gate 4 onayıyla kabul edildi.
- **Gate 4 sonucu:** **APPROVED** — entegrasyon doğruluğu ve kaynak izinleri onaylandı; commit/push ve deploy yetkisi verildi. Canlı smoke (`phase4-live-smoke.json`): health + 11/11 arama kontrolü PASS; canlı süreç RSS ~480 MB.

---

## 2. Scope completed

| İş | Durum | Özet |
|---|---|---|
| Yayımlanmış kaynak yapısının salt okunur doğrulanması | Tamam | Mevcut önbellekteki 4.970 uygulama sayfasının tamamı incelendi (cache eksik 0): CT `MedicalStudy` + `lastUpdated`/`createdAt`, Dictionary `DefinedTerm`, Tool `WebApplication` + yayımlanmış ilgili bağlantılar |
| 3 kaynak adapter'ı (veri sözleşmeleri) | Tamam | `src/indexer/sources/adapters/`: `clinical-trial.js`, `dictionary.js`, `exon-tool.js`, `common.js`, `index.js` (dispatcher). Saf fonksiyonlar; asla throw etmez, sorunları `issues` olarak raporlar |
| Kayıt zenginleştirme | Tamam | `scripts/index/enrich-apps.mjs` (`npm run enrich:apps`): mevcut kayıtları önbellekteki HTML'den zenginleştirir, atomik yazar; 4.850 kayıt değişti, 0 contract failure, 0 cache eksik |
| Envanter / kayıt kapsamı | Tamam | Sözlük kategori hub sayfaları `dictionary_category_page` ile hariç (120 URL; kayıtlar silindi); aktif envanter **9.030** (article 4.180 · CT 520 · dictionary 3.940 · tool 390); 903/903 translation group tam (10/10 dil) |
| Snapshot yenileme + vector reuse | Tamam | `phase4-full-v1`: 9.030 doc / 40.736 chunk; `--reuse-from phase3-full-v1` ile **40.736/40.736 vektör yeniden kullanıldı, 0 embedding**; toplam build 9,0 sn (lexical build 6,7 sn) |
| Hibrit sıralamaya tip-duyarlı öncelik | Tamam | Tanım sorgularında (`what is`, `nedir`, …) sözlük terimine +0,01; ekzon delesyon/duplikasyon sorgularında Exon Tool sayfasına +0,015; NCT/ilaç filtresi önceliği (+0,03) korunur; hiçbiri hard filter değildir (aday havuzu daraltılmaz) |
| API çıktısı | Tamam | `/api/search` sonuçlarında sanitize edilmiş `trial` (studyTitle, sponsor, status, statusUrl), `termName`, `relatedLinks` (yalnız doğrulanmış https dmdwarrior.com bağlantıları, en fazla 3) alanları; `app_contract`, skor, vektör, iç alanlar asla dönmez |
| Testler | Tamam | **128/128 PASS** (önceki 107 + 21 yeni); lint 0; `npm audit` 0 |
| Coverage | Tamam | `phase4-coverage.json`: **12/12 PASS** (8 temel + 4 uygulama kontrolü) |
| Smoke / retrieval | Tamam | `verify:apps` 40/40 PASS (`phase4-app-smoke.json`); `test:retrieval` 180 sorgu ve held-out 40 sorgu önceki kaliteyle aynı |

**Kapsam dışı:** Phase 5 UI/WordPress yerleşimi, Phase 6 güvenlik/yük sertleştirmesi, Phase 4 runtime'ının canlı sunucuya deploy edilmesi. Mevcut DMDWarrior sitelerinin JSON/URL/iş mantığı/SEO'suna dokunulmadı; yalnızca AI indeks kayıtları ve arama çıktısı zenginleştirildi.

---

## 3. Source data contracts (read-only)

### 3.1 Clinical Trials Hub

| Alan | Kaynak | Kural |
|---|---|---|
| `trial.studyTitle` | JSON-LD `MedicalStudy.name` | Yayımlanmış çalışma başlığı; yoksa `missing_study_title` |
| `trial.sponsor` | JSON-LD `MedicalStudy.sponsor.name` (veya string) | Yoksa `missing_sponsor` |
| `trial.status` / `statusUrl` | JSON-LD `MedicalStudy.status` (`https://schema.org/<Status>`) | Yalnızca yayımlanmış status kodu; AI yeni durum/uygunluk tahmini yapmaz |
| `nctIds` | JSON-LD `MedicalStudy.identifier` | Yalnızca `^NCT\d{8}$`; nesne/array desteklenir; başka identifier'lar (ör. EUCT) alınmaz; sayfa içi ilgili çalışma kartlarındaki NCT'ler alınmaz |
| `updatedAt` | Yayımlanmış framework payload'ı `lastUpdated` ISO tarihi | UI etiketi `"Last updated"` atlanır; tarih yoksa `null` |
| `publishedAt` | `createdAt` ISO değeri | Opsiyonel |
| `description` / `title` | Phase 2/3 sayfa kaydından | Değişmedi |

- Kapsam: 520 sayfa (52 trial × 10 dil), tamamı `contractOk`; 510 sayfada NCT var, 10 sayfa (DT-DEC01 × 10 dil) yayımlanmış NCT olmadan doğru şekilde boş.
- 520/520 sayfada `studyTitle`, `sponsor`, `status`, `updatedAt` (yayımlanmış tarih, ör. `2026-12-17`) ve `publishedAt` mevcut.
- Eski kayıtların güncelliği etiketi korunur: `updatedAt` yalnızca kaynak sayfadaki yayımlanmış tarihtir; AI tarafından güncellenmez.

### 3.2 Duchenne Dictionary

| Alan | Kaynak | Kural |
|---|---|---|
| `term.name` / `termName` | JSON-LD `DefinedTerm.name` | Terim adı; 3.940/3.940 dolu |
| `term.definition` | JSON-LD `DefinedTerm.description` | Yayımlanmış tanım (en fazla 600 karakter kırpma); 3.940/3.940 dolu |
| `locale` / `url` | Doğrulanmış envanter kaydı | Gerçek URL + 10 dil; uydurma URL yok |

- Sözlük `categories/*` sayfaları (120 URL) `DefinedTerm` içermediği için terim olarak indekslenmez (`dictionary_category_page`); kategori hub'larına bağlantılar ilgili terim sayfalarından zaten mevcuttur.
- Sözlükte yayımlanmış güncelleme tarihi alanı taranan sayfalarda bulunamadı (Phase 3 notu: sözlük tarihleri); sözlük kayıtları `updatedAt` üretmez.

### 3.3 Exon Deletion Tool

| Alan | Kaynak | Kural |
|---|---|---|
| `tool.name` / `tool.description` | JSON-LD `WebApplication.name` / `description` | Yayımlanmış araç metadata'sı; 390/390 dolu |
| `tool.applicationCategory` | JSON-LD `WebApplication.applicationCategory` | Ör. `HealthApplication` |
| `tool.relatedLinks` | Yalnızca sayfanın `<main>` içindeki `https://dmdwarrior.com/...` bağlantıları | Envanterde doğrulanmış URL'ler; aracın kendi sayfaları/ dil değiştirici hariç; en fazla 6; API'de en fazla 3 gösterilir |

- Kapsam: 390 sayfa (39 × 10 dil), tamamı `contractOk`; 380 sayfada doğrulanmış ilgili bağlantı var (10 sayfa dil kökü `root`), toplam **980/980** bağlantı envanterde doğrulandı.
- Mutasyon analizi AI'da yapılmaz; yalnızca aracın yayımlanmış sayfası ve ilgili bilgi bağlantıları sunulur.

---

## 4. Coverage (real inventory, 10 locales)

| Kaynak | Toplam | Contract OK | Contract FAIL | 10 dil | Ana içerik |
|---|---|---|---|---|---|
| Clinical Trials | 520 | 520 | 0 | 52 / dil | 510 NCT'li · 520 sponsor/status/tarih |
| Dictionary | 3.940 | 3.940 | 0 | 394 / dil | 3.940 terim + tanım |
| Tool | 390 | 390 | 0 | 39 / dil | 380 ilgili bağlantılı · 980/980 doğrulanmış bağlantı |
| Articles (mevcut) | 4.180 | — | — | 418 / dil | Değişmedi |

- Snapshot: `phase4-full-v1` — **9.030 doc / 40.736 chunk**; dosyalar: documents 10,71 MB, chunks 42,99 MB, vectors 62,57 MB, lexical.json 2,46 MB, lexical.bin 16,95 MB; lexical 2.667.711 posting / 175.616 terim.
- `index:verify`: **23/23 PASS** (`docs/phases/artifacts/phase4-index-verify.json`).
- Coverage: **12/12 PASS** (`docs/phases/artifacts/phase4-coverage.json`):
  - `all_inventory_records_processed`, `no_duplicate_published_urls`, `all_published_urls_valid_public`, `all_locales_supported`, `all_published_have_title_and_description`, `all_published_have_chunks`, `no_published_records_outside_inventory`, `no_url_or_group_mismatch`
  - `all_app_contracts_ok`, `all_app_types_available_in_all_locales`, `all_app_nct_ids_valid_format`, `all_tool_related_links_in_inventory`
- Envanter hariç tutulanlar: 80 WP page (ürün sahibi kararı), 70 archive, 390 hub, **120 dictionary category**.
- Enrichment artifact: `docs/phases/artifacts/phase4-enrichment.json` — 4.850 kayıt değişti (520 CT + 3.940 dict + 390 tool), 0 contract failure, 0 cache eksik.
- Incremental job (kategori kayıtları çıkarıldıktan sonra): 9.030/9.030 skip (`lastmod_unchanged`), 0 fetch/aksiyon.

---

## 5. Ranking, API and isolation

- **Tip-duyarlı sıralama (`src/search/intents.js`, `engine.js`):** yalnızca alaka kapısını ve exact-identifier guardrail'lerini geçen adaylar arasında küçük bonus:
  - Tanım sorguları (`what is`, `nedir`, `qu'est-ce`, `что такое`, `ما هو`, `क्या है`, `是什么`, …) → `dictionary` +0,01.
  - Ekzon delesyon/duplikasyon sorguları (`deletion`, `delesyon`, `缺失`, `حذف`, `делец`, …) → `tool` +0,015 (ekzon filtresi aktifken).
  - NCT/ilaç filtresi → `clinical_trial` +0,03 (Phase 3'ten korunuyor).
- **Sonuç çıktısı:** mevcut `id, type, locale, title, description, url, isLanguageFallback, updatedAt, nctIds` + Phase 4 opsiyonel `trial`, `termName`, `relatedLinks`. `sanitizeResult` allowlist uygular; `app_contract`, skor, vektör, `_debug`, tanımın tamamı, mutasyon analizi veya kullanıcı sorgusu asla döndürülmez.
- **Dil fallback:** 10 dilde de üç uygulamanın gerçek URL'leri mevcut olduğu için normalde fallback oluşmaz; bir dil sürümü yoksa motor açıkça `isLanguageFallback: true` ile yalnızca İngilizce adayları döner (sentetik test: tool yalnızca İngilizce iken `locale:"tr"` isteği İngilizce tool + `isLanguageFallback:true`).
- **İzolasyon:** adapter'lar pure ve hatasız; bozuk/eksik JSON-LD `issues` ile raporlanır, temel sayfa kaydı ve diğer içerik türleri çalışmaya devam eder. Arama motoru `app_contract` başarısız kayıtları veya app metadata'sı olmayan kayıtları yine de normal şekilde arayabilir (testli).
- **Mevcut sistemlere etki:** DMDWarrior sitelerinde/JSON/URL/SEO'sunda değişiklik yok; yalnızca AI indeksi ve API yanıtı genişledi.

---

## 6. Tests and measurements

- **Unit / integration / security / retrieval-fixture:** **128/128 PASS** (`npm test`), lint 0, `npm audit` 0.
  - Yeni `tests/unit/app-adapters.test.js` (10 test): gerçek public sample fixture'ları (`tests/fixtures/apps/*.html`), mock veri sözleşmeleri (NCT'siz DT-DEC01, identifier nesneleri, tarih etiketi atlama, eksik/bozuk JSON-LD, envanter dışı bağlantı reddi, bilinmeyen kaynak).
  - Yeni `tests/integration/app-integration.test.js` (6 test): NCT sonucu trial metadata'sı, tanım sorgusunda sözlük önceliği, ekzon sorgusunda tool önceliği + doğrulanmış ilgili bağlantılar (maks. 3), diğer türlere metadata sızması yok, açık İngilizce fallback, bozuk contract'lı kayıt aramada kalır.
  - Genişletilen testler: `page-processor.test.js` (contract + tarih + bozuk sayfa izolasyonu), `inventory.test.js` (kategori hub'ları), `api.test.js` (Phase 4 metadata allowlist + doğrulanmış bağlantı filtresi).
- **Retrieval (180 ana sorgu, açık-dünya exact skorlama):** hybrid **100/100** pozitif (her dilde %100) · **50/50** exact (yanlış 0) · **10/10** ilgisiz boş · **10/10** olmayan NCT boş · **10/10** tıbbi öneri uyarısı · invariant ihlali 0; p50 8,37 ms / p95 12,89 ms. Semantic 100/100 + 48/50 (yanlış 0); lexical-only 81/100 + 48/50 + 6/10 ilgisiz boş (bilinen sınırlama).
- **Held-out (40 sorgu):** hybrid **20/20** pozitif + **20/20** ilgisiz boş; semantic 20/20 + 20/20; lexical 19/20 + 19/20; ihlal 0.
- **App smoke (`npm run verify:apps`, gerçek snapshot + model, local HTTP API):** 3 uygulama × 10 dil = **40/40 PASS** (CT 20, Dictionary 10, Tool 10); p50 **10,9 ms** / p95 **48,6 ms**; tüm yanıtlar 200, `Cache-Control: no-store`, sorgu yansıtılmıyor, yalnızca public alanlar, app metadata doğru, URL'ler `https://dmdwarrior.com/`.
- **Artifact'lar:** `phase4-enrichment.json`, `phase4-full-v1-index-build.json`, `phase4-index-verify.json`, `phase4-coverage.json`, `phase4-eval-summary.json`, `phase4-holdout-eval-summary.json`, `phase4-app-smoke.json`.

---

## 7. Changed files (Phase 4, not committed)

**Yeni**
- `src/indexer/sources/adapters/common.js`
- `src/indexer/sources/adapters/clinical-trial.js`
- `src/indexer/sources/adapters/dictionary.js`
- `src/indexer/sources/adapters/exon-tool.js`
- `src/indexer/sources/adapters/index.js`
- `src/search/intents.js`
- `scripts/index/enrich-apps.mjs`
- `scripts/verify/app-smoke.mjs`
- `tests/fixtures/apps/clinical-trial-wve-n531.html`
- `tests/fixtures/apps/dictionary-exon-skipping.html`
- `tests/fixtures/apps/exon-tool-exon-44.html`
- `tests/unit/app-adapters.test.js`
- `tests/integration/app-integration.test.js`
- `docs/phases/PHASE-4-INTEGRATION-REPORT.md`
- `docs/phases/artifacts/phase4-*.json` (enrichment, index-build, index-verify, coverage, eval-summary, holdout-eval-summary, app-smoke, live-smoke)

**Güncellenen**
- `src/indexer/page-processor.js` — `applyAppExtraction` + `APP_SOURCE_TYPES`, `processPageToRecord` opsiyonel `inventoryUrlSet`
- `src/indexer/job.js` — envanter URL set'i sayfa işlemeye geçirir
- `src/indexer/build.js` — snapshot dokümanlarına `trial` / `term` / `tool` alanları
- `src/indexer/sources/inventory.js` — `dictionary_category_page` hariç tutma
- `src/search/engine.js` — tip-duyarlı bonuslar, `docByUrlKey`, `trial`/`termName`/`relatedLinks` çıktısı
- `src/server/app.js` — `sanitizeResult` Phase 4 allowlist
- `scripts/index/coverage.mjs` — `appCoverage`, 4 yeni uygulama kontrolü, varsayılan artifact `phase4-coverage.json`
- `package.json` — `enrich:apps`, `verify:apps`, `test:retrieval` artifact adı
- `tests/unit/page-processor.test.js`, `tests/unit/inventory.test.js`, `tests/integration/api.test.js`
- `README.md`, `AGENTS.md`, `PROJECT-STATUS.md`

**Git dışı yerel veriler:** `local-data/content/records/` (9.030 kayıt; sözlük kategorileri çıkarıldı, app metadata eklendi), `local-data/inventory/`, `local-data/app-enrichment.json`, `local-data/index/snapshots/phase4-full-v1/` (ve korunan `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1`), `local-data/index/ACTIVE.json` → `phase4-full-v1`, `local-data/benchmark/*phase4*`, `local-data/verify/app-smoke.json`.

---

## 8. Risks and limitations

- **Canlı ortam Phase 4 snapshot'ını kullanıyor** (`phase4-full-v1`, 9.030 doc); `phase3-full-v1` rollback için sunucuda duruyor (`ACTIVE.json` phase4'ü gösteriyor). Hostinger idle davranışı nedeniyle 5 dk istek gelmezse süreç kapanıp sonraki istekte yeniden başlıyor (ilk istek ~1,5 sn init); bu davranış Phase 6'da izlenecek.
- **Kapsam değişikliği:** dictionary kategori hub'larının çıkarılması doküman sayısını 9.150 → 9.030'a düşürdü; ürün sahibinin Gate 4'te onayı bekleniyor.
- **CT updatedAt tarih formatı:** kaynaktaki yayımlanmış tarih yalnızca gün hassasiyetinde (`YYYY-MM-DD`); saat/uydurma değer eklenmez.
- **DT-DEC01:** yayımlanmış kaynakta NCT yok; NCT ile aranamaz (uydurulmadı). Gelecekte kaynak sayfa NCT eklerse incremental job + `enrich:apps` sonrası otomatik alınır.
- **Sözlük güncelleme tarihi:** sözlük sayfalarında yayımlanmış güncelleme tarihi alanı taranan örneklerde yok; bu nedenle sözlük sonuçlarında `updatedAt` yok.
- **Lexical-only fallback** Phase 3'teki bilinen sınırlamayla aynı (81/100 pozitif, 6/10 ilgisiz boş); model erişilebilirken birincil yol hybrid (%100).
- **Tip bonusları** yalnızca sıralama tercihidir; hard guardrail'leri veya semantic kapıyı gevşetmez. Kalibrasyon değerleri (`definitionBoost 0.01`, `exonToolBoost 0.015`) 180 + 40 sorgu setiyle doğrulandı, ayrı bir geliştirme seti yok.
- **İlgili bağlantılar** envanterde doğrulanmış URL'lerle sınırlı; en fazla 6 kayıtta tutulur, API'de 3 gösterilir. Gelecekteki bağlantı değişiklikleri incremental job ile güncellenir.

---

## 9. Gate 4 outcome and deployment

**Gate 4: APPROVED (30 Aralık 2026).** Ürün sahibi entegrasyon doğruluğunu, kaynak izinlerini ve sözlük kategori hub'larının çıkarılmasını onayladı; commit/push ve deploy yetkisi verdi.

- **Commit / push:** `df7ff27` — `feat(phase4): integrate clinical trials, dictionary and exon tool data contracts` → `origin/main`.
- **Runtime paketi:** `npm run deploy:package` → `phase4-full-v1` (9.030 doc / 40.736 chunk) + model; snapshot dosyaları sunucuya yüklendi, 5 dosyanın SHA-256'sı doğrulandı, `ACTIVE.json` atomik olarak `snapshots/phase4-full-v1`'e çevrildi; `phase3-full-v1` rollback için korundu.
- **Hostinger deploy `01a2c6db-6bc8-7574-93d8-be572dda5d59`:** build OK, publish OK, restart OK; `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`.
- **Canlı smoke (`phase4-live-smoke.json`):** health + 11/11 arama kontrolü PASS — tr/zh/ar/en sorgularında `trial` metadata'sı, `termName`, tool `relatedLinks`, tıbbi öneri uyarısı, `no_results`, 400 validation; yanıt süreleri ~70–245 ms; süreç RSS ~480 MB.
- **Sonraki adım:** Phase 5 — User Interface & WordPress Integration; ürün sahibinin başlatma talimatı bekleniyor.
