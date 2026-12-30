# Phase 1 — Technical Feasibility & Performance Tests: Feasibility Report

| Alan | Değer |
|---|---|
| Phase | Phase 1 — Technical Feasibility & Performance Tests |
| Date | 30 Aralık 2026 |
| Status | **READY FOR REVIEW** |
| Product owner approval | **PENDING (Gate 1)** |
| Model / index | `Xenova/multilingual-e5-small` ONNX q8 @ rev `761b726d…` · snapshot `phase1-sample-v1` |
| Cost impact | **0 USD** (ücretli API/servis/GPU/abonelik kullanılmadı) |
| Git / deploy | Git init yapıldı, remote `origin` tanımlı; **commit / push / deploy YOK** |
| Next phase | Phase 2 — **BAŞLAMADI** (Gate 1 onayı gerekir) |

---

## 1. Phase, date, status

- **Faz:** Phase 1 — Technical Feasibility & Performance Tests (yedi fazlı planın ilk fazı; kapsam değişmedi).
- **Tarih:** 30 Aralık 2026.
- **Durum:** READY FOR REVIEW. Tüm yerel iş paketleri (WP1–WP8, WP10) tamamlandı; WP9 (Hostinger kapasite doğrulaması) ürün sahibinden hPanel bilgisi beklediği için PENDING.
- **Go/No-Go önerisi:** **Yerel teknik uygulanabilirlik: GO.** Üretim uygunluğu: **PENDING** (Hostinger Node.js kapasitesi/limitleri doğrulanmadı; yalnızca yerel başarı raporlanıyor).
- **Onay durumu:** Gate 1 için ürün sahibi onayı bekleniyor. Sonraki faza geçilmedi.

---

## 2. Scope completed

### 2.1 Tamamlanan işler

| İş paketi | Durum | Özet / kanıt |
|---|---|---|
| WP1 Çalışma alanı + bağımlılık | Tamam | `C:\Users\ekinc\AI`; ESM JS; Node v24.18.0; `@huggingface/transformers@4.4.0` (Apache-2.0) + `onnxruntime-node@1.31.1` Node 24 / win32-x64 üzerinde çalıştı; eslint 10 (dev) |
| WP2 Model edinme + doğrulama | Tamam | `Xenova/multilingual-e5-small` q8 ONNX, rev `761b726dd34fb83930e26aab4e9ac3899aa1fa78`; checksum'lar `docs/phases/artifacts/phase1-model-manifest.json`; offline yükleme (`allowRemoteModels=false`); 384 boyut, L2 norm = 1, `query:`/`passage:` önekleri; yükleme ~1,0–1,9 s; RSS ~367 MB (verify) / 411 MB (cold worker) |
| WP3 Kaynak erişimi + dil eşlemesi | Tamam (kamuya açık kısım) | robots.txt + sitemap index + 21 sitemap/REST isteği ile envanter: 9.620 benzersiz URL; WP REST 418 post + 8 sayfa; TranslatePress dil URL'leri doğrulandı (`/tr/`, `/zh/`, `/ar/` …); ayrıntılı: §4.2 ve `docs/phases/source-access-and-hosting-checklist.md` |
| WP4 Örnek korpus (100 doc) | Tamam | 10 dil × 10 doc = 100 yayımlanmış sayfa (40 sözlük, 30 klinik araştırma, 20 makale, 10 araç sayfası); 468 chunk; URL'ler yalnızca sitemap envanterinden; 100/100 başarılı, canonical uyuşmazlığı 0; `local-data/sample-corpus.jsonl` (git dışı) |
| WP5 Etiketli sorgu seti | Tamam | `tests/retrieval/queries.jsonl`: 120 sorgu (10 dil × 12 kategori); `tests/retrieval/holdout-queries.jsonl`: 20 held-out sorgu (10 dil × 2) |
| WP6 Arama prototipi | Tamam | BM25 + E5 cosine + RRF + NCT/ekzon/ilaç-alias hard guardrail + dil tercihi/etiketli İngilizce fallback + relevance gate + lexical-only fallback; `src/search/*`, `src/model/*`, `src/indexer/*` |
| WP7 Benchmark | Tamam | Cold/warm, p50/p95/p99, RSS, CPU, boyutlar, 1/5/10 eşzamanlılık, timeout/hata/kuyruk, model arızası fallback'i, lexical-only; `docs/phases/artifacts/phase1-benchmark.json` |
| WP8 Kalite değerlendirmesi | Tamam | Hybrid 70/70 pozitif, 20/20 exact guardrail (0 yanlış), 10/10 ilgisiz boş, 10/10 olmayan NCT boş, 10/10 tıbbi öneri uyarısı; held-out 10/10 + 10/10; ayrıntı §4.6 |
| WP9 Hostinger uygunluğu | **PENDING** | `ai.dmdwarrior.com` yayında (HTTP 200, LiteSpeed, `noindex` "Çok yakında" sayfası); Node.js runtime/RAM/CPU/cron/disk limitleri kamuya açık değil; hPanel bilgileri ürün sahibinden beklenecek (§10.2). Üretim uygunluğu bu nedenle PENDING. |
| WP10 Rapor + checkpoint | Tamam | Bu rapor, `PROJECT-STATUS.md`, README, AGENTS.md, artifacts |

### 2.2 Kapsam dışı bırakılanlar (bilinçli olarak yapılmadı)

- Phase 2+ işleri: tam site indeksleme, HTTP API sunucusu (Phase 3), UI/widget (Phase 5), staging/production deploy (Phase 7).
- MySQL/DB oluşturma veya değiştirme (Phase 1 için gerekmedi; local JSONL + binary snapshot yeterli).
- Cron kurulumu, canlı WordPress/TranslatePress/Rank Math ayarı değişikliği, DNS değişikliği.
- Canlı siteye yük testi; yalnızca tekil, düşük hızlı, salt okunur GET istekleri yapıldı.
- Git commit/push, GitHub repo görünürlük değişikliği, deploy.
- Ücretli hiçbir servis/API/GPU/paket.

