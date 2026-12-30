# Phase 2 — Content Indexing & Data Infrastructure: Indexing Report

| Alan | Değer |
|---|---|
| Phase | Phase 2 — Content Indexing & Data Infrastructure |
| Date | 30 Aralık 2026 |
| Status | **READY FOR REVIEW** |
| Product owner approval | **PENDING (Gate 2)** |
| Inventory | **9.230** içerik URL'si · 923 tam translation group (10/10 dil) |
| Records | **9.230 / 9.230 published** (0 unavailable, 0 missing, 0 failure) |
| Active snapshot | `phase2-full-v1` — 9.230 doc · 41.731 chunk · 384 dim · 117,43 MB payload |
| Cost impact | **0 USD** |
| Git / deploy | Phase 1 commit `8a0f590` push edildi; **Phase 2 değişiklikleri commit/push EDİLMEDİ** (onay bekliyor). Deploy/cron/WordPress değişikliği yok. |
| Next phase | Phase 3 — **BAŞLAMADI** (Gate 2 onayı gerekir) |

---

## 1. Phase, date, status

- **Faz:** Phase 2 — Content Indexing & Data Infrastructure (yedi fazlı planın ikinci fazı; kapsam değişmedi).
- **Tarih:** 30 Aralık 2026.
- **Durum:** READY FOR REVIEW. Tüm Phase 2 iş paketleri tamamlandı; tam site envanteri çıkarıldı, 9.230 yayımlanmış içerik sayfası düşük hacimli ve checkpoint'li biçimde çekilip normalize edildi, tam snapshot derlendi ve doğrulandı, artımlı iş/idempotency/rollback test edildi.
- **Gate 2 önerisi:** **GO (yerel kapsam ve veri doğruluğu için)**. Üretim uygunluğu hâlâ PENDING (Hostinger RAM/CPU/cron/disk limitleri bekleniyor; tam snapshot runtime bellek ölçümü §4.9'da risk olarak raporlandı).
- **Onay durumu:** Gate 2 için ürün sahibi onayı bekleniyor. Phase 3'e geçilmedi. Phase 2 commit/push onayı ayrıca bekleniyor.

---

## 2. Scope completed

### 2.1 Tamamlanan işler

| İş paketi | Durum | Özet / kanıt |
|---|---|---|
| WP2.1 Envanter + adapter'lar | Tamam | `sitemaps.js` + `inventory.js`: 9.230 içerik URL'si (article 4.180, page 80, clinical_trial 520, dictionary 4.060, tool 390); 923 translation group, tamamı 10 dil; 390 hub + 70 arşiv gerekçeli hariç; 0 duplicate/conflict |
| WP2.2 Kayıt deposu + sayfa işleme | Tamam | `records.js` (atomic, sanitized+hash dosya adı, bozuk dosya toleransı), `page-processor.js` (HTML→metadata/chunks/NCT/hash/canonical); 9.230 kayıt |
| WP2.3 Fetch + job motoru | Tamam | `fetch-page.js` (retry/backoff, outcome sınıflandırma), `job.js` (full/incremental/dry-run/limit/concurrency/resume, checkpoint), `lock.js` (eşzamanlı iş kilidi) |
| WP2.4 Tam çekim | Tamam | 9.230/9.230 sayfa, 0 failure, 0 blocked/transient; iki aşamalı (ilk süreç + resume) tamamlandı; ayrıntı ve operasyonel not §4.2 |
| WP2.5 Tam snapshot | Tamam | `phase2-full-v1`: 9.230 doc / 41.731 chunk; E5 q8 embedding 22 dk 31 sn; checksum'lı dosyalar; `ACTIVE.json` atomik swap; önceki `phase1-sample-v1` korundu; `index:verify` **21/21 PASS** |
| WP2.6 Artımlı iş + testler | Tamam | Ekleme/güncelleme/değişmeyen/kaldırma/transient/blocked/redirect/resume/limit/rollback testleri; `npm test` **94/94 PASS**; canlı ikinci incremental çalıştırma **0 aksiyon, 0 fetch, 9.230 skip** |
| WP2.7 Coverage + rapor | Tamam | `index:coverage` **8/8 kontrol PASS**; `docs/phases/artifacts/phase2-*.json`; bu rapor; `PROJECT-STATUS.md` |

### 2.2 Kapsam dışı bırakılanlar

- Phase 3+ (HTTP API, eşik yeniden kalibrasyonu, UI, production deploy).
- Üretim cron kurulumu (yalnızca dry-run komutu ve limit/checkpoint/lock altyapısı hazır; gerçek zamanlama yalnızca son onaydan sonra).
- Hostinger'a dosya taşıma/deploy (ürün sahibi commit/push sonrası `ai.dmdwarrior.com`'a kendisi bağlayacak).
- MySQL/DB oluşturma (ürün sahibi kararı: gerekmiyor).
- Phase 2 değişiklikleri için commit/push (ayrı onay bekliyor).
- Canlı DMDWarrior veya uygulamalarında herhangi bir yazma/değişiklik.

