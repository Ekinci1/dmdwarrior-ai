# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 7 — Testing, Deployment & Monitoring (final faz)
- **Güncel durum:** **READY FOR REVIEW** (uçtan uca regression, kullanıcı regresyon düzeltmeleri, deployment/maintenance/rollback/risk dokümanları ve 24–72 saat izleme planı tamamlandı; Gate 7 final onayı + commit/push/deploy onayı bekleniyor)
- **Onay durumu:** Gate 1–6 onaylandı. **Gate 7 final onayı bekleniyor.** Phase 7 değişiklikleri commit/push/deploy edilmedi.
- **Maliyet:** 0 USD (yeni bağımlılık/servis/APM yok; doğrudan bağımlılıklar exact pinli)
- **Git / deploy:** Son committed & canlı kod Phase 6: `1b39006` + `c0c17e8` + docs `75f4d89`; Hostinger deploy `01a2c708-9b5f-7743-a9a7-7342e2705602`. **Canlı:** `https://ai.dmdwarrior.com` Phase 6 kodu + `phase4-full-v1` (9.030 doc / 40.736 chunk). **Phase 7 arama düzeltmeleri canlıda değil** (onay bekliyor). Cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint (Phase 7)

Phase 7 kapsamında kullanıcının bildirdiği üç arama örneği yeniden üretildi ve yerelde düzeltildi:
1. **`ali taghizadeh`** → kelime eşleşmesi güçlü ama semantik skor eşiğin hemen altında kaldığı için boş dönüyordu; lexical grace/rescue eklendi; artık en/tr'de ilgili WordPress postu **top-1**.
2. **`ENDEAVOR`** → doküman bazlı semantik filtre clinical trial sayfasını eliyordu (zh/ar'da toplam kapı da altındaydı); lexical rescue + rare-title match gate/boost eklendi; ilgili `clinical_trial:{locale}:elevidys-endeavor-phase-1-clinical-trial` sayfası **10 dilin tamamında top-5** içinde (zh/ar'da top-1); `ENDEAVOR klinik çalışması` tr da trial sayfasını içeriyor.
3. **`oğlum kabız oldu` / `kabızlığın çözümü`** → Türkçe konuşma dili `kabız` ile yayımlanmış `kabızlık` eşleşmiyor, semantik skor düşüktü; 10 dil için retrieval-only lay-term expansion (`src/search/expansions.js`) + title match eklendi; tr'de ikisi de `article:tr:constipation-in-duchenne-muscular-dystrophy` **top-1** (diğer 9 dildeki lay symptom sorguları ilgili yerel sayfayı top-5 içinde döndürüyor).

Ek olarak 93 kontrollük `verify:e2e`, 25 sorguluk kalıcı regresyon seti, 176 test, lint 0, build OK, ana 180 + held-out 40 + regresyon 25 değerlendirmeleri (regresyonsuz), app smoke 40/40, browser audit 116/116, security audit, model verify, snapshot verify 23/23, incremental dry-run 9030 skip, rollback listesi, deployment/maintenance/rollback/risk dokümanları ve 24–72 saat izleme planı tamamlandı. Canlı deploy onayı bekleniyor.

## Tamamlanan işler (Phase 7)