---

## 3. Changed files

Tümü yeni oluşturulan dosyalar; commit edilmedi (53 dosya; `local-data/`, `model-cache/`, `node_modules/` git dışı).

**Kök / dokümantasyon**
- `PROJECT-SPECIFICATION.md` (spesifikasyon kopyası), `PROJECT-STATUS.md`
- `README.md`, `AGENTS.md`, `.gitignore`, `.env.example`, `package.json`, `package-lock.json`, `eslint.config.js`
- `docs/phases/PHASE-1-PLAN.md`, `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`, `docs/phases/source-access-and-hosting-checklist.md`
- `docs/phases/artifacts/phase1-benchmark.json`, `phase1-eval-summary.json`, `phase1-holdout-eval-summary.json`, `phase1-index-verify.json`, `phase1-model-manifest.json`, `phase1-model-verify.json`, `phase1-source-inventory.json`

**Kaynak kodu (`src/`)**
- `src/model/embedder.js`
- `src/search/text.js`, `stopwords.js`, `identifiers.js`, `guardrails.js`, `bm25.js`, `engine.js`
- `src/indexer/sources/http.js`, `src/indexer/normalize/html.js`, `src/indexer/normalize/chunk.js`, `src/indexer/snapshot.js`
- `src/security/url.js`

**Script'ler (`scripts/`)**
- `scripts/model/download-model.mjs`
- `scripts/fetch/discover-sources.mjs`, `fetch-sample-corpus.mjs`, `probe-page.mjs`
- `scripts/index/build-sample-index.mjs`, `verify-index.mjs`
- `scripts/verify/verify-model.mjs`, `smoke-search.mjs`
- `scripts/benchmark/evaluate.mjs`, `run-benchmark.mjs`, `bench-worker.mjs`

**Testler (`tests/`)**
- `tests/unit/text.test.js`, `html.test.js`, `identifiers.test.js`, `guardrails.test.js`, `bm25.test.js`
- `tests/integration/engine.test.js`, `snapshot.test.js`
- `tests/security/url.test.js`
- `tests/retrieval/queries.test.js`, `queries.jsonl` (120), `holdout-queries.jsonl` (20)

