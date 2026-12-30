# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 4 — Clinical Trials, Dictionary & Exon Tool Integration
- **Güncel durum:** **COMPLETED / APPROVED (Gate 4)** — adapter'lar, zenginleştirme, `phase4-full-v1` snapshot, API entegrasyonu, coverage, testler, rapor, commit/push ve canlı deploy tamamlandı.
- **Onay durumu:** Gate 1 (Phase 1), Gate 2 (Phase 2), Gate 3 (Phase 3) ve **Gate 4 (Phase 4) onaylandı.** Phase 4 commit `df7ff27` `origin/main`'e push edildi ve canlıya deploy edildi.
- **Sonraki faz (Phase 5):** BAŞLAMADI — ürün sahibinin Phase 5 başlatma talimatı bekleniyor
- **Maliyet:** 0 USD (yeni bağımlılık yok; mevcut express 5.3.0 + @huggingface/transformers 4.4.0; ücretli servis/API/GPU yok)
- **Git / deploy:** Phase 1 `8a0f590`, Phase 2 `b4bee8b`, Phase 3 + deploy düzeltmeleri `9689e41`, `b258753`, `1ce9dd3`, `0cfcf17`, `3dc8862`, `cc2b2f6`, **Phase 4 `df7ff27`** → `origin/main` push edildi. **Canlı:** `https://ai.dmdwarrior.com` çalışıyor ve `phase4-full-v1` (9.030 doc / 40.736 chunk, hybrid, modelReady:true) sunuyor. Runtime verisi `/home/u574320886/dmdwarrior-ai-runtime` altında: `phase4-full-v1` checksum'ları doğrulanarak yüklendi ve `ACTIVE.json` güncellendi; `phase3-full-v1` rollback için korunuyor. Hostinger deploy `01a2c6db-6bc8-7574-93d8-be572dda5d59` başarılı; canlı süreç RSS ~480 MB. Cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint (Phase 4 — tamamlandı, canlıda)

Phase 4 tamamlandı ve Gate 4 onayıyla canlıya alındı: Clinical Trials Hub, Duchenne Dictionary ve Exon Deletion Tool için salt okunur veri sözleşmesi adapter'ları yazıldı; 4.970 uygulama sayfasından 4.850 kayıt önbellekteki yayımlanmış HTML'den zenginleştirildi (0 contract failure); sözlüğün 120 `categories/*` hub URL'si `dictionary_category_page` ile envanterden çıkarıldı (9.150 → **9.030 doc**); `phase4-full-v1` snapshot'ı 40.736 vektörü yeniden kullanarak 9,0 sn'de üretildi; motor tip-duyarlı sıralama (tanım → sözlük, ekzon delesyon → tool) ve API sanitize edilmiş `trial` / `termName` / `relatedLinks` alanlarıyla genişletildi; testler 128/128, coverage 12/12, index verify 23/23, app smoke 40/40, retrieval ana 180 ve held-out 40 sorgu Phase 3 kalitesini koruyor. Commit `df7ff27` push edildi, Phase 4 runtime'ı sunucuya yüklendi ve Hostinger deploy ile canlı `phase4-full-v1`'e geçildi; canlı smoke **11/11 PASS** (`phase4-live-smoke.json`).

## Tamamlanan işler (Phase 4)

