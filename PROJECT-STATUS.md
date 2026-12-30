# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 6 — Security, Privacy & Performance Optimization
- **Güncel durum:** **COMPLETED / APPROVED (Gate 6)** — güvenlik/gizlilik/performans sertleştirmeleri, denetimler, benchmark, Web Vitals, maliyet denetimi, risk register ve rollback runbook tamamlandı; Gate 6 onaylandı, commit/push ve canlı deploy yapıldı.
- **Onay durumu:** Gate 1–6 onaylandı. Phase 6 commit `1b39006` + CSP launcher düzeltmesi `c0c17e8` `origin/main`'e push edildi ve canlıya deploy edildi.
- **Sonraki faz (Phase 7):** BAŞLAMADI — ürün sahibinin Phase 7 başlatma talimatı bekleniyor
- **Maliyet:** 0 USD (yeni ücretli servis/API/GPU yok; yeni npm bağımlılığı yok; doğrudan bağımlılıklar exact pinli)
- **Git / deploy:** Phase 1 `8a0f590`, Phase 2 `b4bee8b`, Phase 3 `9689e41` → `cc2b2f6`, Phase 4 `df7ff27` + `c57b503`, Phase 5 `4668e16` + `2469197`, **Phase 6 `1b39006` + `c0c17e8`** → `origin/main` push edildi. **Canlı:** `https://ai.dmdwarrior.com` Phase 6 kodu (Hostinger deploy `01a2c708-9b5f-7743-a9a7-7342e2705602`) + `phase4-full-v1` (9.030 doc / 40.736 chunk) sunuyor; strict CSP/security başlıkları, exact CORS allowlist, kill switch (env), concurrency/backpressure/timeout'lar ve `web/` statik sunumu aktif. Canlı smoke **43/43 PASS** (`phase6-live-smoke.json`); süreç RSS ~545 MB. Cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint (Phase 6)

Phase 6 tamamlandı ve Gate 6 onayıyla canlıya alındı: CORS exact-origin allowlist (`ALLOWED_ORIGINS`, same-origin desteği, preflight 204), strict CSP ve güvenlik başlıkları/HSTS, `KILL_SWITCH`, sınırlı eşzamanlılık kuyruğu/backpressure (`503 server_busy` / `service_timeout`), HTTP timeout'ları, sınırlı rate-limit bellek, `TRUST_PROXY` sıkılaştırması, `public/` → `web/` taşıması (statik varlıklar artık Express'ten güvenlik başlıkları/CORS/cache ile sunulur), harici `launcher.css` ile CSP uyumlu embed, gizlilik/log testleri, bağımlılık pinleme + `npm audit` 0, secret/offline/no-outbound/no-tracker denetimleri, kaynak/performans benchmark'ı, Web Vitals, 0 USD maliyet denetimi, 20 risklik risk register ve rollback runbook tamamlandı. **169/169 test, lint 0, build OK; tarayıcı denetimi 116/116 PASS; canlı smoke 43/43 PASS.** Staging yük testi izni verildi ancak ayrı staging ortamı/URL tanımlı olmadığı için canlıya yük testi yapılmadı (yalnız yerel benchmark).

## Tamamlanan işler (Phase 6)

- **CORS + origin doğrulama (`src/server/app.js`):** `parseAllowedOrigins` yalnız tam https origin kabul eder (wildcard/path/http/credentials/port red); `ALLOWED_ORIGINS` env'inden okunur. Aynı origin POST (tarayıcı `Origin`) her zaman izinli. İzinsiz API Origin → `403 origin_not_allowed`; `OPTIONS /api/search` preflight izinli origin + POST → `204` (`Allow-Methods: POST, OPTIONS`, `Allow-Headers: Content-Type, Accept`, `Max-Age: 600`); statik `/ui/*` ve `/embed/*` yanıtlarında izinli origin'e `Access-Control-Allow-Origin` + `Vary: Origin`; `Access-Control-Expose-Headers: Retry-After`.
- **Güvenlik başlıkları/CSP:** Tüm yanıtlarda `Content-Security-Policy` (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `X-Robots-Tag: noindex, nofollow, noarchive`; `req.secure` isteğinde HSTS (`max-age=15552000; includeSubDomains`). Preview sayfasındaki inline style/script `web/embed/preview.css` + `preview.js` dosyalarına taşındı.
- **Statik varlık mimarisi:** `public/` → **`web/`** (git rename). Böylece Hostinger/Passenger'ın `public/`'i doğrudan sunup uygulama başlıklarını/CORS'u atlaması engellendi; `/ui/*`, `/embed/*` Express `express.static` ile CSP/CORS/X-Robots + `Cache-Control` (CSS/JS `public, max-age=3600`, locale `public, max-age=600`) ile sunulur. `build-check.mjs` ve ESLint/Tests yolları güncellendi.
- **Kill switch:** `KILL_SWITCH=true` → `/api/search` `503 service_disabled` + `Retry-After: 60`; `/health` `200 {"status":"disabled","mode":"disabled","modelReady":false,...}`; UI/statik dosyalar erişilebilir; model yüklemesi atlanır; OPTIONS preflight çalışmaya devam eder.
- **DoS/kapasite:** Rate limiter üst sınırı (`maxKeys=10000`, süresi geçen anahtar temizliği); concurrency gate varsayılan `MAX_CONCURRENT_SEARCHES=4`, `MAX_QUEUE_SIZE=16`, `QUEUE_TIMEOUT_MS=10000` — kuyruk doluysa `503 server_busy`, bekleme aşılırsa `service_timeout` + `Retry-After: 1`; `startServer` HTTP timeout'ları `REQUEST_TIMEOUT_MS=15000`, `HEADERS_TIMEOUT_MS=10000`, `KEEP_ALIVE_TIMEOUT_MS=5000`; `TRUST_PROXY` yalnız `true` → `trust proxy=1`, diğer değerler false.
- **Gizlilik/denetim:** Sorgu metni tüm log seviyelerinde yok (başarı/doğrulama/engine hatası testli); API/HTML `no-store`; çerez/`Set-Cookie` yok; runtime/search/model dosyalarında dış ağ çağrısı yok (statik tarama); model `allowRemoteModels=false` + `local_files_only:true`; web varlıklarında üçüncü taraf tracker/font/CDN yok; git'te `local-data/`, `model-cache/`, `runtime-package/`, `.env` yok; secret taraması 0 (122 dosya).
- **Tedarik zinciri:** Tüm doğrudan bağımlılıklar exact pinlendi (`@huggingface/transformers 4.4.0` Apache-2.0, `express 5.3.0` MIT, dev: `@eslint/js 10.0.1`, `eslint 10.17.0`, `globals 17.15.1` MIT); `package-lock.json` güncel; `npm audit --json` **0 açık** (209 bağımlılık).
- **Testler:** `npm test` **169/169 PASS** (unit 75, integration 42, security 19 [4 mevcut URL + 15 yeni], retrieval 7, UI 26); `npm run lint` 0; `npm run build` OK; `npm run verify:ui` **116/116 PASS** (strict CSP ihlali 0 + Web Vitals); `npm run security:audit` tüm kontroller PASS; `npm run benchmark:phase6` tamamlandı.
- **Kaynak baseline (`phase6-resource-benchmark.json`, yerel Windows 11, Node v24.18.0, 16 logical CPU, 15.75 GB RAM, `phase4-full-v1`):**
  - Cold start (fresh `buildRuntime`, production yolu, 2 run medyanı): **~1.408 ms** ready; ilk sorgu ~31 ms; warm p50 13,5 / p95 31,9 ms; RSS ~512,3 MB, peak ~601,0 MB.
  - Lexical-only cold: ready **~286 ms**, RSS ~252,9 MB, warm p50 4,3 ms / p95 22,2 ms.
  - HTTP API warm (24 istek): 24/24 200; p50 **11,10 ms** / p95 15,09 / p99 16,62 ms.
  - Concurrency 1/4/8/16 (her biri 12 istek): 0 hata/0 timeout; ~102/113/113/117 qps; p95 12,8 / 45,8 / 77,4 / 101,7 ms; RSS ~538,9 MB.
  - Bellek: runtime sonrası 538,9 MB RSS, heap ~150 MB, external ~122 MB, peak 631,6 MB; runtime öncesi 76,5 MB.
  - Express statik varlıklar (`web/`): `/` 864 B, CSS 17.938 B, `ui-app.js` 22.626 B, `ui-core.js` 7.163 B, locale 3.160 B, loader 7.204 B, `launcher.css` 2.120 B; 1,5–6,2 ms; tümünde CSP + X-Robots + doğru cache.
  - Eşzamanlı incremental dry-run (`--cached-sitemaps --dry-run`) + 6 arama: job 2,97 sn, exit 0, 9.030 skip; eşzamanlı aramalar 200, 9,0–12,8 ms.
  - Web Vitals (`phase6-web-vitals.json`): desktop FCP/LCP 44 ms, CLS 0; tr mobile 320 sonuç FCP/LCP 44 ms, CLS 0,0247; WP preview lazy FCP/LCP 52 ms, CLS 0,0199; widget sonuç sonrası FCP/LCP 52 ms, CLS 0,0938.
- **Diğer doğrulamalar:** `npm run verify:model` OK (384 dim, normlar 1, offline model); `rollback --list`: aktif `phase4-full-v1`, yedekler `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1` (`phase6-rollback-list.json`).
- **Canlı deploy doğrulaması (30 Aralık 2026):** Phase 6 commit `1b39006` push edildi, deploy sonrası canlı smoke `phase6-live-smoke.json`'da strict CSP'nin loader'ın inline launcher stilini engellediği tespit edildi; launcher CSS `web/embed/launcher.css` harici dosyasına alındı (`c0c17e8`), tekrar deploy edildi (Hostinger deploy `01a2c708-9b5f-7743-a9a7-7342e2705602`; console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`; RSS ~545 MB). Canlı smoke **43/43 PASS** (29 rota + 14 tarayıcı): `/` 200 CSP/X-Robots/no-store, `/ui/*` + `/embed/*` Express'ten CSP/X-Robots/cache (3600/600) + `Origin: https://dmdwarrior.com` ACAO, izinsiz origin ACAO yok; `OPTIONS /api/search` izinli origin 204, izinsiz 403; `POST` izinli 200 + ACAO, izinsiz 403; `/embed/launcher.css` 200; preview lazy (`loader.js` + `launcher.css`) → tıklama sonrası widget (CSP ihlali 0, canonical/hreflang korunuyor, 320 px taşma yok); en/tr/ar UI arama + RTL + 320 px taşma yok.
- **Staging yük testi izni:** Ürün sahibi açık izin verdi; ancak canlı dışında tanımlı ayrı staging URL/ortamı olmadığından canlı üzerinde yük testi yapılmadı (AGENTS: canlıya yük testi yasak). Yerel benchmark (`phase6-resource-benchmark.json`) kullanılabilir; gerçek staging load test için staging hedefi gerekiyor.
- **Doküman/artifact:** `docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md`, `docs/deployment/ROLLBACK.md`, `docs/deployment/RISK-REGISTER.md` (20 risk), `docs/phases/artifacts/phase6-{security-audit,cost-control,resource-benchmark,web-vitals,rollback-list,live-smoke}.json`; README, AGENTS, .env.example, HOSTINGER.md, WORDPRESS-EMBED.md, Phase 5 raporu notu güncellendi.

## Phase 1–5 özeti (tamamlandı, Gate 1–5 onaylı)

- **Phase 1:** E5 q8 model, 100 doc örneklem; hybrid 70/70; ~450 MB RSS.
- **Phase 2:** tam envanter, `phase2-full-v1`, coverage 8/8, verify 21/21, 94 test.
- **Phase 3:** WP page'leri çıkarıldı; kompakt lexical index; `phase3-full-v1`; API `POST /api/search` + `GET /health`; 107 test; canlıya alındı.
- **Phase 4:** CT/Dictionary/Exon Tool adapter'ları; `phase4-full-v1` (9.030 doc / 40.736 chunk); tip-duyarlı sıralama + sanitize `trial`/`termName`/`relatedLinks`; 128 test; coverage 12/12, app smoke 40/40; commit `df7ff27` canlı deploy; canlı smoke 11/11.
- **Phase 5:** 10 dilli arayüz + locale dosyaları + Arapça RTL + lazy WordPress embed (`/embed/loader.js` 9.017 B raw / 3.091 B gzip); statik preview `/preview/wordpress`; 154 test; browser audit 114/114 (güncel); commit `4668e16` + `2469197` canlı deploy; canlı smoke 34/34 (`phase5-live-smoke.json`); canlı süreç RSS ~461 MB. Canlıda `/`, `/ui/*`, `/embed/*`, `/preview/wordpress`, `/robots.txt` yayında; API snapshot `phase4-full-v1`.

## Bekleyen işler / açık noktalar

- **Phase 7 (başlamadı):** ürün sahibinin başlatma talimatı bekleniyor. Öncelikler: gerçek WordPress staging entegrasyonu + Core Web Vitals, ayrı staging hedefinde yük testi, cron kurulumu, izleme/alert planı, kill switch + snapshot rollback canlı tatbikatı, uçtan uca regression, final yayın onayı.
- **Staging yük testi (PENDING hedef):** İzin verildi, ancak canlı dışında tanımlı staging URL/ortamı yok; canlıya yük testi yapılmadı. Staging hedefi sağlanınca kısa normal/peak testi + abort sınırları çalıştırılmalı.
- **Gerçek WordPress staging + CORS (PENDING, Phase 7):** CORS canlıda aktif ve preflight/ACAO doğrulandı; gerçek `https://dmdwarrior.com` staging sayfasında widget embed + cross-origin ölçüm ve Core Web Vitals testi yapılmalı.
- **Hostinger limitleri (PENDING):** RAM/CPU/process/cron/disk değerleri hPanel'den yazılı doğrulanmadı; kill switch/snapshot rollback canlı tatbikatı onaylı bakım penceresinde yapılmalı.
- **Çeviri hakemliği (PENDING öneri):** 10 dilde metinler hazır; ana dil konuşuru incelemesi yayın öncesi önerilir.

## Bilinen limitasyonlar / riskler

- Phase 6 kodu canlıda ve doğrulandı (`1b39006`, `c0c17e8`); canlı smoke 43/43 PASS. İlk deploy'da inline launcher stili strict CSP tarafından engellendi ve harici `launcher.css` ile düzeltildi; bu tür CSP ihlalleri bundan sonra canlı/yerel tarayıcı denetimlerinde izlenmeli.
- Staging/production yük testi yapılmadı (ayrı staging hedefi yok); yerel ölçümler Windows 11/Node 24.18.0 ortamına ait; Hostinger proxy/CPU kotası ek gecikme getirebilir. Canlıya yük testi yasaktır.
- Tek Node süreci + tek ONNX oturumu; concurrency gate kuyruk gecikmesini sınırlar ancak yatay ölçekleme yok; rate limit bellek-içi ve restart'ta sıfırlanır.
- Canlı CORS allowlist/preflight doğrulandı; ancak gerçek WordPress staging sayfasında cross-origin embed ve Core Web Vitals ölçümü henüz yapılmadı (Phase 7).
- 8 dilde ana dil hakemliği yok; CT metadata kaynak sayfadan geldiği için tazelik periyodik yenilemeye bağlı; lexical-only fallback sınırlaması (81/100) devam ediyor.
- Hostinger idle davranışı (5 dk istek yoksa süreç kapanır; ilk istek ~1,3 sn init) ve `KILL_SWITCH` / rollback canlı tatbikatı yapılmadı.
- Risk register: `docs/deployment/RISK-REGISTER.md` (20 risk; R-01 deploy, R-03/R-06 kapasite/limit, R-07 cache, R-10 veri tazeliği, R-14/R-15 güvenlik/gizlilik, R-19 tatbikat, R-20 gerçek WP CWV).

## Sonraki güvenli adım

Phase 6 Gate 6 onayıyla tamamlandı, commit `1b39006` + `c0c17e8` push edildi ve canlıya deploy edildi; canlı smoke 43/43 PASS. Ürün sahibi Phase 7 — Testing, Deployment & Monitoring fazını başlatma talimatı verene kadar yeni kod/commit/deploy yapılmaz. Phase 7 başladığında gerçek WordPress staging + Core Web Vitals, ayrı staging yük testi, cron kurulumu, izleme/alert planı, kill switch/rollback tatbikatı ve final yayın onayı ele alınacak.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`, `.env.example`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` … `PHASE-4-INTEGRATION-REPORT.md`, `PHASE-5-UI-REPORT.md`, **`PHASE-6-SECURITY-PERFORMANCE-REPORT.md`**
- `docs/deployment/HOSTINGER.md`, `WORDPRESS-EMBED.md`, **`ROLLBACK.md`**, **`RISK-REGISTER.md`**
- `docs/phases/artifacts/phase6-{security-audit,cost-control,resource-benchmark,web-vitals,rollback-list,live-smoke}.json`; `phase5-ui-browser-audit.json` (116 kontrol + Web Vitals), `phase5-ui-benchmark.json`, `phase5-live-smoke.json`
- `src/server/app.js`, `src/server/runtime.js`, `src/server/index.js`, `src/search/*`, `src/model/embedder.js`, `web/*`
- `tests/security/security.test.js`, `tests/security/url.test.js`, `tests/ui/*`, `tests/unit/*`, `tests/integration/*`, `tests/retrieval/*`
- `scripts/verify/build-check.mjs`, `scripts/verify/ui-browser-audit.mjs`, `scripts/verify/phase6-security-audit.mjs`, `scripts/benchmark/phase6-benchmark.mjs`, `scripts/benchmark/phase6-worker.mjs`, `scripts/benchmark/ui-benchmark.mjs`
- Git dışı: `model-cache/`, `local-data/` (records 9.030, inventory 9.030, snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, benchmark, coverage, verify)