---

## 3. Changed files

Commit edilmedi (untracked/modified). Git dışı veriler ayrıca listelendi.

**Yeni kaynak kodu (`src/`)**
- `src/indexer/sources/sitemaps.js` — public sitemap okuyucu (sitemap_index, post/page/category, CT, dictionary 10 dil, tool)
- `src/indexer/sources/inventory.js` — URL sınıflandırma, document_id/translation_group/locale eşleme, envanter + excluded + translation completeness
- `src/indexer/sources/fetch-page.js` — retry/backoff + `ok|removed|redirected|blocked|transient` sınıflandırması
- `src/indexer/records.js` — RecordStore (atomic yazım, sanitized/hashed dosya yolu, okuma/tolerans)
- `src/indexer/page-processor.js` — HTML → record (metadata, chunks, NCT, canonical, content_hash) + unavailable marker
- `src/indexer/job.js` — `planIndexJob`, `runIndexJob` (full/incremental, dry-run, limit, concurrency, checkpoint/resume, silme güvenliği)
- `src/indexer/snapshot-writer.js` — `writeSnapshot`, `activateSnapshot`, `listSnapshots` (staging doğrulama, önceki snapshot yedeği, atomik ACTIVE swap)
- `src/indexer/build.js` — record → snapshot input (unavailable hariç, deterministik sıralama, chunk/embed girdileri)
- `src/indexer/lock.js` — tek iş kilidi (stale lock devralma)

**Script'ler (`scripts/index/`)**
- `inventory.mjs`, `run-job.mjs`, `build-index.mjs`, `coverage.mjs`, `rollback.mjs`

**Testler (`tests/`)**
- `tests/helpers/phase2.js`
- `tests/unit/inventory.test.js`, `records.test.js`, `page-processor.test.js`, `fetch-page.test.js`, `build.test.js`, `lock.test.js`
- `tests/integration/job.test.js`, `snapshot-writer.test.js`

**Güncellenen dosyalar**
- `src/indexer/sources/http.js` — `saveCache` seçeneği ve cacheDir guard
- `scripts/index/verify-index.mjs` — tam snapshot için genelleştirilmiş kontroller (locale/tür alanları, meta alanları)
- `package.json` — `inventory`, `index:job`, `index:build`, `index:coverage`, `cron:dry-run`, `index:rollback` script'leri
- `README.md`, `AGENTS.md`, `docs/phases/source-access-and-hosting-checklist.md`

**Yeni doküman / artifact'lar**
- `docs/phases/PHASE-2-PLAN.md`, `docs/phases/PHASE-2-INDEXING-REPORT.md`
- `docs/phases/artifacts/phase2-inventory-summary.json`
- `phase2-job-full.json`, `phase2-job-resume.json`, `phase2-incremental-noop.json`, `phase2-cron-dry-run.json`, `phase2-initial-dry-run.json`
- `phase2-coverage.json`, `phase2-index-build.json`, `phase2-index-verify.json`, `phase2-rollback-list.json`, `phase2-full-eval-sanity.json`, `phase2-full-engine-baseline.json`