- **Adapter'lar (`src/indexer/sources/adapters/`):** `clinical-trial.js` (JSON-LD `MedicalStudy`: studyTitle, sponsor, status/statusUrl, yalnız `NCT\d{8}` identifier'lar, yayımlanmış `lastUpdated`/`createdAt` tarihleri; UI etiketi "Last updated" atlanır; uygunluk/durum tahmini yok), `dictionary.js` (`DefinedTerm` name/definition), `exon-tool.js` (`WebApplication` metadata + yalnız envanterde doğrulanmış `https://dmdwarrior.com` ilgili bağlantılar, maks. 6; mutasyon analizi yok), `index.js` dispatcher (bilinmeyen tür `no_adapter`, asla throw etmez).
- **Kayıt zenginleştirme:** `scripts/index/enrich-apps.mjs` (`npm run enrich:apps`, `--dry-run` destekli) — mevcut 9.030 kayıttan 4.970 uygulama kaydını tarar; 4.850 kayıt değişti (CT 520, dictionary 3.940, tool 390); cache eksik 0; contract failure 0. CT 520/520'de tarih (`modified_at` 520), 510/520'de NCT (DT-DEC01 × 10 dil kaynakta NCT'siz, boş bırakıldı); dictionary 3.940/3.940 terim+tanım; tool 390/390 metadata, 380/390 ilgili bağlantı, 980/980 bağlantı envanterde doğrulandı (10 `root` sayfası bağlantısız).
- **Envanter:** `dictionary_category_page` (12 kategori × 10 dil = 120 URL) hariç; aktif envanter **9.030** = article 4.180 · clinical_trial 520 · dictionary 3.940 · tool 390; 903/903 translation group tam (10/10 dil). Hariç toplamı: 80 WP page (ürün sahibi kararı), 70 archive, 390 hub, 120 dictionary category. Incremental job: 9.030/9.030 skip (`lastmod_unchanged`), 0 fetch.
- **Snapshot `phase4-full-v1`:** 9.030 doc / 40.736 chunk; `--reuse-from phase3-full-v1` ile **40.736/40.736 vektör reuse, 0 embedding**; build 9,0 sn (model 1,35 sn, lexical 6,71 sn); dosyalar: documents 10,71 MB, chunks 42,99 MB, vectors 62,57 MB, lexical.json 2,46 MB, lexical.bin 16,95 MB; lexical 2.667.711 posting / 175.616 terim. `index:verify` **23/23 PASS**. Önceki snapshot'lar (`phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1`) rollback için korunuyor; `local-data/index/ACTIVE.json` → `phase4-full-v1`.
- **Sıralama ve API:** `src/search/intents.js` — tanım sorgularında `dictionary` +0,01; ekzon delesyon/duplikasyon sorgularında `tool` +0,015; NCT/ilaç filtresi `clinical_trial` +0,03 korunuyor; hepsi yalnız sıralama bonusu (hard filter veya semantic kapı değişmedi). `src/search/engine.js` sonuçlarına `trial` (studyTitle/sponsor/status/statusUrl), `termName`, `relatedLinks` (snapshot'taki doğrulanmış hedefler, maks. 3) eklendi; `src/server/app.js` `sanitizeResult` allowlist uygular (iç alan/skor/vektör/tanım/mutasyon analizi/`app_contract` dönmez). 10 dilde üç uygulamanın gerçek URL'leri mevcut; dil sürümü yoksa açık `isLanguageFallback: true` İngilizce fallback (sentetik test).
- **Testler:** `npm test` **128/128 PASS** (önceki 107 + 21 yeni; unit 75, integration 42, security 4, retrieval 7); `npm run lint` 0 hata; `npm audit` 0 açık. Yeni: `tests/unit/app-adapters.test.js` (10; gerçek public sample fixture'ları `tests/fixtures/apps/` + mock sözleşmeler + bozuk/eksik JSON-LD), `tests/integration/app-integration.test.js` (6; ranking, ilgili bağlantılar, fallback, metadata izolasyonu, bozuk kayıt dayanıklılığı); genişletilen: `page-processor.test.js` (3), `inventory.test.js` (1), `api.test.js` (1 sanitize).
- **Coverage (`phase4-coverage.json`):** **12/12 PASS** (8 temel + `all_app_contracts_ok`, `all_app_types_available_in_all_locales`, `all_app_nct_ids_valid_format`, `all_tool_related_links_in_inventory`).
- **Canlı deploy doğrulaması (30 Aralık 2026, 12:10 UTC):** Phase 4 commit `df7ff27` push edildi; `runtime-package` içindeki `phase4-full-v1` snapshot dosyaları (5 dosya SHA-256) ve `ACTIVE.json` sunucuya yüklendi, checksum'lar doğrulandı, `phase3-full-v1` rollback için korundu. Hostinger deploy `01a2c6db-6bc8-7574-93d8-be572dda5d59`: build OK, publish OK, restart OK; console: `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`. Canlı `GET /health` → 200 (`phase4-full-v1`, 9030, 40736, hybrid, modelReady:true). Canlı smoke `docs/phases/artifacts/phase4-live-smoke.json`: health + 11/11 arama kontrolü PASS — tr/zh/ar/en sorgularında `trial` metadata'sı (`Wave Life Sciences`, `Avidity Biosciences`), `termName`, tool `relatedLinks` (2–3 doğrulanmış bağlantı), tıbbi öneri uyarısı, `no_results`, 400 `empty_query`/`unsupported_locale`; yanıt süreleri ~70–245 ms; canlı süreç RSS ~480 MB.
- **Retrieval (aktif snapshot `phase4-full-v1`):**
  - Ana set 180: hybrid pozitif **100/100**, exact **50/50** (yanlış 0), ilgisiz boş **10/10**, olmayan NCT boş **10/10**, tıbbi öneri **10/10**, invariant ihlali 0; p50 8,37 / p95 12,89 ms. Semantic 100/100 + 48/50 (yanlış 0). Lexical-only 81/100 + 48/50 + 6/10 ilgisiz boş (bilinen sınırlama).
  - Held-out 40: hybrid **20/20** pozitif + **20/20** ilgisiz boş; semantic 20/20 + 20/20; lexical 19/20 + 19/20; ihlal 0.
- **App smoke (`npm run verify:apps` → `phase4-app-smoke.json`):** gerçek snapshot + model, yerel HTTP API: 3 uygulama × 10 dil **40/40 PASS** (CT 20, Dictionary 10, Tool 10); p50 10,9 ms / p95 48,6 ms; 200, `Cache-Control: no-store`, sorgu yansıtılmıyor, yalnız public alanlar.
- **Doküman / artifact:** `docs/phases/PHASE-4-INTEGRATION-REPORT.md`; `docs/phases/artifacts/phase4-enrichment.json`, `phase4-full-v1-index-build.json`, `phase4-index-verify.json`, `phase4-coverage.json`, `phase4-eval-summary.json`, `phase4-holdout-eval-summary.json`, `phase4-app-smoke.json`; README, AGENTS güncellendi.

## Phase 1–3 özeti (tamamlandı, Gate 1–3 onaylı)

- **Phase 1 (Gate 1):** E5 q8 model, 100 doc örneklem, 120+20 sorgu; hybrid 70/70; warm p50 ~4 ms; cold RSS ~450 MB.
- **Phase 2 (Gate 2):** tam envanter (o dönem 9.230), `phase2-full-v1` snapshot, coverage 8/8, verify 21/21, incremental/rollback testleri, 94 test.
- **Phase 3 (Gate 3):** WP page'leri çıkarıldı (9.150 doc / 41.336 chunk); kompakt lexical index + `loadRuntimeSnapshot` ile bellek ~510 MB RSS (~584 MB peak), API cold ready ~1,3 sn; hibrit `weighted` fusion, per-locale `semanticMinByLocale`, exact guardrail'ler; 180 + 40 sorgu (hybrid 100/100, 50/50, 10/10; held-out 20/20 + 20/20); lexical-only 81/100 (bilinen sınırlama); `POST /api/search` + `GET /health`, validation, rate limit, no-store, sanitized output; 107 test.
- **Hostinger canlı:** Node 24, `app_type: express`, `entry_file: src/server/index.js`, `build_script: build`; `startServer()` portu hemen dinler (`503 initializing`), runtime ~1,3 sn sonra hazır olur (Hostinger 3 sn `listen()` kuralı); runtime verisi `/home/u574320886/dmdwarrior-ai-runtime` (phase3), `DATA_DIR`/`MODEL_DIR` env'leri ayarlı; `/health` 200, canlı smoke (`phase3-live-smoke.json`, `phase3-full-v1`) 200; süreç RSS ~453 MB; RAM/CPU/disk limitleri hPanel'den yazılı doğrulanmadı.

## Bekleyen işler / açık noktalar

- **Phase 5 (başlamadı):** kullanıcı arayüzü + WordPress entegrasyonu; header referansı `https://dmdwarrior.com/duchenne-exon-deletion-tool/`; 10 dil metinleri onaya sunulacak. Ürün sahibinin başlatma talimatı bekleniyor.
- **Hostinger limitleri (PENDING):** RAM/CPU/process/cron/disk değerleri hPanel'den yazılı doğrulanmadı; staging yük testi Phase 6'da izinle yapılacak.
- **İsteğe bağlı karar:** lexical-only fallback'te daha az sonuç/uyarı mi yoksa "service unavailable" mi tercih edilir (şu an dürüst mod bildirimiyle çalışıyor).
- **Not (Hostinger idle davranışı):** console log'unda `lsnode: no request in 300 seconds, exit.` görülüyor; Hostinger Node süreci 5 dk istek gelmezse kapatıp sonraki istekte yeniden başlatıyor (ilk istek ~1,5 sn runtime init → 503 `initializing` yerine istek kuyruğu/proxy davranışı Phase 6'da izlenecek).

## Bilinen limitasyonlar / riskler

- Canlı API artık `phase4-full-v1` (9.030 doc) sunuyor; `phase3-full-v1` runtime klasörü rollback için duruyor ancak `ACTIVE.json` phase4'ü gösteriyor. Geri dönüş gerekirse `ACTIVE.json` phase3'e çevrilip uygulama yeniden başlatılmalı ve eski API kodu gerekirse geri alınmalı.
- Dictionary `categories/*` (120 URL) Gate 4 onayıyla çıkarıldı (9.030 doc); `DefinedTerm` içermedikleri için terim olarak indekslenmezler.
- CT `updatedAt` yalnız gün hassasiyetinde yayımlanmış tarih (`YYYY-MM-DD`, ör. `2026-12-17`); DT-DEC01 (10 sayfa) kaynakta NCT'siz, NCT filtresiyle bulunamaz. Sözlük sayfalarında yayımlanmış güncelleme tarihi alanı yok.
- Lexical-only fallback: 81/100 pozitif, 6/10 ilgisiz boş (model erişilebilirken birincil yol hybrid %100).
- Tip bonusları yalnız sıralama tercihi; hard guardrail/semantic kapı değişmedi. `definitionBoost 0.01`, `exonToolBoost 0.015` aynı 180 + 40 sorgu setiyle doğrulandı, bağımsız yeni geliştirme seti yok.
- API güvenliği temel seviyede: CORS yok, rate limit bellek-içi/tek süreç, gelişmiş DoS/abuse ve proxy sertleştirmesi Phase 6 kapsamında.
- 8 dilde ana dil hakemliği yok; ilaç alias listesi 4 grupla sınırlı; chunk sınırı 5; repo public, `local-data/`, `model-cache/`, `runtime-package/`, `.env` git dışı.

## Sonraki güvenli adım

Phase 4 Gate 4 onayıyla tamamlandı, commit `df7ff27` `origin/main`'e push edildi ve canlı `phase4-full-v1`'e deploy edildi. Ürün sahibi Phase 5'i başlatma talimatı verene kadar yeni kod/commit/deploy yapılmaz. Phase 5 başladığında kapsam: 10 dilde marka uyumlu arama arayüzü, Arapça RTL, erişilebilirlik, loading/no-results/error durumları, WordPress embed prototipi (canlı tema/dosyalara izinsiz dokunmadan) ve `PHASE-5-UI-REPORT.md`.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`, `PHASE-2-INDEXING-REPORT.md`, `PHASE-3-SEARCH-REPORT.md`, **`PHASE-4-INTEGRATION-REPORT.md`**
- `docs/phases/artifacts/phase1-*.json`, `phase2-*.json`, `phase3-*.json`, **`phase4-*.json`** (canlı smoke: `phase4-live-smoke.json`)
- `src/indexer/sources/adapters/*`, `src/indexer/page-processor.js`, `src/indexer/build.js`, `src/indexer/job.js`, `src/indexer/sources/inventory.js`
- `src/search/engine.js`, `src/search/intents.js`, `src/server/app.js`, `src/server/runtime.js`, `src/server/index.js`
- `scripts/index/enrich-apps.mjs`, `scripts/index/coverage.mjs`, `scripts/verify/app-smoke.mjs`
- `tests/unit/app-adapters.test.js`, `tests/integration/app-integration.test.js`, `tests/fixtures/apps/*`, `tests/retrieval/queries.jsonl` (180), `holdout-queries.jsonl` (40)
- Git dışı: `model-cache/`, `local-data/` (records 9.030, inventory 9.030, snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, raw cache, benchmark, coverage, verify)
