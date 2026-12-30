# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 7 — Testing, Deployment & Monitoring (final faz)
- **Güncel durum:** **COMPLETED — APPROVED & DEPLOYED (Gate 7 final onayı)** — yedi fazın tamamı tamamlandı; Phase 7 değişiklikleri canlıda ve canlı smoke 35/35 PASS.
- **Onay durumu:** Gate 1, 2, 3, 4, 5, 6 ve **Gate 7 final onayı verildi.** Phase 7 commit `27d5b79` `origin/main`'e push edildi ve canlıya deploy edildi.
- **Maliyet:** 0 USD (yeni bağımlılık/servis/APM yok; doğrudan bağımlılıklar exact pinli; ücretsiz izleme yöntemleri)
- **Git / deploy:** Phase 1 `8a0f590`, Phase 2 `b4bee8b`, Phase 3 `9689e41` → `cc2b2f6`, Phase 4 `df7ff27` + `c57b503`, Phase 5 `4668e16` + `2469197`, Phase 6 `1b39006` + `c0c17e8` + `75f4d89`, **Phase 7 `27d5b79`** → `origin/main`. **Canlı:** `https://ai.dmdwarrior.com` Phase 7 kodu (Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60`) + `phase4-full-v1` (9.030 doc / 40.736 chunk, model ready). Canlı smoke **35/35 PASS** (`docs/phases/artifacts/phase7-live-smoke.json`). Cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint (Phase 7 — final)

Phase 7 tamamlandı, Gate 7 onaylandı ve canlıya alındı. Kullanıcının bildirdiği üç arama örneği düzeltildi ve canlıda doğrulandı:
- **`ali taghizadeh`** (en/tr) → ilgili WordPress postu **top-1** (`article:{en|tr}:ali-taghizadeh-announces-dmd-anka-mrna-therapy-currently-in-clinical-trial-in-turkiye`).
- **`ENDEAVOR`** → `clinical_trial:{locale}:elevidys-endeavor-phase-1-clinical-trial` **10 dilin tamamında** sonuçlarda (zh/ar top-1; en/tr live 2.); `ENDEAVOR klinik çalışması` (tr) trial sayfasını içeriyor.
- **`oğlum kabız oldu` / `kabızlığın çözümü`** (tr) → `article:tr:constipation-in-duchenne-muscular-dystrophy` **top-1**; diğer 9 dildeki lay symptom sorguları ilgili yerel constipation sayfasını top-5 içinde döndürüyor.

Yerel doğrulamalar: `npm test` **176/176 PASS**, lint 0, build OK, `verify:e2e` **93/93 + 25/25 regresyon**, main 180 **100/100 / 50/50 / 10/10 / 10/10 / 10/10**, holdout 40 **20/20 + 20/20**, regresyon eval **25/25**, `verify:apps` 40/40, `verify:ui` 116/116, `security:audit` PASS, `index:verify` 23/23. Canlı deploy sonrası `phase7-live-smoke.json` **35/35 PASS**. Yedi faz tamamlandı; kalan işler ayrı onaylı operasyonel bakım/yenileme faaliyetleridir.

## Tamamlanan işler (Phase 7)

- **Arama iyileştirmeleri (`src/search/engine.js`):** `semanticLexicalGrace: 0.02`, `lexicalRescueMin: 0.8`, `lexicalRescueSemanticGrace: 0.05`, `titleMatchMaxDocs: 5`, `titleGateSemanticGrace: 0.08`, `titleDocSemanticGrace: 0.1`, `titleMatchBoost: 0.01`; doküman başlık token cache; rare-title match gate/boost; jenerik kelimelerin yanlış geçmemesi için tam-başlık eşleşmesi şartı; exact identifier guardrail'leri ve semantik/lexical-only davranış korundu.
- **Lay-term expansion (`src/search/expansions.js`):** 10 dilde konstipasyon konuşma dili kalıpları (`kabız`, `constipated`, `constipé`, `verstopft`, `estreñido`, `constipado` [pt], `запор`, `إمساك`, `便秘`, `कब्ज`) → ilgili locale kanonik terimi; yalnız retrieval/embedding için; cevap metni üretmez.
- **Testler:** `tests/unit/expansions.test.js` (3), `tests/integration/phase7-ranking.test.js` (4), `tests/retrieval/phase7-regressions.jsonl` (25 sorgu), `scripts/verify/phase7-e2e.mjs` (93 kontrol), `scripts/verify/phase7-live-smoke.mjs` (canlı 35 kontrol, deploy sonrası çalıştırıldı).
- **Sonuçlar:** ana 180 hybrid **100/100** pozitif · **50/50** exact (yanlış 0) · **10/10** ilgisiz boş · **10/10** olmayan NCT · **10/10** tıbbi uyarı; held-out 40 **20/20 + 20/20**; regresyon 25/25 (10 dil); lexical fallback 81/100 + 48/50 + 6/10 (bilinmeyen sınırlama); p50 ~13,3 / p95 ~20,0 ms regresyon setinde.
- **Canlı doğrulama:** Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60` başarılı; console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`; `https://ai.dmdwarrior.com/health` 200; `/` 200 noindex/CSP/no-store; `/ui/app.css` + `Origin: https://dmdwarrior.com` ACAO + cache; CORS preflight 204/403; `phase7-live-smoke.json` **35/35 PASS** (25 regresyon + health/root/robots/preview/static/CORS/validation/medical advice/no_results); kullanıcı örnekleri canlıda doğrulandı (ali top-1, ENDEAVOR trial tüm dillerde, kabızlık tr top-1).
- **Operasyon dokümanları:** `docs/phases/PHASE-7-DEPLOYMENT-REPORT.md`; `docs/deployment/DEPLOYMENT.md` (yayın runbook'u), `MAINTENANCE.md` (bakım + 24–72 saat izleme planı + cron prosedürü), `ROLLBACK.md` (güncel), `RISK-REGISTER.md` (22 risk; R-21 izleniyor, R-22 kapatıldı); README/AGENTS/HOSTINGER güncel.

## Phase 1–6 özeti (tamamlandı, Gate 1–6 onaylı — canlı geçmişi)

- **Phase 1:** E5 q8 model, 100 doc örneklem; hybrid 70/70.
- **Phase 2:** tam envanter, `phase2-full-v1`, coverage 8/8, verify 21/21.
- **Phase 3:** WP page'leri çıkarıldı; kompakt lexical index; `phase3-full-v1`; API; canlıya alındı.
- **Phase 4:** CT/Dictionary/Exon Tool adapter'ları; `phase4-full-v1` (9.030 doc / 40.736 chunk); tip-duyarlı sıralama + sanitize metadata; canlı smoke 11/11.
- **Phase 5:** 10 dilli UI + lazy WordPress embed + preview; 34/34 live smoke; commit `4668e16`.
- **Phase 6:** CORS allowlist, strict CSP/security headers, kill switch, concurrency/backpressure, timeout'lar, `public/` → `web/` statik sunum, audit/pinleme, 0 USD; commit `1b39006` + `c0c17e8`; deploy `01a2c708-9b5f-7743-a9a7-7342e2705602`; canlı smoke 43/43; yerel benchmark cold ~1,41 sn, warm p95 15,1 ms, conc 16 p95 101,7 ms, RSS 539 MB, peak 632 MB.

## Bekleyen operasyonel işler (ayrı onay/hedef gerektirir — yeni faz değil)

- **24–72 saat izleme planı:** `MAINTENANCE.md` uygulanacak (sağlık, hata oranı, p95, RSS/CPU, cron durumu; ham sorgu yok).
- **Staging yük testi:** Ürün sahibi izni var, ancak ayrı staging URL/ortamı tanımlı değil; canlıya yük testi yapılmadı. Staging hedefi sağlanınca kısa normal/peak testi + abort sınırları çalıştırılacak.
- **Gerçek WordPress staging + Core Web Vitals:** CORS canlıda aktif/doğrulandı; gerçek `https://dmdwarrior.com` staging sayfasında widget embed + CWV ölçümü staging erişimiyle yapılacak.
- **Cron kurulumu:** Öneri ve komut `MAINTENANCE.md`'de; Hostinger cron kurulumu ayrı onay gerektirir. Dry-run 9.030 skip / 0 action doğrulandı.
- **Canlı kill switch / snapshot rollback tatbikatı:** Runbook hazır; onaylı bakım penceresinde uygulanabilir.
- **Hostinger limit doğrulaması:** RAM/CPU/process/cron/disk değerleri hPanel'den yazılı doğrulanmalı.
- **Çeviri hakemliği:** 8 dil için ana dil konuşuru incelemesi yayın sonrası iyileştirme olarak önerilir.

## Bilinen limitasyonlar / riskler

- `src/search/expansions.js` şu an yalnız konstipasyon kategorisini kapsıyor; başka konuşma dili terimleri için yeni kurallar eklenmeli ve 180 + 40 + 25 setleriyle doğrulanmalı (R-21).
- Phase 7 kalibrasyonu 180 + 40 + 25 sorgu setiyle doğrulandı; ilerideki sıralama değişiklikleri aynı testlerle yeniden doğrulanmalı.
- Staging yük testi ve gerçek WordPress staging/CWV yok; tek Node süreci + tek ONNX oturumu, bellek-içi rate limit (restart'ta sıfırlanır), Hostinger idle kapanması (~1–2 sn init) devam ediyor.
- Lexical-only fallback 81/100, ilgisiz boş 6/10 (bilinen sınırlama); model erişilebilirken hybrid %100.
- Canlı kill switch/rollback tatbikatı yapılmadı; runbook hazır. Hostinger limitleri yazılı doğrulanmadı.
- Risk register: `docs/deployment/RISK-REGISTER.md` (22 risk).

## Sonraki güvenli adım

Yedi faz tamamlandı ve Gate 7 onaylandı; yeni faz/otomatik geliştirme yok. Bundan sonraki tüm işler ürün sahibinin ayrı onayıyla operasyonel bakım/yenileme olarak yürütülür: ilk 24–72 saat `MAINTENANCE.md` izleme planı, staging yük testi hedefi, gerçek WordPress staging/CWV ölçümü, cron kurulumu, canlı rollback/kill-switch tatbikatı ve içerik/snapshot güncellemeleri (`DEPLOYMENT.md` + `ROLLBACK.md` + `MAINTENANCE.md`).

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` … `PHASE-7-DEPLOYMENT-REPORT.md`
- `docs/deployment/DEPLOYMENT.md`, `MAINTENANCE.md`, `ROLLBACK.md`, `RISK-REGISTER.md`, `HOSTINGER.md`, `WORDPRESS-EMBED.md`
- `docs/phases/artifacts/phase7-live-smoke.json`, `phase7-e2e-report.json`, `phase7-eval-summary.json`, `phase7-holdout-eval-summary.json`, `phase7-regression-eval-summary.json`
- `src/search/engine.js`, `src/search/expansions.js`, `src/server/*`, `web/*`
- `tests/unit/expansions.test.js`, `tests/integration/phase7-ranking.test.js`, `tests/retrieval/phase7-regressions.jsonl`, `tests/security/security.test.js`, `tests/ui/*`
- `scripts/verify/phase7-e2e.mjs`, `scripts/verify/phase7-live-smoke.mjs`, `scripts/verify/phase6-security-audit.mjs`, `scripts/benchmark/phase6-benchmark.mjs`
- Git dışı: `model-cache/`, `local-data/` (records 9.030, inventory 9.030, snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, benchmark, coverage, verify)
