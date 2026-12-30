# Phase 6 — Security, Privacy & Performance Optimization Report

| Alan | Değer |
|---|---|
| Phase | Phase 6 — Security, Privacy & Performance Optimization |
| Date | 30 Aralık 2026 |
| Status | **READY FOR REVIEW** |
| Product owner approval | **PENDING (Gate 6)** |
| Scope | CORS allowlist, strict CSP/security headers, kill switch, bounded concurrency/backpressure, request timeouts, offline model guarantee, privacy/logging tests, dependency audit/pinning, local resource + Web Vitals baseline, cost control, risk register, rollback runbook |
| Tests | **169/169 PASS** (Phase 5: 154 + 15 new security tests), lint 0, build OK, `npm audit` **0** vulnerabilities (209 deps) |
| Browser audit | **114/114 PASS** (10 locales, 320/768/1280, keyboard, states, lazy widget, RTL, Web Vitals; local Chrome headless) |
| Performance (local) | Cold ready **~1,33 sn** hybrid / ~258 ms lexical-only; HTTP warm p50 **10,4 ms** / p95 13,2 ms; concurrency 1/4/8/16 → 0 error, p95 13,2 → 95,2 ms; RSS **~541 MB** (peak ~634 MB); lexical fallback ~253 MB |
| Web Vitals (local) | Desktop FCP/LCP **44 ms**, CLS **0**; mobile 320 results FCP/LCP 44 ms, CLS **0,0247**; WordPress preview lazy FCP/LCP 56 ms, CLS 0,0107 (after widget results 0,0892) |
| Cost | **0 USD** — no paid service/API/GPU; all direct deps pinned open source (Apache-2.0/MIT); no runtime third-party inference |
| Git / deploy | Phase 6 changes **NOT committed / NOT pushed / NOT deployed**; live remains Phase 5 (`4668e16` + `2469197`), users unaffected |
| Next phase | Phase 7 — **NOT STARTED** (Gate 6 approval + staging load-test permission required) |

---

## 1. Phase, date, status

- **Faz:** Phase 6 — Security, Privacy & Performance Optimization (yedi fazlı planın altıncı fazı).
- **Tarih:** 30 Aralık 2026.
- **Durum:** READY FOR REVIEW. Güvenlik sertleştirmeleri, gizlilik doğrulamaları, kaynak/performans ölçümleri, maliyet denetimi, risk register ve rollback runbook tamamlandı; Gate 6 onayı ve staging yük testi izni bekleniyor.
- **Ön koşul:** Gate 5 onaylandı; Phase 5 commit `4668e16` + doküman `2469197` push edildi ve canlıya deploy edildi. Phase 6 ürün sahibi talebiyle başladı (`Phase 6 başla`).
- **Canlıya dokunulmadı:** Yerel değişiklikler deploy edilmedi; canlı `https://ai.dmdwarrior.com` hâlâ Phase 5 kodunu çalıştırıyor. Canlıya yük testi yapılmadı; staging yük testi için açık izin yok.

---

## 2. Scope completed

