# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 6 — Security, Privacy & Performance Optimization
- **Güncel durum:** **READY FOR REVIEW** (güvenlik/gizlilik/performans sertleştirmeleri, denetimler, benchmark, Web Vitals, maliyet denetimi, risk register ve rollback runbook tamamlandı; Gate 6 onayı ve staging yük testi izni bekleniyor)
- **Onay durumu:** Gate 1–5 onaylandı. **Gate 6 onayı bekleniyor.** Phase 6 değişiklikleri commit/push/deploy edilmedi.
- **Sonraki faz (Phase 7):** BAŞLAMADI — Gate 6 onayı + staging yük testi izni + commit/push/deploy onayı olmadan geçilmez
- **Maliyet:** 0 USD (yeni ücretli servis/API/GPU yok; yeni npm bağımlılığı yok; doğrudan bağımlılıklar exact pinli)
- **Git / deploy:** Phase 1 `8a0f590`, Phase 2 `b4bee8b`, Phase 3 `9689e41` → `cc2b2f6`, Phase 4 `df7ff27` + `c57b503`, Phase 5 `4668e16` + `2469197` → `origin/main` push edildi. **Canlı:** `https://ai.dmdwarrior.com` Phase 5 UI/embed (commit `4668e16`) + `phase4-full-v1` (9.030 doc / 40.736 chunk) sunuyor. **Phase 6 kodu canlıda değil** (commit/push/deploy edilmedi). Cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint (Phase 6)

Phase 6 tamamlandı (yerel): CORS exact-origin allowlist (`ALLOWED_ORIGINS`, same-origin desteği, preflight 204), strict CSP ve güvenlik başlıkları/HSTS, `KILL_SWITCH`, sınırlı eşzamanlılık kuyruğu/backpressure (`503 server_busy` / `service_timeout`), HTTP timeout'ları, sınırlı rate-limit bellek, `TRUST_PROXY` sıkılaştırması, `public/` → `web/` taşıması (statik varlıklar artık Express'ten güvenlik başlıkları/CORS/cache ile sunulur), gizlilik/log testleri, bağımlılık pinleme + `npm audit` 0, secret/offline/no-outbound/no-tracker denetimleri, kaynak/performans benchmark'ı, Web Vitals, 0 USD maliyet denetimi, 20 risklik risk register ve rollback runbook hazırlandı. **169/169 test, lint 0, build OK; tarayıcı denetimi 114/114 PASS.** Canlıya deploy edilmedi; Gate 6 onayı ve staging yük testi izni bekliyor.

## Tamamlanan işler (Phase 6)

