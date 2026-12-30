# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 1 — Technical Feasibility & Performance Tests
- **Güncel durum:** **READY FOR REVIEW** (uygulama ve ölçümler tamamlandı; Gate 1 onayı bekleniyor)
- **Onay durumu:** Ürün sahibi onayı bekleniyor — Gate 1 (prototip + ölçümler + mimari). Sonraki faz onaylanmadı.
- **Sonraki faz (Phase 2):** BAŞLAMADI — Gate 1 onayı olmadan geçilmez
- **Maliyet:** 0 USD (ücretli servis/API/GPU/abonelik kullanılmadı)
- **Git / deploy:** `git init -b main` + `origin` (`https://github.com/Ekinci1/dmdwarrior-ai.git`) tanımlı; **commit yok, push yok, deploy yok**; DNS/cron/WordPress/DB değişikliği yok.

---

## Güncel checkpoint

Phase 1 iş paketleri WP1–WP8 ve WP10 tamamlandı. Yerel prototip, model doğrulaması, 100 doc'luk dengeli örnek korpus, 120 + 20 etiketli sorgu, hibrit arama motoru, kalite değerlendirmesi, benchmark, testler ve rapor hazır. WP9 (Hostinger kapasite doğrulaması) hPanel bilgileri beklediği için PENDING; üretim uygunluğu bu nedenle raporlanmadı/askıya alındı. Gate 1 onayı bekleniyor.

## Tamamlanan işler (Phase 1)

- **Ortam:** Node v24.18.0 + `@huggingface/transformers@4.4.0` + `onnxruntime-node@1.31.1` win32-x64 üzerinde doğrulandı; ESM JS, `node:test`, ESLint 10; `npm ci` için lockfile mevcut.
- **Model:** `Xenova/multilingual-e5-small` ONNX q8, rev `761b726dd34fb83930e26aab4e9ac3899aa1fa78`, 134 MB toplam; SHA-256 manifest; offline yükleme (`allowRemoteModels=false`); 384 dim, L2 norm = 1; `query:`/`passage:` önekleri doğrulandı.
- **Kaynak envanteri:** 9.620 benzersiz sitemap URL; içerik 9.230 sayfa (WP 4.260; Clinical Trials 520; Dictionary 4.060; Exon Tool 390) + 390 hub. WP REST yalnızca İngilizce (418 post + 8 sayfa); çeviriler `/{lang}/…` URL'lerinde (10 dil). Ayrıntı: `docs/phases/source-access-and-hosting-checklist.md`.
- **Örnek korpus:** 10 dil × 10 doc = 100 yayımlanmış sayfa (40 sözlük, 30 CT, 20 makale, 10 araç) + 468 chunk; %100 çekim başarısı; canonical uyuşmazlığı 0; tüm URL'ler sitemap envanterinden.
- **İndeks:** `local-data/index/snapshots/phase1-sample-v1` (documents 92.325 B + chunks 489.445 B + vectors 718.848 B + manifest; toplam 1.302.145 B); `npm run index:verify` **19/19 PASS**.
- **Etiketli sorgular:** `tests/retrieval/queries.jsonl` 120 sorgu (10 dil × 12 kategori) + `holdout-queries.jsonl` 20 sorgu.
- **Arama motoru:** BM25 + E5 cosine + RRF + hard NCT/ekzon/ilaç-alias guardrail + dil tercihi/etiketli fallback + relevance gate + lexical-only fallback (`src/search/*`, `src/model/*`).
- **Kalite (`npm run test:retrieval`):**
  - Hybrid: pozitif **70/70**, exact guardrail **20/20** (yanlış exact **0**), ilgisiz boş **10/10**, olmayan NCT boş **10/10**, tıbbi öneri uyarısı **10/10**, ihlal **0**; p50 4,19 / p95 7,88 ms.
  - Semantic: 70/70 pozitif, 20/20 exact, 10/10 ilgisiz, 10/10 olmayan NCT.
  - Lexical-only: 69/70 pozitif (ru 6/7), 20/20 exact, 7/10 ilgisiz boş (3 yanlış pozitif), 10/10 olmayan NCT.
  - Held-out hybrid: **10/10 pozitif, 10/10 ilgisiz boş**, 0 ihlal.