| İş | Durum | Özet |
|---|---|---|
| CORS allowlist + origin doğrulama | Tamam | `ALLOWED_ORIGINS` tam eşleşmeli https origin listesi (wildcard/path/http/credentials red); aynı origin POST daima serbest; API POST'ta izinsiz Origin `403 origin_not_allowed`; `OPTIONS /api/search` preflight `204` + `Allow-Methods/Headers/Max-Age`; statik UI/embed/locale GET'lerinde izinli origin'e `Access-Control-Allow-Origin` + `Vary: Origin` |
| Statik varlık mimarisi | Tamam | `public/` → **`web/`** taşındı; Hostinger/Passenger'ın `public/`'i doğrudan sunup uygulama başlıklarını (CSP/CORS/X-Robots/cache) atlaması engellendi. Artık `/ui/*` ve `/embed/*` Express'ten güvenlik başlıkları + cache (`3600`/`600` sn) + CORS ile sunulur |
| Güvenlik başlıkları / CSP | Tamam | Tüm yanıtlarda `Content-Security-Policy` (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `X-Robots-Tag: noindex, nofollow, noarchive`; HTTPS'te `Strict-Transport-Security`; `X-Powered-By` kapalı. Preview sayfasındaki inline stil/script `preview.css` + `preview.js` dosyalarına taşındı; inline script/style yok |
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

## 3. Changed files (Phase 6, not committed)

**Yeni**
- `scripts/benchmark/phase6-benchmark.mjs` — local resource/concurrency/static-asset/cron-dry-run benchmark
- `scripts/benchmark/phase6-worker.mjs` — production-path cold-start worker (hybrid + lexical)
- `scripts/verify/phase6-security-audit.mjs` — audit/pins/licenses/secret-scan/outbound/offline checks -> security + cost artifacts
- `web/embed/preview.css`, `web/embed/preview.js` — external preview assets (strict CSP, no inline)
- `tests/security/security.test.js` — 15 security/privacy/CORS/CSP/kill-switch/concurrency tests
- `docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md`
- `docs/deployment/ROLLBACK.md`, `docs/deployment/RISK-REGISTER.md`
- `docs/phases/artifacts/phase6-security-audit.json`, `phase6-cost-control.json`, `phase6-resource-benchmark.json`, `phase6-web-vitals.json`, `phase6-rollback-list.json`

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
| `npm run verify:ui` | **114/114 PASS** (`phase5-ui-browser-audit.json`: 10 dil, 320/768/1280, RTL, klavye, durumlar, lazy widget, Web Vitals) |
| `npm run benchmark:phase6` | Tamamlandı (`phase6-resource-benchmark.json`) |
| `npm run verify:model` | OK (384 dim, normlar 1, offline yükleme; model pinli) |
| `node scripts/index/rollback.mjs --list` | Aktif `phase4-full-v1`; yedekler `phase3-full-v1`, `phase2-full-v1`, `phase1-sample-v1` (`phase6-rollback-list.json`) |

**Yeni güvenlik testleri (`tests/security/security.test.js`, 15 test):** CORS allowlist parse, allowed/disallowed/same-origin API CORS, preflight 204/403/405, statik UI/embed/locale CORS + başlık, CSP/security/HSTS başlıkları, inline script/style yasağı, kill switch, concurrency gate (kuyruk/overload/timeout), API backpressure 503 `server_busy`, API queue timeout `service_timeout`, XSS/SQLi/SSRF/CRLF payload'ları (ağ çağrısı yok, header injection yok), engine serbest metin XSS içeriğinin sanitize edilmeden ama JSON olarak güvenli dönmesi, sorgu loglanmama + `no-store` + çerez yok, gövde/content-type/şema savunmaları, rate-limit anahtar temizliği.

### 4.2 Kaynak / performans baseline (yerel, Windows 11, Node v24.18.0, 16 logical CPU, 15.75 GB RAM)

Ortam: `phase4-full-v1` (9.030 doc / 40.736 chunk), E5 q8 model, gerçek snapshot + model. **Yerel çalışma; canlı/staging yük testi değildir.**

| Metrik | Ölçüm |
|---|---|
| Cold start (fresh process, `buildRuntime` production yolu, 2 run medyanı) | **~1.333 ms** ready; ilk sorgu ~29 ms; warm p50 12,3 ms / p95 33,1 ms; RSS ~513,5 MB, peak ~601,8 MB |
| Lexical-only cold (`MODEL_ENABLED=false`) | ready **~258 ms**; RSS ~252,6 MB; warm p50 4,0 ms / p95 22,7 ms |
| HTTP API warm (24 istek, 12 farklı dil/sorgu) | 24/24 200; p50 **10,36 ms** / p95 13,16 ms / p99 16,11 ms |
| HTTP concurrency 1 (12 istek) | 12/12 200; wall 116 ms; ~103 qps; p50 9,3 / p95 13,2 ms; RSS 538,8 MB |
| HTTP concurrency 4 | 12/12 200; ~119 qps; p50 29,8 / p95 45,0 ms; RSS 540,7 MB |
| HTTP concurrency 8 | 12/12 200; ~127 qps; p50 43,6 / p95 68,5 ms; RSS 540,9 MB |
| HTTP concurrency 16 | 12/12 200; ~124 qps; p50 79,5 / p95 95,2 ms; RSS 541,2 MB; 0 hata/0 timeout |
| Bellek (server runtime + model) | runtime öncesi 76,3 MB → sonrası **541,2 MB** RSS; heap ~150 MB; external ~125 MB; peak 633,5 MB |
| Statik UI varlıkları (Express, `web/`) | `/` 864 B, `/ui/app.css` 17.938 B, `/ui/ui-app.js` 22.626 B, `/ui/ui-core.js` 7.163 B, locale 3.160 B, loader 9.017 B; yerel yanıt 1,5–6,2 ms; tümü `X-Robots-Tag` + CSP + doğru `Cache-Control` |
| Eşzamanlı incremental dry-run (`--cached-sitemaps --dry-run`) + 6 arama | job 3,42 sn, exit 0, 9.030 skip (0 ekleme/refresh); eşzamanlı aramalar 200, 9,7–15,0 ms |
| Web Vitals (Chrome headless, yerel server) | standalone desktop FCP/LCP 44 ms, CLS 0; tr mobile 320 sonuç FCP/LCP 44 ms, CLS 0,0247; WP preview lazy initial FCP/LCP 56 ms, CLS 0,0107; widget sonuç sonrası CLS 0,0892 |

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
| Kritik güvenlik bulgusu yok; yüksek önem bulguları çözüldü veya yayını engeller | **PASS (yerel) / PENDING (canlı + staging)** | `npm audit` 0; 15 güvenlik testi + 169 toplam test; CSP/CORS/kill switch/rate limit/backpressure/timeout/input validation uygulandı. Phase 6 kodu henüz canlıya deploy edilmedi; staging yük/penetrasyon testi ayrı izin gerektiriyor. |
| Ham sağlık/genetik sorgu logları ve üçüncü taraf inference aktarımı yapılmadığını testlerle doğrula | **PASS** | Sorgu metni tüm log seviyelerinde yok (testli); API/HTML `no-store`, çerez yok; runtime outbound ağ çağrısı 0; model offline `allowRemoteModels=false` / `local_files_only=true`; UI/asset üçüncü taraf yok |
| Kullanıcı onaylı p95, CPU/RAM, hata oranı ve ana site performance budget hedefleri karşılanır | **PENDING** | Yerel ölçümler: warm p95 13,2 ms, conc 16 p95 95,2 ms, RSS 541 MB, peak 634 MB, hata 0. Üretim/staging p95 ve ana site performance budget'ı ürün sahibi onayına ve gerçek staging ölçümüne bağlı; yük testi yapılmadı. Gate 6'da hedef bütçe onayı gerekir. |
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

- **Phase 6 kodu canlıda değil:** Canlı Phase 5 kodu hâlâ eski `public/` yerleşimi ve CORS/CSP/kill switch/backpressure içermiyor; Gate 6 onayı + ayrı deploy onayı gerekir. Deploy sonrası `public/` → `web/` geçişiyle statik varlıklar Express'ten güvenlik başlıklarıyla sunulur (Hostinger Passenger'ın `public/`'i doğrudan sunması sorunu çözülür).
- **Staging yük testi yapılmadı:** AGENTS gereği staging yük testi açık izin gerektirir; canlıya hiç yük testi yapılmadı. Yerel concurrency 1–16 ölçümleri sınırlıdır; üretim CPU/RAM/process limitleri hPanel'den doğrulanmadı.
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

- **Git:** Phase 6 değişiklikleri çalışma ağacında; **commit/push edilmedi.** Son commit `2469197` (Phase 5 doküman), canlı kod `4668e16` (Phase 5).
- **Deploy:** Phase 6 canlıya deploy edilmedi. Canlı `https://ai.dmdwarrior.com` Phase 5 davranışını koruyor; kullanıcılar etkilenmedi.
- **Önerilen sonraki adımlar (onay sırası):**
  1. **Gate 6 onayı:** güvenlik/gizlilik/performans/maliyet kontrolleri + önerilen başlangıç bütçesi (p95 ≤ 200 ms, RSS ≤ 650 MB, hata < %1) ürün sahibi tarafından onaylanır.
  2. **Staging yük testi izni:** ayrı staging ortamı/verilen izinle kısa yük testi (normal/peak senaryosu, abort sınırları) — açık izin olmadan yapılmayacak.
  3. **Phase 6 commit + push + deploy onayı:** değişiklikler commit/push edilir, Hostinger deploy sonrası CORS/CSP/kill switch/backpressure canlıda doğrulanır.
  4. **Phase 7:** gerçek WordPress staging entegrasyonu ve Core Web Vitals, cron kurulumu, izleme, rollback tatbikatı, final yayın onayı.

## STOP — Await explicit product owner approval before advancing

Gate 6 onayı, staging yük testi izni ve commit/push/deploy onayı olmadan canlıya dokunulmayacak; Phase 7 başlatılmayacak.
