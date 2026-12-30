# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 3 — Multilingual AI & Hybrid Search Engine
- **Güncel durum:** **READY FOR REVIEW** (API, hibrit motor, tam korpus etiket/kalibrasyon, bellek optimizasyonu ve testler tamamlandı; Gate 3 onayı bekleniyor)
- **Onay durumu:** Gate 1 (Phase 1) ve Gate 2 (Phase 2) onaylandı. **Gate 3 onayı bekleniyor.** Phase 3 commit + push kullanıcı onayıyla yapıldı (`9689e41`). Phase 4 onaylanmadı.
- **Sonraki faz (Phase 4):** BAŞLAMADI — Gate 3 onayı olmadan geçilmez
- **Maliyet:** 0 USD (tek yeni bağımlılık: express 5.3.0, MIT; ücretli servis/API/GPU yok)
- **Git / deploy:** Phase 1 `8a0f590`, Phase 2 `b4bee8b`, Phase 3 + deploy düzeltmeleri `9689e41`, `b258753`, `1ce9dd3`, `0cfcf17`, `3dc8862` → `origin/main` push edildi (repo public). **CANLI:** `https://ai.dmdwarrior.com` Hostinger Node.js 24 üzerinde çalışıyor; `/health` 200 (`phase3-full-v1`, 9150 doc, 41336 chunk, hybrid, modelReady:true). Runtime verisi `/home/u574320886/dmdwarrior-ai-runtime` (264 MB, checksum doğrulandı); Hostinger deployment settings: app_type `express`, build_script `build`, entry_file `src/server/index.js`. Cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint

Phase 3 tamamlandı: WP `page` kayıtları ürün sahibi kararıyla indeksten çıkarıldı (envanter 9.230 → **9.150 doc**); snapshot vector reuse ile **7,9 sn**'de `phase3-full-v1` olarak yenilendi (9.150 doc / 41.336 chunk); kompakt lexical index + runtime loader ile bellek ~1,0–1,1 GB beklentisinden **~510 MB RSS (~584 MB peak)**'e indirildi; hibrit füzyon ve eşikler tam korpusta yeniden kalibre edildi; etiket seti 180 + 40'a genişletildi; **`POST /api/search` + `GET /health`** Express API'si çalışır ve test edildi. Gate 3 onayı bekleniyor.

## Tamamlanan işler (Phase 3)