- **Benchmark (`npm run benchmark`, i7-11800H / 16T / 15,75 GB RAM):**
  - Cold (medyan): hazır 1.216,9 ms (model 1.116,2 ms), ilk sorgu 26,59 ms, peak RSS **450,5 MB** (< 600 MB hedefi).
  - Warm hybrid (360 sorgu): p50 4,07 / p95 6,48 / p99 8,15 ms; ~244 qps; CPU ~33 ms/sorgu.
  - Eşzamanlılık 1/5/10: 0 hata, 0 timeout (5 s); p95 6,65 → 28,65 → 83,99 ms; throughput ~230 → 230 → 208 qps (kuyruk davranışı raporlandı; concurrency limiti seçilmedi).
  - Model arızası fallback: 110/110 ilgili yanıt `mode:"lexical"` + `modelFallback:true`; lexical-only cold RSS 87 MB, p50 0,07 ms.
  - 10k chunk projeksiyonu (ölçüm değil): vektör 15,36 MB; tahmini snapshot ~27,8 MB.
- **Testler / lint:** `npm test` **58/58 PASS**, `npm run lint` **0 hata**, `npm audit` **0 açık**.
- **Dokümantasyon:** `README.md`, `AGENTS.md`, `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`, `docs/phases/source-access-and-hosting-checklist.md`, `docs/phases/artifacts/phase1-*.json`.

## Bekleyen işler / açık noktalar

- **WP9 Hostinger uygunluğu (PENDING):** plan adı, Node.js sürüm desteği, RAM/CPU/process/I/O limitleri, cron limitleri, kalıcı disk/snapshot, outbound ağ, mevcut kaynak kullanımı, son 30 gün trafik tahmini, `ai.dmdwarrior.com` Node app durumu, staging test izni. İlgili istek listesi raporda (§10.2) ve `source-access-and-hosting-checklist.md` §2.2'de.
- **Gate 1 onayı:** rapor/prototip/ölçümler/mimari için açık ürün sahibi onayı bekleniyor.
- **Git:** ilk commit + push için ayrı onay bekleniyor; GitHub repo görünürlüğünün private olduğu doğrulanmalı.
- **Phase 2 (başlamadı):** onay sonrası planlanan kapsam — adapter'lar, tam envanter, şema/chunking/snapshot, full/incremental index + checkpoint + dry-run + rollback, coverage raporu, cron dry-run. Üretim cron'u yalnızca son onayla.

## Bilinen limitasyonlar

- Örneklem küçük (100 doc, dil başına 10); tüm siteye (~9.230 içerik sayfası) ölçek iddiası yok.
- `semanticMin` eşikleri aynı 120 sorguluk setten kalibre edildi (in-sample); 20 held-out geçti ama Phase 3'te daha büyük bağımsız setle yeniden doğrulanmalı.
- 8 dil için ana dil hakemliği yok (ürün sahibi: ileride).
- İlaç/trial alias listesi prototip (4 grup); tam korpus için genişletilmeli.
- CT ve Dictionary sayfalarında güvenilir ISO güncelleme tarihi çıkarılamadı; `updatedAt` yalnızca WP makalelerinde var.
- Canlı korpusta tüm diller tam çeviri olduğundan İngilizce fallback gerçek veride tetiklenmedi; fixture testiyle doğrulandı.
- Lexical-only fallback kalitesi düşük (3 ilgisiz yanlış pozitif, 1 ru pozitif kaçırma).
- Tıbbi öneri algılama kural tabanlı; acil durum uyarısı Phase 5 UI kapsamında.
- Hostinger kapasitesi doğrulanmadı → üretim uygunluğu PENDING. `ai.dmdwarrior.com` şu an LiteSpeed "Çok yakında" placeholder'ı; bu oturumda dokunulmadı.
- Geliştirme makinesinde HF indirmesi için `NODE_USE_SYSTEM_CA=1` gerekli (TLS araya girme); runtime offline.

## Sonraki güvenli adım

Ürün sahibi Gate 1 onayını versin ve hPanel bilgilerini paylaşsın; onay sonrası (ayrı onayla) ilk commit/push değerlendirilir, ardından Phase 2 planı ürün sahibi onayına sunulur. Onay olmadan kod değişikliği, commit, push, deploy veya sonraki faza geçiş yapılmaz.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md` — ana spesifikasyon
- `PROJECT-STATUS.md` — bu dosya
- `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-PLAN.md` — onaylanan plan
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` — **Phase 1 teslimat raporu**
- `docs/phases/source-access-and-hosting-checklist.md` — kaynak erişim + hosting kontrol listesi
- `docs/phases/artifacts/` — benchmark, eval, holdout, model manifest/verify, index verify, source inventory
- `tests/retrieval/queries.jsonl`, `tests/retrieval/holdout-queries.jsonl`
- Git dışı: `model-cache/`, `local-data/` (korpus, snapshot, benchmark, raw cache)