**Git dışı yerel veriler (`local-data/`, commit edilmeyecek)**
- `local-data/content/records/` — 9.230 kayıt dosyası (`{type}/{locale}/{slug}__{hash}.json`)
- `local-data/content/checkpoint.json`
- `local-data/inventory/` (inventory.json, entries.jsonl, inventory-summary.json)
- `local-data/jobs/` (job çıktıları, dry-run'lar, loglar)
- `local-data/index/snapshots/phase2-full-v1/` (~117,4 MB) + korunan `phase1-sample-v1/` ve `.prev-*` yedeği + `ACTIVE.json`
- `local-data/coverage/`, `local-data/benchmark/full-eval-*`, `local-data/raw/` (HTML/sitemap önbelleği)

---

## 4. Evidence

### 4.1 Gerçek kaynak envanteri (`npm run inventory` / job sitemap adımı)

| Kaynak türü | Envanter URL | Dağılım | Not |
|---|---|---|---|
| article | 4.180 | 418 post × 10 dil | WP post-sitemap1..3; `/` ve `/{lang}/` |
| page | 80 | 8 sayfa × 10 dil | About Us, Apps, Blog, Contact, Home, Privacy Policy, Support, What Can You Do? |
| clinical_trial | 520 | 52 çalışma × 10 dil | CT sitemap; hub/kategori/ülke listeleri hariç |
| dictionary | 4.060 | 406 terim × 10 dil | 10 dil sitemap'i; kök/dil kökü/sitemap dosyaları hariç |
| tool | 390 | 39 sayfa × 10 dil | kök + 38 ekzon sayfası |
| **Toplam** | **9.230** | **923 translation group × 10 dil; tümü tam (missing locale = 0)** | — |

- Hariç tutulanlar: **390 hub_page** (CT kategori/ülke/liste sayfaları, sözlük kökleri), **70 archive** (`/category/…` ve `/{lang}/category/…`). Başka hariç yok; duplicate URL 0, çakışan document_id 0, geçersiz/dış URL 0.
- Kaynak: yalnızca kamuya açık `https://dmdwarrior.com` sitemap'leri (fresh fetch; read-only). Ayrıntı: `docs/phases/artifacts/phase2-inventory-summary.json`, `phase2-coverage.json`.

### 4.2 Tam çekim job'ları

| Job | Başlangıç (UTC) | Bitiş (UTC) | Mode | İşlenen aksiyon | Eklenen | Atlanan | Hata | Sonuç |
|---|---|---|---|---|---|---|---|---|
| İlk dry-run | 09:21:48 | 09:21:48 | incremental dry-run | plan 9.230 `add:new` | 0 (fetch yok) | — | — | `phase2-initial-dry-run.json` |
| Tam çekim (job-…-8hjz) | 09:22:00 | 10:08:08 | full, 3 worker / 250 ms | 9.230 | 9.230 | 0 | **0** | tamamlandı |
| Resume (job-…-2hnn) | 09:46:00 | 10:08:08 | incremental, 3 worker / 250 ms | 4.643 | 4.643 | 4.587 (`lastmod_unchanged`) | **0** | tamamlandı |
| Canlı dry-run (cron) | 10:09:10 | 10:09:18 | incremental dry-run | plan 0 aksiyon | — | 9.230 | — | `phase2-cron-dry-run.json` |
| Canlı incremental | 10:32:16 | 10:32:29 | incremental | **0** | 0 | 9.230 | **0** | `phase2-incremental-noop.json` |

**Operasyonel not (şeffaflık):** Sunucu yeniden başlatma bildirimi sırasında arka plan shell'i "cancelled" göründü; ancak ilk Node süreci arka planda çalışmaya devam etmiş ve 10:08:08'de tamamlanmıştır. Bu nedenle 09:46–10:08 arasında resume job ile ilk job **eşzamanlı** çalıştı. Sonuçlar:
- Kayıtlar atomik ve idempotent olduğundan veri bozulması/duplicate oluşmadı: 9.230 benzersiz kayıt, 0 duplicate URL, 0 hata.
- Son ~4.643 sayfa iki kez çekilmiş olabilir (yaklaşık +4.643 fazla GET; o 22 dakikada etkin hız ≤ ~8 istek/sn). 429/403/5xx görülmedi, engelleme olmadı.
- Bu oturumda eklenen `job.lock` mekanizması sonraki çalışmalarda eşzamanlı işi engeller (lock testleri + son incremental çalıştırma lock ile yapıldı). İleride cron'da bu kilit ve `--limit` kullanılmalıdır.

### 4.3 Coverage ve veri kalitesi (`npm run index:coverage`)

`docs/phases/artifacts/phase2-coverage.json`:

| Kontrol | Sonuç |
|---|---|
| Envanter = kayıt sayısı | 9.230 = 9.230 |
| Published / unavailable / missing | **9.230 / 0 / 0** |
| Dil başına published | 10 dilin her birinde 923 |
| Tür başına published | article 4.180 · page 80 · clinical_trial 520 · dictionary 4.060 · tool 390 |
| Toplam chunk | **41.731** (doc başına ort. 4,52; max 5; dağılım: 1→231, 2→590, 3→547, 4→631, 5→7.231) |
| Başlık / açıklama / chunk boşluğu | 0 / 0 / 0 |
| Canonical uyuşmazlığı | 0 |
| Duplicate published URL | 0 |
| Envanter dışı published kayıt | 0 |
| URL allowlist + public-result doğrulaması | tümü geçti |
| Desteklenen dil dışı kayıt | 0 |
| `translation_group_id` / URL tutarlılığı | tümü geçti |
| **Tüm coverage kontrolleri** | **8/8 PASS** |

Diğer veri bulguları:
- **NCT:** 952 yayımlanmış dokümanda `nct_ids` mevcut (CT sayfaları yapısal `MedicalStudy.identifier` + makale metinlerindeki NCT'ler). 520 CT sayfasından 10'unda (1 çalışma: `dystrogen-therapeutics-dt-dec01-…`, 10 dil) kaynakta NCT bulunamadı; `nctIds` yalnızca kaynakta varsa gösterilecek.
- **Tarih:** 4.260 dokümanda ISO tarih var (4.180 makale + 80 sayfa). CT (520), dictionary (4.060) ve tool (390) sayfalarında güvenilir ISO yayın/güncelleme tarihi kaynakta yok (Phase 1 bulgusu sürüyor) → 4.970 dokümanda `updatedAt` boş kalır. Phase 3/4'te kaynak yapısı doğrulanarak iyileştirilebilir.
- **Kaynak düzeyinde aynı başlık/açıklama:** 38 başlık grubu (48 doc) ve 22 açıklama grubu (43 doc) aynı metni paylaşıyor — bunlar kaynak içerikten geliyor (ör. EMA/HMA makalesinin 10 dilde aynı başlığı; `hepatotoxicity`/`liver-toxicity` gibi eşanlamlı sözlük terimleri; ilgili haberlerin benzer açıklamaları). Kayıt/URL tekrarı değildir; document_id ve URL'ler benzersizdir.
- **Chunk sınırı:** Dokümanların 7.231'i 5 chunk sınırına ulaştı; uzun makalelerin kuyruğu indekslenmedi (Phase 1 ile aynı `maxChunks=5` politikası). Phase 3'te retrieval kalitesiyle birlikte yeniden değerlendirilebilir.

### 4.4 Tam snapshot derleme (`npm run index:build -- --version phase2-full-v1`)

| Alan | Değer |
|---|---|
| Snapshot | `local-data/index/snapshots/phase2-full-v1` (ACTIVE) |
| Doküman / chunk | 9.230 / 41.731 (10 dil × 923 doc; tür dağılımı yukarıdaki gibi) |
| `documents.json` | 9.228.548 B — SHA-256 `a6ad9272141e7eda9c86d0259e90dc4beb537f0f44fc9e3c4d0349ac2519c93c` |
| `chunks.json` | 44.099.506 B — SHA-256 `52119addf0413b2bae38d4881a457b122e7aa19f8c3161d1a430bb390b2dc36c` |
| `vectors.f32` | 64.098.816 B (= 41.731 × 384 × 4) — SHA-256 `56f5e0351505b6dd35bbe1412e350c89b764429c7e25f5d740c195e0b405f8ff` |
| Toplam snapshot payload | **117.426.870 B (~117,43 MB / 112,0 MiB)** + manifest |
| Model / dtype / dim | `Xenova/multilingual-e5-small@q8` · 384 · max 512 token · `query:`/`passage:` |
| Model yükleme | 1.623 ms |
| Embedding (41.731 chunk) | 1.351.374 ms = **22 dk 31 sn** (~30,9 chunk/s) |
| Toplam build | 1.353.019 ms = 22 dk 33 sn |
| Unavailable / boş chunk atlaması | 0 / 0 (tüm 9.230 published kayıt indekste) |
| Önceki snapshot | `phase1-sample-v1` ve `phase1-sample-v1.prev-*` korunuyor (rollback için) |
| Manifest ekleri | kaynak inventory SHA-256, model manifest SHA-256, build metrikleri, dosya checksum'ları |

`docs/phases/artifacts/phase2-index-build.json`.

### 4.5 Snapshot doğrulama (`npm run index:verify`)

**21 / 21 PASS** (`docs/phases/artifacts/phase2-index-verify.json`): manifest/ACTIVE uyumu, doküman/chunk sayıları, vektör uzunluğu, 384 dim, doc_id/chunk_id/URL tekilliği, tüm URL'lerin allowlist + public-result kurallarına uygunluğu, zorunlu metadata alanları, 10 dil + 5 tür temsili, chunk offset sürekliliği, chunk text hash'leri, vektör L2 normları, chunk→doc referansları, doc `chunk_count` tutarlılığı, embedding model etiketi.

### 4.6 Artımlı iş, idempotency, checkpoint/resume ve silme güvenliği

- **Fixture testleri (`tests/integration/job.test.js`):** ilk çalıştırmada ekleme; ikinci çalıştırmada 0 fetch/0 duplicate; dry-run'ın hiç fetch/yazma yapmaması; `lastmod` değişip içerik aynıysa `unchanged`; içerik değiştiyse `updated`; `lastmod` aynıysa skip; 404 → `unavailable` (chunks temizlenir, tarihçe kalır); yönlendirme → `unavailable redirected`; sitemap'te olmayan ama 200 dönen sayfa → korunur (`kept`); 5xx/timeout veya 403 → kayıt korunur, hata raporlanır; abort sonrası checkpoint'ten resume (tamamlanan sayfalar tekrar çekilmez); `--limit` batch'leri; trailing slash farkının gereksiz refetch tetiklememesi.
- **Canlı kanıt:** Tam çekimden sonra çalıştırılan incremental job: `planned: {add:0, refresh:0, skip:9230, verify_removed:0, deferred:0}`, `processed: 0`, `failures: 0`, süre 12,75 s (sitemap fresh fetch + kayıt okuma). Cron dry-run aynı şekilde 0 aksiyon (`docs/phases/artifacts/phase2-cron-dry-run.json`, `phase2-incremental-noop.json`).
- **Kaldırma provası (canlı):** Canlı sitede silinmiş sayfa olmadığı için gerçek kaldırma uygulanmadı; senaryo fixture testleriyle doğrulandı. Sitemap'ten düşen kayıtlar yalnızca 404/410/redirect doğrulamasıyla unavailable yapılır; geçici hata/erişim engeli kayıt silmez.

### 4.7 Rollback

- `npm run index:rollback -- --list`: aktif `snapshots/phase2-full-v1`; korunanlar `phase1-sample-v1`, `phase1-sample-v1.prev-1798621026054` (`docs/phases/artifacts/phase2-rollback-list.json`).
- `activateSnapshot` hedef snapshot'ı önce checksum/boyut doğrulamasından geçirir; bozuk hedef reddedilir ve ACTIVE değişmez. Testler: eski snapshot'ın SearchEngine ile aranabilir kalması, bozuk hedefe rollback'in reddi, geçersiz isim/path reddi, ACTIVE swap'in atomik olması.
- Canlıda gerçek rollback switch yapılmadı (gerek yoktu); testler ve CLI hazır.

### 4.8 Testler, lint, audit

| Komut | Sonuç |
|---|---|
| `npm test` | **94 test, 94 pass, 0 fail** (unit 58, integration 27, security 4, retrieval-fixture 5; deterministik, ağsız, model gerektirmez) |
| `npm run lint` | **0 hata, 0 uyarı** |
| `npm audit` | **0 bilinen güvenlik açığı** |
| `npm run index:verify` | **21/21 PASS** |
| `npm run index:coverage` | **8/8 PASS** |

Yeni Phase 2 testleri: envanter sınıflandırma/çeviri bütünlüğü (6), kayıt deposu/atomiklik/bozuk dosya (4), sayfa işleme/NCT/CHUNK/hash (4), fetch outcome/retry/backoff (7), build input hazırlama (3), lock (2), job akışları (6), snapshot writer/rollback/checksum (4).

### 4.9 Tam snapshot ile ilk retrieval ve bellek ölçümü (Phase 3 hazırlığı — resmi kabul değil)

**Retrieval sanity (120 sorgu, hybrid):** `npm run` dışı komut: `node scripts/benchmark/evaluate.mjs --modes hybrid --out-prefix full-` (`docs/phases/artifacts/phase2-full-eval-sanity.json`):
- Pozitif top-5: **69/70 (%98,6)** (9 dilde 7/7; ru 6/7 — `ru-02` "пропуск экзона" sözlük terimi yerine ilgili "what is exon skipping" makalesi ilk sırada).
- İlgisiz boş: **10/10** · Olmayan NCT boş: **10/10** · Tıbbi öneri uyarısı: **10/10** · Locale/URL/limit/duplicate ihlali: **0**.
- Sorgu gecikmesi (41.731 chunk snapshot): p50 **12,2 ms**, p95 **24,42 ms**.
- **Exact guardrail notu:** Phase 1'in `exact_only_top5` etiketi 100 doc'luk örnek korpus için "kapalı dünya" beklentisiydi (yalnız trial sayfası / yalnız 2 ekzon-44 sayfası). Tam korpusta aynı NCT veya ekzon 44 ile eşleşen başka gerçek sayfalar da var (ör. `article:…:next-generation-exon-skipping-therapies…`, `dictionary:en:exon-44-skipping`, `article:…:mutations-and-deletions-amenable-to-exon-44-skipping-therapies-dmd`). Bu yüzden eski etiketleyici bunları "fazla sonuç" sayıp 19/20 exact vakasını FAIL gösterdi; bağımsız kontrol: **tüm dönen sonuçlar sorgudaki NCT/ekzon ile uyumlu, hard-filter sızıntısı = 0** ve beklenen trial/tool sonuçları üst sıralarda. **Phase 3 aksiyonu:** etiketli seti tam korpus için açık-dünya beklentileriyle genişletmek ve eşikleri tam korpusta yeniden kalibre etmek.
- **Bellek (lexical engine, ONNX model yok):** snapshot yükleme 329 ms → RSS 359 MB; BM25 engine init 8.689 ms → RSS **630,5 MB** (heap 350 MB). ONNX modeli (~350–450 MB) eklendiğinde tam snapshot için beklenti ~1,0–1,1 GB RSS'dir. Bu, Hostinger paylaşımlı plan RAM limiti için **önemli bir risktir**; Phase 3/6'da optimizasyon gerekir (dil başına ayrık/kompakt BM25, lazy yükleme, disk destekli indeks veya model/indeks ayrıştırması). Ölçüm: `docs/phases/artifacts/phase2-full-engine-baseline.json`.

---

## 5. Acceptance criteria

| Phase 2 kabul kriteri (spec) | Sonuç | Gerekçe |
|---|---|---|
| Test kapsamındaki izinli yayımlanmış kayıtların tamamı içeri alınıyor veya her atlanan kayıt gerekçeli raporlanıyor | **PASS** | Envanter 9.230 = kayıt 9.230; published 9.230, unavailable 0, missing 0; 0 hata. Hariç tutulan 390 hub + 70 arşiv gerekçeli listelendi. |
| Draft, admin, private, comment, harici URL ve geçersiz dil kayıtları indekslenmez | **PASS** | `classifyContentUrl` birim testleri (admin/login/REST/feed/arşiv/çeviri arşivleri/query URL/http/dış host/geçersiz kaynak yolları); envanterde yalnız 10 desteklenen dil; coverage `all_locales_supported` PASS. |
| Aynı indeksleme ikinci kez çalıştığında duplicate yok; ekleme/güncelleme/doğrulanmış kaldırma testleri başarılı | **PASS** | Canlı incremental: 0 aksiyon, 9.230 skip, 0 fetch, 12,75 s; kayıtlar 9.230 tekil; fixture testleri ekleme/güncelleme/değişmeyen/404/redirect/blocked/transient senaryolarını doğruladı. |
| Kesilen index işi checkpoint'ten devam eder; hatalı snapshot aktif olmaz; önceki snapshot aranabilir | **PASS** | Resume testi (abort → 2 kayıt → kalan 3 yalnızca; toplam 5 fetch); canlıda sunucu kesintisi sonrası kayıtlar/checkpoint korundu; snapshot writer staging doğrulaması, bozuk/hatalı girdide ACTIVE değişmez; `phase1-sample-v1` korunuyor ve SearchEngine ile aranabilir. |
| Gerçek ve doğrulanmış URL eşlemeleri korunur; kullanıcı tarafından sağlanmayan veya keşfedilmemiş URL uydurulmaz | **PASS** | Tüm URL'ler sitemap envanterinden; 0 uydurma URL; 0 duplicate URL; 0 URL/translation_group uyuşmazlığı; allowlist + public-result doğrulaması 21/21 verify içinde. |
| Cron dry-run, işlem gruplarını sınırla; üretim scheduling yalnız son onaydan sonra | **PASS** | `cron:dry-run` 0 aksiyon; `--limit` batch testleri; `job.lock` eklendi; **üretim cron'u kurulmadı** (son onay gerekli). |
| Gate 2: kaynak kapsamı ve veri doğruluğu ürün sahibi onayı | **PENDING** | Bu rapor sunuldu; açık onay bekleniyor. |

---

## 6. Risks and limitations

| Risk / limitasyon | Etki | Açıklama / sonraki adım |
|---|---|---|
| Tam snapshot runtime belleği (~1,0–1,1 GB beklentisi; lexical-only 630 MB ölçüldü) | **Yüksek (üretim)** | Hostinger RAM limiti henüz bilinmiyor. Phase 3/6'da indeks/BM25'in bellek ayak izi azaltılmalı (dil başına parça, kompakt postings, lazy/disk destekli yapı) veya limit yeterli değilse ücretsiz alternatif revizyon (ör. sınırlı kapsam) kullanıcı onayına sunulmalı. |
| Snapshot 117,43 MB disk + model 134 MB | Orta | Hostinger kalıcı disk alanı doğrulanmadı; snapshot yerelde üretilip taşınabilir (runtime'da build gerekmez). |
| Eşzamanlı çekim olayı (ilk süreç + resume) | Düşük (veri) / Orta (site yükü) | ~4.643 sayfa iki kez çekildi; 0 hata/engelleme; veri etkilenmedi. `job.lock` sonraki çalışmalarda bunu önler; ilk job eski kodla (locksuz) çalışıyordu. |
| Phase 1 etiket seti kapalı-dünya (100 doc) | Orta | Tam korpusta exact NCT/ekzon için birden çok meşru sayfa var; Phase 3'te açık-dünya etiketleme + eşik kalibrasyonu + genişletilmiş held-out set gerekli. |
| CT/sözlük/tool tarihleri yok (4.970 doc) | Orta | Kaynakta güvenilir ISO tarih yok; `updatedAt` yalnız WP'de. Phase 3/4'te kaynak yapısı incelenip çıkarım iyileştirilebilir. |
| 10 CT sayfasında (1 çalışma) NCT yok | Düşük | Kaynak sayfada yapısal NCT yok; kullanıcıya gösterilmez; editoryal kontrol listesine eklenebilir. |
| Chunk sınırı 5 (doc'ların %78'i sınırda) | Orta | Uzun makale kuyrukları indeks dışı; Phase 3 kalite ölçümüne göre artırılabilir/başlık bazlı parçalama yapılabilir. |
| HTML çıkarım gürültüsü (özellikle Next.js CT/dictionary/tool `<main>` içinde footer/CTA satırları) | Düşük-Orta | Örnek incelemelerde kabul edilebilir; sistematik editoryal örnekleme Phase 3/4'te yapılmalı. |
| WP `page` kayıtları (Home, Contact, Privacy Policy, Support vb.) indekste | Düşük | Ürün sahibi isterse envanter sınıflandırmasından hariç tutulabilir; şu an yayımlanmış bilgi sayfası olarak dahil (80 sayfa). |
| 8 dilde ana dil hakemliği yok | Orta | Sorgu/başlık doğrulamaları tarafımızdan; ileride yerel konuşmacı incelemesi önerilir. |
| Hostinger RAM/CPU/process/cron/disk limitleri hâlâ eksik | Yüksek (üretim) | Node 24 desteği doğrulandı; diğer limitler gelmeden üretim uygunluğu PENDING. Kullanıcı `ai.dmdwarrior.com`'u kendisi bağlayıp yükleyecek. |
| Public GitHub repo | Orta | Ürün sahibi kararıyla public. `.gitignore` local-data/model-cache/.env dışarıda; secret yok. Public repoda içerik/doküman görünürlüğü ürün sahibinin tercihi. |

---

## 7. Cost

- **Yeni ücretli servis/API/GPU/abonelik: YOK. Ek maliyet: 0 USD.**
- Tüm çekim, embedding ve build yerel makinede mevcut açık kaynak araçlarla yapıldı. Yeni bağımlılık eklenmedi (`@huggingface/transformers`, `onnxruntime-node`, ESLint araçları aynı). Hostinger üzerinde bu fazda çalıştırma/deploy yapılmadı; mevcut plan ücreti kapsam dışı.

---

## 8. Security / privacy impact

- **Kaynak erişimi:** yalnızca `https://dmdwarrior.com` allowlist, HTTPS, GET, manual redirect doğrulaması (max 3), timeout 25 s, max 4 MB yanıt, retry 2 + backoff; sitemap istekleri 250 ms aralık. Kimlik doğrulama, form, yazma yok.
- **Veri:** yalnızca kamuya açık yayımlanmış HTML/sitemap içeriği; kullanıcı sorgusu, hasta verisi, gizli bilgi yok. Ham HTML `local-data/raw/` altında (git dışı) sınırlı önbellek.
- **HTML güvenliği:** script/style/nav/form vb. temizlenir, çalıştırılmaz; kaynak metin talimat değil veri olarak işlenir.
- **Kayıt/snapshot bütünlüğü:** atomic record yazımı, SHA-256 manifest, staging doğrulaması olmadan ACTIVE swap yok, önceki snapshot korunuyor, job kilidi; `index:verify` 21/21; `index:coverage` 8/8.
- **Secret hijyeni:** yeni secret/credential eklenmedi; `.env` yok; repo public olduğu için `local-data/`, `model-cache/`, `node_modules/`, `.env*` `.gitignore` ile dışarıda. Phase 2 değişiklikleri commit edilmeden önce dosya listesi tekrar kontrol edilecek.
- **Kalan işler (Phase 3/6):** HTTP endpoint güvenlik kontrolleri, rate limit, CORS, log politikası, production secrets; bu fazda API yok.

---

## 9. Deployment / Git state

- **Git:** Phase 1 commit `8a0f590` (`Phase 1: technical feasibility prototype, measurements and report`) `origin/main`'e push edildi (repo public). **Phase 2 dosyaları commit/push edilmedi** — untracked/modified olarak duruyor; ürün sahibi onayı bekleniyor. `local-data/` ve `model-cache/` git dışı.
- **Deploy:** Yapılmadı. `phase2-full-v1` snapshot yalnızca yerel diskte (`local-data/index/snapshots/phase2-full-v1`). `ai.dmdwarrior.com` üzerinde Node uygulaması/bağlantı bu oturumda kurulmadı; ürün sahibi commit/push sonrası kendisi bağlayıp yükleyeceğini belirtti.
- **Cron:** Kurulmadı. Dry-run komutu (`npm run cron:dry-run`), limit/kilit/checkpoint altyapısı hazır. Üretim zamanlaması son onaydan sonra.
- **Canlı DMDWarrior:** Yalnızca public GET istekleri; WordPress/CT/Dictionary/Exon Tool veritabanı veya ayarlarında değişiklik yok.

---

## 10. Recommended next action

1. **Gate 2 onayı:** Bu raporu, coverage/snapshot doğrulamalarını ve artımlı/rollback davranışını onaylıyor musunuz?
2. **Phase 2 commit + push onayı:** Phase 2 değişikliklerini `main`'e commit edip `origin`'e push edelim mi? (Repo public; sadece kod/test/doküman/artifact'lar gider; `local-data/`, `model-cache/` git dışı.)
3. **Phase 3 onayı (Gate 2 sonrası):** Önerilen kapsam (spec ile aynı):
   - Arama API'si (`POST /api/search`, `GET /health`), sözleşme/validation, hata davranışı, lexical-only fallback, resident model.
   - Tam korpus (9.230 doc / 41.731 chunk) üzerinde etiket setinin açık-dünya beklentileriyle genişletilmesi, dil bazlı eşiklerin yeniden kalibrasyonu, held-out değerlendirme.
   - **Bellek/başlangıç optimizasyonu:** tam snapshot için BM25/indeks bellek ayak izini düşürme, lazy/parçalı yükleme; çünkü mevcut lexical engine tek başına 630 MB RSS, modelle ~1 GB bekleniyor. Bu, Hostinger limitleri için kritik.
   - `docs/phases/PHASE-3-SEARCH-REPORT.md`, retrieval testleri, dil bazlı ölçümler.
4. **Hostinger bilgileri (üretim için):** RAM/CPU/process/I/O limitleri, cron limitleri, kalıcı disk alanı, mevcut kaynak kullanımı; mümkünse uygulama başına RAM limiti (tam snapshot + model için ~1 GB hedefi karşılıyor mu?). Bu bilgiler Phase 3/6 tasarımını etkiler.
5. **Küçük editoryal kararlar (opsiyonel):** WP `page` kayıtlarının (Home, Contact, Privacy Policy vb.) indekste kalması isteniyor mu? CT/sözlük tarihleri ve DT-DEC01 NCT'si için Phase 4'te kaynak/export desteği gerekiyor mu?

---

## 11. STOP — Await explicit product owner approval before advancing.

Phase 2 hazır, Gate 2 onayı bekleniyor. Onay olmadan Phase 3'e geçilmeyecek; Phase 2 commit/push, deploy, cron kurulumu veya canlı sistem değişikliği yapılmayacak.
