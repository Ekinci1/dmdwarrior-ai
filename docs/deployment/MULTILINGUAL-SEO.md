# Multilingual SEO & URL Operations — DMDWarrior AI (Phase 8)

Bu belge `https://ai.dmdwarrior.com` üzerindeki 10 dilli landing URL yapısını, SSR/SEO politikasını, robots.txt/sitemap davranışını ve yayın sonrası Google Search Console kontrol listesini açıklar. DMDWarrior.com'un mevcut sitemap, canonical, hreflang veya WordPress SEO ayarlarına dokunulmaz.

## 1. Canonical URL haritası

| Dil | URL | Internal locale | `<html lang>` | `hreflang` | `og:locale` | `dir` |
|---|---|---|---|---|---|---|
| English | `https://ai.dmdwarrior.com/` | `en` | `en` | `en` | `en_US` | `ltr` |
| Turkish | `https://ai.dmdwarrior.com/tr` | `tr` | `tr` | `tr` | `tr_TR` | `ltr` |
| Simplified Chinese | `https://ai.dmdwarrior.com/zh` | `zh` | `zh-Hans` | `zh-Hans` | `zh_CN` | `ltr` |
| Hindi | `https://ai.dmdwarrior.com/hi` | `hi` | `hi` | `hi` | `hi_IN` | `ltr` |
| Spanish | `https://ai.dmdwarrior.com/es` | `es` | `es` | `es` | `es_ES` | `ltr` |
| French | `https://ai.dmdwarrior.com/fr` | `fr` | `fr` | `fr` | `fr_FR` | `ltr` |
| German | `https://ai.dmdwarrior.com/de` | `de` | `de` | `de` | `de_DE` | `ltr` |
| Brazilian Portuguese | `https://ai.dmdwarrior.com/pt` | `pt` | `pt-BR` | `pt-BR` | `pt_BR` | `ltr` |
| Russian | `https://ai.dmdwarrior.com/ru` | `ru` | `ru` | `ru` | `ru_RU` | `ltr` |
| Arabic | `https://ai.dmdwarrior.com/ar` | `ar` | `ar` | `ar` | `ar_AR` | `rtl` |

- Canonical her zaman sayfanın kendi absolute HTTPS URL'sidir; trailing slash yoktur (`/` hariç).
- Her sayfada 10 dil + `x-default → https://ai.dmdwarrior.com/` olmak üzere 11 reciprocal `hreflang` etiketi bulunur.
- `/zh-cn` ve `/pt-br` canonical URL olarak **oluşturulmaz**; yalnızca `zh-Hans` ve `pt-BR` dil etiketleri kullanılır.
- Internal locale kodları `zh` ve `pt`'dir; `/zh` ve `/pt` URL'leri kullanılır.

## 2. Yönlendirme ve 404 politikası

| İstek | Davranış |
|---|---|
| `/en`, `/en/` | `301 → /` |
| `/tr/`, `/zh/`, `/pt/`, `/ar/` ve tüm dil trailing slash varyasyonları | `301 → /tr`, `/zh`, `/pt`, `/ar` |
| `/?locale=tr` | `301 → /tr` |
| `/?locale=zh-CN`, `/?locale=zh_Hans` | `301 → /zh` |
| `/?locale=pt-BR`, `/?locale=pt_BR` | `301 → /pt` |
| Diğer geçerli `?locale=` alias'ları (`en-US`, `tr-TR`, `es-MX`, `fr-FR`, `de-DE`, `ru-RU`, `ar-SA` vb.) | İlgili canonical URL'ye `301` |
| Geçersiz `?locale=xx` | Güvenli `301 → /` (açık yönlendirme yok) |
| Dil URL'sinde ek query parametresi (ör. `/tr?locale=zh`) | URL yolu önceliklidir; `301 → /tr` |
| `/en?locale=tr` | `/en` alias'ı canonical'a: `301 → /` |
| `/jp`, `/zh-cn`, `/pt-br`, `/foo`, `/tr/extra`, `/en/extra` | Gerçek HTTP `404` HTML, noindex; yönlendirme yok |
| `/api/*` bilinmeyen yollar | `404` JSON (`not_found`) — API sözleşmesi korunur |
| `/preview/wordpress?locale=tr` | Yönlendirilmez; preview sayfası mock WordPress davranışı için query'yi kullanır, noindex |

- URL path dili tarayıcı dilinden ve diğer tercihlerden önceliklidir. `Accept-Language` ile zorunlu otomatik yönlendirme **yapılmaz**; `/` her zaman İngilizce landing'dir.
- Dil seçici, `<nav class="ddw-lang" aria-label="...">` içinde 10 gerçek `<a href="/..." hreflang="..." lang="...">` linkidir; aktif dil `aria-current="page"` taşır. Dil değişimi tam sayfa navigasyonudur ve tarayıcı belleğindeki sohbet bağlamını temizler.

## 3. SSR ve SEO uygulaması

- `src/server/seo.js`: route/hreflang/OG haritaları, SSR landing HTML üretimi, JSON-LD, `robots.txt`, `sitemap.xml`, 404 HTML ve JSON-LD CSP hash yardımcıları.
- `src/server/app.js`: landing route'ları, redirect/404 middleware'i, landing sayfalarında `X-Robots-Tag: index, follow` + `Cache-Control: public, max-age=300`, diğer tüm yollarda `noindex, nofollow, noarchive` + uygun `no-store`/public cache politikası.
- **İlk HTML (JS'siz):** localized `<title>`, meta description, meta robots `index, follow, max-image-preview:large`, self canonical, 10 hreflang + x-default, Open Graph, Twitter Card, `<html lang dir>`, tek `<h1>`, ürün adı, açıklama, textarea/placeholder, 4 localized konu kartı, kaynak ifadesi, kompakt tıbbi uyarı, 10 dil linki, `<noscript>` açıklaması, JSON-LD.
- **JSON-LD:** yalnızca doğrulanmış `WebApplication` (ad, canonical URL, localized açıklama, `inLanguage`, `availableLanguage`, ücretsiz erişim, publisher) ve `Organization` (DMDWarrior, `https://dmdwarrior.com`, logo). Rating/review/offers/FAQ/doğrulanmamış tıbbi işlev yoktur.
- **CSP:** SSR landing sayfalarında JSON-LD data bloğu için SHA-256 hash eklenir; `script-src 'self' 'sha256-...'`. `unsafe-inline`, `unsafe-eval`, wildcard yoktur; çalıştırılabilir inline script/style yoktur. Diğer yollarda Phase 6 strict CSP'si aynen korunur.
- **Performans:** SSR HTML ~10 KB raw / ~2,9 KB gzip; CSS/JS/locale asset'leri `/ui/*` altından Express tarafından cache'lenerek sunulur (`max-age=3600`; locale JSON `max-age=600`; logo/favicon görselleri `max-age=3600`).
- **Çeviri kaynağı:** tüm görünür metinler `web/ui/locales/{en,tr,zh,hi,es,fr,de,pt,ru,ar}.json` dosyalarındadır; 10 dosyada aynı anahtar seti (71 üst seviye anahtar), boş string yok, Arapça `dir: "rtl"`, `zh-Hans`/`pt-BR` BCP47 değerleri testlidir.

## 4. robots.txt ve sitemap.xml

`GET https://ai.dmdwarrior.com/robots.txt`:

```txt
User-agent: *
Allow: /
Sitemap: https://ai.dmdwarrior.com/sitemap.xml
```

- **Google Search Central uyumu:** robots.txt hiçbir public noindex URL'sini `Disallow` ile engellemez. Herkese açık noindex yolları (`/api/*`, `/health`, `/preview/*`, `/embed/*`, `/ui/*`, `/robots.txt`, `/sitemap.xml`, 404) `X-Robots-Tag: noindex, nofollow, noarchive` başlığını döndürür; böylece Googlebot/crawler başlığı okuyabilir ve bu URL'leri indekslemez. Robots.txt güvenlik veya kimlik doğrulama mekanizması olarak kullanılmaz; API POST aramaları zaten crawler tarafından çağrılamaz.
- 10 landing sayfası ve render için gerekli `/ui/*` CSS/JS/locale/logo dosyaları taranabilir; `Allow: /` her şeyi kapsar.
- `GET https://ai.dmdwarrior.com/sitemap.xml`: `application/xml; charset=utf-8`; tam 10 canonical landing URL'si; her `<url>` içinde 10 dil + x-default `xhtml:link` seti HTML ile birebir aynıdır. Redirect, API, preview, health, arama veya query URL yoktur; uydurma `lastmod` yoktur.

## 5. Yayın sonrası Google Search Console kontrol listesi

Aşağıdaki adımlar **onaylı deploy sonrasında** yapılır; DMDWarrior.com mülk ayarlarına dokunulmaz.

1. **Property doğrulama:** Search Console'da `https://ai.dmdwarrior.com` URL-prefix property'sinin sahipliğini doğrula (DNS TXT veya mevcut doğrulama yöntemi; DNS değişikliği gerekiyorsa ayrı onay al). `sc-domain:dmdwarrior.com` varsa AI subdomain kapsamını ayrıca kontrol et.
2. **Sitemap gönderimi:** `Sitemaps` bölümüne `https://ai.dmdwarrior.com/sitemap.xml` ekle; "Success / 10 discovered URLs" benzeri durumu doğrula.
3. **URL inspection (10 URL):** `/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar` için tek tek URL Inspection çalıştır:
   - "URL is on Google" / "Crawled" durumu (yayın sonrası ilk saatlerde "Discovered" normal olabilir),
   - Canonical: kendi URL'si,
   - Crawled as: doğru dil,
   - robots.txt: erişilebilir,
   - indexed sayfa HTML'inde H1 ve localized içerik görünür.
4. **Coverage / Pages raporu (24–72 saat):** 10 landing URL "Indexed" veya "Crawled - currently not indexed" olabilir; 404/redirect/5xx hatalarını kontrol et. `/en`, `/zh-cn`, `/pt-br` gibi URL'ler 404/redirect olarak kalmalı, indekslenmemeli.
5. **Hreflang raporu:** Search Console "International Targeting / Hreflang" (veya Pages > Enhancements) içinde 10 dil + x-default karşılıklılığını kontrol et; "missing return tags" / "invalid language code" olmamalı. `zh-Hans` ve `pt-BR` kodları doğru görünmeli.
6. **Noindex doğrulaması:** `/preview/wordpress`, `/api/...` (GET), `/health`, `/embed/...` ve `/ui/...` için `X-Robots-Tag: noindex` görüldüğünü doğrula; bu URL'ler arama sonuçlarına girmemeli. `robots.txt` yalnız `Allow: /` + `Sitemap:` içermeli; public noindex URL'lerini `Disallow` ile engellememeli (Google Search Central: engellenen URL'de noindex başlığı okunamaz).
7. **Sitemap doğrulaması:** Search Console sitemap raporunda 10 URL'nin tamamı kabul edilmiş ve yalnızca canonical URL'ler olmalı; query string, trailing slash, `/api`, `/preview` veya redirect yok.
8. **Performance / CWV:** Search Console Core Web Vitals raporu deploy sonrası birkaç gün içinde dolmaya başlar; landing sayfalarında LCP/CLS/INP mobil ve masaüstü kontrol edilir. Yerel ölçümler `docs/phases/artifacts/phase8-ui-browser-audit.json` içindedir; gerçek WordPress staging/CWV ayrı operasyonel iştir.
9. **Structured data:** Search Console "Enhancements" bölümünde `WebApplication` / `Organization` için hata olmamalı; rating/review yoktur.
10. **24–72 saat sonra tekrar kontrol:** indekslenen sayfa sayısı, hreflang hataları, canonical çakışmaları, robots uyarıları, 5xx/soft-404. Gerekirse `docs/deployment/MAINTENANCE.md` izleme adımlarını uygula.
11. **DMDWarrior.com'a dokunma:** Ana site sitemap, canonical, hreflang ve WordPress SEO eklentisi ayarları değiştirilmez; yalnızca AI subdomain landing URL'leri Google Search Console'a eklenir.
12. **Rollback durumunda:** Phase 7 koduna dönülürse AI subdomaininde eski noindex/robots davranışı geri gelir; Search Console'da sitemap kaldırılır ve `phase7-live-smoke.mjs` ile Phase 7 canlı kontrolü yapılır.

## 6. Operasyon notları

- Canlıya yük testi yapılmaz. Staging load test ancak tanımlı staging hedefi + açık izinle yapılır.
- Deploy sonrası read-only smoke: `npm run verify:live:phase8` (`scripts/verify/phase8-live-smoke.mjs`) — düşük hacimli kontrol; yük testi değildir.
- Geri dönüş için Phase 7 commit `27d5b79` / Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60` ve snapshot `phase4-full-v1` korunur.
- Hostinger build `npm run build` (veya `npm ci`), start `npm run start`; snapshot/model değişmediği için `deploy:package` gerekmez.