- **WP sayfaları çıkarıldı:** `wp_page_excluded_by_owner` (80 URL; page kayıtları silindi; incremental job 9.150 skip). Aktif envanter: article 4.180 · clinical_trial 520 · dictionary 4.060 · tool 390 = **9.150**; 915/915 translation group tam; hariç: 80 WP page + 70 arşiv + 390 hub; coverage **8/8 PASS**.
- **Snapshot `phase3-full-v1`:** 9.150 doc / 41.336 chunk; dosyalar: documents 9,34 MB, chunks 43,67 MB, vectors 63,49 MB, lexical.json 2,46 MB, lexical.bin 17,17 MB (toplam ~136,1 MB); **41.336/41.336 vektör `phase2-full-v1`'den reuse, 0 embedding**; build 7,9 sn (lexical build 6,2 sn); lexical 2.702.800 posting / 175.636 terim; `index:verify` **23/23 PASS**. `phase2-full-v1` ve `phase1-sample-v1` rollback için korunuyor.
- **Bellek optimizasyonu:** `loadRuntimeSnapshot` (checksum doğrular, chunks.json'ı parse etmez) + `CompactLexicalIndex` (typed-array BM25) + engine chunk metni tutmaz. Ölçüm: runtime load 222 ms; lexical engine init **13 ms** (önce 8.689 ms); model + engine RSS **~510 MB** (önce ~1,0–1,1 GB beklentisi); peak **~584–591 MB**; API cold ready **~1,3 sn**.
- **Hibrit motor:** `fusion:'weighted'` (semantik cosine + 0,003 × normalize lexical; NCT/ilaç filtresinde clinical_trial +0,03 önceliği); Çince bigramlar kelime-içi; lexical-only gate coverage temelli sıkılaştırıldı; `semanticMinByLocale` tam korpusta yenilendi: en 0.84, tr 0.85, zh 0.88, hi 0.83, es 0.85, fr 0.85, de 0.84, pt 0.86, ru 0.83, ar 0.84.
- **Etiketli set:** `tests/retrieval/queries.jsonl` **180 sorgu** (10 dil × 18 kategori; yeni: AOC 1044 trial, dystrophin, Nanotrophin, NCT07587242, ekzon 51, AOC 1044 ilaç kodu); `holdout-queries.jsonl` **40 sorgu**; açık-dünya exact skorlama (`allowedDocsForExactQuery`).
- **Kalite (aktif snapshot):**
  - Hybrid: pozitif **100/100** (her dilde 10/10 = %100), exact **50/50** (yanlış exact **0**), ilgisiz boş **10/10**, olmayan NCT boş **10/10**, tıbbi öneri uyarısı **10/10**, invariant ihlali 0; p50 9,24 / p95 13,97 ms.
  - Semantic: 100/100, exact 48/50 (yanlış 0), ilgisiz 10/10, olmayan NCT 10/10.
  - Lexical-only fallback: 81/100 pozitif, exact 48/50 (yanlış 0), ilgisiz boş 6/10 (bilinen sınırlama), olmayan NCT 10/10; p50 0,82 / p95 2,37 ms.
  - Held-out: Hybrid **20/20 + 20/20**, Semantic 20/20 + 20/20, Lexical 19/20 + 19/20; ihlal 0.
- **API:** `src/server/app.js` (`createApp`, `validateSearchBody`, `createMemoryRateLimiter`), `src/server/index.js` (`buildRuntime`, `startServer`); `POST /api/search` (validation, 400/405/413/429/503, sanitize, no-store, rate limit, sorgu loglanmaz), `GET /health` (whitelist alanlar). `npm run start` eklendi. Model yoksa lexical-only başlatma + `mode:"lexical"`/`modelFallback:true` testli. API smoke (`phase3-api-smoke.json`): `/health` OK; warm p50 8,7 / p95 16,1 ms; RSS 540,2 MB / peak 583,9 MB.
- **Test / lint / audit:** `npm test` **107/107 PASS** (unit 61, integration 35, security 4, retrieval 7); `npm run lint` 0 hata; `npm audit` 0 açık. Yeni testler: `tests/unit/lexical-index.test.js`, `tests/integration/api.test.js`, güncel `tests/retrieval/queries.test.js`, `text.test.js`, `inventory.test.js`, `build.test.js`, `engine.test.js`.
- **Doküman / artifact:** `docs/phases/PHASE-3-SEARCH-REPORT.md`, `PHASE-3-PLAN.md`, `docs/phases/artifacts/phase3-*.json` (inventory, coverage, job-pages-pruned, index-build, index-verify, runtime-baseline, eval-summary, holdout-eval-summary, api-smoke); README, AGENTS, .env.example, source-access checklist güncellendi.

## Phase 1–2 özeti (tamamlandı, Gate 1–2 onaylı)

- Phase 1: model E5 q8, 100 doc örneklem, 120+20 sorgu, hybrid 70/70; warm p50 ~4 ms; cold RSS ~450 MB.
- Phase 2: tam envanter 9.230 (şimdi 9.150), 41.731 chunk (şimdi 41.336), `phase2-full-v1` snapshot, coverage 8/8, verify 21/21, artımlı/rollback testleri, 94 test.
- Raporlar: `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`, `docs/phases/PHASE-2-INDEXING-REPORT.md`.

## Deployment teşhisi (30 Aralık 2026) — düzeltme hazır, push onayı bekliyor

- **Başarısızlık nedeni:** Hostinger/panel build komutu `npm run index:sample` çalıştırıyor; bu Phase 1 demo aracı git dışı `local-data/sample-corpus.jsonl` (ve `model-cache/`) ister → ENOENT. Ayrıca uzak repo `b4bee8b` (Phase 2) olduğu için `npm run start` script'i ve API kodu henüz push edilmemişti; API ayrıca git dışı runtime verisi (`model-cache` + `local-data/index/phase3-full-v1`) ister. **`sample-corpus.jsonl` commit edilmesi yanlış çözümdür** (100 doc'luk demo; model yok; spec §7 runtime veri/model commit yasağı; üretim 9.150 doc `phase3-full-v1` kullanır).
- **Yapılan düzeltmeler (commit edilmedi):** `npm run build` güvenli build-check (`scripts/verify/build-check.mjs`; local-data/model-cache gerektirmez), `npm run deploy:package` (`scripts/deploy/package-runtime.mjs`; aktif snapshot + modeli doğrulayıp git dışı `runtime-package/` üretir, 16 dosya / 263,8 MB), `src/server/index.js` dostu "Active index snapshot is missing" mesajı, `build-sample-index.mjs` açıklayıcı hata, `.gitignore`'a `runtime-package/`, README + `docs/deployment/HOSTINGER.md` (TR) + AGENTS güncellemeleri.
- **Doğrulama:** Temiz klon simülasyonu (local-data/model-cache/runtime-package olmadan) → `npm ci` ✓, `npm run build` ✓, `runtime-package` ile `buildRuntime` → `/health` 200 (`phase3-full-v1`, 9150 doc, 41336 chunk, hybrid, modelReady true), arama ✓; runtime yoksa açıklayıcı hata ✓. Testler 107/107, lint 0.
- **Hostinger'da yapılacak:** Build command = `npm run build` (veya `npm ci`), Start command = `npm run start`, Node 24; `npm run deploy:package` çıktısını kalıcı sunucu klasörüne yükle; env: `HOST=0.0.0.0`, `PORT`, `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED=true`, `SEARCH_MODE=hybrid`, `RATE_LIMIT_*`, `MAX_BODY_BYTES`, `TRUST_PROXY=false`. Ayrıntı: `docs/deployment/HOSTINGER.md`.
- **Durum:** Phase 3 + deployment düzeltmeleri commit edilip push edildi (`9689e41`). Hostinger'da Build Command = `npm run build` (veya `npm ci`), Start Command = `npm run start` ayarlanmalı; `runtime-package/` (yerelde hazır, 263,8 MB) sunucuya yüklenip `DATA_DIR`/`MODEL_DIR` ayarlanmalı. Deploy kullanıcı tarafından yapılacak; Gate 3 onayı hâlâ bekliyor.

