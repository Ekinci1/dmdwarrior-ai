# Deployment Guide — DMDWarrior AI (Phase 7/8/9)

> Bu kılavuz üretim yayını ve sonrası için resmi adım listesidir. **Herhangi bir commit/push/deploy/cron/WordPress değişikliği yalnızca ürün sahibinin açık onayıyla yapılır.** Canlı DMDWarrior siteleri, WordPress tema/plugin/DB ve üç araç bu servisten bağımsızdır; bu kılavuz yalnızca `https://ai.dmdwarrior.com` Node.js servisini kapsar. **Canlı:** Phase 8 son commit `f733a0f` + snapshot `phase4-full-v1` (30 Aralık 2026). **Phase 9** yerel olarak uygulandı ve test edildi; commit/push/deploy, canlı seed yükleme ve 4 saatlik Hostinger cron kurulumu ayrı onay bekliyor (`AUTOMATED-INDEXING.md`).

## 1. Mevcut üretim durumu (30 Aralık 2026)

| Öğe | Değer |
|---|---|
| Canlı URL | `https://ai.dmdwarrior.com` |
| Canlı kod commit'leri | `27d5b79` (Phase 7 arama düzeltmeleri + regresyon testleri); önceki: `c0c17e8` (Phase 6 CSP fix), `1b39006` |
| Son Hostinger deploy | `01a2c72a-4837-75ca-98b1-65512e192c60` |
| Node.js | v24.24.0 (Hostinger), `npm run start` → `node src/server/index.js` |
| Hostinger app_type / entry | `express` / `src/server/index.js` |
| Aktif snapshot | `phase4-full-v1` — 9.030 doc / 40.736 chunk (`phase3-full-v1` rollback yedeği) |
| Runtime verisi | `/home/u574320886/dmdwarrior-ai-runtime/{model-cache,local-data}` (git dışı) |
| API / rotalar | `GET /health`, `POST /api/search`; Phase 7 UI `/`, `/ui/*`, `/embed/*`, `/preview/wordpress`, `/robots.txt`; Phase 8 (deploy sonrası) 10 landing (`/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`), `/sitemap.xml`, `/en`→301 |
| Phase 7 durum | Gate 7 onaylandı; commit `27d5b79` push + deploy edildi; canlı smoke **35/35 PASS** (`phase7-live-smoke.json`) |
| Phase 8 durum | **LIVE — Gate 8 koşullu onayı + Header & Brand Consistency Refinement sonrası son commit `f733a0f` push + Hostinger otomatik deploy edildi (30 Aralık 2026; header canlı geçişi ~15:39 UTC).** Canlı smoke **67/67 PASS**; 10 dil canlı SEO **10/10 PASS**; canlı header **10/10 PASS**; yanıt medyanı 82,7 ms. Kalan operasyonel işler: Search Console, hPanel CPU/RAM manuel kontrolü, gerçek WordPress staging/CWV, ayrı staging yük testi. Ayrıntı: `docs/phases/PHASE-8-UI-SEO-REPORT.md` |
| Phase 9 durum | **KOD CANLIDA (`f6e36c9`, Hostinger otomatik deploy 30 Aralık 2026 ~17:03 UTC); Gate 9 koşullu.** H1 düzeltmesi, filtreler, `sourceType` API, takip önerileri canlı; `verify:live:phase8` 67/67 + `verify:live:phase9` 29/29 PASS; snapshot `phase4-full-v1` (excerpts sidecar yok). Ayrı onay/doğrulama bekleyenler: hPanel RAM/CPU/disk/cron + DATA_DIR doğrulaması, `runtime-seed` yükleme + `import-seed`, Hostinger 4 saatlik cron kurulumu, gerçek içerik keşfi + canlı arama + canlı excerpt doğrulaması (`AUTOMATED-INDEXING.md`). Yerel testler: `npm test` 222/222, `verify:phase9` 57/57, `verify:ui` 125/125, `verify:deploy-safety` PASS; benchmark ve retrieval §17. |

## 2. Yayın öncesi zorunlu kontroller (yerel)

```bash
npm ci                    # lockfile exact
npm test                  # Phase 8: 194/194 PASS beklenir
npm run lint              # 0 hata
npm run build             # build-check OK (seo.js, conversation-core.js, brand/* dahil)
npm run security:audit    # 0 açık, secret yok, offline model
npm run benchmark:phase6  # kaynak baseline (opsiyonel; rapor için)
npm run verify:ui         # Chrome/Edge headless; Phase 8: 88/88 PASS (local snapshot+model gerekir)
npm run verify:apps       # 40/40 PASS (local snapshot+model gerekir)
npm run verify:phase8     # Phase 8: 119/119 + 40/40 topic query (10 dil SSR/SEO/redirect/sitemap/API/perf)
npm run verify:e2e        # 96/96 PASS + kullanıcı regresyonu 25/25
npm run test:retrieval             # 180 sorgu: hybrid 100/100, 50/50, 10/10...
npm run test:retrieval:regressions # 25 Phase 7 regresyon: 25/25
npm run test:retrieval:holdout     # 40 held-out: 20/20 + 20/20
npm run index:verify               # 23/23 PASS (aktif snapshot)
```

