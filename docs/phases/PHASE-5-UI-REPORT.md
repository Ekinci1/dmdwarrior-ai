# Phase 5 — User Interface & WordPress Integration Report

> **Phase 6 notu:** UI/embed kaynakları Phase 6'da `public/` → `web/` altına taşındı (Express tarafından güvenlik başlıkları/CORS ile sunulur). Bu raporun "Changed files" bölümündeki `public/` yolları Phase 5 zamanındaki yerleşimi anlatır; güncel yollar için Phase 6 raporuna bakın.

| Alan | Değer |
|---|---|
| Phase | Phase 5 — User Interface & WordPress Integration |
| Date | 30 Aralık 2026 |
| Status | **COMPLETED — APPROVED & DEPLOYED** |
| Product owner approval | **APPROVED (Gate 5, 30 Aralık 2026)** — tasarım sonra geliştirilebilir |
| UI | Vanilla HTML/CSS/ES modules, no new dependency; standalone page `/` + WordPress widget prototype (`/embed/loader.js` + `/embed/widget.js`) |
| Locales | **10 / 10 complete** (`en, tr, zh, hi, es, fr, de, pt, ru, ar`); Arabic RTL; all visible strings from locale JSON |
| Browser audit (Chrome headless) | **112 / 112 checks PASS** — 10 locales × 320/768/1280 overflow, keyboard, results, advice/empty/error states, lazy embed, RTL |
| Unit / integration tests | **154 / 154 PASS** (128 previous + 26 new UI tests), lint 0 |
| Asset benchmark | Standalone 52.957 B raw (14.043 B gzip) · lazy embed initial **9.017 B raw (3.091 B gzip)** · full widget after open 60.833 B raw (16.510 B gzip) |
| WordPress staging preview | Local mock WordPress page `GET /preview/wordpress` (`?locale=tr`, `?locale=ar`); canonical/hreflang tags preserved; no live WordPress/theme/plugin changes |
| Live deployment | **`https://ai.dmdwarrior.com/` live** (commit `4668e16`; Hostinger deploy `01a2c6f0-ccf4-7581-bd90-82d407b7b165`); live smoke **34/34 PASS** (`phase5-live-smoke.json`) |
| Cost impact | **0 USD** (no new package, no paid service, no external fonts/analytics) |
| Git / deploy | Phase 5 commit `4668e16` pushed to `origin/main`; UI/embed deployed on Hostinger (API snapshot still `phase4-full-v1`) |
| Next phase | Phase 6 — **NOT STARTED** (awaiting product-owner kickoff) |

---

## 1. Phase, date, status

- **Faz:** Phase 5 — User Interface & WordPress Integration (yedi fazlı planın beşinci fazı).
- **Tarih:** 30 Aralık 2026.
- **Durum:** COMPLETED — Gate 5 ürün sahibi tarafından onaylandı (30 Aralık 2026; tasarımın sonra geliştirilebileceği notuyla); commit `4668e16` push edildi ve canlıya deploy edildi. 10 dilli bağımsız arama sayfası, 10 locale dosyası, Arapça RTL, açık/koyu tema, loading/no-results/error durumları, erişilebilir sonuç kartları, lazy WordPress loader/widget prototipi, yerel WordPress staging preview'ı, tarayıcı tabanlı responsive/erişilebilirlik denetimi, performans kıyaslaması ve SEO kontrol planı tamamlandı.
- **Ön koşul:** Gate 4 ürün sahibi tarafından onaylandı; Phase 4 commit `df7ff27` push edildi, canlı `phase4-full-v1`'e deploy edildi (`c57b503` doküman kaydı). Phase 5 ürün sahibi talebiyle başladı (`Phase 5'e geç`).
- **Gate 5 sonucu:** Ürün sahibi tasarımı ve WordPress yerleşim yöntemini onayladı; commit/push ve deploy yetkisi verdi. Canlıda `GET /` arayüzü, `/ui/*`, `/embed/*`, `/robots.txt` ve `/preview/wordpress` yayında. Canlı WordPress teması/plugin dosyaları değiştirilmedi; gerçek WordPress sayfasında cross-origin staging testi Phase 6 CORS allowlist sonrası yapılacak.

---

## 2. Scope completed

| İş | Durum | Özet |
|---|---|---|
| Bağımsız AI arama sayfası | Tamam | `public/ui/index.html` + `page.js` + `ui-app.js` + `ui-core.js` + `app.css`; `GET /` üzerinden sunulur; dil seçici, örnek aramalar, sonuç kartları, durum yönetimi |
| 10 locale dosyası + fallback | Tamam | `public/ui/locales/{en,tr,zh,hi,es,fr,de,pt,ru,ar}.json`; aynı anahtar seti, boş metin yok, placeholder tutarlılığı testli; eksik/başarısız locale yüklemesinde `en` fallback |
| Arapça RTL + tema | Tamam | `ar` için `dir="rtl"` hem `<html>` hem widget kökünde; CSS mantıksal özellikler (`inset-inline`, `margin-inline`, `border-inline-start`); açık/koyu tema (`prefers-color-scheme` + `data-theme` override), `prefers-reduced-motion`, `prefers-contrast` |
| Durumlar | Tamam | Idle, loading (aria-busy + skeleton + canlı duyuru), sonuçlar (1–5), no_results, ağ/rate-limit/server hataları + tekrar dene, istemci doğrulama (boş / >250 kod noktası), tıbbi öneri uyarısı |
| Sonuç kartları | Tamam | Başlık (gerçek DMDWarrior bağlantısı), kısa açıklama, tür etiketi, `updatedAt`, `nctIds`, klinik araştırma sponsor/durum, sözlük `termName`, tool `relatedLinks` (maks. 3 doğrulanmış bağlantı), dil fallback notu |
| Erişilebilirlik | Tamam | Skip link, görünür odak halkaları, `role="search"`, label/aria-describedby, `role="status"` + `aria-live`, `role="alert"`, sonuç başlığına odak taşıma, 44–48 px hedefler, klavye testi (Tab + Enter) |
| Responsive tasarım | Tamam | 320 / 768 / 1280 px genişlikte 10 dilde ve sonuç/tool/arama durumlarında yatay taşma yok (Chrome headless ölçümü); 560 px altında dikey form, tam genişlik buton/çipler |
| WordPress embed prototipi | Tamam | `public/embed/loader.js` (lazy, 10 dil launcher etiketi, `data-locale`, `data-lazy=interaction|visible`, `data-theme`, `data-label`) + `public/embed/widget.js` (paylaşılan UI bileşenini widget modunda bağlar) |
| Staging preview | Tamam (yerel) | `GET /preview/wordpress` mock WordPress sayfası; Custom HTML bloğu + `loader.js`; `?locale=tr` / `?locale=ar`; canonical/hreflang etiketleri korunur; canlı WordPress'e dokunulmadı |
| Lazy-loading performans kıyaslaması | Tamam | `npm run benchmark:ui` → `phase5-ui-benchmark.json`; tarayıcı denetiminde preview ilk yüklemede yalnızca `/embed/loader.js` (uygulama varlıklar), tıklamadan sonra CSS/JS/locale yüklenir; standalone transfer 53.593 B, FCP ~64 ms (yerel) |
| SEO kontrol planı | Tamam | `/robots.txt` `Disallow: /`, tüm yanıtlarda `X-Robots-Tag: noindex, nofollow, noarchive`, sayfada meta robots; arama `POST` ve URL/query oluşturmaz; widget mevcut canonical/hreflang/URL'ye dokunmaz (testli); `WORDPRESS-EMBED.md` |
| Testler | Tamam | `npm test` **154/154 PASS** (26 yeni UI testi: locale parity, UI core, server UI rotaları, loader vm testleri); `npm run lint` 0; `npm run build` OK |
| Tarayıcı denetimi | Tamam | `npm run verify:ui` → **112/112 PASS** (`phase5-ui-browser-audit.json`, 4 ekran görüntüsü) |

**Kapsam dışı / ertelenen:** Gerçek WordPress staging sayfasına yerleştirme ve cross-origin CORS (Phase 6 güvenlik allowlist'i sonrası), canlıya deploy (ayrı onay), Phase 6 tam güvenlik/yük testleri, Phase 7 yayın ve izleme. Canlı WordPress tema/plugin/veritabanı değişmedi.

---

## 3. UI kaynak kodu ve tasarım

### 3.1 Dosyalar

```
public/
  ui/
    index.html                  standalone page shell (noindex, favicon data URI, module entry)
    app.css                     scoped .ddw-* styles (brand red #a30000, light/dark, RTL, responsive)
    page.js                     standalone bootstrap (locale from ?locale / html lang / browser)
    ui-app.js                   shared search widget component (DOM, states, cards, i18n)
    ui-core.js                  pure helpers (locale, validation, URL safety, dates, result models)
    locales/{en,tr,zh,hi,es,fr,de,pt,ru,ar}.json
  embed/
    loader.js                   lightweight classic loader (launcher, lazy asset injection)
    widget.js                   module entry mounting queued widgets
    preview-wordpress.html      mock WordPress staging preview (canonical/hreflang demo)
  robots.txt?                   served dynamically by the app (Disallow: /)
```

- **Tasarım:** DMDWarrior marka kırmızısı (`#a30000`) birincil renk; temiz kart/yüzey düzeni; tür rozetleri (makale nötr, klinik araştırma mavi, sözlük mor, ekzon aracı turkuaz); tıbbi uyarı kehribar renkli kalıcı `role="note"` kutusu; tıbbi öneri sorgusunda ek `role="alert"` uyarısı.
- **CSS izolasyonu:** Tüm widget kuralları `.ddw-*` altında; `body.ddw-standalone` yalnızca bağımsız sayfada eşleşir. `app.css` WordPress sayfasına yüklendiğinde sitenin `body`, `a`, `button` vb. stillerini etkilemez.
- **Güvenlik:** Tüm dinamik metinler `textContent` ile yazılır; kullanıcı sorgusu veya API verisi HTML olarak yorumlanmaz; sonuç ve ilgili bağlantı URL'leri istemcide de `https://dmdwarrior.com` (port/userinfo yok) kontrolünden geçer. Sorgu `localStorage`/çerez/analitiğe yazılmaz.

### 3.2 Locale dosyaları

Her dosyada aynı 42 anahtar bulunur: başlık/açıklama, skip link, hero, tıbbi uyarılar, form etiketleri/placeholder/buton/ipucu, 3 örnek sorgu, sonuç/boş/hata metinleri, 4 tür etiketi, 6 klinik araştırma durumu, tarih/sponsor/durum/sözlük etiketleri, ilgili bilgiler, dil fallback, model fallback, dil seçici, footer ve launcher etiketi. `tests/ui/locales.test.js` tüm anahtarların eşleştiğini, boş olmadığını, placeholder'ların ({query}, {count}, {date}, {sponsor}, {status}, {term}) tutarlı olduğunu, `ar` dosyasının `dir: "rtl"` olduğunu ve loader launcher etiketlerinin locale dosyalarıyla birebir aynı olduğunu doğrular.

---

## 4. WordPress embed yöntemi

Ayrıntılı kılavuz: [`docs/deployment/WORDPRESS-EMBED.md`](../deployment/WORDPRESS-EMBED.md).

```html
<div data-dmdwarrior-ai data-locale="tr" data-lazy="interaction" data-theme="auto"></div>
<script src="https://ai.dmdwarrior.com/embed/loader.js" defer></script>
```

- **Tema/plugin değişikliği yok:** Yalnızca Gutenberg Custom HTML bloğu; mevcut sayfa URL/canonical/hreflang ve tema dosyalarına dokunulmaz.
- **Lazy yükleme:** Sayfa yüklenirken yalnızca loader (9.017 B raw / 3.091 B gzip) iner; launcher stilleri loader içinde satır içi gelir. Tam widget CSS/JS/locale yalnızca tıklama/Enter sonrasında (veya `data-lazy="visible"` ile görünür alana yaklaşınca) yüklenir.
- **Staging preview:** `GET /preview/wordpress` (aynı origin). Sayfada `canonical` ve 3 `hreflang` etiketi vardır; tarayıcı testi bu etiketlerin widget öncesi/sonrası birebir aynı kaldığını doğrular.
- **Canlı WordPress öncesi zorunlu adım:** Gerçek WordPress `https://dmdwarrior.com` üzerinden `https://ai.dmdwarrior.com/api/search` (JSON POST) ve `/ui/locales/*.json` çağrıları cross-origin olacağından Phase 6'da **tam eşleşmeli CORS allowlist + OPTIONS preflight** eklenmelidir (`ALLOWED_ORIGINS=https://dmdwarrior.com`; wildcard yok). Bu nedenle gerçek WordPress yerleşimi Phase 6/7'ye bağlıdır; bu fazda yalnızca aynı origin staging preview ve prototip doğrulanmıştır.

---

## 5. Evidence / measurements

### 5.1 Otomatik testler

- `npm test`: **154/154 PASS** (önceki 128 + yeni 26)
  - `tests/ui/locales.test.js` (6 test): 10 dosya mevcudiyeti, anahtar/placeholder eşleşmesi, boş metin yok, `dir` / Arapça RTL, loader etiketi eşleşmesi, örneklerin yerelleşmesi.
  - `tests/ui/ui-core.test.js` (8 test): locale normalizasyonu/tarayıcı dili, 250 kod noktası doğrulaması, interpolasyon, güvenli URL doğrulaması, tarih biçimlendirme, sonuç modeli + güvenli olmayan veri filtreleme + maks. 3 ilgili bağlantı, Arapça etiketler, HTTP hata sınıflama.
  - `tests/ui/server-ui.test.js` (5 test): `/`, 10 locale dosyası, statik varlıklar + cache/robots başlıkları, `/robots.txt`, `/preview/wordpress`, path traversal 404, mevcut `/health` ve `/api/search` çalışmaya devam ediyor.
  - `tests/ui/embed-loader.test.js` (7 test): fake DOM ile loader'ın 10 dil launcher'ı, etkileşimde lazy yükleme (tek sefer), `__ddwMount` yolu, IntersectionObserver `visible` modu, canonical/hreflang korunması, script origin çözümü, idempotent başlatma.
- `npm run lint`: 0 hata. `npm run build`: OK (public UI dosyaları build-check kapsamına eklendi). Yeni npm bağımlılığı yok; `npm audit` 0.

### 5.2 Chrome headless tarayıcı denetimi (`npm run verify:ui`)

`scripts/verify/ui-browser-audit.mjs` gerçek yerel API + model (`phase4-full-v1`) ile çalışır; DevTools Protocol üzerinden Chrome headless kullanır (ek bağımlılık yok). Sonuç: **112/112 PASS** (`docs/phases/artifacts/phase5-ui-browser-audit.json`).

- **10 locale × 320/768/1280 px:** tüm görünür metinler locale dosyasıyla eşleşiyor; `lang`/`dir` doğru (ar `rtl`); yatay taşma 0; ham anahtar sızıntısı yok. Toplam 30 genişlik kontrolü + 60 locale içerik/yön kontrolü.
- **Klavye:** ilk `Tab` görünür skip link'e odaklanıyor (`top=12`); arama alanında `Enter` gerçek klavye olayıyla formu gönderiyor.
- **Sonuçlar:** `NCT04906460` → 2 kart, ilk kart `clinical_trial` (WVE-N531), sponsor/status/NCT/tarih doğru, odak sonuç başlığına taşınıyor; tr `Ekzon 51 delesyonu` → tool kartı + 2 ilgili bağlantı; ar `حذف الإكسون 44` → RTL, tool kartı, Arapça tüm etiketler; 320 px sonuç görünümünde taşma yok.
- **Durumlar:** tıbbi öneri sorgusunda `role="alert"` uyarı metni; hava durumu `no_results`; boş sorgu doğrulama mesajı + `aria-invalid` + odak input; ağ hatası (URL engellenerek) `error-state` + tekrar dene butonu.
- **Canlı smoke (`phase5-live-smoke.json`):** **34/34 PASS** (20 rota + 14 tarayıcı kontrolü) — canlı `/health` 200 (`phase4-full-v1`, 9030 doc, modelReady), `/` 200 `no-store` + `X-Robots-Tag` + meta robots, `/robots.txt` `Disallow: /`, 10 locale JSON 200 (ar `rtl`), `/preview/wordpress` 200 noindex, `/api/search` CT metadata doğru; canlı Chrome headless: en/tr/ar sayfaları yerelleştirilmiş render, arama sonuçları tool + ilgili bağlantılar, 320 px taşma yok, ar RTL; `/preview/wordpress` ilk yüklemede yalnız loader, tıklama sonrası widget yüklendi, canonical/hreflang korundu, widget araması tool + 3 ilgili bağlantı, 320 px taşma yok.
- **WordPress preview:** ilk yüklemede uygulama kaynaklarından yalnızca `/embed/loader.js` (widget JS/CSS/locale yok, `.ddw-root` yok, durum `lazy`); tıklama sonrası `/ui/app.css`, `/embed/widget.js`, `/ui/ui-app.js`, `/ui/ui-core.js`, `/ui/locales/en.json` yükleniyor, input odaklanıyor, URL değişmiyor; canonical (1) ve hreflang (3) widget öncesi/sonrası birebir aynı; widget aramasında tool kartı + 3 ilgili bağlantı; 320/768/1280 taşma 0. Arapça preview'da launcher ve widget `dir="rtl"`, sayfa `dir="ltr"` kalıyor (widget izolasyonu); 320 px taşma 0.
- **Yerel yükleme ölçümü:** standalone 7 kaynak, 53.593 B transfer, FCP 64 ms / first-paint 60 ms (yerel Chrome, önbellek temizlenmiş); preview sayfası load 49 ms; preview ilk yüklemede widget varlığı yok.
- **Ekran görüntüleri:** `docs/phases/artifacts/phase5-preview-en-results.png`, `phase5-preview-tr-mobile.png`, `phase5-preview-ar-rtl.png`, `phase5-preview-wordpress-widget.png`.

### 5.3 Asset / lazy-loading benchmark (`npm run benchmark:ui`)

`docs/phases/artifacts/phase5-ui-benchmark.json`:

| Senaryo | Raw | Gzip (zlib tahmini) | İstek |
|---|---:|---:|---:|
| Standalone sayfa ilk yükleme (HTML + CSS + 3 JS + 1 locale) | 52.957 B | 14.043 B | 6 |
| WordPress embed — etkileşim öncesi (yalnız loader) | **9.017 B** | **3.091 B** | **1** |
| WordPress embed — açıldıktan sonra (loader + CSS + widget + 2 paylaşılan JS + locale) | 60.833 B | 16.510 B | 5 |

Lazy başlangıç, tam widget boyutuna göre raw **%85,2** (51.816 B) daha küçük; standalone ilk yüklemesine göre raw **%83,0** (43.940 B) daha küçük. Tarayıcı denetimi bu tasarımı doğruladı: preview ilk yüklemesinde `/embed/loader.js` dışında uygulama varlığı istenmedi.

### 5.4 SEO kontrol planı

- `ai.dmdwarrior.com`: `GET /robots.txt` → `User-agent: * / Disallow: /`; tüm yanıtlarda `X-Robots-Tag: noindex, nofollow, noarchive`; `/` ve `/preview/wordpress` sayfalarında `<meta name="robots" content="noindex, nofollow, noarchive">`.
- Arama `POST /api/search`; arama sonucu URL'si veya query parametresi üretilmez, `history` API'si kullanılmaz; dil değişimi URL'yi değiştirmez.
- Widget mevcut WordPress sayfasının canonical/hreflang/URL'sine dokunmaz (tarayıcı testi); yalnızca `.ddw-*` kapsamlı stil ve kendi script/link düğümlerini ekler; sunucu tarafında sayfa çıktısına içerik eklenmez (JavaScript ile client-side).
- Mevcut DMDWarrior URL yapısı, sitemap, canonical, hreflang ve SEO eklentileri değiştirilmedi; canlı sayfalara hiçbir değişiklik yapılmadı.

---

## 6. Acceptance criteria

| Kriter | Durum | Gerekçe |
|---|---|---|
| 10 dilin tamamında görünür eksik çeviri yok; Arapçada doğru RTL | **PASS** | 10 locale dosyası aynı anahtar seti + boş metin yok testi; Chrome denetiminde 10 dilde görünür metinler dosyalarla eşleşti, `ar` RTL sayfa + widget. (Dil kalitesi için ana dil konuşuru incelemesi riskler bölümünde.) |
| 320 px ve üzeri mobil/tablet/masaüstünde yatay taşma/örtüşme yok; klavye ile kullanılabilir | **PASS (headless Chrome)** | 10 dil × 3 genişlik + sonuç/tool/RTL/widget 320 px ölçümlerinde 0 taşma; Tab/Enter, skip link, odak yönetimi doğrulandı. Gerçek cihaz/Safari/Firefox/screen reader testi yapılmadı. |
| 3–5 sonuç hedefi; yalnızca gerçek içerik varsa daha az olabilir | **PASS** | UI maksimum 5 kart gösterir (`limit:5`); sonuçlar yalnızca API snapshot'ından; no_results'ta 0 kart; gerçek sorgularda 2–5 kart doğrulandı. |
| Tıbbi uyarı görünür; kişiselleştirilmiş tıbbi tavsiye yok | **PASS** | Kalıcı `medicalNotice` + tıbbi öneri sorgusunda `adviceNotice` (`role="alert"`); UI hiçbir metin üretmez, yalnızca API sonuçlarını listeler. |
| Kullanıcı deneyimi ana sayfanın yayına açık özelliklerini, mevcut linkleri ve SEO'yu değiştirmez; üretim performans etkisi ölçülür | **PASS (canlı AI arayüzü + mock WP) / PENDING (gerçek WordPress)** | Canlı `/` ve `/preview/wordpress` yayında; mock WordPress preview'da canonical/hreflang/URL değişmedi; asset byte ve yerel/canlı smoke ölçümleri yapıldı. Gerçek WordPress staging sayfasına yerleştirme, cross-origin CORS ve gerçek sayfa Core Web Vitals karşılaştırması Phase 6/7'de yapılacak; bu fazda canlı WordPress'e dokunulmadı. |

---

## 7. Changed / added files (Phase 5, not committed)

**Yeni**
- `public/ui/index.html`, `public/ui/app.css`, `public/ui/page.js`, `public/ui/ui-app.js`, `public/ui/ui-core.js`
- `public/ui/locales/{en,tr,zh,hi,es,fr,de,pt,ru,ar}.json`
- `public/embed/loader.js`, `public/embed/widget.js`, `public/embed/preview-wordpress.html`
- `tests/ui/locales.test.js`, `tests/ui/ui-core.test.js`, `tests/ui/server-ui.test.js`, `tests/ui/embed-loader.test.js`
- `scripts/verify/ui-browser-audit.mjs`, `scripts/benchmark/ui-benchmark.mjs`
- `docs/deployment/WORDPRESS-EMBED.md`, `docs/phases/PHASE-5-UI-REPORT.md`
- `docs/phases/artifacts/phase5-ui-browser-audit.json`, `phase5-ui-benchmark.json`, `phase5-live-smoke.json`, `phase5-preview-*.png` (4 görüntü)

**Güncellenen**
- `src/server/app.js` — `/`, `/robots.txt`, `/preview/wordpress`, `/ui/*`, `/embed/*`; tüm yanıtlarda `X-Robots-Tag`; statik varlık cache başlıkları; 404 hata eşlemesi
- `eslint.config.js` — `public/**/*.js` için browser globals
- `scripts/verify/build-check.mjs` — UI kaynak dosyaları build ön kontrolüne eklendi
- `package.json` — `verify:ui`, `benchmark:ui` script'leri
- `README.md`, `AGENTS.md`, `PROJECT-STATUS.md`, `docs/deployment/HOSTINGER.md`

**Git dışı yerel:** `local-data/benchmark/ui-benchmark.json`, Chrome test profili geçici olarak `os.tmpdir()` altında oluşturulup silindi, `local-data/tmp-*.mjs` geçici debug scriptleri.

---

## 8. Risks and limitations

- **CORS / gerçek WordPress:** Canlı WordPress `https://dmdwarrior.com` üzerinden API ve locale istekleri cross-origin olacaktır; şu an CORS başlıkları yoktur (Phase 6 güvenlik kapsamı). Bu nedenle gerçek WordPress entegrasyonu Phase 6 sonrası yapılmalıdır; yerel staging preview aynı origin'de çalışır ve yöntemi doğrular.
- **Gerçek WordPress staging testi yapılmadı:** Canlı WordPress'e dokunma yetkisi/isteği yok; staging sayfası sağlanınca 10 dil, gerçek sayfa performansı (Core Web Vitals, LCP/CLS), tema çakışmaları ve erişilebilirlik yeniden ölçülmelidir.
- **Tarayıcı kapsamı:** Responsive/erişilebilirlik denetimi Chrome headless (Windows, DevTools Protocol) ile yapıldı; Safari/Firefox, gerçek mobil cihaz ve ekran okuyucu testi yapılmadı. Renk kontrastları elle seçildi; otomatik axe/Lighthouse denetimi Phase 6'da eklenebilir (yeni ücretli servis gerekmez).
- **Çeviri kalitesi:** 10 dilde metinler proje ekibince hazırlandı; anahtar tamlığı otomatik doğrulandı ancak 8 dil için ana dil konuşuru hakemliği yoktur (Phase 3'teki aynı sınırlama). Yayın öncesi ürün sahibi/ana dil incelemesi önerilir.
- **Kök yol artık canlıda arayüz:** `https://ai.dmdwarrior.com/` Phase 5 deploy sonrası 404 yerine arama arayüzünü gösteriyor (`?locale=tr` / `?locale=ar`); API snapshot `phase4-full-v1` değişmedi.
- **Hostinger/Passenger statik dosya davranışı (canlıda gözlendi):** `public/` altındaki `/ui/*` ve `/embed/*` statik dosyaları Passenger/LiteSpeed tarafından doğrudan sunuluyor; platform CSS/JS'e `Cache-Control: public, max-age=604800` (7 gün) uyguluyor ve bu statik yanıtlarda uygulamanın `X-Robots-Tag` başlığı görünmüyor (bazı locale JSON yanıtlarında cache-control yok). SEO koruması `/robots.txt` `Disallow: /` + HTML/API `noindex` ile sürüyor; statik varlık güncellemelerinde 7 günlük platform cache nedeniyle cache-busting/purge Phase 6/7'de değerlendirilmeli. Dinamik rotalar (`/`, `/preview/wordpress`, `/robots.txt`, `/health`, `/api/search`) uygulama başlıklarını koruyor.
- **Gerçek arama API'sine yük:** UI her aramada tek `POST /api/search` yapar (debounce yok, form submit); mevcut rate limit 60/60 sn; anda birden fazla istek iptal edilir (`AbortController`, 20 sn timeout). Yük testi Phase 6 kapsamındadır.
- **Model fallback:** API `modelFallback:true` dönerse UI bunu küçük bir notla gösterir; lexical-only kalite sınırı Phase 3'teki gibidir.

---

## 9. Cost

- Yeni npm bağımlılığı yok; Chrome denetimi kurulu Chrome/Edge ile ek paket olmadan çalışır.
- Harici font, ikon CDN'i, analitik, ücretli API/servis/GPU yok. **Ek maliyet: 0 USD.**

---

## 10. Security / privacy impact

- Kullanıcı sorguları loglanmaz, çerez/`localStorage`/analitik kullanılmaz; `Cache-Control: no-store` API ve HTML'de korunur.
- Tüm dinamik içerik `textContent` ile yazılır; API'den gelen başlık/açıklama/URL'ler HTML olarak yorumlanmaz. Bağlantılar istemcide `https://dmdwarrior.com` + port/userinfo yok kuralıyla doğrulanır.
- Statik varlıklar dışında yeni dosya erişimi yoktur; `express.static` `dotfiles: 'ignore'`, `index: false`, `redirect: false` ile sınırlandı; path traversal testleri 404 döndürür.
- Widget script'i kendi origin'ini `document.currentScript.src` üzerinden çözer; sayfaya inline script enjekte etmez, mevcut `<head>` etiketlerini değiştirmez/silmez.
- `/robots.txt` ve `X-Robots-Tag: noindex, nofollow, noarchive` ile arama sayfası ve API arama motorlarından uzak tutulur.
- Phase 6'da CORS allowlist, CSP ve origin doğrulaması eklenecek; şu an cross-origin WordPress kullanımı kapalıdır (aynı origin/local preview dışında önerilmez).

---

## 11. Deployment / Git state and next action

- **Git:** Phase 5 kodu + doküman/artifact commit `4668e16` (`feat(phase5): add 10-locale search UI and lazy WordPress embed`) `origin/main`'e push edildi; canlı smoke kaydı ayrı doküman commit'inde.
- **Deploy:** Hostinger deploy `01a2c6f0-ccf4-7581-bd90-82d407b7b165`: build OK, publish OK, restart OK; console `runtime ready | index=phase4-full-v1 docs=9030 chunks=40736 model=ready`. Canlı `https://ai.dmdwarrior.com/` 200 (UI), `/robots.txt`, `/ui/*`, `/embed/*`, `/preview/wordpress`, `/api/search`, `/health` 200. Canlı smoke **34/34 PASS** (`phase5-live-smoke.json`); süreç RSS ~461 MB.
- **Sonraki adım:** Phase 6 — Security, Privacy & Performance Optimization; ürün sahibinin başlatma talimatı bekleniyor. Öncelikler: `https://dmdwarrior.com` için CORS allowlist + OPTIONS preflight (gerçek WordPress embed için zorunlu), CSP, güvenlik/DoS testleri, staging yük testi, Hostinger statik cache/cache-busting, gerçek WordPress staging sayfasında Core Web Vitals ölçümü.

## STOP — Await explicit product owner approval before advancing

Phase 5 tamamlandı ve canlıda. Phase 6, ürün sahibinin açık başlatma talimatı olmadan başlatılmayacak.