**Git dışı yerel veriler (commit edilmeyecek)**
- `model-cache/` (~134 MB model + manifest), `local-data/` (raw HTTP önbelleği, keşif envanteri, 100 doc korpus, index snapshot'ları, benchmark/eval çıktıları, verify çıktıları)

---

## 4. Evidence

### 4.1 Ortam

| Bileşen | Değer |
|---|---|
| Çalışma dizini | `C:\Users\ekinc\AI` |
| OS | Windows 11 Pro 10.0.26300, x64 |
| CPU | 11th Gen Intel Core i7-11800H (8 çekirdek / 16 mantıksal işlemci) |
| RAM | 15,75 GB toplam; benchmark başlangıcında ~4,5 GB boş |
| Node / npm / Git | v24.18.0 / 12.0.1 / 2.56.1 |
| Model runtime | `@huggingface/transformers` 4.4.0, `onnxruntime-node` 1.31.1, ONNX q8 |
| Test / lint | `node:test` (yerleşik), ESLint 10 + `@eslint/js` + `globals` |

**Ortam notu:** Bu geliştirme makinesinde `huggingface.co` bağlantısı Windows güvenilir kök sertifikalarıyla doğrulanıyor; Node model indirmesi sırasında `NODE_USE_SYSTEM_CA=1` gerekti (`SELF_SIGNED_CERT_IN_CHAIN` aksi halde). Runtime inference ağ kullanmıyor; `npm ci` sonrası model zaten `model-cache/` içinde. `onnxruntime-node` postinstall script'i npm 12 tarafından engellendi; native win32-x64 ikilileri pakette hazır geldiği için model çalıştı (doğrulandı). Node 24 + ONNX uyumu **PASS**.

### 4.2 Kaynak erişimi ve envanter

Ayrıntılı tablo: `docs/phases/source-access-and-hosting-checklist.md`; makine okunur özet: `docs/phases/artifacts/phase1-source-inventory.json`.

| Kaynak | Lokant / desen | Benzersiz URL | Doğrulama |
|---|---|---|---|
| WordPress post + sayfa (10 dil) | `/…` (en), `/{lang}/…` (`tr, zh, hi, es, fr, de, pt, ru, ar`) | 4.260 (418 post + 8 sayfa × 10 dil) | Sitemap + REST (`X-WP-Total: 418`); `hreflang` 10 dil + x-default; canonical sayfa URL'siyle eşleşiyor; çeviri başlıkları gerçek (ör. `/tr/…` Türkçe) |
| Clinical Trials Hub | `/clinical-trials/{slug}` (en), `/clinical-trials/{lang}/{slug}` | 520 (52 çalışma × 10 dil) | Sitemap; JSON-LD `MedicalStudy` (NCT, sponsor, status); NCT örnekleri: NCT04906460 (WVE-N531), NCT07587242 (AOC 1044), NCT05881408 (ELEVIDYS ENVISION) |
| Duchenne Dictionary | `/duchenne-dictionary/{term}` (en), `/duchenne-dictionary/{lang}/{term}` | 4.060 (406 terim × 10 dil) | 10 dil sitemap'i (`…/duchenne-dictionary/sitemaps/{lang}`), her dilde 407 loc (kök dahil → 406 terim); JSON-LD `DefinedTerm` |
| Exon Deletion Tool | `/duchenne-exon-deletion-tool/…` (en), `/duchenne-exon-deletion-tool/{lang}/…` | 390 (39 sayfa × 10 dil) | Sitemap; JSON-LD `WebApplication`; sayfa başlıkları ekzon silinmesine özel (ör. `exon-44-deletion`) |
| Hub / arşiv sayfaları | CT kategori/ülke sayfaları, sözlük kökü vb. | 390 | İçerik indeksine dahil edilmemeli; envanterde `hub_page` olarak sınıflandı |
| **Toplam benzersiz sitemap URL** | | **9.620** | İçerik sayfası: **9.230** |

Diğer bulgular:
- WordPress REST `/wp-json/` çalışıyor; **yalnızca İngilizce** yayımlanmış post/sayfa döndürüyor; TranslatePress için REST namespace yok (`translatepress` içeren namespace bulunmadı). Çeviriler yayımlanmış HTML ve sitemap URL'lerinden geliyor.
- `robots.txt`: `/wp-admin/` disallow; AI eğitim botları bloklu; sitemap'ler açık. Korumayı aşma girişimi yapılmadı.
- HTML `<html lang="en">` çeviri sayfalarında da "en" kalıyor (TranslatePress davranışı); dil, URL önekinden ve `hreflang`/`og:locale`'den doğrulanmalı.
- Klinik araştırma ve sözlük sayfalarında ISO yayın/güncelleme tarihi alanı çıkarılamadı (`article:published_time`/`^`Article` JSON-LD` yok); yalnızca 20 WordPress makalesinde `published_at`/`modified_at` mevcut. Sözlük metninde "Updated <tarih>" ifadesi var ancak güvenilir makine-okur tarih değil; Phase 2'de doğrulanacak.
- Tüm örnek sayfalarda `canonical` kendi URL'siyle eşleşti (100/100); sitemap URL'leri doğrulandı; sitemap dışı URL uydurulmadı.

### 4.3 Model doğrulaması

- **Model:** `Xenova/multilingual-e5-small` (ONNX dönüşümü), üst model `intfloat/multilingual-e5-small`, lisans **MIT** (HF model kartı). Xenova repo kartında lisans alanı boş; `onnx-community/multilingual-e5-small-ONNX` erişimi 401 döndü.
- **Revizyon:** `761b726dd34fb83930e26aab4e9ac3899aa1fa78`; **dtype:** `q8` (`onnx/model_quantized.onnx`, 118.308.185 B, SHA-256 `f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193`); tüm dosya checksum'ları `docs/phases/artifacts/phase1-model-manifest.json`.
- **Boyut:** model önbelleği toplam **140.463.462 B (133,96 MiB)** (tokenizer + config + ONNX dahil).
- **Doğrulama (`npm run verify:model`, `docs/phases/artifacts/phase1-model-verify.json`):** çıktı boyutu 384 ✓; L2 norm = 1,000000 ✓; `query:`/`passage:` önekleriyle çapraz dilli benzerlik: TR soru ↔ EN ekzon pasajı 0,7807; TR soru ↔ EN ekzon-44 pasajı 0,8354; EN sorgu ↔ EN ekzon pasajı 0,9217; ilgisiz (hava durumu ↔ kek tarifi) 0,7261. Model yükleme 991 ms; warm tek sorgu p50 4 ms / p95 4 ms; RSS 367 MB.
- **Sonuç:** E5 skorları sıkışık aralıkta (ilgisiz ~0,72–0,78, ilgili ~0,86–0,96) → eşik kalibrasyonu gerekli ve yapıldı (§4.7).

### 4.4 Örnek korpus ve indeks

- **Korpus:** 100 yayımlanmış sayfa; **10 dil × 10 doc** (dengeli): her dilde 4 sözlük terimi (`exon-skipping`, `reading-frame`, `dystrophin`, `nonsense-mutation`), 3 klinik araştırma (WVE-N531 FORWARD-53, AOC 1044 SAFARI44, ELEVIDYS ENVISION), 2 makale (Viltolarsen RACER53-X sonuçları, "What is Exon Skipping Therapy"), 1 araç sayfası (`exon-44-deletion`). 468 chunk (doc başına en fazla 5; 90 doc 5 chunk).
- **Korpus çekimi:** 100/100 başarılı; 96 canlı sayfa + 4 önbellekten; hız sınırı 400 ms/istek; 0 hata; başlık/açıklama boş 0; URL'lerin tamamı sitemap envanterinden; kanonik uyuşmazlığı 0; NCT'li 40 doc (`nct_ids` yalnızca kaynakta varsa).
- **İndeks:** `local-data/index/snapshots/phase1-sample-v1/` — `documents.json` 92.325 B, `chunks.json` 489.445 B, `vectors.f32` 718.848 B (468×384×4), toplam snapshot **1.302.145 B**; manifest SHA-256'ları ve model sürümüyle uyum kayıtlı; build: model load 839–1053 ms, 468 chunk embedding ~12–14,4 s (~32–39 chunk/s), toplam ~13–15,5 s.
- **Snapshot doğrulama (`npm run index:verify`):** **19/19 PASS** (`docs/phases/artifacts/phase1-index-verify.json`): checksum'lar, URL allowlist + public-result kontrolü, 10×10 denge, chunk offset sürekliliği, metin hash'leri, vektör normları, duplike yok.

### 4.5 Etiketli sorgu seti

- `tests/retrieval/queries.jsonl`: **120 sorgu** (10 dil × 12): 5 doğal olumlu (ekzon 53 çalışması, ekzon atlama tanımı, Viltolarsen sonuçları, nonsense mutasyon, ELEVIDYS çalışması), kesin NCT (bulunan), kesin ekzon 44, yazım hatası (Viltolarzen), alakasız (hava durumu), çapraz dilli/fallback probe, kapsam dışı tıbbi öneri, bulunmayan NCT (`NCT99999999`).
- `tests/retrieval/holdout-queries.jsonl`: **20 held-out sorgu** (10 dil × 2: "reading frame" doğal sorusu + futbol alakasız) — eşik kalibrasyonunda kullanılmadı.
- 8 dil için ana dil hakemliği sağlanamadı (ürün sahibi: ileride); sorgular tarafımızdan hazırlandı, kaynak başlıklarındaki terimlerle hizalandı. Bu bir limitasyondur (§6).

### 4.6 Retrieval değerlendirmesi (120 sorgu, `npm run test:retrieval`)

Özet: `docs/phases/artifacts/phase1-eval-summary.json` (ayrıntılı kayıtlar `local-data/benchmark/eval-*.json`).

| Mod | Pozitif top-5 (70 sorgu) | Dil bazında pozitif | Exact guardrail (20) | Yanlış exact | İlgisiz boş (10) | Olmayan NCT boş (10) | Tıbbi öneri uyarısı (10) | İhlal (locale/URL/limit/dup) | p50 / p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|
| **Hybrid** | **70/70 (%100)** | 10 dilde 7/7 | **20/20** | **0** | **10/10** | **10/10** | **10/10** | **0** | 4,19 / 7,88 |
| Semantic | 70/70 (%100) | 10 dilde 7/7 | 20/20 | 0 | 10/10 | 10/10 | 10/10 | 0 | 7,93 / 11,54 |
| Lexical (model yok) | 69/70 (%98,6) | ru 6/7 (%85,7), diğerleri 7/7 | 20/20 | 0 | 7/10 | 10/10 | 10/10 | 0 | 0,12 / 0,50 |

- **Hybrid kategori sonuçları:** tüm 12 kategori 10/10 (doğal sorular, kesin NCT, ekzon 44, yazım hatası, çapraz dilli, tıbbi öneri, olmayan NCT, alakasız).
- **Lexical-only açıkları:** ru-02 ("пропуск экзона" ↔ sözlükte "пропуск экзонов" morfolojik uyumsuzluğu) 1 pozitif kaçırma; zh/fr/ar alakasız sorgularında sözcük çakışması yüzünden 3 yanlış pozitif. Model yokken kalite düşüyor; `mode: "lexical"` + `modelFallback: true` dürüstçe raporlanıyor. **Semantic/hybrid birincil yol olmalı.**
- **Held-out (`npm run test:retrieval:holdout`):** Hybrid **10/10 pozitif**, **10/10 ilgisiz boş**, 0 ihlal (sorgu p50 9,93 / p95 21,08 ms; tek geçiş, soğuk önbellek etkisi). `docs/phases/artifacts/phase1-holdout-eval-summary.json`.
- **İlgisiz sorgularda uydurma sayfa:** yapısal olarak 0 (sonuçlar yalnızca indeksteki gerçek sayfalardan gelir; URL/ID'ler snapshot'ta doğrulanır).
- **Dil fallback:** Canlı örnek korpus 10 dilde tam çeviri içerdiği için gerçek İngilizce fallback tetiklenmedi; `isLanguageFallback=true` ve `locale='en'` davranışı entegrasyon testiyle (yalnız İngilizce doküman fixture'ı) doğrulandı. `tests/retrieval` içindeki çapraz dilli probe'lar her sonucun ya seçilen dilde ya da açıkça etiketli fallback olduğunu doğruladı (0 ihlal).

### 4.7 Eşik kalibrasyonu (ölçümle belirlendi)

E5 skorları dil başına farklı sıkışma gösterdiği için tek eşik yerine dil bazlı `semanticMin` kullanıldı. Değerler, 120 sorguluk sette gözlenen **en yüksek alakasız** ve **en düşük olumlu** top-skoru arasına (orta noktaya yuvarlanmış) yerleştirildi:

| Dil | en | tr | zh | hi | es | fr | de | pt | ru | ar |
|---|---|---|---|---|---|---|---|---|---|---|
| En yüksek ilgisiz top-sim | 0,758 | 0,784 | 0,832 | 0,759 | 0,770 | 0,793 | 0,758 | 0,805 | 0,744 | 0,762 |
| En düşük olumlu top-sim | 0,897 | 0,898 | 0,903 | 0,862 | 0,914 | 0,894 | 0,906 | 0,866 | 0,896 | 0,890 |
| **Kalibre `semanticMin`** | **0,83** | **0,84** | **0,87** | **0,81** | **0,84** | **0,84** | **0,83** | **0,84** | **0,82** | **0,83** |

Diğer hibrit ayarlar: `rrfK=60`, `wLexical=1.0`, `wSemantic=1.0`, `lexicalMin=1.0`, `lexicalMinTerms=2`, `lexicalStrongMin=12.0`, `relativeGap=0.55`, `maxResults=5`.

**Şeffaflık notu:** Eşikler aynı 120 sorguluk setten kalibre edilmiştir (in-sample); bu nedenle aşırı-uyum riski vardır. 20 held-out sorgu (10/10 pozitif, 10/10 ilgisiz) ve 58 birim/entegrasyon testi ek güvence sağlar; ancak **Phase 3'te daha büyük, bağımsız held-out set ile yeniden doğrulanmalıdır.** Eşikler gizlice değiştirilmemeli; değişiklikler ölçümle raporlanmalıdır.

### 4.8 Benchmark (yerel makine, `npm run benchmark`)

Ayrıntı: `docs/phases/artifacts/phase1-benchmark.json`. Ortam: Windows 11 Pro x64, i7-11800H (16 mantıksal CPU), 15,75 GB RAM (~4,5 GB boş), Node v24.18.0 (V8 13.6.233.17). Ölçümler geliştirme makinesinde, arka planda diğer uygulamalar açıkken alındı; üretim garantisi değildir.

**Cold start (3 taze Node süreci, medyan):**

| Metrik | Değer |
|---|---|
| Model yükleme | 1.116,2 ms |
| Snapshot yükleme (checksum + parse) | 6,5 ms |
| BM25/engine init | 93,9 ms |
| İlk sorguya hazır | **1.216,9 ms** |
| İlk sorgu gecikmesi | 26,59 ms |
| RSS / peak RSS (maxRSS) | 410,2 MB / **450,5 MB** |
| Lexical-only cold (model yok) | hazır 170,2 ms; ilk sorgu 11,63 ms; RSS 86,8 MB / peak 87,0 MB |

**Warm hybrid (360 sorgu = 120 × 3, sıralı):**

| Metrik | Değer |
|---|---|
| p50 / p95 / p99 / mean / max | **4,07 / 6,48 / 8,15 / 4,09 / 13,55 ms** |
| Throughput | 244,5 sorgu/s |
| CPU (360 sorgu) | user 11.953 ms + system 47 ms (~33 ms CPU/sorgu) |
| RSS önce → sonra / peak | 385,3 → 448,1 MB / 448,1 MB |
| Warm semantic (120 sorgu) | p50 4,61 / p95 6,30 ms; 226,9 qps |

**Eşzamanlılık (hybrid, her seviyede 240 sorgu, 5.000 ms timeout):**

| Eşzamanlılık | p50 | p95 | p99 | Wall | Throughput | Hata / Timeout | Peak RSS |
|---|---|---|---|---|---|---|---|
| 1 | 4,43 ms | 6,65 ms | 7,49 ms | 1.044 ms | 229,8 qps | 0 / 0 | 467,9 MB |
| 5 | 22,92 ms | 28,65 ms | 30,21 ms | 1.045 ms | 229,7 qps | 0 / 0 | 469,9 MB |
| 10 | 47,49 ms | 83,99 ms | 91,84 ms | 1.154 ms | 208,0 qps | 0 / 0 | 477,4 MB |

- **Kuyruk davranışı:** Tek Node sürecinde ONNX inference CPU'da serileşiyor; eşzamanlılık throughput'u artırmıyor, gecikmeyi kuyrukta bekleyerek doğrusala yakın büyütüyor. Timeout (5 s) hiç tetiklenmedi. Üretim concurrency limiti bu ölçümle seçilmedi; Phase 6'da gerçek trafik profiliyle belirlenmeli.
- **Model arızası fallback'i** (embedder exception fırlatan stub, 120 sorgu): 110 yanıt `mode:"lexical"` + `modelFallback:true`; 10 yanıt aday bulunamadığı için model çağrılmadan `no_results` (`mode:"hybrid"`). p50 0,09 ms / p95 0,30 ms; hata 0.
- **Lexical-only warm** (model hiç yüklenmemiş engine, 360 sorgu): tümü `mode:"lexical"`; p50 0,07 / p95 0,19 / p99 0,31 ms; eşzamanlılık 5 → 10.423 qps, 10 → 21.886 qps; timeout 0. (Aynı süreçte ölçülen RSS, önceki model yüklemesi nedeniyle temsili değil; cold lexical-only RSS 87 MB.)
- **Boyutlar:** model önbelleği 133,96 MiB; snapshot 1.302.145 B (vektör 718.848 B). **10.000 chunk projeksiyonu (ölçüm değil):** yalnızca Float32 vektör 15.360.000 B = 15,36 MB (14,65 MiB); chunk metadata ~10,46 MB + doküman metadata ~1,97 MB tahminiyle snapshot ~27,8 MB (BM25, model ve runtime hariç). Tüm siteye doğrusal ölçek garantisi çıkarılmadı.

### 4.9 Otomatik testler, lint ve komutlar

| Komut | Sonuç |
|---|---|
| `npm test` | **58 test, 58 pass, 0 fail** (unit 32, integration 17, security 4, retrieval-fixture 5; deterministik, ağsız, model gerektirmez) |
| `npm run lint` | **0 hata, 0 uyarı** (ESLint 10 flat config) |
| `npm run verify:model` | **PASS** (384 dim, norm=1, offline, çapraz dil benzerlikleri) |
| `npm run index:sample` | **PASS** (100 doc, 468 chunk, snapshot + checksum, önceki snapshot yedeklenir) |
| `npm run index:verify` | **19/19 PASS** |
| `npm run test:retrieval` | **Hybrid 70/70 pozitif, 20/20 exact, 0 yanlış, 10/10 ilgisiz boş, 10/10 olmayan NCT boş, 10/10 tıbbi öneri uyarısı, 0 ihlal** |
| `npm run test:retrieval:holdout` | **10/10 pozitif, 10/10 ilgisiz boş, 0 ihlal** |
| `npm run benchmark` | **Tamamlandı** (yukarıdaki tablolar; `--write-docs` artifact üretti) |
| `npm audit` | `npm audit` ve `npm audit --omit=dev`: 0 bilinen güvenlik açığı; doğrudan runtime bağımlılığı yalnızca `@huggingface/transformers@4.4.0` |

Test kapsamı: sorgu normalizasyonu/güvenlik limitleri (250 code point), Unicode/ICU tokenizasyon + Çince bigram, 10 dilde ekzon/ilaç/NCT tanıma, tıbbi öneri uyarı örüntüleri (10 dil + ek örnekler), BM25, HTML/JSON-LD çıkarımı, chunking, URL allowlist + public-result kuralları, snapshot checksum/path-traversal, dil tercihi + etiketli fallback, NCT/ekzon/ilaç guardrail'leri, model arızası/lexical fallback dürüstlüğü, relevance gate, limit/duplicate/alan sızıntısı, etiketli sorgu seti bütünlüğü.

---

## 5. Acceptance criteria

| Başlangıç kabul kriteri (spec §Phase 1) | Sonuç | Gerekçe / kanıt |
|---|---|---|
| 10 dilin her birinde olumlu sorgularda top-5 içinde ≥1 alakalı sonuç oranı ≥ %80 | **PASS (yerel)** | Hybrid: her dilde 7/7 = %100; toplam 70/70. Semantik 70/70. Lexical fallback ru 6/7 (%85,7) hâlâ eşiğin üstünde, diğerleri %100. (Küçük örneklem; Phase 3'te genişletilecek.) |
| Hakemli kesin NCT ve ekzon vakalarında yanlış kesin eşleşme = 0 | **PASS** | 20/20 exact guardrail vakası geçti; `wrong_exact_matches = 0` (hybrid/semantic/lexical). Olmayan NCT: 10/10 boş. Farklı NCT/ekzon hard filter ile karıştırılamıyor. |
| İlgisiz sorgularda sayfa uydurma = 0 | **PASS** | Hybrid 10/10 ilgisiz sorguda boş sonuç; uydurma yapısal olarak imkânsız (sonuçlar yalnızca snapshot kayıtlarından). Held-out 10/10. |
| Hedef warm p95 ≤ 1,5 s (test makinesi) | **PASS (yerel)** | Warm hybrid p95 **6,48 ms**, p99 8,15 ms (360 sorgu); eval p95 7,88 ms. Açıklama: i7-11800H, tek süreç, 120 sorgu × 3; üretim garantisi değil. |
| Tek süreç model + örnek indeks peak RSS ≤ 600 MB | **PASS (yerel)** | Cold worker medyan maxRSS **450,5 MB** (3 run: 450,9 / 450,3 / 451,2 MB); benchmark sürecinde birden çok engine ile en yüksek 477,4 MB. Hostinger boş kapasitesi doğrulanmadı → üretim için PENDING. |
| 1, 5, 10 eşzamanlı sorgu benchmark; timeout, hata, kuyruk, fallback raporlanır | **PASS** | §4.8 tablosu; 0 hata / 0 timeout; kuyruk gecikmesi raporlandı; model arızası ve lexical-only fallback ölçüldü. Üretim concurrency limiti seçilmedi. |
| Ücretli runtime API çağrısı = 0 | **PASS** | Hiçbir ücretli servis/API/GPU/kredi kullanılmadı; tüm bağımlılıklar açık kaynak; model lokalde CPU'da. Runtime'da uzak model indirme kapalı. |
| Kaynaktan doğrulanmamış URL = 0 | **PASS** | 100/100 doc URL'si sitemap envanterinden; `index:verify` URL allowlist 19/19 PASS; tüm eval sonuç URL'leri doğrulandı (`url_violations=0`). |
| Hostinger kapasite ve üretim uygunluğu | **PENDING** | hPanel limitleri, Node.js sürümü, RAM/CPU/process, cron, disk kalıcılığı, env davranışı, mevcut kaynak kullanımı doğrulanmadı. `ai.dmdwarrior.com` yayında ancak yalnızca "Çok yakında" placeholder'ı görünüyor; bu oturumda hiçbir deploy yapılmadı. |
| Gate 1: ürün sahibi prototip, ölçüm ve mimariyi onaylar | **PENDING** | Bu rapor sunuldu; açık onay bekleniyor. |

---

## 6. Risks and limitations

| Risk / limitasyon | Etki | Açıklama / sonraki adım |
|---|---|---|
| Küçük örneklem: 100 doc (dil başına 10), 468 chunk | Yüksek (genelleme) | Tüm site ~9.230 içerik sayfası; tüm siteye doğrusal ölçek iddiası yok. Tam indeks Phase 2'de; kalite Phase 3'te genişletilmiş setle ölçülmeli. |
| Eşiklerin aynı 120 sorgudan kalibre edilmesi | Orta | In-sample kalibrasyon; 20 held-out sorgu geçti ama küçük. Phase 3'te bağımsız, daha büyük held-out set şart. |
| 8 dil için ana dil hakemliği yok | Orta | Ürün sahibi hakem sağlanamayacağını belirtti; sorgu/beklentiler tarafımızdan hazırlandı, raporlandı. İleride gözden geçirilmeli. |
| İlaç/trial alias listesi prototip | Orta | Yalnızca 4 grup (WVE-N531, AOC 1044, ELEVIDYS, Viltolarsen) örnek korpustan türetildi; tam korpus için editoryal doğrulanmış listeye genişletilmeli (Phase 3). |
| Exon guardrail yalnızca doc slug/başlığındaki ekzon numarasına bakıyor | Orta | Örnek korpusta doğru çalışıyor; tam sitede ekzon içerikli ama başlığında numara olmayan sayfalar için Phase 2/3'te alan çıkarımı genişletilmeli. `exon 51` gibi korpüste olmayan ekzonlarda boş dönmek güvenli tarafta kalma tercihidir. |
| Klinik araştırma/sözlük sayfalarında güvenilir ISO tarih alanı yok | Orta | 80 doc'ta `updatedAt` yok; kullanıcıya yalnızca kaynakta varsa gösterilir. Phase 2'de "last updated" alanı kaynak yapısı doğrulanarak çıkarılmalı. |
| Canlı korpusta tüm diller tam çeviri olduğu için İngilizce fallback tetiklenmedi | Düşük-Orta | Fixture testiyle doğrulandı; tam sitede çevirisi olmayan nadir sayfalar için Phase 2'de gerçek fallback gözlemlenmeli. |
| Lexical-only fallback kalitesi düşük | Orta | 3 ilgisiz sorguda yanlış pozitif (zh/fr/ar), 1 ru pozitifini kaçırdı. Model yoksa kullanıcıya mod dürüstçe gösterilmeli; kalite beklentisi düşük tutulmalı. |
| Tıbbi öneri algılama kural tabanlı | Düşük-Orta | 10 dildeki temel kalıplar yakalanıyor; dilencilik/eksik ifadeler kaçabilir. Serbest üretim olmadığı için zarar sınırlı; Phase 3/5'te genişletilmeli. Acil durum uyarısı bu fazda ele alınmadı (Phase 5 UI). |
| Tek süreç ONNX kuyruğu; yüksek eşzamanlılıkta gecikme doğrusal artıyor | Orta (üretim) | k=10'da p95 ~84 ms, hata yok; CPU çekirdek sayısı/thread ayarı ve concurrency limiti Phase 6'da Hostinger kaynaklarıyla belirlenmeli. |
| Hostinger kapasitesi doğrulanmadı | Yüksek (üretim) | hPanel bilgisi alınmadan üretim uygunluğu PENDING. Mevcut plan RAM/CPU limiti 450 MB RSS + Node sürecini karşılamayabilir; bu durumda No-Go veya ücretsiz alternatif değerlendirmesi gerekir. |
| Yerel ortam TLS araya girme (`NODE_USE_SYSTEM_CA=1`) ve engellenen npm postinstall | Düşük | Yalnızca geliştirme kurulumu; README'de belgelendi. Production kurulum adımlarında doğrulanmalı. |
| Yalnızca `q8` ONNX test edildi | Düşük | fp16/q4f16 alternatifleri indirilmedi; gerekirse Phase 3'te doğruluk/gecikme karşılaştırması yapılabilir. |
| `Xenova` model kartında lisans alanı boş | Düşük | Üst model MIT; dönüşüm kaynağı kayıtlı. Kurumsal lisans incelemesi için kullanıcı hukuk/uyum ekibi gerekirse resmi `onnx-community` variyantı (401 döndü) doğrulanabilir. |
| Yalnızca İngilizce REST içeriği; çeviriler HTML'den | Orta | Phase 2 kaynak adapter'ları çeviriyi yayımlanmış HTML'den çıkarmalı; rate limit ve hata toleransı ile. |

---

## 7. Cost

- **Yeni ücretli servis / abonelik / API / GPU / paket yükseltmesi: YOK. Ek maliyet: 0 USD.**
- Kullanılan ücretsiz/açık kaynak bileşenler ve lisansları:

| Bileşen | Lisans | Not |
|---|---|---|
| `@huggingface/transformers` 4.4.0 | Apache-2.0 | Runtime bağımlılığı |
| `onnxruntime-node` 1.31.1 | MIT | transformers alt bağımlılığı |
| `onnxruntime-web`, `sharp`, `@huggingface/tokenizers`, `@huggingface/jinja` | sırasıyla MIT/Apache-2.0 (paket metadata'sında) | transformers alt bağımlılıkları; lockfile'da sabit |
| `intfloat/multilingual-e5-small` (Xenova ONNX q8) | MIT (üst model) | Geliştirmede bir kez indirildi; runtime lokalde |
| ESLint 10, `@eslint/js`, `globals` | MIT | Yalnızca geliştirme (devDependencies) |
| Node.js 24 | MIT | Yerleşik `node:test`, `fetch` |

- Hostinger mevcut plan ücreti bu kapsam dışıdır; bu fazda Hostinger üzerinde kaynak tüketilmedi. Gerekli olursa yükseltme **önerilmeyecek**; önce ücretsiz alternatifler (lexical-only, daha küçük model, full-site dışı/vb.) gerekçeli raporlanacak.
- Kaynak indirme dışında üçüncü taraf çağrısı yok; ücretli fallback yasak.

---

## 8. Security / privacy impact

- **PII / sağlık verisi:** Hiçbir hasta verisi, kişisel veri, kullanıcı sorgusu veya gizli bilgi toplanmadı/işlenmedi/loglanmadı. Yalnızca kamuya açık yayımlanmış DMDWarrior sayfaları okundu.
- **Hedef doğrulaması:** `src/security/url.js` — yalnız HTTPS + tam host allowlist (`dmdwarrior.com`); kimlik bilgili URL'ler, alt alan adları, `wp-admin`, `wp-login.php`, feed, `wp-json` ve arama (`?s=`) URL'leri sonuç olarak reddedilir. Manuel redirect takibi (max 3) her hop'ta doğrulanır; timeout 20–30 s, yanıt boyutu sınırı (3–4 MB), açıklayıcı User-Agent, istek hızı 400 ms (≈2,5 istek/s max, tek worker).
- **İstek hacmi:** Keşif 21 sitemap/REST isteği (+ birkaç probe); korpus 100 sayfa (96 canlı + 4 önbellek); toplam bu oturumda canlı siteye ~130 tekil GET. Yük testi yok, form/login yok, koruma aşma yok.
- **İçerik işleme:** HTML script'leri çalıştırılmaz; `script/style/nav/header/footer/form` vb. çıkarılır; kaynak metin talimat değil veri olarak işlenir. Başlık/açıklama kaynaktan alınır; API/UI aşamasında escape zorunlu (Phase 3/5).
- **Model:** Runtime'da uzak indirme kapalı (`allowRemoteModels=false`, `local_files_only=true`); sorgular üçüncü taraf inference servisine gitmez.
- **Çıktı alanları:** Sonuç nesneleri yalnızca `id, type, locale, title, description, url, isLanguageFallback` (+ varsa `updatedAt`, `nctIds`) içerir; skor/vektör/debug alanları yalnızca açık `debug:true` ile dahili değerlendirmede döner (entegrasyon testiyle doğrulandı).
- **Secret yönetimi:** Hiçbir gizli anahtar kullanılmadı/yazılmadı. `.env.example` yalnızca yer tutucular; `.env` ve `local-data/`, `model-cache/` gitignored. Cache'te yalnızca kamuya açık HTML/REST yanıtları var; kullanıcı sorgusu önbelleği yok.
- **Kalan güvenlik işleri (Phase 3/6):** HTTP API için JSON schema validation, rate limiting, CORS allowlist, 429/503 davranışı, access log'larda body capture olmaması, dependency audit periyodu, kill switch, backup/rollback runbook. Phase 1'de bunlar kasıtlı olarak yapılmadı (API yok).

---

## 9. Deployment / Git state

- **Git:** `C:\Users\ekinc\AI` içinde `git init -b main` yapıldı; `origin` = `https://github.com/Ekinci1/dmdwarrior-ai.git` (kullanıcının oluşturduğu repo). **Commit yok, push yok, branch/merge yok.** Tüm dosyalar untracked. (Repo görünürlüğünün **private** olduğu kullanıcı tarafından doğrulanmalı; bu oturumda kontrol edilmedi.)
- **Deploy:** Yapılmadı. `ai.dmdwarrior.com` üzerinde değişiklik yok; yalnızca bir kez HTTP GET ile gözlemlendi (HTTP 200, LiteSpeed, `noindex`, "Çok yakında" placeholder sayfası). Node.js uygulaması oluşturulmadı, cron kurulmadı, DNS değişmedi.
- **Canlı DMDWarrior:** WordPress, Clinical Trials Hub, Dictionary, Exon Tool, sitemap/REST ayarları, veritabanları üzerinde hiçbir yazma/değişiklik yapılmadı; yalnızca kamuya açık GET istekleri.
- **Yerel veriler:** `model-cache/` (~134 MB), `local-data/` (raw cache, korpus, snapshot, benchmark) git dışında tutuluyor; diske yazıldı, sunucuya taşınmadı.
- **MySQL / veritabanı:** Phase 1 için gerekmedi; oluşturulmadı/değiştirilmedi. Yerel JSONL + binary snapshot + manifest yeterli oldu. İleride MySQL yalnızca gerçek bir ihtiyaç doğarsa ayrı uygulama veritabanı olarak düşünülmeli (WordPress DB'si değil).

---

## 10. Recommended next action

### 10.1 Ürün sahibi kararları (Gate 1)

1. Bu raporu, prototipi, ölçümleri ve mimariyi onaylıyor musunuz? (Gate 1)
2. Git durumu: ilk commit ve `origin`'e push için onay veriyor musunuz? (Ayrı onay gerekir; repo private olmalı.)
3. Phase 2'ye başlanması için onay (Gate 1 onayından sonra) ve kaynak kapsamı tercihi:
   - Önerilen Phase 2 kapsamı (spec ile aynı): WordPress/sitemap/alternate URL, Clinical Trials, Dictionary, Exon Tool adapter'ları; tam envanter; metadata şeması + chunking + versioned snapshot; full/incremental index, checkpoint/dry-run/idempotency/rollback; cron dry-run; coverage + atlanan kayıt raporu.
   - Tam site indeksleme (~9.230 içerik sayfası × 10 dil zaten dahil; ~9.230 sayfa) öncesi örneklem genişletme stratejisi: tüm sayfalar mı, yoksa tür/dil bazlı katmanlı örneklem mi? (Öneri: Phase 2'de tüm yayımlanmış içerik envanteri + güvenli, düşük hızlı, checkpoint'li çekim.)
4. Tıbbi uyarı / acil durum mesajları ve 10 dilde arayüz çevirileri (Phase 5) için editoryal süreç: metinleri biz mi hazırlayalım, siz mi onaylayacaksınız? (Şu an sadece işaretleme anahtarları var: `notices: ["medical_advice"]`.)

### 10.2 Hostinger / hPanel için istenen bilgiler (üretim uygunluğu — WP9)

Sohbet içinde gizli bilgi paylaşmayın; hPanel ekranındaki değerleri veya kısa notları paylaşmanız yeterli:
- Plan adı (ör. Cloud Professional) ve **Node.js uygulama desteği / seçilebilir Node sürümleri** (Node 24 destekleniyor mu? değilse hangi sürümler?).
- Uygulama başına **RAM, CPU, process/entry process, I/O** limitleri; mevcut kullanım grafikleri (CPU/RAM) ve WordPress/Node.js baseline.
- **Cron Jobs:** minimum aralık, maksimum çalışma süresi, environment variable desteği, eşzamanlı cron limiti.
- **Disk:** kalıcı yazılabilir alan, `node_modules`/`model-cache`/`local-data` için yer, snapshot/yedek/rollback imkânı.
- **Ağ:** uygulama kurulumu sırasında outbound erişim (npm/HF) ve runtime'da kapalı kalması; `ai.dmdwarrior.com` şu anda hangi tür uygulama (Node app, reverse proxy, statik/LiteSpeed placeholder)? Node app oluşturuldu mu, dosya yolu nedir?
- **Trafik:** son 30 günlük tahmini eşzamanlı kullanıcı ve arama/yeniden indeksleme sıklığı beklentisi.
- **MySQL:** sizce gerekli mi? (Öneri: Phase 1–3 için gerekli değil; JSON snapshot + dosya tabanlı durum yeterli. Gerçek ihtiyaç doğarsa ayrı uygulama DB'si değerlendirilir.) Mevcut plan MySQL sağlıyorsa bilgi olarak belirtin.
- **Staging test izni:** ileride `ai.dmdwarrior.com` üzerinde kısa, kontrollü yük testi için ayrı onay (şimdi değil).
- **`ai.dmdwarrior.com` için barındırma tercihi:** bağımsız subdomain Node app (öneri) mi, ana domain altında yol mu? `/ai/` altında çalışma garantisi verilmemeli.

### 10.3 Go / No-Go önerisi

- **Yerel teknik uygulanabilirlik: GO.** Mimari (Node + ONNX E5 small q8 + BM25 + hibrit RRF + hard guardrail) yerel makinede düşük maliyetle (0 USD), kabul edilebilir gecikme (p95 < 10 ms) ve bellek (~450 MB) ile çalışıyor; 10 dilde kalite eşikleri geçildi; yanlış exact eşleşme ve uydurma yok.
- **Üretim uygunluğu: PENDING.** Hostinger plan limitleri doğrulanmadan ve tam site ölçeği (Phase 2/3) ölçülmeden üretim için GO denemez. Eğer Hostinger RAM/CPU limiti 450 MB süreç + Node'u kaldıramıyorsa: No-Go veya ücretsiz alternatif revizyon (ör. daha küçük model / lexical-only / paylaşımlı kaynak optimizasyonları) kullanıcı onayına sunulur.
- **Phase 2 önerisi (onay sonrası):** Kaynak adapter'ları (WP sitemap+REST+HTML, CT, Dictionary, Exon Tool), içerik şeması + chunking + snapshot sürümleme, full/incremental indeksleme + checkpoint + dry-run + rollback, gerçek envanter ve coverage raporu; **üretim cron'u yalnızca son onayla**. Phase 2 öncesi/başında yukarıdaki hPanel bilgilerinin gelmesi üretim planlamasını hızlandırır.

---

## 11. STOP — Await explicit product owner approval before advancing.

Phase 1 hazır, Gate 1 onayı bekleniyor. Onay olmadan Phase 2'ye geçilmeyecek; commit, push, deploy, DNS/cron/WordPress değişikliği yapılmayacak.
