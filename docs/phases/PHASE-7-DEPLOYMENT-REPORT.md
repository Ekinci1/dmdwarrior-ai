# Phase 7 — Testing, Deployment & Monitoring Report

| Alan | Değer |
|---|---|
| Phase | Phase 7 — Testing, Deployment & Monitoring (final phase) |
| Date | 30 Aralık 2026 |
| Status | **COMPLETED — APPROVED & DEPLOYED** |
| Product owner approval | **APPROVED (Gate 7 final, 30 Aralık 2026)** |
| Scope | Final uçtan uca regression, kullanıcı bildirimli arama düzeltmeleri, 10 dil/4 kaynak testleri, API/UI/SEO/CORS/CSP smoke, cron dry-run, rollback listesi, deployment/maintenance/rollback runbook'ları, 24–72 saat izleme planı |
| User-reported regressions | **3/3 fixed & verified live** — "ali taghizadeh", "ENDEAVOR" (trial page in all 10 locales), `oğlum kabız oldu` / `kabızlığın çözümü` (tr constipation page) |
| Tests | `npm test` **176/176 PASS** (169 + 7 new Phase 7 tests), lint 0, build OK, `security:audit` all pass |
| E2E (`npm run verify:e2e`) | **93/93 PASS**; user regression suite **25/25 PASS** (`phase7-e2e-report.json`) |
| Retrieval | Main 180: hybrid **100/100** pos · **50/50** exact (0 wrong) · **10/10** irrelevant empty · **10/10** absent NCT · **10/10** advice; holdout 40: **20/20 + 20/20**; regressions 25: **25/25** |
| Other audits | App smoke **40/40**, browser audit **116/116**, model verify OK, snapshot verify **23/23**, incremental dry-run 9.030 skip / 0 action |
| Cost | **0 USD** (no new deps/services; all direct deps pinned open source; no paid monitoring) |
| Git / deploy | Phase 7 commit `27d5b79` pushed to `origin/main`; Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60` successful; live smoke **35/35 PASS** (`phase7-live-smoke.json`) |
| Gate 7 | **APPROVED — yedi faz tamamlandı** (canlı operasyonel takip: MAINTENANCE.md) |

---

## 1. Phase, date, status

- **Faz:** Phase 7 — Testing, Deployment & Monitoring (yedi fazlı planın son fazı).
- **Tarih:** 30 Aralık 2026.
- **Durum:** COMPLETED — Gate 7 ürün sahibi tarafından onaylandı (30 Aralık 2026); commit/push/deploy onaylandı. Phase 7 commit `27d5b79` push edildi, Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60` başarılı; canlı smoke **35/35 PASS** (25 kullanıcı regresyonu + sağlık/CORS/CSP/SEO/validation/advice). Uçtan uca regression, üç arama örneği düzeltmesi, runbook'lar ve 24–72 saat izleme planı tamamlandı; yedi faz kapandı.
- **Ön koşul:** Gate 6 onaylandı; Phase 6 canlıya deploy edildi (`1b39006`, `c0c17e8`; docs `75f4d89`). Phase 7 ürün sahibi talebiyle başladı (`Phase 7 aşağıdaki testleri de yap` + üç örnek sorgu).
- **Canlı doğrulama:** `https://ai.dmdwarrior.com` artık Phase 7 kodunu (`27d5b79`) çalıştırıyor; `ali taghizadeh` (en/tr) ilgili WordPress postunu top-1 döndürüyor, `ENDEAVOR` ilgili trial sayfasını 10 dilde sonuçlara dahil ediyor (zh/ar'da top-1), `oğlum kabız oldu` ve `kabızlığın çözümü` tr'de constipation sayfasını top-1 döndürüyor. Canlı smoke 35/35 PASS; console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`.

---

## 2. User-reported regressions — root cause & fix

Kullanıcı üç örnek bildirdi; tümü yerel snapshot (`phase4-full-v1`, 9.030 doc) üzerinde yeniden üretildi, kök nedeni bulundu ve düzeltildi:

| Örnek | Canlı/önceki davranış | Kök neden | Düzeltme | Sonuç (yerel) |
|---|---|---|---|---|
| `"ali taghizadeh"` (WordPress postu) | `no_results` | Makale semantik skoru `0.839` (en eşiği `0.84`) / `0.846` (tr eşiği `0.85`) — eşiğin hemen altında; lexical BM25 çok güçlü (`11.35`, 2/2 terim) ama hybrid kapı semantik eşiğe bağlıydı | Phase 7 lexical grace (`semanticLexicalGrace=0.02`) + lexical rescue (`lexNorm >= 0.8`, `semanticMin - 0.05` içinde) | `article:en:ali-taghizadeh-announces-dmd-anka-mrna-therapy-currently-in-clinical-trial-in-turkiye` (tr'de ilgili tr sayfası) **top-1** |
| `"ENDEAVOR"` | Yalnız 1 post; `clinical_trial:en:elevidys-endeavor-phase-1-clinical-trial` yok | Toplam semantik eşik geçiliyordu ama **doküman bazlı** `sem < semanticMin` filtresi trial sayfasını (`~0.835`) eliyordu; zh/ar gibi dillerde toplam skor da eşiğin altında kalıyordu (`0.832` vs zh `0.88`) | Doküman bazlı lexical rescue + **rare title match** (`titleMatchMaxDocs=5`), tam-başlık eşleşmesi gate'i (`titleGateSemanticGrace=0.08`, `titleDocSemanticGrace=0.1`) ve küçük başlık boost'u (`0.01`) | `ENDEAVOR` **10 dilin tamamında** ilgili `clinical_trial:{locale}:elevidys-endeavor-phase-1-clinical-trial` sayfasını top-5 içinde döndürüyor; `ENDEAVOR klinik çalışması` (tr) da trial sayfasını içeriyor |
| `"oğlum kabız oldu"` / `"kabızlığın çözümü"` | İlki `no_results`; ikincisi çalışıyordu | Konuşma dilindeki `kabız` kökü, yayımlanmış `kabızlık` başlığıyla lexical eşleşmiyor; semantik skor `0.799` tr eşiği `0.85` altında | 10 dil için curated **lay-term query expansion** (`src/search/expansions.js`: `kabız` → `kabızlık`, `constipated` → `constipation`, `verstopft` → `verstopfung`, …; yalnız retrieval için, cevap metni üretmez) + rare title match/boost | tr'de her iki sorgu da `article:tr:constipation-in-duchenne-muscular-dystrophy` **top-1**; diğer 9 dildeki lay symptom sorguları da ilgili yerel `constipation-in-duchenne-muscular-dystrophy` sayfasını top-5 içinde döndürüyor |

**Regresyon koruması:**
- `tests/retrieval/phase7-regressions.jsonl` — 25 etiketli sorgu (Ali Taghizadeh en/tr, ENDEAVOR 10 dil + tr cümle, 10 dil constipation lay phrase); evaluate sonucu **25/25**.
- `tests/unit/expansions.test.js` — 3 test (TR/EN/10 dil expansion, ilgisiz/exact sorgulara dokunmama).
- `tests/integration/phase7-ranking.test.js` — 4 sentetik test (lexical grace, title rescue ile ENDEAVOR trial, lay expansion, ilgisiz sorgu boş kalır).
- Ana 180 + held-out 40 setlerinde regresyon yok (aşağıda).

---

## 3. Scope completed

| İş | Durum | Özet |
|---|---|---|
| Phase 7 kullanıcı regresyonları | Tamam (yerel) | 3 örnek için kök neden + düzeltme + 25 sorguluk kalıcı regresyon seti; ana/held-out kalite korundu |
| Uçtan uca regression (`npm run verify:e2e`) | Tamam | 93 kontrol: health/root/robots/preview/statik başlıklar+CORS, 10 locale JSON (42 anahtar, ar rtl), CORS preflight 204/403/ACAO, API validation 405/400/413/JSON/content-type/extra key/limit, 10 dil × kaynak türleri (article/CT/dictionary/tool), exact NCT guardrail, 10 dil medical advice notice, no_results, 25 kullanıcı regresyonu, privacy no-store/no-cookie/no-echo, incremental dry-run, rollback list, snapshot verify |
| Ana + held-out retrieval | Tamam | 180 sorgu: hybrid 100/100, 50/50, 10/10, 10/10, 10/10; lexical 81/100 + 48/50, 6/10; semantic 100/100 + 48/50; held-out 20/20 + 20/20 |
| App smoke + UI browser audit | Tamam | `verify:apps` 40/40; `verify:ui` 116/116 (10 dil, 320/768/1280, RTL, klavye, CSP ihlali 0, Web Vitals) |
| Cron / incremental dry-run | Tamam (yerel) | `--cached-sitemaps --dry-run`: 9.030 skip, 0 ekleme/refresh/remove; lock/checkpoint/removal testleri mevcut; canlı cron kurulmadı (ayrı onay gerekli) |
| Rollback listesi / snapshot | Tamam | Aktif `phase4-full-v1`; `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1` mevcut; `index:verify` 23/23; `ROLLBACK.md` güncel |
| Deployment / maintenance / rollback runbook'ları | Tamam | `docs/deployment/DEPLOYMENT.md`, `MAINTENANCE.md`, `ROLLBACK.md`, `RISK-REGISTER.md` güncel |
| 24–72 saat izleme planı | Tamam | MAINTENANCE.md: sağlık, hata oranı, p95, RSS/CPU, no-result (toplam), cron durumu, alarm/geri dönüş eşikleri; ham sorgu yok, 0 USD |
| Canlı deploy + live smoke | **Tamam** | Commit `27d5b79` deploy edildi (`01a2c72a-4837-75ca-98b1-65512e192c60`); `phase7-live-smoke.json` **35/35 PASS** (25 regresyon + sağlık/SEO/CORS/CSP/preview/validation/advice/no-results); kullanıcı örnekleri canlıda doğrulandı |
| Gerçek WordPress staging + CWV + ayrı staging yük testi + cron kurulumu | **PENDING (ayrı onay/hedef)** | CORS canlıda aktif ve doğrulandı; gerçek WordPress staging sayfasında embed/CWV, ayrı staging ortamında yük testi ve Hostinger cron kurulumu ayrı ürün sahibi onayı/ortamı gerektiriyor; canlıya yük testi yapılmadı |

---

## 4. Changed / added files (Phase 7, not committed)

**Yeni**
- `src/search/expansions.js` — 10 dil lay-term constipation expansion (retrieval-only)
- `tests/unit/expansions.test.js`
- `tests/integration/phase7-ranking.test.js`
- `tests/retrieval/phase7-regressions.jsonl` (25 sorgu)
- `scripts/verify/phase7-e2e.mjs`, `scripts/verify/phase7-live-smoke.mjs`
- `docs/phases/PHASE-7-DEPLOYMENT-REPORT.md`
- `docs/deployment/DEPLOYMENT.md`, `docs/deployment/MAINTENANCE.md`
- `docs/phases/artifacts/phase7-e2e-report.json`, `phase7-eval-summary.json`, `phase7-holdout-eval-summary.json`, `phase7-regression-eval-summary.json`

**Güncellenen**
- `src/search/engine.js` — Phase 7 lexical grace, lexical rescue, rare-title match gate/boost, expansion entegrasyonu (başlık token cache dahil)
- `package.json` — `verify:e2e`, `test:retrieval:regressions`; `test:retrieval` artifact adı `phase7-eval-summary.json`
- `docs/deployment/ROLLBACK.md`, `docs/deployment/RISK-REGISTER.md` (R-03 güncel, R-21/R-22 eklendi)
- `README.md`, `AGENTS.md`, `PROJECT-STATUS.md`, `docs/deployment/HOSTINGER.md`
- Güncel artifact'lar: `phase5-ui-browser-audit.json` (116/116 + Web Vitals), `phase5-ui-benchmark.json`, `phase4-app-smoke.json` (40/40)

---

## 5. Evidence / measurements

| Komut | Sonuç |
|---|---|
| `npm test` | **176/176 PASS** (önceki 169 + expansions 3 + phase7 ranking 4) |
| `npm run lint` | 0 hata |
| `npm run build` | OK |
| `npm run security:audit` | Tüm kontroller PASS; `npm audit` 0 açık; secret 0; outbound 0 |
| `npm run verify:e2e` | **93/93 PASS**; kullanıcı regresyonları **25/25** (per-locale en 4/4, tr 5/5, diğer 8 dil 2/2) |
| `npm run test:retrieval` (phase7-eval-summary) | hybrid: pos 100/100 · exact 50/50 (0 wrong) · irrelevant 10/10 · absent NCT 10/10 · medical advice 10/10; semantic 100/100 + 48/50; lexical 81/100 + 48/50 + 6/10 |
| `npm run test:retrieval:holdout` | hybrid 20/20 + 20/20; semantic 20/20 + 20/20; lexical 19/20 + 19/20 |
| `npm run test:retrieval:regressions` | **25/25** (tüm 10 dilde) |
| `npm run verify:apps` | 40/40 |
| `npm run verify:ui` | 116/116; CSP ihlali 0; Web Vitals: desktop FCP/LCP 44 ms, CLS 0; tr mobile 320 CLS 0,0247; preview lazy 52 ms / CLS 0,0199 |
| `npm run verify:model` | OK (384 dim, normlar 1, offline model) |
| `npm run index:verify` | 23/23 PASS (`phase4-full-v1`) |
| Incremental dry-run (`--cached-sitemaps --dry-run`) | 9.030 skip, 0 add/refresh/verify_removed; süre ~3 sn |
| Rollback list | current `snapshots/phase4-full-v1`; yedekler `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1` |

**Kullanıcı regresyonu örnek çıktıları (yerel API):**
- `{"query":"ali taghizadeh","locale":"en"}` → top: `article:en:ali-taghizadeh-announces-dmd-anka-mrna-therapy-currently-in-clinical-trial-in-turkiye` (1 sonuç).
- `{"query":"ENDEAVOR","locale":"en"}` → 3 sonuç; 2. sırada `clinical_trial:en:elevidys-endeavor-phase-1-clinical-trial`; `tr` → 2 sonuç (trial 2. sırada); `zh`/`ar` → trial top-1; diğer 6 dilde top-5 içinde.
- `{"query":"ENDEAVOR klinik çalışması","locale":"tr"}` → 5 sonuç; 3. sırada `clinical_trial:tr:elevidys-endeavor-phase-1-clinical-trial`.
- `{"query":"oğlum kabız oldu","locale":"tr"}` → top: `article:tr:constipation-in-duchenne-muscular-dystrophy`.
- `{"query":"kabızlığın çözümü","locale":"tr"}` → top: `article:tr:constipation-in-duchenne-muscular-dystrophy` (1 sonuç).

---

## 6. Acceptance criteria

| Kriter | Durum | Gerekçe |
|---|---|---|
| Kullanıcı tarafından onaylanmış canlı URL çalışıyor, 10 dilde end-to-end smoke test geçiyor | **PASS** | Phase 7 commit `27d5b79` canlıya deploy edildi (`01a2c72a-4837-75ca-98b1-65512e192c60`); `phase7-live-smoke.json` **35/35 PASS** — 25 regresyon 10 dilde (Ali Taghizadeh, ENDEAVOR 10 dil, constipation lay phrase 10 dil) + `/health` 200 phase4/9030/modelReady + CORS preflight/statik başlıklar/CSP/SEO + validation/advice/no_results. Yerel `verify:e2e` 93/93. |
| Kaynak linkleri gerçek ve ulaşılabilir, güncel indeks kullanılabiliyor | **PASS (yerel/mevcut canlı)** | Tüm sonuç URL'leri `https://dmdwarrior.com` allowlist + `validateResultUrl` testli; snapshot `phase4-full-v1` verify 23/23; canlı `/health` ve Phase 6 smoke gerçek URL'leri doğruladı. |
| Ana site ve üç araç etkilenmiyor; performans bütçesi korunuyor | **PASS (canlı AI) / PENDING (gerçek WordPress staging)** | Canlı WordPress tema/plugin/DB değişmedi; AI servisi ayrı subdomain; Phase 6 bütçesi içinde (warm p95 15 ms, RSS 539 MB); lazy embed 9.324 B / 3.214 B gzip; gerçek WordPress staging CWV ölçümü staging erişimiyle yapılacak. |
| Cron başarı/failure, canlı fallback, rollback ve kill switch doğrulandı | **PASS (test/dry-run) / PENDING (canlı cron kurulumu + canlı tatbikat)** | Incremental dry-run 9.030 skip/0 hata; rollback listesi ve snapshot verify OK; lexical fallback + kill switch yerel testli; canlı cron ayrı onayla kurulacak, canlı kill switch/rollback tatbikatı onaylı bakım penceresinde yapılacak. |
| Lansman sonrası izleme planı, değişen dosyalar, sürüm/commit, bağımlılıklar ve bilinen sınırlamalar kayıtlı | **PASS (plan) / PENDING (commit)** | MAINTENANCE.md 24–72 saat planı, alarm ve rollback eşikleri; değişen dosyalar bu raporda; bağımlılıklar pinli/audit 0; commit/push Gate 7 onayına bağlı. |
| Ek ücretli servis kullanılmadı | **PASS** | 0 USD; yeni bağımlılık/servis yok; ücretsiz Hostinger/GitHub mevcut plan; ücretsiz manuel/HTTP sağlık kontrolü. |

---

## 7. Risks and limitations

- **Phase 7 düzeltmeleri canlıda doğrulandı:** Commit `27d5b79` deploy edildi; canlı smoke 35/35 PASS, kullanıcı örnekleri canlıda düzeldi (R-22 kapandı). Gelecekteki sıralama/expansion değişikliklerinde 180 + 40 + 25 sorgu seti ve `verify:e2e` yeniden çalıştırılmalı (R-21 izleniyor).
- **Staging yük testi:** Ürün sahibi Phase 6'da izin verdi, ancak canlı dışında ayrı staging URL/ortamı yok; canlıya yük testi yapılmadı (AGENTS). Gerçek staging yük testi için hedef ortam bilgisi gerekli.
- **Gerçek WordPress staging / Core Web Vitals:** CORS canlıda aktif ve doğrulandı; gerçek WordPress sayfasına embed ve CWV ölçümü yapılmadı (staging sayfası/erişimi gerekli).
- **Cron kurulumu:** Öneri ve komut MAINTENANCE.md'de; Hostinger cron kurulumu canlı değişiklik olduğu için onay bekliyor. Kurulmadan önce dry-run/lock davranışı doğrulandı.
- **Lay-term expansion kapsamı:** Şu an konstipasyon (10 dil) ile sınırlı; başka symptom/konuşma dili terimleri için yeni `QUERY_EXPANSIONS` kuralları eklenmeli (mevcut kurallar `src/search/expansions.js`).
- **Phase 7 kalibrasyonu:** `semanticLexicalGrace 0.02`, `lexicalRescueMin 0.8`, `lexicalRescueSemanticGrace 0.05`, `titleMatchMaxDocs 5`, `titleGateSemanticGrace 0.08`, `titleDocSemanticGrace 0.1`, `titleMatchBoost 0.01` 180 + 40 + 25 sorgu setiyle doğrulandı; daha büyük gelecek setinde yeniden değerlendirilmeli.
- **Bilinen mevcut sınırlamalar:** tek Node süreci + tek ONNX oturumu, bellek-içi rate limit, Hostinger idle restart, 8 dilde ana dil hakemliği yok, lexical-only fallback 81/100, gerçek WP staging CWV yok (bkz. RISK-REGISTER.md).
- **Phase 7 deploy ve Gate 7 onayı olmadan** canlı değişiklik/commit/push yapılmayacak; canlı mevcut Phase 6 kararlı çalışmaya devam ediyor.

---

## 8. Cost

- **0 USD** ek maliyet; yeni npm bağımlılığı yok (doğrudan bağımlılıklar exact pinli: Apache-2.0/MIT); ücretli API/GPU/APM/analitik/CDN yok.
- İzleme planı Hostinger hPanel/LiteSpeed mevcut kaynakları + ücretsiz manuel/HTTP sağlık kontrolü ile yapılır.
- Maliyet artışı tespit edilirse yayın durdurulur (No-Go) veya ücretsiz tasarım revizyonu ürün sahibine sunulur.

---

## 9. Security / privacy impact

- Phase 7 değişiklikleri yalnızca retrieval/ranking + test/doküman; yeni API yüzeyi, secret, dış ağ çağrısı, çerez veya log yoktur.
- Expansion yalnızca retrieval için sorgu metnine kanonik terim ekler; kullanıcıya üretilen cevap/öneri metni yoktur; exact identifier guardrail'leri (NCT/ekzon/ilaç) değişmedi.
- Tüm Phase 6 güvenlik önlemleri (CORS allowlist, CSP, kill switch, rate limit, backpressure, no-store, offline model) korunuyor; `security:audit` ve 15 güvenlik testi hâlâ PASS.
- Kullanıcı sorguları loglanmaz; `phase7-e2e-report.json` yalnızca test sorgularını ve sentetik sonuçları içerir (gerçek hasta verisi yok).

---

## 10. Deployment / Git state and next action

- **Git:** Phase 7 commit `27d5b79` (`feat(phase7): improve natural-language retrieval and add final regression suite`) `origin/main`'e push edildi; onay/canlı smoke kaydı ayrı doküman commit'indedir.
- **Deploy:** Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60`: build/publish/restart OK; console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`; canlı `https://ai.dmdwarrior.com` Phase 7 kodunu çalıştırıyor. Live smoke `docs/phases/artifacts/phase7-live-smoke.json`: **35/35 PASS** — `ali taghizadeh` (en/tr) → ilgili post top-1; `ENDEAVOR` → trial sayfası 10 dilde top-5 (zh/ar top-1); `ENDEAVOR klinik çalışması` tr → trial sonuçlarda; `oğlum kabız oldu` / `kabızlığın çözümü` tr → constipation sayfası top-1; diğer 9 dil lay phrase → ilgili yerel constipation sayfası top-5.
- **Operasyonel takip (ayrı onaylarla):** ilk 24–72 saat MAINTENANCE.md izleme planı uygulanır; staging yük testi için ayrı staging hedefi, gerçek WordPress staging + CWV ölçümü ve Hostinger cron kurulumu ayrı ürün sahibi onayıyla yapılır. Yeni faz otomatik açılmaz; yedi faz tamamlanmıştır.

## Gate 7 outcome

Gate 7 ürün sahibi tarafından onaylandı (30 Aralık 2026); commit/push/deploy tamamlandı ve canlı smoke 35/35 PASS ile doğrulandı. Yedi fazın tamamı tamamlanmıştır; bundan sonraki işler ayrı onaylı operasyonel bakım/yenileme faaliyetleridir.