- **CORS + origin doğrulama (`src/server/app.js`):** `parseAllowedOrigins` yalnız tam https origin kabul eder (wildcard/path/http/credentials/port red); `ALLOWED_ORIGINS` env'inden okunur. Aynı origin POST (tarayıcı `Origin`) her zaman izinli. İzinsiz API Origin → `403 origin_not_allowed`; `OPTIONS /api/search` preflight izinli origin + POST → `204` (`Allow-Methods: POST, OPTIONS`, `Allow-Headers: Content-Type, Accept`, `Max-Age: 600`); statik `/ui/*` ve `/embed/*` yanıtlarında izinli origin'e `Access-Control-Allow-Origin` + `Vary: Origin`; `Access-Control-Expose-Headers: Retry-After`.
- **Güvenlik başlıkları/CSP:** Tüm yanıtlarda `Content-Security-Policy` (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `X-Robots-Tag: noindex, nofollow, noarchive`; `req.secure` isteğinde HSTS (`max-age=15552000; includeSubDomains`). Preview sayfasındaki inline style/script `web/embed/preview.css` + `preview.js` dosyalarına taşındı.
- **Statik varlık mimarisi:** `public/` → **`web/`** (git rename). Böylece Hostinger/Passenger'ın `public/`'i doğrudan sunup uygulama başlıklarını/CORS'u atlaması engellendi; `/ui/*`, `/embed/*` Express `express.static` ile CSP/CORS/X-Robots + `Cache-Control` (CSS/JS `public, max-age=3600`, locale `public, max-age=600`) ile sunulur. `build-check.mjs` ve ESLint/Tests yolları güncellendi.
- **Kill switch:** `KILL_SWITCH=true` → `/api/search` `503 service_disabled` + `Retry-After: 60`; `/health` `200 {"status":"disabled","mode":"disabled","modelReady":false,...}`; UI/statik dosyalar erişilebilir; model yüklemesi atlanır; OPTIONS preflight çalışmaya devam eder.
- **DoS/kapasite:** Rate limiter üst sınırı (`maxKeys=10000`, süresi geçen anahtar temizliği); concurrency gate varsayılan `MAX_CONCURRENT_SEARCHES=4`, `MAX_QUEUE_SIZE=16`, `QUEUE_TIMEOUT_MS=10000` — kuyruk doluysa `503 server_busy`, bekleme aşılırsa `service_timeout` + `Retry-After: 1`; `startServer` HTTP timeout'ları `REQUEST_TIMEOUT_MS=15000`, `HEADERS_TIMEOUT_MS=10000`, `KEEP_ALIVE_TIMEOUT_MS=5000`; `TRUST_PROXY` yalnız `true` → `trust proxy=1`, diğer değerler false.
- **Gizlilik/denetim:** Sorgu metni tüm log seviyelerinde yok (başarı/doğrulama/engine hatası testli); API/HTML `no-store`; çerez/`Set-Cookie` yok; runtime/search/model dosyalarında dış ağ çağrısı yok (statik tarama); model `allowRemoteModels=false` + `local_files_only:true`; web varlıklarında üçüncü taraf tracker/font/CDN yok; git'te `local-data/`, `model-cache/`, `runtime-package/`, `.env` yok; secret taraması 0 (122 dosya).
- **Tedarik zinciri:** Tüm doğrudan bağımlılıklar exact pinlendi (`@huggingface/transformers 4.4.0` Apache-2.0, `express 5.3.0` MIT, dev: `@eslint/js 10.0.1`, `eslint 10.17.0`, `globals 17.15.1` MIT); `package-lock.json` güncel; `npm audit --json` **0 açık** (209 bağımlılık).
- **Testler:** `npm test` **169/169 PASS** (unit 75, integration 42, security 19 [4 mevcut URL + 15 yeni], retrieval 7, UI 26); `npm run lint` 0; `npm run build` OK; `npm run verify:ui` **114/114 PASS** (Web Vitals dahil); `npm run security:audit` tüm kontroller PASS; `npm run benchmark:phase6` tamamlandı.
- **Kaynak baseline (`phase6-resource-benchmark.json`, yerel Windows 11, Node v24.18.0, 16 logical CPU, 15.75 GB RAM, `phase4-full-v1`):**
  - Cold start (fresh `buildRuntime`, production yolu, 2 run medyanı): **~1.333 ms** ready; ilk sorgu ~29 ms; warm p50 12,3 / p95 33,1 ms; RSS ~513,5 MB, peak ~601,8 MB.
  - Lexical-only cold: ready **~258 ms**, RSS ~252,6 MB, warm p50 4,0 ms.
  - HTTP API warm (24 istek): 24/24 200; p50 **10,36 ms** / p95 13,16 / p99 16,11 ms.
  - Concurrency 1/4/8/16 (her biri 12 istek): 0 hata/0 timeout; ~103/119/127/124 qps; p95 13,2 / 45,0 / 68,5 / 95,2 ms; RSS 538,8→541,2 MB.
  - Bellek: runtime sonrası 541,2 MB RSS, heap ~150 MB, external ~125 MB, peak 633,5 MB; runtime öncesi 76,3 MB.
  - Express statik varlıklar (`web/`): `/` 864 B, CSS 17.938 B, `ui-app.js` 22.626 B, `ui-core.js` 7.163 B, locale 3.160 B, loader 9.017 B; 1,5–6,2 ms; tümünde CSP + X-Robots + doğru cache.
  - Eşzamanlı incremental dry-run (`--cached-sitemaps --dry-run`) + 6 arama: job 3,42 sn, exit 0, 9.030 skip; eşzamanlı aramalar 200, 9,7–15,0 ms.
  - Web Vitals (`phase6-web-vitals.json`): desktop FCP/LCP 44 ms, CLS 0; tr mobile 320 sonuç FCP/LCP 44 ms, CLS 0,0247; WP preview lazy FCP/LCP 56 ms, CLS 0,0107; widget sonuç sonrası CLS 0,0892.
- **Diğer doğrulamalar:** `npm run verify:model` OK (384 dim, normlar 1, offline model); `rollback --list`: aktif `phase4-full-v1`, yedekler `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1` (`phase6-rollback-list.json`).
- **Doküman/artifact:** `docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md`, `docs/deployment/ROLLBACK.md`, `docs/deployment/RISK-REGISTER.md` (20 risk), `docs/phases/artifacts/phase6-{security-audit,cost-control,resource-benchmark,web-vitals,rollback-list}.json`; README, AGENTS, .env.example, HOSTINGER.md, WORDPRESS-EMBED.md, Phase 5 raporu notu güncellendi.

## Phase 1–5 özeti (tamamlandı, Gate 1–5 onaylı)

- **Phase 1:** E5 q8 model, 100 doc örneklem; hybrid 70/70; ~450 MB RSS.
- **Phase 2:** tam envanter, `phase2-full-v1`, coverage 8/8, verify 21/21, 94 test.
- **Phase 3:** WP page'leri çıkarıldı; kompakt lexical index; `phase3-full-v1`; API `POST /api/search` + `GET /health`; 107 test; canlıya alındı.
- **Phase 4:** CT/Dictionary/Exon Tool adapter'ları; `phase4-full-v1` (9.030 doc / 40.736 chunk); tip-duyarlı sıralama + sanitize `trial`/`termName`/`relatedLinks`; 128 test; coverage 12/12, app smoke 40/40; commit `df7ff27` canlı deploy; canlı smoke 11/11.
- **Phase 5:** 10 dilli arayüz + locale dosyaları + Arapça RTL + lazy WordPress embed (`/embed/loader.js` 9.017 B raw / 3.091 B gzip); statik preview `/preview/wordpress`; 154 test; browser audit 114/114 (güncel); commit `4668e16` + `2469197` canlı deploy; canlı smoke 34/34 (`phase5-live-smoke.json`); canlı süreç RSS ~461 MB. Canlıda `/`, `/ui/*`, `/embed/*`, `/preview/wordpress`, `/robots.txt` yayında; API snapshot `phase4-full-v1`.

## Bekleyen işler / açık noktalar

- **Gate 6 onayı (PENDING):** güvenlik/gizlilik/performans/maliyet kontrolleri + önerilen başlangıç bütçesi (warm p95 ≤ 200 ms, hata < %1, RSS ≤ 650 MB / peak ≤ 700 MB, WordPress staging LCP etkisi < %5 / CLS katkısı < 0,1 — öneri, ürün sahibi onayına tabi).
- **Staging yük testi izni (PENDING):** AGENTS gereği staging yük testi açık izin gerektirir; canlıya yük testi yapılmadı; yerel concurrency 1–16 ölçümleri sınırlı.
- **Phase 6 commit + push + deploy onayı (PENDING):** değişiklikler çalışma ağacında; canlı hâlâ Phase 5 (`public/` statikleri, CORS/CSP/kill switch yok). Deploy sonrası CORS/preflight, CSP, statik başlıklar, kill switch ve `web/` sunumu canlıda doğrulanmalı.
- **Gerçek WordPress staging + CORS (PENDING, Phase 7):** Phase 6 CORS kodu deploy edilince `ALLOWED_ORIGINS=https://dmdwarrior.com` ile cross-origin API/modül/locale çalışması gerçek staging WordPress sayfasında test edilmeli; Core Web Vitals ve tema uyumu ölçülmeli.
- **Hostinger limitleri (PENDING):** RAM/CPU/process/cron/disk değerleri hPanel'den yazılı doğrulanmadı; kill switch/snapshot rollback canlı tatbikatı onaylı bakım penceresinde yapılmalı.
- **Çeviri hakemliği (PENDING öneri):** 10 dilde metinler hazır; ana dil konuşuru incelemesi yayın öncesi önerilir.
- **Phase 7 (başlamadı):** gerçek WordPress staging entegrasyonu, cron kurulumu, izleme, uçtan uca regression, final yayın onayı.

## Bilinen limitasyonlar / riskler

- Phase 6 kodu canlıda değil: CORS/CSP/kill switch/backpressure/`web/` statik başlıkları ancak onaylı deploy sonrası canlıda aktif olur; canlı Phase 5'te `public/` statikleri Passenger tarafından doğrudan sunuluyor (7 gün platform cache, uygulama `X-Robots-Tag` yok; SEO `/robots.txt` + HTML/API noindex ile korunuyor).
- Staging/production yük testi yapılmadı; yerel ölçümler Windows 11/Node 24.18.0 ortamına ait; Hostinger proxy/CPU kotası ek gecikme getirebilir.
- Tek Node süreci + tek ONNX oturumu; concurrency gate kuyruk gecikmesini sınırlar ancak yatay ölçekleme yok; rate limit bellek-içi ve restart'ta sıfırlanır.
- Cross-origin WordPress embed için Phase 6 CORS kodu hazır ama canlıda deploy sonrası test edilmedi; gerçek WordPress staging sayfası/Core Web Vitals ölçümü yok.
- 8 dilde ana dil hakemliği yok; CT metadata kaynak sayfadan geldiği için tazelik periyodik yenilemeye bağlı; lexical-only fallback sınırlaması (81/100) devam ediyor.
- Hostinger idle davranışı (5 dk istek yoksa süreç kapanır; ilk istek ~1,3 sn init) ve `KILL_SWITCH` / rollback canlı tatbikatı yapılmadı.
- Risk register: `docs/deployment/RISK-REGISTER.md` (20 risk; R-01 deploy, R-03/R-06 kapasite/limit, R-07 cache, R-10 veri tazeliği, R-14/R-15 güvenlik/gizlilik, R-19 tatbikat, R-20 gerçek WP CWV).

## Sonraki güvenli adım

Ürün sahibi Gate 6 onayını (kontroller + başlangıç bütçesi) verir, staging yük testi için açık izin tanımlar ve Phase 6 commit/push/deploy için onay verirse: değişiklikler commit edilip `origin/main`'e push edilir, Hostinger otomatik deploy sonrası canlıda CORS/CSP/kill switch/`web/` başlıkları doğrulanır. Sonrasında Phase 7 (Testing, Deployment & Monitoring) başlatılır. Onay olmadan commit/push/deploy/canlı test/Phase 7 yok.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`, `.env.example`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` … `PHASE-4-INTEGRATION-REPORT.md`, `PHASE-5-UI-REPORT.md`, **`PHASE-6-SECURITY-PERFORMANCE-REPORT.md`**
- `docs/deployment/HOSTINGER.md`, `WORDPRESS-EMBED.md`, **`ROLLBACK.md`**, **`RISK-REGISTER.md`**
- `docs/phases/artifacts/phase6-{security-audit,cost-control,resource-benchmark,web-vitals,rollback-list}.json`; `phase5-ui-browser-audit.json` (114 kontrol + Web Vitals), `phase5-ui-benchmark.json`, `phase5-live-smoke.json`
- `src/server/app.js`, `src/server/runtime.js`, `src/server/index.js`, `src/search/*`, `src/model/embedder.js`, `web/*`
- `tests/security/security.test.js`, `tests/security/url.test.js`, `tests/ui/*`, `tests/unit/*`, `tests/integration/*`, `tests/retrieval/*`
- `scripts/verify/build-check.mjs`, `scripts/verify/ui-browser-audit.mjs`, `scripts/verify/phase6-security-audit.mjs`, `scripts/benchmark/phase6-benchmark.mjs`, `scripts/benchmark/phase6-worker.mjs`, `scripts/benchmark/ui-benchmark.mjs`
- Git dışı: `model-cache/`, `local-data/` (records 9.030, inventory 9.030, snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, benchmark, coverage, verify)