## 3. Hostinger ayarları

- **Root/application directory:** repo kökü (`package.json` burada).
- **Build command:** `npm run build` (veya `npm ci`). **Asla `index:sample`, `fetch:*`, `inventory`, `index:job` veya `index:build` kullanmayın.**
- **Start command:** `npm run start` (`node src/server/index.js`). Entry file `src/server/index.js`; entry koşulsuz `startServer()` çağırır ve portu hemen dinler (Hostinger 3 sn `listen()` kuralı).
- **Node.js:** 24.
- **Environment variables (secret değildir):**

```dotenv
HOST=0.0.0.0
PORT=3000
DATA_DIR=/home/u574320886/dmdwarrior-ai-runtime/local-data
MODEL_DIR=/home/u574320886/dmdwarrior-ai-runtime/model-cache
MODEL_ENABLED=true
SEARCH_MODE=hybrid
RATE_LIMIT_MAX=60
RATE_LIMIT_WINDOW_MS=60000
MAX_BODY_BYTES=8192
TRUST_PROXY=true
ALLOWED_ORIGINS=https://dmdwarrior.com
KILL_SWITCH=false
MAX_CONCURRENT_SEARCHES=4
MAX_QUEUE_SIZE=16
QUEUE_TIMEOUT_MS=10000
REQUEST_TIMEOUT_MS=15000
HEADERS_TIMEOUT_MS=10000
KEEP_ALIVE_TIMEOUT_MS=5000
```

- `ALLOWED_ORIGINS` tam eşleşmeli https origin listesidir; wildcard/path/http kabul edilmez. Gerçek WordPress embed'i `https://dmdwarrior.com` origin'ini kullanır.
- `KILL_SWITCH=true` acil durdurma içindir (bkz. ROLLBACK.md); normalde `false`.
- `TRUST_PROXY` yalnız Hostinger proxy zinciri doğrulandığı için `true`'dur; başka değerler false kabul edilir.

## 4. Runtime verisi (snapshot/model) güncelleme

Kod değişikliği runtime verisi gerektirmez. Yeni snapshot veya model yüklenecekse:

1. Yerelde `npm run inventory` / incremental job / `npm run enrich:apps` / `npm run index:build -- --version <ver> --reuse-from <önceki>` / `npm run index:verify`.
2. `npm run deploy:package` → `runtime-package/` (git dışı).
3. Sunucuya `model-cache` ve `local-data/index/snapshots/<ver>` + `ACTIVE.json` yükle; SHA-256 doğrula; `chmod -R u+rwX,go+rX`.
4. `ACTIVE.json`'u atomik `mv` ile değiştir; deploy/restart; `/health` doğrula.
5. Önceki snapshot'ı silme (rollback için korunur).

## 5. Yayın adımları (onay sonrası)

1. **Onay:** ürün sahibi commit/push/deploy onayı verir (Phase 7 onaylandı; Phase 8 için Gate 8 ve ayrı commit/push/deploy onayı gerekir).
2. **Commit + push:** onaylı değişiklikler `main`'e push edilir; Hostinger otomatik build + deploy + restart yapar (push başına ~20–35 sn). Phase 8'de snapshot/model değişmediği için `deploy:package` gerekmez; build `npm run build`, start `npm run start`.
3. **Deploy logu:** `~/domains/ai.dmdwarrior.com/hbuilds/logs/<deploy-id>/*_deploy.log` içinde build/publish/restart OK kontrol edilir.
4. **Console:** `current/nodejs/console.log` → `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`.
5. **Canlı doğrulama:** Phase 8 deploy sonrası `npm run verify:live:phase8` (`phase8-live-smoke.json`, düşük hacimli read-only; yük testi değil); Phase 7 rollback/canlı kontrolünde `phase7-live-smoke.mjs`.
6. **WordPress embed (ayrı onay):** staging WordPress sayfasında Custom HTML bloğu + CORS testi; ardından üretim sayfası değişikliği (tema/plugin dosyasına dokunmadan).
7. **Search Console (Phase 8 deploy sonrası):** `docs/deployment/MULTILINGUAL-SEO.md` §5 checklist — property, sitemap submit, 10 URL inspection, 24–72 saat coverage/hreflang/canonical kontrolü.
8. **Cron (ayrı onay):** bkz. MAINTENANCE.md; kurulum öncesi dry-run çıktısı ve lock davranışı doğrulanır.
9. **İzleme:** ilk 24–72 saat MAINTENANCE.md izleme planı uygulanır.

## 6. Canlı doğrulama kontrol listesi

```bash
curl -sS https://ai.dmdwarrior.com/health
# 200: {"status":"ok","service":"dmdwarrior-ai","index_version":"phase4-full-v1","documents":9030,"chunks":40736,"mode":"hybrid","modelReady":true}
```