- **Arama düzeltmeleri (`src/search/engine.js`):** yeni varsayılan/opsiyonlar: `semanticLexicalGrace: 0.02`, `lexicalRescueMin: 0.8`, `lexicalRescueSemanticGrace: 0.05`, `titleMatchMaxDocs: 5`, `titleGateSemanticGrace: 0.08`, `titleDocSemanticGrace: 0.1`, `titleMatchBoost: 0.01`; doküman başlık token cache; rare-title match gate/boost; "tüm sorgu token'ları başlıkta" şartı ile jenerik kelimelerin (ör. hava durumu "tempo/tiempo") yanlış geçmesi engellendi; exact identifier guardrail'leri ve semantik/lexical-only davranış değişmedi.
- **Lay-term expansion (`src/search/expansions.js`):** 10 dilde konstipasyon konuşma dili kalıpları (`kabız`, `constipated`, `constipé`, `verstopft`, `estreñido`, `constipado` [pt], `запор`, `إمساك`, `便秘`, `कब्ज`) → ilgili locale'in kanonik terimi (`kabızlık`, `constipation`, `verstopfung`, `estreñimiento`, `constipação`, `запор`, `الإمساك`, `便秘`, `कब्ज`); yalnız retrieval/embedding için kullanılır; cevap metni üretmez; NCT/ekzon/ilaç exact sorgularına dokunmaz.
- **Testler:** `tests/unit/expansions.test.js` (3), `tests/integration/phase7-ranking.test.js` (4 sentetik: lexical grace, ENDEAVOR title rescue, TR lay expansion, ilgisiz sorgu boş); `tests/retrieval/phase7-regressions.jsonl` (25 sorgu); `scripts/verify/phase7-e2e.mjs` (93 kontrol); `scripts/verify/phase7-live-smoke.mjs` (deploy sonrası canlı smoke, henüz çalıştırılmadı).
- **Doğrulama sonuçları:**
  - `npm test` **176/176 PASS**; `npm run lint` 0; `npm run build` OK; `npm run security:audit` tüm kontroller PASS (`npm audit` 0 açık, secret 0, runtime outbound 0).
  - `npm run verify:e2e`: **93/93 PASS**, kullanıcı regresyonları **25/25** (en 4/4, tr 5/5, diğer 8 dil 2/2) → `docs/phases/artifacts/phase7-e2e-report.json`.
  - Ana 180 (`phase7-eval-summary.json`): hybrid pozitif **100/100**, exact **50/50** (yanlış 0), ilgisiz boş **10/10**, olmayan NCT **10/10**, tıbbi öneri **10/10**; semantic 100/100 + 48/50; lexical 81/100 + 48/50 + 6/10 (bilinen sınırlama).
  - Held-out 40 (`phase7-holdout-eval-summary.json`): hybrid **20/20 + 20/20**; semantic 20/20 + 20/20; lexical 19/20 + 19/20.
  - Regresyon değerlendirmesi (`phase7-regression-eval-summary.json`): **25/25** (tüm 10 dil); hybrid p50 13,3 / p95 20,0 ms.
  - `npm run verify:apps`: **40/40**; `npm run verify:ui`: **116/116** (CSP ihlali 0, 10 dil, 320/768/1280); `npm run verify:model`: OK; `npm run index:verify`: **23/23**; incremental dry-run (cached sitemaps): **9.030 skip / 0 action**; rollback list: aktif `phase4-full-v1`, yedekler `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1`.
- **Dokümanlar:** `docs/phases/PHASE-7-DEPLOYMENT-REPORT.md`; `docs/deployment/DEPLOYMENT.md` (yayın runbook'u), `MAINTENANCE.md` (bakım + 24–72 saat izleme planı + cron prosedürü), `ROLLBACK.md` (güncel), `RISK-REGISTER.md` (22 risk; R-21/R-22 eklendi); README/AGENTS/HOSTINGER/paket script'leri güncellendi (`verify:e2e`, `test:retrieval:regressions`).

## Phase 1–6 özeti (tamamlandı, Gate 1–6 onaylı — canlıda Phase 6 kodu)

- **Phase 1:** E5 q8 model, 100 doc örneklem; hybrid 70/70.
- **Phase 2:** tam envanter, `phase2-full-v1`, coverage 8/8, verify 21/21.
- **Phase 3:** WP page'leri çıkarıldı; kompakt lexical index; `phase3-full-v1`; API; canlıya alındı.
- **Phase 4:** CT/Dictionary/Exon Tool adapter'ları; `phase4-full-v1` (9.030 doc / 40.736 chunk); tip-duyarlı sıralama + sanitize metadata; canlı smoke 11/11.
- **Phase 5:** 10 dilli UI + lazy WordPress embed + preview; `phase5-live-smoke` 34/34; canlı commit `4668e16`/`2469197`.
- **Phase 6:** CORS allowlist, strict CSP/security headers, kill switch, concurrency/backpressure, timeout'lar, `public/` → `web/` statik sunum (Express), audit/pinleme, 0 USD; commit `1b39006` + CSP launcher fix `c0c17e8`; deploy `01a2c708-9b5f-7743-a9a7-7342e2705602`; canlı smoke **43/43**; RSS ~545 MB; local benchmark cold ~1,41 sn, warm p95 15,1 ms, conc 16 p95 101,7 ms, RSS 539 MB, peak 632 MB.

## Bekleyen işler / açık noktalar

- **Gate 7 final onayı (PENDING):** test sonuçları, kullanıcı regresyon düzeltmeleri, deployment/maintenance/rollback/risk dokümanları ve izleme planı.
- **Phase 7 commit + push + deploy onayı (PENDING):** değişiklikler çalışma ağacında; canlı hâlâ Phase 6 (`c0c17e8`). Deploy sonrası `node scripts/verify/phase7-live-smoke.mjs` ile 25 regresyon + sağlık/CORS/CSP/SEO canlıda doğrulanacak; kullanıcı örnekleri canlıda ancak o zaman düzelecek.
- **Staging yük testi (PENDING hedef):** ürün sahibi izni var (Phase 6), ancak canlı dışında tanımlı staging URL/ortamı yok; canlıya yük testi yapılmadı.
- **Gerçek WordPress staging + Core Web Vitals (PENDING):** CORS canlıda aktif/doğrulandı; gerçek `https://dmdwarrior.com` staging sayfasında embed + CWV ölçümü staging erişimiyle yapılacak.
- **Cron kurulumu (PENDING onay):** öneri ve komut MAINTENANCE.md'de; canlı cron kurulumu ayrı onay gerektirir.
- **Canlı kill switch / snapshot rollback tatbikatı (PENDING):** runbook hazır; onaylı bakım penceresinde uygulanabilir.
- **Hostinger limit doğrulaması (PENDING):** RAM/CPU/process/cron/disk değerleri hPanel'den yazılı doğrulanmadı.
- **Çeviri hakemliği (PENDING öneri):** 8 dil için ana dil konuşuru incelemesi yayın öncesi önerilir.

## Bilinen limitasyonlar / riskler

- Phase 7 arama düzeltmeleri canlıda değil: `ali taghizadeh` / `ENDEAVOR` (trial sayfası) / `oğlum kabız oldu` örnekleri canlıda onaylı deploy öncesi eski davranışta kalır (R-22).
- Lay-term expansion yalnız konstipasyon kategorisiyle sınırlı; başka konuşma dili terimleri için yeni kurallar eklenmeli (R-21).
- Phase 7 kalibrasyonu 180 + 40 + 25 sorgu setiyle doğrulandı; daha büyük gelecek setinde yeniden değerlendirilmeli.
- Staging yük testi ve gerçek WordPress staging/CWV yok; tek Node süreci + tek ONNX oturumu, bellek-içi rate limit, Hostinger idle restart (~1–2 sn init) ve 5 dk idle kapanma davranışı devam ediyor.
- Lexical-only fallback 81/100, ilgisiz boş 6/10 (bilinen sınırlama); model erişilebilirken hybrid %100.
- Risk register: `docs/deployment/RISK-REGISTER.md` (22 risk; R-03/R-06 kapasite, R-19 tatbikat, R-20 WP CWV, R-21 lay sorgu, R-22 Phase7 deploy).

## Sonraki güvenli adım

Ürün sahibi Gate 7 final onayını ve Phase 7 commit/push/deploy onayını verirse: değişiklikler commit edilip `origin/main`'e push edilir, Hostinger deploy sonrası `phase7-live-smoke.mjs` çalıştırılır (25 regresyon + güvenlik/CORS/CSP/SEO), kullanıcı örnekleri canlıda doğrulanır ve `PROJECT-STATUS.md`/rapor final duruma güncellenir. Staging yük testi için ayrı staging hedefi, gerçek WordPress staging + CWV ve cron kurulumu ayrı onaylarla planlanır. Onay olmadan commit/push/deploy/canlı değişiklik yok; yedi fazın final kabulü Gate 7 ile yapılır.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` … `PHASE-6-SECURITY-PERFORMANCE-REPORT.md`, **`PHASE-7-DEPLOYMENT-REPORT.md`**
- `docs/deployment/DEPLOYMENT.md`, `MAINTENANCE.md`, `ROLLBACK.md`, `RISK-REGISTER.md`, `HOSTINGER.md`, `WORDPRESS-EMBED.md`
- `docs/phases/artifacts/phase7-e2e-report.json`, `phase7-eval-summary.json`, `phase7-holdout-eval-summary.json`, `phase7-regression-eval-summary.json`
- `src/search/engine.js`, `src/search/expansions.js`, `src/server/*`, `web/*`
- `tests/unit/expansions.test.js`, `tests/integration/phase7-ranking.test.js`, `tests/retrieval/phase7-regressions.jsonl`, `tests/security/security.test.js`, `tests/ui/*`
- `scripts/verify/phase7-e2e.mjs`, `scripts/verify/phase7-live-smoke.mjs`, `scripts/verify/phase6-security-audit.mjs`, `scripts/benchmark/phase6-benchmark.mjs`
- Git dışı: `model-cache/`, `local-data/` (records 9.030, inventory 9.030, snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, benchmark, coverage, verify)