## Bekleyen işler / açık noktalar

- **Gate 3 onayı (PENDING):** arama kalitesi + API sözleşmesi + bellek/gecikme sonuçları.
- **Phase 3 commit + push onayı (PENDING):** değişiklikler commit edilmedi.
- **Phase 4 (başlamadı, Gate 3 sonrası):** Clinical Trials Hub, Duchenne Dictionary, Exon Deletion Tool entegrasyonları; mock/fixture + public sample + data contract testleri; 10 dil coverage/fallback; **CT/sözlük güncelleme tarihleri ve DT-DEC01 NCT'si için kaynak/export değerlendirmesi**; `PHASE-4-INTEGRATION-REPORT.md`.
- **Hostinger (canlı çalışıyor; üretim sertleştirmesi Phase 6):** Node 24; env: `HOST=0.0.0.0`, `PORT=3000`, `DATA_DIR`/`MODEL_DIR` → `/home/u574320886/dmdwarrior-ai-runtime`, `MODEL_ENABLED=true`, `SEARCH_MODE=hybrid`, `TRUST_PROXY=true`, rate limit 60/60 sn, max body 8192. Canlı süreç RSS ~453 MB. Canlı smoke (`docs/phases/artifacts/phase3-live-smoke.json`): `/health` 200, tr/zh/ar/en aramalar doğru, tıbbi öneri uyarısı, hava durumu no_results, boş sorgu/unsupported locale 400; yanıt süreleri ~80–390 ms. RAM/CPU/cron/disk limit değerleri hâlâ hPanel'den yazılı doğrulanmadı; staging yük testi Phase 6'da izinle yapılacak.
- **Phase 5 notu:** Arayüz header referansı `https://dmdwarrior.com/duchenne-exon-deletion-tool/`; 10 dil metinleri tarafımızca hazırlanıp onaya sunulacak.
- **Opsiyonel karar:** lexical-only fallback'te daha az sonuç/uyarı mi yoksa "service unavailable" mi tercih edilir (şu an dürüst mod bildirimiyle çalışıyor).

## Bilinen limitasyonlar / riskler

- Lexical-only fallback: 81/100 pozitif, ilgisiz 6/10 boş (tr/zh/es/fr sözcük çakışması); model erişilebilirken birincil yol hybrid (%100).
- API güvenliği temel seviyede: CORS yok, rate limit bellek-içi/tek süreç, gelişmiş DoS/abuse ve proxy güven sınırı Phase 6 kapsamında.
- Hostinger limitleri doğrulanmadı; ölçülen ~510 MB RSS / ~584 MB peak hedefin içinde görünüyor ancak staging yük testi yapılmadı.
- CT/sözlük/tool tarihleri yok (4.970 doc); DT-DEC01 (10 CT sayfası) NCT'si yok → Phase 4.
- Semantic-only modda 2/50 exact vakada beklenen trial sayfası 6. sırada (yanlış exact 0; hybrid 50/50).
- 8 dilde ana dil hakemliği yok; ilaç alias listesi 4 grupla sınırlı; chunk sınırı 5.
- Repo public; local-data/model-cache/.env git dışı; Phase 3 commit'inde sadece kod/doküman/artifact olacak.

## Sonraki güvenli adım

Ürün sahibi Gate 3 onayını ve Phase 3 commit/push onayını verir; ardından Phase 4 planı/onayı ile CT/Dictionary/Exon Tool entegrasyonları, tarih/NCT export değerlendirmesi ve `PHASE-4-INTEGRATION-REPORT.md` başlar. Hostinger limitleri geldiğinde staging/deploy planı netleşir. Onay olmadan commit/push/deploy/Phase 4 yok.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`, `PHASE-2-INDEXING-REPORT.md`, **`PHASE-3-SEARCH-REPORT.md`**
- `docs/phases/PHASE-3-PLAN.md`, `docs/phases/source-access-and-hosting-checklist.md`
- `docs/phases/artifacts/phase1-*.json`, `phase2-*.json`, `phase3-*.json`
- `src/server/*`, `src/search/*`, `tests/retrieval/queries.jsonl` (180), `holdout-queries.jsonl` (40)
- Git dışı: `model-cache/`, `local-data/` (records 9.150, inventory, snapshots `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, benchmark, coverage, raw cache)
