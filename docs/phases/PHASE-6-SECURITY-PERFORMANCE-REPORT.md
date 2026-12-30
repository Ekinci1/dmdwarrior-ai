# Phase 6 — Security, Privacy & Performance Optimization Report

| Alan | Değer |
|---|---|
| Phase | Phase 6 — Security, Privacy & Performance Optimization |
| Date | 30 Aralık 2026 |
| Status | **COMPLETED — APPROVED & DEPLOYED** |
| Product owner approval | **APPROVED (Gate 6, 30 Aralık 2026)** — staging load-test permission granted; commit/push/deploy approved |
| Scope | CORS allowlist, strict CSP/security headers, kill switch, bounded concurrency/backpressure, request timeouts, offline model guarantee, privacy/logging tests, dependency audit/pinning, local resource + Web Vitals baseline, cost control, risk register, rollback runbook |
| Tests | **169/169 PASS** (Phase 5: 154 + 15 new security tests), lint 0, build OK, `npm audit` **0** vulnerabilities (209 deps) |
| Browser audit | **116/116 PASS** (10 locales, 320/768/1280, keyboard, states, lazy widget, RTL, strict CSP no violations, Web Vitals; local Chrome headless) |
| Performance (local) | Cold ready **~1,41 sn** hybrid / ~286 ms lexical-only; HTTP warm p50 **11,1 ms** / p95 15,1 ms; concurrency 1/4/8/16 → 0 error, p95 12,8 → 101,7 ms; RSS **~539 MB** (peak ~632 MB); lexical fallback ~253 MB |
| Web Vitals (local) | Desktop FCP/LCP **44 ms**, CLS **0**; mobile 320 results FCP/LCP 44 ms, CLS **0,0247**; WordPress preview lazy FCP/LCP 52 ms, CLS 0,0199 (after widget results 0,0938) |
| Cost | **0 USD** — no paid service/API/GPU; all direct deps pinned open source (Apache-2.0/MIT); no runtime third-party inference |
| Git / deploy | Phase 6 commits `1b39006` + CSP launcher fix `c0c17e8` pushed to `origin/main`; Hostinger deploy `01a2c708-9b5f-7743-a9a7-7342e2705602` successful; live smoke **43/43 PASS** (`phase6-live-smoke.json`) |
| Staging load test | Permission granted, **not executed**: no separate staging URL/environment exists; live site is not used for load tests. Local benchmark only; staging target/plan needed before Phase 7 sign-off. |
| Next phase | Phase 7 — **NOT STARTED** (awaiting product-owner kickoff) |

---

## 1. Phase, date, status

- **Faz:** Phase 6 — Security, Privacy & Performance Optimization (yedi fazlı planın altıncı fazı).
- **Tarih:** 30 Aralık 2026.
- **Durum:** COMPLETED — Gate 6 ürün sahibi tarafından onaylandı (30 Aralık 2026); staging yük testi izni verildi; commit/push/deploy onaylandı. `1b39006` ve CSP launcher düzeltmesi `c0c17e8` push edildi, Hostinger deploy `01a2c708-9b5f-7743-a9a7-7342e2705602` başarılı; canlı smoke **43/43 PASS** (29 rota + 14 tarayıcı; CSP ihlali 0).
- **Ön koşul:** Gate 5 onaylandı; Phase 5 commit `4668e16` + doküman `2469197` push edildi ve canlıya deploy edildi. Phase 6 ürün sahibi talebiyle başladı (`Phase 6 başla`).
- **Canlı durum:** Phase 6 kodu canlıda; CORS allowlist + preflight, strict CSP/security başlıkları, kill switch (env ile), backpressure/timeout'lar ve `web/` statik sunumu aktif. İlk deploy sonrası canlı smoke'ta strict CSP'nin loader'ın inline launcher stilini engellediği tespit edildi; launcher CSS `web/embed/launcher.css` harici dosyasına alındı (`c0c17e8`) ve yeniden deploy edilerek CSP ihlalleri sıfırlandı. Canlıya yük testi yapılmadı; staging yük testi izni verildi ancak ayrı bir staging ortamı/URL'si tanımlanmadığı için canlı üzerinde yük testi çalıştırılmadı.