- **Phase 7 canlı (mevcut):** `GET /` → 200, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow, noarchive`, strict CSP, inline script/style yok; `GET /robots.txt` → `User-agent: * / Disallow: /`.
- **Phase 8 deploy sonrası:** `GET /`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar` → 200, `X-Robots-Tag: index, follow`, `Cache-Control: public, max-age=300`, localized title/description/canonical/hreflang/OG/Twitter/tek H1/tek JSON-LD; `/en` → 301 `/`; `/tr/` → 301 `/tr`; `/?locale=tr` → 301 `/tr`; `/jp`, `/zh-cn`, `/pt-br`, `/foo`, `/tr/extra` → 404 HTML noindex; `GET /robots.txt` → yalnız `User-agent: *`, `Allow: /`, `Sitemap: https://ai.dmdwarrior.com/sitemap.xml` (public noindex URL'leri için `Disallow` yok; crawler `X-Robots-Tag: noindex` başlığını okuyabilir); `GET /sitemap.xml` → 10 canonical URL; `/preview/wordpress`, `/health`, `/api/*`, `/ui/*`, `/embed/*` noindex.
- `GET /ui/app.css` + `Origin: https://dmdwarrior.com` → 200, `Access-Control-Allow-Origin: https://dmdwarrior.com`, `Cache-Control: public, max-age=3600`, CSP/X-Robots; izinsiz origin'de ACAO yok.
- `OPTIONS /api/search` + `Origin: https://dmdwarrior.com` + `Access-Control-Request-Method: POST` → 204; `Origin: https://evil.example` → 403.
- `POST /api/search` örnekleri (Phase 7 kullanıcı regresyonları dahil):
  - `{"query":"ali taghizadeh","locale":"en"}` → `article:en:ali-taghizadeh-announces-dmd-anka-mrna-therapy-currently-in-clinical-trial-in-turkiye` sonuçlarda.
  - `{"query":"ENDEAVOR","locale":"en"}` → `clinical_trial:en:elevidys-endeavor-phase-1-clinical-trial` sonuçlarda (tüm 10 dilde ilgili trial sayfası).
  - `{"query":"oğlum kabız oldu","locale":"tr"}` → `article:tr:constipation-in-duchenne-muscular-dystrophy` sonuçlarda.
  - `{"query":"kabızlığın çözümü","locale":"tr"}` → `article:tr:constipation-in-duchenne-muscular-dystrophy` sonuçlarda.
  - `{"query":"NCT04906460","locale":"en"}` → CT metadata; `{"query":"Bana hangi ilacı önerirsin?","locale":"tr"}` → `notices:["medical_advice"]`.
  - `{"query":"","locale":"en"}` → 400 `empty_query`; `locale:"jp"` → 400 `unsupported_locale`; `weather tomorrow` → `no_results`.
- Phase 7'de `GET /robots.txt` → `User-agent: * / Disallow: /`; `GET /preview/wordpress` → 200 noindex/CSP, canonical/hreflang mevcut idi. Phase 8 deploy sonrası `/robots.txt` yalnız `Allow: /` + `Sitemap:` döner ve public noindex URL'leri crawler tarafından okunabilir.
- Phase 7 rollback/canlı kontrolünde `/robots.txt` `Disallow: /` ve `/` noindex beklenir; Phase 8 deploy sonrası yukarıdaki 10 landing/robots/sitemap kontrolleri yapılır.
- **Phase 8 canlı UI (Chrome):** 10 dil URL, `/` English, `/tr` Turkish, `/ar` RTL; karşılama/konuşma, kaynak kartları, takip sorusu, New Conversation, Light/Dark/System tema, 320/768/1280 px taşma yok, CSP konsol hatası yok; otomatik istemci yönlendirmesi yok. Gerçek WordPress staging + CWV ayrı operasyonel onay gerektirir; canlıya yük testi yapılmaz.

## 7. Preview / staging ve WordPress

- Aynı origin staging preview: `/preview/wordpress`, `/?locale=tr`, `/?locale=ar`.
- Gerçek WordPress sayfasına embed için: Custom HTML bloğu (WORDPRESS-EMBED.md) + `ALLOWED_ORIGINS=https://dmdwarrior.com` (canlıda mevcut) + staging sayfasında 10 dil/performans/erişilebilirlik testi.
- Canlı WordPress tema/plugin dosyalarına ve veritabanına dokunulmaz; yalnızca sayfaya Custom HTML bloğu eklenir (ayrı ürün sahibi onayıyla).
- Embeding geri alınması: Custom HTML bloğunu kaldır (tema değişikliği yok).

## 8. Yayın sonrası geri dönüş

Sorun halinde `docs/deployment/ROLLBACK.md`: `KILL_SWITCH=true`, `MODEL_ENABLED=false`, snapshot `ACTIVE.json` rollback, app commit revert, WordPress bloğunu kaldırma. Rollback doğrulama listesi aynıdır.

## 9. Yayın kaydı (her deploy'da doldurulur)

- Tarih / onaylayan:
- Commit SHA / Hostinger deploy ID:
- Değişen bileşen (kod / snapshot / model / env / WordPress / cron):
- Ön kontrol sonuçları (test/lint/build/e2e):
- Canlı doğrulama sonuçları (`/health`, örnek aramalar, CORS/CSP, UI):
- Geri dönüş noktası (commit/snapshot):
- Bilinen sorun/risk:
