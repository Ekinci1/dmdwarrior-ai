# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 5 — User Interface & WordPress Integration
- **Güncel durum:** **COMPLETED / APPROVED (Gate 5)** — 10 dilli arayüz, locale dosyaları, RTL, tema, durumlar, lazy WordPress widget/loader, WordPress staging preview, tarayıcı denetimi, benchmark, commit/push ve canlı deploy tamamlandı.
- **Onay durumu:** Gate 1, Gate 2, Gate 3, Gate 4 ve **Gate 5 onaylandı** (tasarım sonra geliştirilebilir notuyla). Phase 5 commit `4668e16` `origin/main`'e push edildi ve canlıya deploy edildi.
- **Sonraki faz (Phase 6):** BAŞLAMADI — ürün sahibinin Phase 6 başlatma talimatı bekleniyor
- **Maliyet:** 0 USD (yeni npm bağımlılığı yok; harici font/analitik/ücretli servis yok; Chrome denetimi kurulu Chrome/Edge ile ek paketsiz)
- **Git / deploy:** Phase 1 `8a0f590`, Phase 2 `b4bee8b`, Phase 3 + deploy düzeltmeleri `9689e41`, `b258753`, `1ce9dd3`, `0cfcf17`, `3dc8862`, `cc2b2f6`, Phase 4 `df7ff27` + `c57b503`, **Phase 5 `4668e16`** → `origin/main` push edildi. **Canlı:** `https://ai.dmdwarrior.com` Phase 5 UI/embed + `phase4-full-v1` (9.030 doc / 40.736 chunk) sunuyor; `/` 200 (10 dilli arayüz, noindex), `/preview/wordpress` 200, `/embed/loader.js` + `/ui/*` erişilebilir, `/robots.txt` `Disallow: /`. Hostinger deploy `01a2c6f0-ccf4-7581-bd90-82d407b7b165` başarılı; canlı smoke **34/34 PASS** (`phase5-live-smoke.json`); süreç RSS ~461 MB. Cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint (Phase 5)

Phase 5 tamamlandı ve Gate 5 onayıyla canlıya alındı: 10 dilde marka uyumlu, erişilebilir bağımsız arama sayfası (`GET /`), 10 locale dosyası (42 anahtar × 10; Arapça RTL), açık/koyu tema, loading/no-results/error/advice durumları, erişilebilir sonuç kartları (tür, başlık, kısa açıklama, bağlantı, tarih, NCT, sponsor/status, sözlük terimi, doğrulanmış ilgili bağlantılar) yayında. WordPress için tek Custom HTML bloğu + küçük lazy loader (`/embed/loader.js`, 9.017 B raw / 3.091 B gzip) ve tıklama sonrası yüklenen widget modülü (`/embed/widget.js`) yayında; mock WordPress staging preview'ı (`/preview/wordpress`) canonical/hreflang etiketlerini koruyarak çalışıyor. `npm test` 154/154, lint 0, Chrome headless denetimi **112/112 PASS**, canlı smoke **34/34 PASS** (20 rota + 14 tarayıcı kontrolü). Phase 5 commit `4668e16` push edildi, Hostinger deploy başarılı; Phase 6 bekleniyor.

## Tamamlanan işler (Phase 5)

- **Bağımsız arama sayfası (`public/ui/`):** `index.html`, `app.css`, `page.js`, `ui-app.js` (paylaşılan widget bileşeni), `ui-core.js` (saf yardımcılar); `GET /` üzerinden sunulur. Dil seçici, örnek arama çipleri (`examples`), arama formu, durum alanı, sonuç/boş/hata kartları, footer; tüm dinamik metinler `textContent` ile yazılır, bağlantı URL'leri istemcide de `https://dmdwarrior.com` (port/userinfo yok) kontrolünden geçer.
- **10 locale dosyası (`public/ui/locales/*.json`):** `en, tr, zh, hi, es, fr, de, pt, ru, ar` — her biri aynı 42 anahtarla eksiksiz; boş görünür metin yok; placeholder setleri tutarlı; `ar` `dir:"rtl"`; loader launcher etiketleri locale dosyalarıyla birebir. Eksik locale yüklemesinde `en` fallback.
- **RTL + tema + erişilebilirlik:** Arapça için `<html>` ve widget kökünde `dir="rtl"` (widget, İngilizce sayfada bile kendi RTL yönünü korur); CSS mantıksal özellikler; açık/koyu tema (`prefers-color-scheme` + `data-theme`), `prefers-reduced-motion`, `prefers-contrast`; skip link, görünür odak halkaları, `role="search"`, label/aria-describedby, `role="status"` + `aria-live`, `role="alert"`, sonuç başlığına odak taşıma, 44–48 px hedefler; tüm widget CSS'i `.ddw-*` kapsamlı.
- **Durumlar:** idle, loading (aria-busy + skeleton + canlı duyuru), sonuçlar (maks. 5), `no_results` (boş durum), istemci doğrulama (boş / >250 kod noktası), ağ/rate-limit/server hataları + tekrar dene; tıbbi öneri sorgusunda `adviceNotice` (`role="alert"`), kalıcı `medicalNotice` (`role="note"`).
- **Sonuç kartları:** başlık bağlantısı, kısa açıklama, yerelleştirilmiş tür rozeti, tarih (`updatedAt`, `Intl.DateTimeFormat`), NCT çipleri, CT sponsor/durum (6 status kodu 10 dilde çevrildi), sözlük `termName`, tool `relatedLinks` (maks. 3 doğrulanmış bağlantı), dil fallback notu.
- **WordPress embed (`public/embed/`):** `loader.js` — classic IIFE, 10 dil launcher etiketi, `data-locale`, `data-lazy="interaction"` (varsayılan; tıklama/Enter) veya `"visible"` (IntersectionObserver, 200px), `data-theme`, `data-label`, script origin'inden base URL; launcher stilleri satır içi; tam CSS/JS/locale tıklamaya kadar yüklenmez. `widget.js` — kuyruğu işleyen modül; sayfa `<head>` etiketlerine (canonical/hreflang) dokunmaz. `preview-wordpress.html` — mock WordPress staging sayfası (`GET /preview/wordpress`, `?locale=tr|ar`), Custom HTML bloğu + loader, canonical/hreflang demonstration.
- **Sunucu rotaları (`src/server/app.js`):** `GET /`, `/robots.txt`, `/preview/wordpress`, `/ui/*`, `/embed/*`; tüm yanıtlarda `X-Robots-Tag: noindex, nofollow, noarchive`; statik CSS/JS `public, max-age=3600`, locale JSON `public, max-age=600`, HTML/API `no-store`; `express.static` güvenli ayarlar (`dotfiles: ignore`, `index:false`, `redirect:false`); 404 eşlemesi; mevcut `/api/search` ve `/health` değişmedi.
- **SEO planı:** `robots.txt` → `User-agent: * / Disallow: /`; `/` ve preview'da meta robots `noindex, nofollow, noarchive`; arama `POST`, URL/query parametresi/history kullanılmaz; widget mevcut URL/canonical/hreflang'e dokunmaz (tarayıcı testi); canlı DMDWarrior sitelerine dokunulmadı. Kılavuz: `docs/deployment/WORDPRESS-EMBED.md`.
- **Testler:** `npm test` **154/154 PASS** (önceki 128 + yeni 26 UI testi; unit 75, integration 42, security 4, retrieval 7, UI 26); `npm run lint` 0; `npm run build` OK (UI dosyaları build-check'e eklendi). Yeni testler: `tests/ui/locales.test.js` (6), `tests/ui/ui-core.test.js` (8), `tests/ui/server-ui.test.js` (5), `tests/ui/embed-loader.test.js` (7).
- **Chrome headless denetimi (`npm run verify:ui`):** `docs/phases/artifacts/phase5-ui-browser-audit.json` — **112/112 PASS**: 10 dil × (içerik/yön/anahtar sızıntısı yok + 320/768/1280 taşma yok = 30 genişlik ölçümü); klavye ilk Tab skip link görünür + Enter ile arama; en NCT kartı (CT, sponsor/status/NCT/tarih, odak başlık); tr tool kartı (2 ilgili bağlantı, 320 px taşma yok); ar RTL tool kartı (Arapça etiketler, 320 px taşma yok); tıbbi uyarı, no_results, boş sorgu doğrulama, engellenen ağ hatası + tekrar dene; WordPress preview: ilk yüklemede yalnız `/embed/loader.js`, tıklama sonrası CSS/widget/core/locale yükleniyor + input odak + URL değişmiyor, canonical (1) ve hreflang (3) öncesi/sonrası aynı, widget araması tool + 3 ilgili bağlantı, 320/768/1280 taşma yok; ar preview launcher/widget RTL, sayfa LTR, 320 px taşma yok. Yerel: standalone 7 kaynak, 53.593 B transfer, FCP 64 ms; preview load 49 ms. Ekran görüntüleri: `phase5-preview-en-results.png`, `phase5-preview-tr-mobile.png`, `phase5-preview-ar-rtl.png`, `phase5-preview-wordpress-widget.png`.
- **Asset benchmark (`npm run benchmark:ui`):** `docs/phases/artifacts/phase5-ui-benchmark.json` — standalone ilk yükleme 52.957 B raw / 14.043 B gzip (6 istek); lazy embed ilk yükleme **9.017 B raw / 3.091 B gzip (1 istek, yalnız loader)**; tam widget açıldıktan sonra 60.833 B raw / 16.510 B gzip (5 istek). Lazy başlangıç tam widget'a göre raw %85,2, standalone'a göre raw %83,0 daha küçük.
- **Canlı deploy doğrulaması (30 Aralık 2026):** Phase 5 commit `4668e16` push edildi; Hostinger deploy `01a2c6f0-ccf4-7581-bd90-82d407b7b165` build/publish/restart OK; console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`. Canlı smoke `docs/phases/artifacts/phase5-live-smoke.json` **34/34 PASS**: `/health` 200 (phase4), `/` 200 (`no-store`, `X-Robots-Tag`, meta robots), `/robots.txt` `Disallow: /`, 10 locale JSON 200 (ar rtl), `/ui/*` + `/embed/*` 200, `/preview/wordpress` 200 noindex, `/api/search` CT metadata doğru; canlı Chrome headless: en/tr/ar render + arama + 320 px taşma yok + ar RTL; `/preview/wordpress` lazy (yalnız loader) → tıklama sonrası widget + canonical/hreflang korunumu + widget araması + 320 px taşma yok. Canlı süreç RSS ~461 MB.
- **Hostinger/Passenger statik davranışı (canlıda gözlendi):** `public/` altındaki `/ui/*` ve `/embed/*` statik dosyaları Passenger/LiteSpeed tarafından doğrudan sunuluyor; platform CSS/JS'e `Cache-Control: public, max-age=604800` (7 gün) uyguluyor ve bu statik yanıtlarda uygulamanın `X-Robots-Tag` başlığı görünmüyor (bazı locale JSON yanıtlarında cache-control yok). SEO koruması `/robots.txt` `Disallow: /` + HTML/API noindex ile sürüyor; statik varlık güncellemelerinde 7 günlük cache için cache-busting/purge Phase 6/7'de değerlendirilmeli. Dinamik rotalar (`/`, `/preview/wordpress`, `/robots.txt`, `/health`, `/api/search`) uygulama başlıklarını koruyor.
- **Doküman:** `docs/phases/PHASE-5-UI-REPORT.md`, `docs/deployment/WORDPRESS-EMBED.md`, `README.md`, `AGENTS.md`, `docs/deployment/HOSTINGER.md` (6.3 UI/embed yolları).

## Phase 1–4 özeti (tamamlandı, Gate 1–4 onaylı)

- **Phase 1:** E5 q8 model, 100 doc örneklem, 120+20 sorgu; hybrid 70/70.
- **Phase 2:** tam envanter (o dönem 9.230), `phase2-full-v1`, coverage 8/8, verify 21/21, 94 test.
- **Phase 3:** WP page'leri çıkarıldı (9.150 doc); kompakt lexical index + düşük bellek (~510 MB RSS); 180+40 sorgu (hybrid 100/100, 50/50, 10/10; held-out 20/20+20/20); `POST /api/search` + `GET /health`; 107 test; canlıya alındı.
- **Phase 4:** CT/Dictionary/Exon Tool adapter'ları; 4.850 kayıt zenginleştirildi; 120 sözlük kategori hub'ı çıkarıldı (9.030 doc); `phase4-full-v1` (9.030 doc / 40.736 chunk, 40.736 vektör reuse); tip-duyarlı sıralama + sanitize `trial`/`termName`/`relatedLinks`; 128 test, coverage 12/12, app smoke 40/40; commit `df7ff27` push ve canlı deploy (`01a2c6db` / docs deploy `01a2c6dd`), canlı smoke 11/11 PASS (`phase4-live-smoke.json`), süreç RSS ~480 MB. Canlı `phase4-full-v1` sunuyor; `phase3-full-v1` rollback için korunuyor.

## Bekleyen işler / açık noktalar

- **Phase 6 (başlamadı):** ürün sahibinin başlatma talimatı bekleniyor. Öncelikler: `https://dmdwarrior.com` için CORS allowlist + OPTIONS preflight (gerçek WordPress embed için zorunlu), CSP, güvenlik/DoS/gizlilik testleri, staging yük testi, Hostinger statik cache/cache-busting, gerçek WordPress staging sayfasında Core Web Vitals ölçümü, Model/indeks pinning, kill switch, rollback runbook.
- **Gerçek WordPress staging + CORS (PENDING, Phase 6/7):** `dmdwarrior.com` → `ai.dmdwarrior.com` cross-origin API + locale istekleri için Phase 6'da tam eşleşmeli `ALLOWED_ORIGINS=https://dmdwarrior.com` CORS allowlist + OPTIONS preflight gerekir (wildcard yok). Gerçek staging WordPress sayfasında 10 dil, Core Web Vitals/performans ve tema uyumu testi yapılmalı.
- **Çeviri hakemliği (PENDING öneri):** 10 dilde metinler hazır; ana dil konuşuru incelemesi yayın öncesi önerilir.
- **Hostinger limitleri (PENDING):** RAM/CPU/process/cron/disk değerleri hPanel'den yazılı doğrulanmadı; staging yük testi Phase 6'da izinle yapılacak.
- **İsteğe bağlı karar:** lexical-only fallback'te daha az sonuç/uyarı mı yoksa "service unavailable" mı tercih edilir (şu an dürüst mod bildirimiyle çalışıyor).

## Bilinen limitasyonlar / riskler

- **Phase 5 canlıda:** `https://ai.dmdwarrior.com/` arayüzü ve `/preview/wordpress` yayında; API snapshot `phase4-full-v1`.
- **Cross-origin WordPress şu an desteklenmiyor:** CORS başlıkları yok (Phase 6); yalnızca aynı origin / yerel staging preview çalışır. Canlı WordPress'e embed için Phase 6 CORS şart.
- **Hostinger statik varlık cache'i:** `public/` altındaki CSS/JS Passenger tarafından doğrudan sunuluyor (7 gün cache, uygulama `X-Robots-Tag` başlığı yok); statik güncellemelerde cache-busting/purge gerekebilir. SEO `/robots.txt` + HTML/API noindex ile korunuyor.
- **Tarayıcı denetimi kapsamı:** Chrome headless (Windows) ile 320/768/1280 px; Safari/Firefox, gerçek mobil cihaz ve ekran okuyucu testi yapılmadı; otomatik axe/Lighthouse denetimi Phase 6'da eklenebilir.
- **Çeviri kalitesi:** Anahtar tamlığı ve tutarlılık testli; 8 dil için ana dil hakemliği yok.
- **Gerçek WP sayfa etkisi:** Yerel mock preview'da doğrulandı; gerçek WordPress tema/plugin etkileşimi ve Core Web Vitals etkisi staging sayfasında ölçülmedi.
- **API yükü:** UI her form submit'te tek `POST /api/search` yapar (`limit:5`), önceki isteği `AbortController` ile iptal eder, 20 sn timeout; toplu yük/DoS davranışı Phase 6 kapsamında.
- **Hostinger idle davranışı:** 5 dk istek gelmezse süreç kapanıp sonraki istekte yeniden başlıyor (ilk istek ~1,5 sn init/503 initializing); izleme Phase 6'da.
- Repo public; `local-data/`, `model-cache/`, `runtime-package/`, `.env` git dışı; Phase 5 commit'inde yalnız kod/test/doküman/artifact/screenshot olacak.

## Sonraki güvenli adım

Phase 5 Gate 5 onayıyla tamamlandı, commit `4668e16` push edildi ve canlıya deploy edildi. Ürün sahibi Phase 6 — Security, Privacy & Performance Optimization fazını başlatma talimatı verene kadar yeni kod/commit/deploy yapılmaz. Phase 6'da öncelik: `https://dmdwarrior.com` için CORS allowlist + OPTIONS preflight, CSP, güvenlik/gizlilik/yük testleri, Hostinger limit doğrulaması, statik cache/cache-busting ve gerçek WordPress staging entegrasyonu.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`, `PHASE-2-INDEXING-REPORT.md`, `PHASE-3-SEARCH-REPORT.md`, `PHASE-4-INTEGRATION-REPORT.md`, **`PHASE-5-UI-REPORT.md`**
- `docs/deployment/HOSTINGER.md`, **`WORDPRESS-EMBED.md`**
- `docs/phases/artifacts/phase5-ui-browser-audit.json`, `phase5-ui-benchmark.json`, `phase5-live-smoke.json`, `phase5-preview-*.png`
- `public/ui/*`, `public/embed/*`, `src/server/app.js`, `src/server/runtime.js`, `src/server/index.js`
- `tests/ui/*`, `tests/unit/*`, `tests/integration/*`, `tests/security/*`, `tests/retrieval/*`
- `scripts/verify/ui-browser-audit.mjs`, `scripts/benchmark/ui-benchmark.mjs`, `scripts/index/enrich-apps.mjs`, `scripts/index/coverage.mjs`, `scripts/verify/app-smoke.mjs`
- Git dışı: `model-cache/`, `local-data/` (records 9.030, inventory 9.030, snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, benchmark, coverage, verify)