---

## 2. Scope completed

| İş | Durum | Özet |
|---|---|---|
| CORS allowlist + origin doğrulama | Tamam | `ALLOWED_ORIGINS` tam eşleşmeli https origin listesi (wildcard/path/http/credentials red); aynı origin POST daima serbest; API POST'ta izinsiz Origin `403 origin_not_allowed`; `OPTIONS /api/search` preflight `204` + `Allow-Methods/Headers/Max-Age`; statik UI/embed/locale GET'lerinde izinli origin'e `Access-Control-Allow-Origin` + `Vary: Origin` |
| Statik varlık mimarisi | Tamam | `public/` → **`web/`** taşındı; Hostinger/Passenger'ın `public/`'i doğrudan sunup uygulama başlıklarını (CSP/CORS/X-Robots/cache) atlaması engellendi. Artık `/ui/*` ve `/embed/*` Express'ten güvenlik başlıkları + cache (`3600`/`600` sn) + CORS ile sunulur |
| Güvenlik başlıkları / CSP | Tamam | Tüm yanıtlarda `Content-Security-Policy` (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `X-Robots-Tag: noindex, nofollow, noarchive`; HTTPS'te `Strict-Transport-Security`; `X-Powered-By` kapalı. Preview sayfasındaki inline stil/script `preview.css` + `preview.js` dosyalarına, loader launcher stilleri de `launcher.css` harici dosyasına taşındı; inline script/style yok; canlıda CSP ihlali 0 |
| Kill switch | Tamam | `KILL_SWITCH=true`: `/api/search` → `503 service_disabled` + `Retry-After: 60`; `/health` → `200 status:"disabled", mode:"disabled", modelReady:false`; UI/statik dosyalar erişilebilir; model yüklemesi atlanır; preflight çalışmaya devam eder |
| Kötüye kullanım / DoS sertleştirmesi | Tamam | Rate limit üst sınırı (10.000 IP anahtarı, eski kayıt temizliği); arama concurrency gate (`MAX_CONCURRENT_SEARCHES=4`, `MAX_QUEUE_SIZE=16`, `QUEUE_TIMEOUT_MS=10000`) — kuyruk doluysa `503 server_busy`, bekleme aşılırsa `503 service_timeout`; Node HTTP `requestTimeout` 15 sn, `headersTimeout` 10 sn, `keepAliveTimeout` 5 sn; gövde limiti 8 KB; JSON strict/schema allowlist; `TRUST_PROXY` yalnız `true` → `trust proxy=1` (diğer değerler false) |
| Gizlilik / log politikası | Tamam | Sorgu metni hiçbir log seviyesine yazılmaz (testli: başarı, doğrulama hatası, engine hatası); `Cache-Control: no-store` API/HTML; çerez/`Set-Cookie` yok; `localStorage`/analitik yok; rate limiter yalnız bellek-içi IP sayaçları; model tamamen offline (`env.allowRemoteModels=false`, `local_files_only:true`, local manifest SHA-256) |
| Tedarik zinciri / pinleme | Tamam | Tüm doğrudan bağımlılıklar exact pinli: `@huggingface/transformers 4.4.0` (Apache-2.0), `express 5.3.0` (MIT), `@eslint/js 10.0.1`, `eslint 10.17.0`, `globals 17.15.1` (MIT); lockfile mevcut; `npm audit` 0 açık (209 bağımlılık); secret taraması 0; git'te `local-data/`, `model-cache/`, `runtime-package/`, `.env` yok |
| Kaynak baseline + benchmark | Tamam | `phase6-resource-benchmark.json`: production-path cold start (fresh process `buildRuntime`: runtime snapshot + model), lexical-only fallback, HTTP warm/concurrency 1/4/8/16, RSS/CPU, Express statik varlık ölçümleri, eşzamanlı incremental dry-run job testi |
| Web Vitals | Tamam | `verify:ui` Chrome DevTools Protocol ile FCP/LCP/CLS ölçümü (`phase6-web-vitals.json`, `phase5-ui-browser-audit.json` içinde `webVitals`); 114/114 kontrol PASS |
| Rollback / risk kaydı | Tamam | `docs/deployment/ROLLBACK.md` (kill switch, model fallback, snapshot rollback, app/WordPress rollback, doğrulama listesi); `docs/deployment/RISK-REGISTER.md` (20 risk); `phase6-rollback-list.json` (aktif + 3 önceki snapshot) |
| Testler | Tamam | `npm test` **169/169 PASS** (unit 75, integration 42, security 19, retrieval 7, UI 26); `npm run lint` 0; `npm run build` OK; `npm run verify:ui` 114/114; `npm run benchmark:phase6`; `npm run security:audit` tüm kontroller PASS |

**Kapsam dışı / ertelenen (izin veya onay bekliyor):** Canlıya deploy (Gate 6 sonrası ayrı onay), staging/üretim yük testi (açık ürün sahibi izni gerekli — yapılmadı), gerçek WordPress staging sayfasında cross-origin embed + Core Web Vitals ölçümü (Phase 7), Phase 7 uçtan uca test/izleme/monitoring kurulumu. Canlı WordPress, DNS, cron ve DB'ye dokunulmadı.

---

## 3. Changed files (Phase 6, committed & deployed)

**Yeni**
- `scripts/benchmark/phase6-benchmark.mjs` — local resource/concurrency/static-asset/cron-dry-run benchmark
- `scripts/benchmark/phase6-worker.mjs` — production-path cold-start worker (hybrid + lexical)
- `scripts/verify/phase6-security-audit.mjs` — audit/pins/licenses/secret-scan/outbound/offline checks -> security + cost artifacts
- `web/embed/preview.css`, `web/embed/preview.js`, `web/embed/launcher.css` — external preview/launcher assets (strict CSP, no inline)
- `tests/security/security.test.js` — 15 security/privacy/CORS/CSP/kill-switch/concurrency tests
- `docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md`
- `docs/deployment/ROLLBACK.md`, `docs/deployment/RISK-REGISTER.md`
- `docs/phases/artifacts/phase6-security-audit.json`, `phase6-cost-control.json`, `phase6-resource-benchmark.json`, `phase6-web-vitals.json`, `phase6-rollback-list.json`, `phase6-live-smoke.json`

**Taşınan / güncellenen**
- `public/` → **`web/`** (tüm UI/embed dosyaları; git rename); `web/embed/preview-wordpress.html` inline stil/script'ten arındırıldı
- `src/server/app.js` — CORS allowlist + same-origin handling, CSP/security headers/HSTS, kill switch, concurrency gate, bounded rate limiter, `web` static root, 404/error handling
- `src/server/runtime.js` — `ALLOWED_ORIGINS`, `KILL_SWITCH`, concurrency/queue/timeout env'leri, güvenli `TRUST_PROXY`, kill switch'te model yüklemesini atlama, HTTP server timeout'ları, `parseAllowedOrigins` entegrasyonu
- `package.json`, `package-lock.json` — devDependencies exact pin; `benchmark:phase6`, `security:audit` script'leri
- `.env.example` — Phase 6 env değişkenleri (CORS, kill switch, concurrency, timeout, rate-limit max keys)
- `eslint.config.js` — `web/**/*.js` browser globals
- `scripts/verify/build-check.mjs` — `web/` yolları + preview.css/js kontrolleri
- `scripts/verify/ui-browser-audit.mjs` — `web/ui` yolları + Web Vitals (FCP/LCP/CLS) ölçümü
- `scripts/benchmark/ui-benchmark.mjs` — `web/` yolları; `docs/phases/artifacts/phase5-ui-benchmark.json` ve `phase5-ui-browser-audit.json` güncellendi
- `tests/ui/*`, `tests/security/security.test.js` — yeni yollar + güvenlik/aynı-origin testleri
- `README.md`, `AGENTS.md`, `PROJECT-STATUS.md`, `docs/deployment/HOSTINGER.md`, `docs/deployment/WORDPRESS-EMBED.md`, `docs/phases/PHASE-5-UI-REPORT.md` (yol/statü notları)

---

## 4. Evidence / measurements

### 4.1 Test ve denetim komutları

| Komut | Sonuç |
|---|---|
| `npm test` | **169/169 PASS** (önceki 154 + 15 yeni güvenlik testi) |
| `npm run lint` | 0 hata |
| `npm run build` | OK (build-check `web/` dosyalarını doğruluyor) |
| `npm run security:audit` | Tüm kontroller PASS (`phase6-security-audit.json`, `phase6-cost-control.json`) |
| `npm audit --json` | 0 açık; prod 106, toplam 209 bağımlılık |
| `npm run verify:ui` | **116/116 PASS** (`phase5-ui-browser-audit.json`: 10 dil, 320/768/1280, RTL, klavye, durumlar, lazy widget, strict CSP ihlali 0, Web Vitals) |
| `npm run benchmark:phase6` | Tamamlandı (`phase6-resource-benchmark.json`) |
| `npm run verify:model` | OK (384 dim, normlar 1, offline yükleme; model pinli) |
| `node scripts/index/rollback.mjs --list` | Aktif `phase4-full-v1`; yedekler `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1` (`phase6-rollback-list.json`) |

**Yeni güvenlik testleri (`tests/security/security.test.js`, 15 test):** CORS allowlist parse, allowed/disallowed/same-origin API CORS, preflight 204/403/405, statik UI/embed/locale CORS + başlık, CSP/security/HSTS başlıkları, inline script/style yasağı, kill switch, concurrency gate (kuyruk/overload/timeout), API backpressure 503 `server_busy`, API queue timeout `service_timeout`, XSS/SQLi/SSRF/CRLF payload'ları (ağ çağrısı yok, header injection yok), engine serbest metin XSS içeriğinin sanitize edilmeden ama JSON olarak güvenli dönmesi, sorgu loglanmama + `no-store` + çerez yok, gövde/content-type/şema savunmaları, rate-limit anahtar temizliği.

### 4.2 Kaynak / performans baseline (yerel, Windows 11, Node v24.18.0, 16 logical CPU, 15.75 GB RAM)

Ortam: `phase4-full-v1` (9.030 doc / 40.736 chunk), E5 q8 model, gerçek snapshot + model. **Yerel çalışma; canlı/staging yük testi değildir.**

| Metrik | Ölçüm |
|---|---|
| Cold start (fresh process, `buildRuntime` production yolu, 2 run medyanı) | **~1.408 ms** ready; ilk sorgu ~31 ms; warm p50 13,5 ms / p95 31,9 ms; RSS ~512,3 MB, peak ~601,0 MB |
| Lexical-only cold (`MODEL_ENABLED=false`) | ready **~286 ms**; RSS ~252,9 MB; warm p50 4,3 ms / p95 22,2 ms |
| HTTP API warm (24 istek, 12 farklı dil/sorgu) | 24/24 200; p50 **11,10 ms** / p95 15,09 ms / p99 16,62 ms |
| HTTP concurrency 1 (12 istek) | 12/12 200; wall 117,9 ms; ~102 qps; p50 9,1 / p95 12,8 ms |
| HTTP concurrency 4 | 12/12 200; ~113 qps; p50 32,8 / p95 45,8 ms |
| HTTP concurrency 8 | 12/12 200; ~113 qps; p50 48,8 / p95 77,4 ms |
| HTTP concurrency 16 | 12/12 200; ~117 qps; p50 83,4 / p95 101,7 ms; 0 hata/0 timeout |
| Bellek (server runtime + model) | runtime öncesi 76,5 MB → sonrası **538,9 MB** RSS; heap ~150 MB; external ~122 MB; peak 631,6 MB |
| Statik UI varlıkları (Express, `web/`) | `/` 864 B, `/ui/app.css` 17.938 B, `/ui/ui-app.js` 22.626 B, `/ui/ui-core.js` 7.163 B, locale 3.160 B, loader 7.204 B, launcher.css 2.120 B; yerel yanıt 1,5–6,2 ms; tümü `X-Robots-Tag` + CSP + doğru `Cache-Control` |
| Eşzamanlı incremental dry-run (`--cached-sitemaps --dry-run`) + 6 arama | job 2,97 sn, exit 0, 9.030 skip (0 ekleme/refresh); eşzamanlı aramalar 200, 9,0–12,8 ms |
| Web Vitals (Chrome headless, yerel server) | standalone desktop FCP/LCP 44 ms, CLS 0; tr mobile 320 sonuç FCP/LCP 44 ms, CLS 0,0247; WP preview lazy initial FCP/LCP 52 ms, CLS 0,0199; widget sonuç sonrası FCP/LCP 52 ms, CLS 0,0938 |

> Not: Cold start `buildRuntime` ile ölçüldü (runtime snapshot + model). Önceki Phase 1 benchmark'ı `loadSnapshot` (tam chunks parse) kullanıyordu; production yolu `loadRuntimeSnapshot` daha düşük bellek ve ~1,2–1,4 sn cold ready gösteriyor. Ağırlıklı ölçümler yerel makinededir; Hostinger üretim proxy gecikmesi/CPU kotası bu değerlere eklenir.

### 4.3 Güvenlik / maliyet denetimi özeti

- `phase6-security-audit.json` → tüm `pass` değerleri `true`: `noVulnerabilities`, `allDirectPinned`, `noForbiddenTrackedFiles`, `gitignoreCoverage`, `noSecretPatternHits`, `runtimeNoOutboundNetwork`, `modelOfflineConfigured`, `noThirdPartyTrackers`.
- Taranan: 177 dosya (122 metin dosyası secret regex taraması); git'te `local-data`, `model-cache`, `runtime-package`, `.env` yok. Runtime dosyalarında (`src/server`, `src/search`, `src/model`) outward `fetch`/`http.request` yok; model `allowRemoteModels=false` + `local_files_only:true`; web varlıklarında üçüncü taraf tracker/font/CDN yok.
- `phase6-cost-control.json`: tahmini aylık maliyet **0 USD**; ücretli servis listesi boş; doğrudan bağımlılıklar: `@huggingface/transformers 4.4.0` (Apache-2.0), `express 5.3.0` (MIT), `@eslint/js 10.0.1` / `eslint 10.17.0` / `globals 17.15.1` (MIT, dev); runtime dış ağ çağrısı yok; DB/ücretli depolama yok.

### 4.4 CORS / origin davranışı (özet)

- `ALLOWED_ORIGINS=https://dmdwarrior.com` → tam origin eşleşmesi; wildcard, path, query, kullanıcı bilgisi, http ve portlu origin'ler reddedilir.
- Aynı origin POST (tarayıcı `Origin` başlığı gönderir) her zaman kabul edilir (`http://127.0.0.1:PORT` / `https://ai.dmdwarrior.com`).
- İzinsiz origin: API `403 origin_not_allowed`; statik dosyalar servis edilir ama `Access-Control-Allow-Origin` verilmez (tarayıcı module/JSON okumaz).
- Preflight `OPTIONS /api/search`: izinli origin + POST → `204`, `Access-Control-Allow-Methods: POST, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, Accept`, `Access-Control-Max-Age: 600`; yanlış origin/metot `403`.
- Origin başlığı yoksa (curl, izleme, same-origin olmayan server-to-server) davranış değişmez; CORS başlığı eklenmez.

---

## 5. Acceptance criteria

| Kriter | Durum | Gerekçe |
|---|---|---|
| Kritik güvenlik bulgusu yok; yüksek önem bulguları çözüldü veya yayını engeller | **PASS (yerel + canlı) / PENDING (staging yük testi)** | `npm audit` 0; 15 güvenlik testi + 169 toplam test; CSP/CORS/kill switch/rate limit/backpressure/timeout/input validation uygulandı ve canlıya deploy edildi; canlı smoke 43/43 PASS (CSP ihlali 0, CORS preflight/ACAO doğru). Staging yük/penetrasyon testi ayrı staging ortamı gerektiriyor. |
| Ham sağlık/genetik sorgu logları ve üçüncü taraf inference aktarımı yapılmadığını testlerle doğrula | **PASS** | Sorgu metni tüm log seviyelerinde yok (testli); API/HTML `no-store`, çerez yok; runtime outbound ağ çağrısı 0; model offline `allowRemoteModels=false` / `local_files_only=true`; UI/asset üçüncü taraf yok |
| Kullanıcı onaylı p95, CPU/RAM, hata oranı ve ana site performance budget hedefleri karşılanır | **PASS (yerel, onaylı bütçe) / PENDING (staging yük testi)** | Ürün sahibi Gate 6'da kontroller ve önerilen bütçeyi onayladı. Yerel ölçümler bütçe içinde: warm p95 15,1 ms, conc 16 p95 101,7 ms, RSS 539 MB, peak 632 MB, hata 0. Staging yük testi izni verildi ancak ayrı staging URL/ortamı olmadığından çalıştırılmadı; canlıya yük testi yapılmadı. Gerçek WordPress staging CWV ölçümü Phase 7'de. |
| Rate limit, kapatma mekanizması, fallback ve snapshot rollback başarılı | **PASS (yerel)** | Rate limit + bellek sınırı testli; kill switch `503 service_disabled` / health `disabled` testli; lexical fallback testli (ready 258 ms, ~253 MB); snapshot rollback listesi doğrulandı (`phase4` aktif, `phase3/phase2/phase1` mevcut), rollback runbook hazır; canlı tatbikat yapılmadı (onaylı deploy sonrası) |
| Yeni ücretli gereksinim yok; uygulama kapanırsa ana site ve araçlar çalışır | **PASS** | 0 USD; yeni ücretli servis yok; AI ayrı subdomain/Node servisi; kill switch veya servis kesintisi ana DMDWarrior sitesini/araçlarını etkilemez; WordPress tarafında yalnız Custom HTML bloğu vardır (kaldırılabilir) |

### Gate 6 için önerilen (onaya tabi) başlangıç bütçesi

Bu değerler ölçüm değil **öneri**dir; nihai üretim bütçesi ürün sahibinin onayına tabidir:

- Warm API p95: **≤ 200 ms** (yerel conc 4 p95 45 ms; Hostinger proxy payı dahil) — hata oranı **< %1**.
- Süreç RSS: normal **≤ 650 MB**, peak **≤ 700 MB** (yerel ~541 / 634 MB; Hostinger RAM limiti hPanel'den doğrulanmalı).
- Rate limit: **60 istek / 60 sn / IP** (mevcut); concurrency gate 4 + kuyruk 16; aşırı yükte `503` + `Retry-After`.
- Ana site performance budget: gerçek WordPress staging sayfasında lazy widget'ın LCP'yi **< %5** etkilemesi / CLS katkısı **< 0,1** hedefi (ölçüm Phase 7'de staging'de).

---

## 6. Risks and limitations

Tam liste: [`docs/deployment/RISK-REGISTER.md`](../deployment/RISK-REGISTER.md) (20 risk). Öne çıkanlar:

- **Phase 6 kodu canlıda (deploy tamam):** `public/` → `web/` geçişiyle statik varlıklar Express'ten güvenlik başlıkları/CORS/cache ile sunuluyor; canlı smoke 43/43 PASS ve CSP ihlali 0. İlk deploy'da inline launcher stili CSP tarafından engellendi; `web/embed/launcher.css` harici dosyasına alınarak düzeltildi ve yeniden deploy edildi.
- **Staging yük testi yapılmadı:** Ürün sahibi açık izin verdi ancak canlı dışında tanımlı ayrı bir staging ortamı/URL'si yok; AGENTS gereği canlıya yük testi yapılmaz. Yerel concurrency 1–16 ölçümleri sınırlıdır; üretim CPU/RAM/process limitleri hPanel'den yazılı doğrulanmadı.
- **Gerçek WordPress staging / Core Web Vitals yok:** CORS altyapısı kodda hazır ve testli; ancak gerçek `https://dmdwarrior.com` sayfasına embed ve cross-origin testi Phase 7'de yapılmalı. Canlı `ALLOWED_ORIGINS=https://dmdwarrior.com` env'i mevcut.
- **Tek süreç/single ONNX session:** Node tek süreç; concurrency gate kuyruğu gecikmeyi sınırlar ancak yatay ölçekleme yoktur (Hostinger tek Node app). Yüksek trafikte kapasite sınırı hPanel limitlerine bağlı.
- **Rate limit bellek-içi:** Süreç yeniden başlayınca sayaçlar sıfırlanır; çoklu instance yoktur (tek instance). Bu Phase 7'de bilinen sınırlama olarak kalır.
- **Hostinger platform cache:** Phase 6 deploy sonrası statikler Express `max-age=3600/600` ile sunulur; yine de LiteSpeed/proxy cache davranışı deploy sonrası doğrulanmalı ve Phase 7 cache purge adımı netleştirilmeli.
- **Çeviri kalitesi / ana dil hakemliği** ve **klinik veri tazeliği** Phase 5/4'teki açık riskler olarak izleniyor.
- **Kill switch / rollback canlı tatbikatı** yapılmadı; runbook hazır, onaylı bakım penceresinde test edilmeli.

---

## 7. Cost control

- **0 USD / ay**; yeni ücretli API, servis, GPU, plan yükseltmesi, veritabanı veya depolama yok.
- Doğrudan runtime bağımlılıkları yalnız `express@5.3.0` (MIT) ve `@huggingface/transformers@4.4.0` (Apache-2.0); dev bağımlılıkları ESLint araçları (MIT). Tümü exact pinli, `npm audit` 0.
- Model yerel CPU'da (`Xenova/multilingual-e5-small` q8 ONNX, SHA-256 manifest) çalışır; üçüncü taraf inference aktarımı yoktur.
- Harici font/CDN/analitik yoktur; UI varlıkları aynı origin'den gelir.
- Runtime verisi mevcut Hostinger diskinde tutulur; büyük dosyalar git dışındadır.
- **Maliyet artışı tespit edilirse yayın durdurulur (No-Go) veya ücretsiz tasarım revizyonu ürün sahibine sunulur.** Şu an ücretli gereksinim yoktur.
- Kanıt: `docs/phases/artifacts/phase6-cost-control.json`.

---

## 8. Security / privacy impact

- **Giriş doğrulama:** JSON şema allowlist (`query`, `locale`, `limit`), 250 kod noktası, 1–5 limit, 8 KB gövde, `Content-Type: application/json` zorunluluğu, kontrol karakterleri temizliği, unknown key/alan reddi.
- **CORS:** yalnız tam https origin allowlist + aynı origin; wildcard yok; preflight whitelist; `Vary: Origin`.
- **CSP / tarayıcı güvenliği:** strict CSP (`'none'` default, self script/style, frame-ancestors none), X-Frame-Options DENY, nosniff, no-referrer, Permissions-Policy, HSTS (secure isteklerde).
- **DoS / kötüye kullanım:** IP rate limit (60/60 sn), bellek sınırı (10k anahtar), concurrency gate (4 aktif + 16 kuyruk), queue timeout, HTTP server timeout'ları, kill switch, gövde limiti.
- **Gizlilik:** sorgu/body loglanmaz, `no-store`, çerez/analitik/localStorage yok, rate-limit IP'leri yalnız bellekte, model offline, runtime dış ağ çağrısı yok.
- **Tedarik zinciri:** exact pin + lockfile + `npm audit` 0 + secret taraması 0 + gitignore doğrulaması.
- **Değişmeyen sınırlar:** Canlı DMDWarrior sitelerine/DB'sine/WordPress'ine dokunulmadı; AI alt alanı `noindex`; kullanıcı sorgusu UI'da `textContent` ile işlenir.

---

## 9. Deployment / Git state and next action

- **Git:** Phase 6 commit `1b39006` (`feat(phase6): harden security, privacy and performance`) ve canlı smoke sonrası CSP launcher düzeltmesi `c0c17e8` (`fix(phase6): load embed launcher CSS externally for strict CSP`) `origin/main`'e push edildi; canlı smoke ve onay kaydı ayrı doküman commit'indedir.
- **Deploy:** Hostinger deploy `01a2c708-9b5f-7743-a9a7-7342e2705602`: build/publish/restart OK; console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`; süreç RSS ~545 MB. Canlıda doğrulananlar:
  - `GET /` 200, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow, noarchive`, strict CSP, inline script/style yok.
  - `/ui/*`, `/embed/*` artık Express'ten: CSP/X-Robots + `Cache-Control` (CSS/JS `max-age=3600`, locale `max-age=600`); `Origin: https://dmdwarrior.com` → `Access-Control-Allow-Origin` + `Vary: Origin`, izinsiz origin'de ACAO yok.
  - `OPTIONS /api/search` izinli origin → 204 (POST/OPTIONS, Content-Type/Accept, max-age 600); izinsiz → 403 `origin_not_allowed`; `POST /api/search` izinli origin → 200 + ACAO; izinsiz → 403; Origin yok → normal 200.
  - `/embed/launcher.css` 200; `/preview/wordpress` 200 noindex/CSP; canonical/hreflang korunuyor; WordPress preview'da lazy loader (`loader.js` + `launcher.css`), tıklama sonrası widget yüklüyor; strict CSP ihlali **0** (inline launcher style sorunu `c0c17e8` ile giderildi).
  - Canlı smoke `docs/phases/artifacts/phase6-live-smoke.json`: **43/43 PASS** (29 rota + 14 tarayıcı kontrolü).
- **Staging yük testi:** Ürün sahibi açık izin verdi; ancak canlı dışında tanımlı ayrı bir staging ortamı/URL'si bulunmadığından yük testi canlı üzerinde çalıştırılmadı (AGENTS: canlıya yük testi yasak). Yerel benchmark (`phase6-resource-benchmark.json`) tamamlandı; gerçek staging yük testi için staging URL/ortam bilgisi gerekiyor.
- **Sonraki adım:** Phase 7 — Testing, Deployment & Monitoring; ürün sahibinin başlatma talimatı bekleniyor. Öncelikler: gerçek WordPress staging entegrasyonu + Core Web Vitals, ayrı staging yük testi, cron kurulumu, izleme/alert planı, kill switch + snapshot rollback canlı tatbikatı, final yayın onayı.

## STOP — Await explicit product owner approval before advancing

Phase 6 tamamlandı ve canlıda. Phase 7, ürün sahibinin açık başlatma talimatı olmadan başlatılmayacak.
