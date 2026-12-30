# Phase 8 — Conversational AI Experience & Multilingual SEO — Implementation Plan

| Alan | Değer |
|---|---|
| Phase | Phase 8 — Conversational AI Experience & Multilingual SEO (ürün sahibi tarafından 7 faz sonrası eklenen yeni faz) |
| Plan tarihi | 30 Aralık 2026 |
| Durum | **LIVE — Gate 8 koşullu onayı ve Header & Brand Consistency Refinement sonrası canlıya deploy edildi ve doğrulandı** (son commit `f733a0f`; canlı smoke 67/67 PASS, canlı header 10/10 PASS) |
| Kapsam | Mevcut UI'ın konuşma odaklı AI asistanı olarak yeniden tasarımı + 10 dil için bağımsız indekslenebilir URL/SSR/SEO + kaynak temelli kısa asistan yanıtları + geçici takip bağlamı + WordPress widget uyumluluğu |
| Ön koşul | Phase 1–7 tamamlandı ve Gate 7 onaylandı; canlı kod `27d5b79` + docs `45b4a6e`, Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60`, aktif snapshot `phase4-full-v1` (9.030 doc / 40.736 chunk), 176 test PASS, `phase7-live-smoke.json` 35/35 PASS |
| Bütçe | **0 USD ek aylık maliyet**; yeni ücretli API/servis/font/ikon/kütüphane/LLM yok |
| Uygulama durumu | **Tamamlandı ve canlıda** — son commit `f733a0f` (Header & Brand Consistency Refinement; önceki `b0b73db`) `origin/main`'e push edildi, Hostinger otomatik deploy tamamlandı; Gate 8 koşulları yerine getirildi. Phase 9 oluşturulmayacak. |
| Uygulama sonrası kararlar | Orijinal logo/favicon ürün sahibi eklerinden alınarak yalnızca boyutlandırıldı (`web/ui/brand/`); tema tercihi için yalnızca `ddw-theme` anahtarıyla Light/Dark/System `localStorage` istisnası uygulandı; sohbet/sorgu/kişisel veri saklanmıyor; personal/genetik takip bağlamı taşınmıyor; robots.txt Google Search Central uyumu için yalnız `Allow: /` + `Sitemap:` içeriyor; staging WordPress/CWV/yük testi ayrı operasyonel iş olarak bırakıldı |

---

## 1. Mevcut durum analizi (başlangıç envanteri)

### 1.1 Çalışan sistem (korunacak)

- **Sunucu:** Express 5.3.0 (`src/server/app.js`, `src/server/runtime.js`, `src/server/index.js`); CSP/security headers, exact-origin CORS allowlist (`ALLOWED_ORIGINS=https://dmdwarrior.com`), kill switch, rate limit, concurrency/backpressure, timeout'lar aktif.
- **Arama:** `src/search/engine.js` — yerel E5 q8 ONNX + kompakt BM25 hibrit, exact NCT/ekzon/ilaç guardrail'leri, Phase 4 tip bonusları, Phase 7 lexical grace/title rescue/expansion; snapshot `phase4-full-v1` (9.030 doc / 40.736 chunk); ağ çağrısı yok.
- **API:** `POST /api/search` (`{query, locale?, limit?}`, 1–5 sonuç, JSON ≤8 KB, `no-store`, sorgu loglanmaz), `GET /health`.
- **UI:** `web/ui/` — vanilla HTML/CSS/ES modules; `ui-core.js` (pure), `ui-app.js` (paylaşılan widget), `page.js`, `app.css`, 10 locale JSON (42 anahtar); şu an tek `index.html` istemci tarafında render ediliyor.
- **Rotalar (mevcut):** `GET /` (statik `web/ui/index.html`, her yanıtta global `X-Robots-Tag: noindex, nofollow, noarchive`), `GET /ui/*`, `GET /embed/*`, `GET /preview/wordpress`, `GET /robots.txt` (`Disallow: /`), `/api/search`, `/health`. Lokalize URL, SSR/SEO metadata, canonical/hreflang ve sitemap yok; dil `?locale=xx` veya JS ile seçiliyor.
- **WordPress embed:** `web/embed/loader.js` (lazy, 10 dil launcher etiketi, harici `launcher.css`), `web/embed/widget.js`, `web/embed/preview-wordpress.html` + `preview.css/js`; `/preview/wordpress` noindex/CSP, canonical/hreflang korunuyor.
- **Testler/araçlar:** `npm test` 176 test; `verify:e2e` 93 kontrol + 25 kullanıcı regresyonu; `verify:ui` 116 browser kontrolü (Chrome headless DevTools Protocol); `security:audit`; `verify:apps`; `benchmark:phase6`; `test:retrieval` + regressions + holdout.
- **Deploy:** Hostinger Node.js 24; build `npm run build`, start `npm run start`; runtime verisi `DATA_DIR`/`MODEL_DIR` altında git dışı; Hostinger `public/` istisnası nedeniyle statikler `web/` altından Express ile sunuluyor.

### 1.2 Tespit edilen boşluklar (Phase 8 hedefleri)

| Alan | Mevcut | Phase 8 hedefi |
|---|---|---|
| Arayüz | Klasik arama formu + düz sonuç listesi; tek seferlik sorgu | Modern AI asistanı: merkezi karşılama, geniş textarea + gönder oku, konuşma ekranı, kaynak temelli kısa asistan mesajı, 4 konu kartı, takip sorusu, New Conversation, tema seçici |
| URL/SEO | `/` + `?locale=xx`; global `noindex`; `robots.txt Disallow: /`; sitemap yok; SSR yok | 10 bağımsız canonical URL (`/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`), SSR metadata + içerik, reciprocal hreflang, sitemap, robots, noindex politikası ayrıştırılmış |
| Takip bağlamı | Yok | Yalnız geçici tarayıcı belleğinde sınırlı bağlam; "What about exon 44?" gibi takip soruları; saklama yok |
| Kaynak temelli yanıt | Yalnız sonuç kartları | Kısa, kaynak metninden doğrudan alıntı/mevcut açıklama + kaynak linki; yeni tıbbi iddia/öneri yok; yetersiz kaynakta açıklama isteme |
| Logo | Repo içinde doğrulanmış resmi logo dosyası yok; mevcut UI'da metin marka işareti "D" | Ürün sahibinin sağlayacağı/onaylayacağı orijinal DMDWarrior logosu (bkz. §7 açık kararlar) |

---

## 2. Tasarım ve kullanıcı deneyimi (UI redesign)

### 2.1 Görsel dil

- Marka ana rengi **#c10000**; nötr slate yüzeyler, yumuşak kenarlıklar, okunabilir kontrast (WCAG AA hedefi); açık/koyu tema.
- Orijinal DMDWarrior logosu header/welcome alanında kullanılacak; logo dosyası gelene kadar geçici olarak mevcut metin marka işareti kullanılmayacak/onay dışı asset üretilmeyecek (ürün sahibinden SVG/PNG veya onaylı kaynak talebi).
- Harici font/ikon/CDN yok: sistem font yığını + satır içi/yerel SVG ikonlar (gönder oku, tema ikonu, kaynak türü ikonları) — CSP `script-src 'self'; style-src 'self'` ile uyumlu, inline script/style yok.
- Animasyonlar hafif CSS transition; `prefers-reduced-motion` desteği; "düşünüyor/analiz ediyor" gibi sahte AI durumları yok; yalnız erişilebilir gerçek yükleme göstergesi (`aria-busy`, `role="status"`).

### 2.2 Karşılama ekranı

- Merkezi karşılama: logo + **DMDWarrior AI**, ana başlık, açıklama, geniş yuvarlatılmış textarea (Enter gönder / Shift+Enter satır; IME uyumlu), gönder oku butonu (aria-label'lı), "Powered by DMDWarrior Knowledge" kaynak ifadesi, kompakt ama görünür tıbbi uyarı.
- Tema seçici (Açık / Koyu / Sistem) erişilebilir buton/select; varsayılan sistem; **sohbet geçmişi ve kullanıcı sorguları hiçbir tarayıcı deposunda (localStorage/sessionStorage/çerez/IndexedDB) veya sunucuda tutulmaz.** Ürün sahibinin açık onayıyla yalnızca Light/Dark/System tema tercihi `localStorage` anahtarı `ddw-theme` altında saklanır; sayfa kapanınca sohbet/bağlam bellekten silinir.
- 4 tıklanabilir konu kartı (10 dile çevrili başlık + açıklama + gerçek örnek sorgu):
  1. **Clinical Trials** — devam eden araştırmalar (ör. `NCT04906460` / ENDEAVOR konuşma başlatıcı).
  2. **Treatments & Genetics** — tedavi yaklaşımları (ör. exon skipping / ELEVIDYS).
  3. **Understand Duchenne** — tıbbi terminoloji (ör. Duchenne nedir / sözlük terimi).
  4. **Daily Care** — günlük bakım (ör. `oğlum kabız oldu` / constipation sayfası).
- Kart tıklaması: ilgili örnek sorguyu input'a yerleştirip doğrudan gerçek aramayı başlatır; klavye ile erişilebilir; kartlar SSR HTML'de gerçek içerik olarak bulunur (taranabilir).

### 2.3 Konuşma ekranı

- İlk sorgudan sonra karşılama ekranından konuşma düzenine geçiş (aynı URL, query param yok, history push yok).
- Kullanıcı mesajı ayrı balonda; DMDWarrior AI asistan mesajı: yerelleştirilmiş kısa giriş cümlesi + (varsa) kaynak temelli kısa bilgi + ilgili kaynak kartları (1–5).
- Kaynak kartları: başlık, kısa açıklama, tür etiketi (Articles & News / Clinical Trials / Duchenne Dictionary / Exon Deletion Tool), gerçek DMDWarrior URL'si, varsa `updatedAt`/`nctIds`/`trial`/`termName`/`relatedLinks`.
- Takip sorusu yazma alanı (masaüstünde konuşma sonunda, mobilde sabit alt composer; `env(safe-area-inset-bottom)` desteği).
- **New Conversation** butonu: tüm mesajları ve bağlamı temizler, karşılama ekranına döner, input'a odaklanır.
- Erişilebilirlik: `role="log"`/`aria-live="polite"` mesaj bölgesi, `role="status"` yükleme, `role="alert"` hata/tıbbi uyarı, görünür focus, skip link, 44–48 px hedefler, klavye navigasyonu, Arapça RTL (mantıksal CSS, `dir="rtl"`).
- Durumlar: idle, loading (erişilebilir spinner + gerçek "aranıyor" metni), sonuç (1–5 kart), `no_results` (nazik, yerelleştirilmiş "Daha açık ifade eder misiniz?" + örnek/konu önerileri), API/network hatası + tekrar dene, `notices:["medical_advice"]` uyarısı, `modelFallback` notu.
- Tıbbi uyarı: kompakt görünür `role="note"`; tıbbi öneri sorgusunda ayrıca `role="alert"` güvenlik mesajı; asistan hiçbir zaman teşhis/tedavi/ilaç önerisi veya hasta uygunluk kararı üretmez.

### 2.4 Yerelleştirme

- Mevcut 42 anahtarlık 10 locale dosyası genişletilecek: SEO title/description/OG/Twitter metinleri, karşılama başlığı/açıklaması/placeholder/kaynak ifadesi, 4 konu kartı başlık+açıklama+örnek sorgu, gönder/new conversation/tema/loading/no-results/clarification/error/kaynak türü etiketleri, takip/bağlam için gerekli kısa mesajlar.
- Ana kaynak metinler (İngilizce):
  - Product Name: `DMDWarrior AI`
  - Main Heading: `How can I help you today?`
  - Description: `Explore Duchenne research, treatments, clinical trials and everyday care with DMDWarrior AI.`
  - Input Placeholder: `Ask me anything about Duchenne...`
  - Source Statement: `Powered by DMDWarrior Knowledge`
  - Asistan girişi: `I found the following information in DMDWarrior's published content.`
- 10 dilde doğal çeviri; anahtar seti/placeholder eşitliği testli; Arapça RTL; widget launcher etiketleriyle uyum korunur.

---

## 3. Kaynak temelli kısa asistan yanıtları (grounding)

- **Yeni LLM/üretken model yok:** Yalnız mevcut API sonuçları ve snapshot alanları kullanılır.
- `src/search` veya yeni pure `ui/conversation-core.js` içinde deterministik `buildAssistantReply(response, locale)`:
  - `normalizeQueryInput` / API sonucu yoksa veya `no_results` ise: kaynak uydurmadan yerelleştirilmiş "Bu konuda yeterli yayımlanmış içerik bulamadım; sorunuzu daha açık yazabilir misiniz?" + örnek/konu önerileri.
  - Sonuç varsa: yerelleştirilmiş giriş cümlesi + **yalnızca mevcut sonuç açıklamasından** kısa alıntı (ör. en iyi sonucun `description`'ı; kod noktası sınırı ~240, cümle/kelime sınırında kesme; `termName`/`trial.studyTitle` gibi doğrulanmış alanlar destekleyici olarak) + tıklanabilir kaynak kartları (en fazla 5).
  - Birden fazla alakasız kaynağı birleştirerek sentez/iddia üretilmez; yalnızca aynı sorguya ait API sonuçları listelenir.
  - `trial` sponsor/status, `nctIds`, `updatedAt`, `termName`, `relatedLinks` yalnız API'den gelen değerlerle gösterilir; tarih/NCT/ilaç/ekzon numaraları değiştirilmez.
  - `notices:["medical_advice"]`: güvenlik mesajı öne çıkar; kaynak kartları yine gösterilebilir (mevcut davranış), tıbbi tavsiye cümlesi yok.
  - Tüm metinler `textContent` ile yazılır; kullanıcı/API metni HTML olarak yorumlanmaz; URL'ler `https://dmdwarrior.com` doğrulamasından geçer.
  - Test: kaynak metniyle birebir/öngörülebilir çıktı, uzun açıklama kırpma, XSS denemeleri, tıbbi uyarı, boş sonuç, `modelFallback`, 10 dil.

---

## 4. Sınırlı takip bağlamı (geçici, tarayıcı belleği)

- Bağlam yalnızca sayfa ömrü boyunca JS belleğinde: `{ messages: [...], lastTopic: { query, locale, resultIds, type } }`.
- **Saklama yok:** `localStorage`, `sessionStorage`, çerez, IndexedDB, URL parametresi, sunucu oturumu/DB yok; New Conversation / sayfa kapatma / dil değiştirme bağlamı temizler.
- **Takip çözümleme (client-side, API'ye tek `query` string olarak gider):**
  - Kısa/bağlaşık takip ifadeleri (ör. "What about exon 44?", "peki ya ekzon 44?", "ve ELEVIDYS?", "что насчёт экзона 44?") algılanır; önceki konu ile birleştirilerek bağlamsal sorgu oluşturulur (ör. önceki `What is exon skipping?` + takip `What about exon 44?` → `exon skipping exon 44`).
  - Mevcut sorguda exact NCT / ekzon / ilaç alias'ı varsa exact guardrail korunur; exact identifier'lar bağlamla değiştirilmez.
  - Kullanıcının sağlık/genetik/kişisel bilgileri (ör. "oğlum", yaş, semptom detayı) sonraki sorgulara otomatik taşınmaz; yalnızca konu/anahtar terim bağlamı kullanılır; hastaya özel uygunluk/tedavi sorusu bağlamdan türetilmez.
  - Yeni belirgin konu algılanırsa bağlam sıfırlanır (yanlış bağlamla sonuç riski yok).
  - Bağlam belirsizse (ör. tek başına "peki ya?" / "what about it?") API çağrısı yerine yerelleştirilmiş açıklama isteği gösterilir.
- `resolveFollowUp(history, currentQuery, locale)` pure fonksiyon + 10 dil kalıp listesi; testler: "What is exon skipping?" → "What about exon 44?", Türkçe/arapça takip, yeni konu sıfırlama, exact NCT taşımama, kişisel bilgi taşımama, New Conversation temizleme.

---

## 5. Çok dilli URL yapısı ve yönlendirmeler

### 5.1 Rotalar

| Dil | Canonical URL | internal locale | `<html lang>` | hreflang |
|---|---|---|---|---|
| English | `https://ai.dmdwarrior.com/` | `en` | `en` | `en` |
| Turkish | `https://ai.dmdwarrior.com/tr` | `tr` | `tr` | `tr` |
| Simplified Chinese | `https://ai.dmdwarrior.com/zh` | `zh` | `zh-Hans` | `zh-Hans` |
| Hindi | `https://ai.dmdwarrior.com/hi` | `hi` | `hi` | `hi` |
| Spanish | `https://ai.dmdwarrior.com/es` | `es` | `es` | `es` |
| French | `https://ai.dmdwarrior.com/fr` | `fr` | `fr` | `fr` |
| German | `https://ai.dmdwarrior.com/de` | `de` | `de` | `de` |
| Brazilian Portuguese | `https://ai.dmdwarrior.com/pt` | `pt` | `pt-BR` | `pt-BR` |
| Russian | `https://ai.dmdwarrior.com/ru` | `ru` | `ru` | `ru` |
| Arabic (RTL) | `https://ai.dmdwarrior.com/ar` | `ar` | `ar` (`dir="rtl"`) | `ar` |

- `hreflang` seti her sayfada: 10 dil + `x-default` → `https://ai.dmdwarrior.com/`.
- Canonical her zaman kendi absolute HTTPS URL'si; `/zh-cn`, `/pt-br`, `/en` yeni canonical olarak oluşturulmaz.
- **Yönlendirmeler:** `/en` → `301 /`; `/tr/` gibi trailing slash → `301 /tr` (tüm diller); `/?locale=tr` / `?locale=zh-CN` gibi geçerli parametre → `301 /tr` / `/zh`; `?locale=xx` (geçersiz) → güvenli şekilde `/` veya 404 politikası (plan: geçersiz değer canonical landing'e 301 değil, 400/404 yerine güvenli `/` yönlendirme kararı testle netleştirilecek; açık yönlendirme yok). Sorgu parametresi başka amaçla taşınmaz.
- **404:** `/jp`, `/zh-cn`, `/pt-br`, `/foo`, `/tr/extra` gibi geçersiz dil/yol → gerçek HTTP **404** (noindex hata sayfası, JSON değil HTML; API 404 JSON kalmaya devam eder).
- `/api/search`, `/health`, `/ui/*`, `/embed/*`, `/preview/*`, `/robots.txt`, `/sitemap.xml` mevcut davranışını korur.
- **Dil önceliği:** URL yolu > kullanıcı seçimi (dil seçici gerçek `<a href>` ile ilgili URL'ye gider) > içerik varsayılanı; tarayıcı diliyle zorunlu otomatik yönlendirme yok (`/` her zaman İngilizce landing; `Accept-Language` yönlendirmesi yapılmaz). `?locale=` yalnız eski uyumluluk için 301 yönlendirmesi.
- Dil seçici: `<nav aria-label>` içinde 10 dil için gerçek, taranabilir `<a href="/..." hreflang="..." lang="...">`; JS ile client-side yönlendirme zorunlu değil, dil değişimi tam sayfa yeni URL'ye gider (bağlam/sayfa geçmişi sıfırlanır).

---

## 6. Teknik SEO

### 6.1 Server-side rendering (hafif, framework'süz)

- Express içinde `src/server/seo.js` + `web/ui/template` yaklaşımıyla landing sayfaları **sunucuda** üretilecek (mevcut `web/ui/index.html` statik kabuğu dinamik SSR şablonuna dönüşür; React/Next vb. ağır framework eklenmez).
- İlk HTML yanıtında (JS çalışmadan): localized `<title>`, `<meta name="description">`, canonical, 10 hreflang + x-default, Open Graph (`og:title/description/url/locale/type/site_name`), Twitter Card (`summary_large_image`/`summary`), `<html lang dir>`, tek `<h1>` (karşılama başlığı), açıklama, 4 konu kartı (başlık+açıklama+örnek), kaynak ifadesi, kompakt tıbbi uyarı, dil seçici linkleri, `noscript` açıklayıcı içerik.
- CSS/JS external dosyalar (`/ui/app.css`, `/ui/page.js`, modüller) `script-src 'self'; style-src 'self'` strict CSP altında; inline script/style yok; sayfa-spesifik veriler HTML/data-attribute veya harici JSON'dan okunur.
- HTML `lang` değeri BCP47 (`zh-Hans`, `pt-BR`); `dir="rtl"` yalnız `ar`.

### 6.2 Metadata (10 dil)

- Her dil için **unique localized** SEO title (öneri 50–60 karakter aralığı), meta description (140–160), OG title/description/url/locale (`en_US`, `tr_TR`, `zh_CN`, `hi_IN`, `es_ES`, `fr_FR`, `de_DE`, `pt_BR`, `ru_RU`, `ar_AR`), Twitter Card.
- Metinler doğal çeviriyle `web/ui/locales/*.json` içinde `seo` altında tutulur; başlık/açıklama tekrar etmez, tıbbi iddia/rating/review/doğrulanmamış AI yeteneği içermez. Ürün sahibi/ana dil incelemesi önerilir.
- JSON-LD: `WebApplication` (name `DMDWarrior AI`, url canonical, description, inLanguage/availableLanguage, applicationCategory uygun doğrulanmış değer; offers/rating/review yok) + `Organization` (name `DMDWarrior`, url `https://dmdwarrior.com` gibi doğrulanmış alanlar; sahte bilgi yok). JSON-LD içeriği SSR `<script type="application/ld+json">` olarak — CSP `script-src 'self'` JSON-LD'yi etkilemez; testlerde JSON parse + alan doğrulaması.
- Mevcut DMDWarrior.com sitemap/canonical/hreflang/WordPress SEO ayarlarına dokunulmaz.

### 6.3 Robots.txt ve indeks politikası

- Landing sayfaları (`/` + 10 dil) **indexlenebilir** (`200`, meta robots `index,follow`, `X-Robots-Tag` yok/`index, follow`).
- Diğer her şey noindex: `/api/*`, `/health`, `/preview/*`, `/embed/*` (docs/asset), test/preview yolları; JS-sohbet durumu URL üretmez, arama POST; konuşma içeriği SSR edilmez.
- Yeni `robots.txt`:
  ```
  User-agent: *
  Allow: /
  Sitemap: https://ai.dmdwarrior.com/sitemap.xml
  ```
  (CSS/JS `/ui/*` engellenmez. **Google Search Central uyumu gereği public noindex URL'leri robots.txt ile engellenmez:** `/preview/wordpress`, `/health`, `/api/*`, `/embed/*`, `/ui/*` gibi herkese açık noindex yanıtları `X-Robots-Tag: noindex, nofollow, noarchive` başlığını crawler'a görünür şekilde döndürür; robots.txt yalnız `Allow: /` + `Sitemap:` içerir. Böylece crawler noindex başlığını okuyabilir ve URL'leri indexlemez; robots.txt güvenlik/kimlik doğrulama mekanizması olarak kullanılmaz.)
- Global middleware’deki `X-Robots-Tag` landing route'larında kaldırılacak; diğer tüm route/API/asset'lerde korunacak. Mevcut `phase5/6/7` SEO davranışı API/preview/widget için geriye uyumlu kalır.

### 6.4 Sitemap

- `GET https://ai.dmdwarrior.com/sitemap.xml` → `application/xml; charset=utf-8`, yalnızca tam 10 canonical landing URL'si; `xhtml:link rel="alternate" hreflang` seti HTML ile birebir aynı (10 dil + x-default); `lastmod` yalnız gerçek içerik/deploy tarihi mevcutsa (uydurma tarih yok; yoksa alan eklenmez); redirect/API/preview/dinamik arama yok.
- robots.txt içinde `Sitemap: https://ai.dmdwarrior.com/sitemap.xml`.

---

## 7. WordPress widget ve geriye uyumluluk

- `/embed/loader.js`, `/embed/launcher.css`, `/embed/widget.js` ve `/preview/wordpress` yolları korunur; loader lazy-loading davranışı (etkileşimde `loader.js` + `launcher.css`, tıklamada widget + CSS + locale) ve strict CSP uyumu (inline style yok) korunur.
- Paylaşılan UI bileşeni (`web/ui/ui-app.js` + yeni conversation core) widget ve standalone sayfada ortak kullanılacak; widget modunda kompakt yerleşim, standalone modunda tam sayfa konuşma deneyimi.
- Widget kendi locale dosyasını `/ui/locales/<locale>.json` üzerinden yükler; locale JSON genişletmeleri geriye uyumlu anahtarlarla yapılır (`launcherLabel` vb. korunur); loader launcher etiketleri testi güncellenir.
- `/preview/wordpress` yeni tasarımı gösterecek şekilde güncellenir; canonical/hreflang etiketlerine dokunmama, noindex/CSP ve lazy yükleme testleri korunur.
- CORS allowlist, CSP, rate limit, kill switch, concurrency gate ve API sözleşmesi değişmez; `/api/search` istek/yanıt şeması aynı kalır (yeni endpoint gerekmez; takip bağlamı client-side).

---

## 8. Gizlilik ve tıbbi güvenlik

- Sorular yalnız `POST /api/search` JSON gövdesiyle gider; URL/query param oluşturulmaz, `history.pushState` ile arama URL'si yazılmaz.
- Sohbet geçmişi/bağlam yalnız JS belleğinde; `localStorage`/`sessionStorage`/çerez/IndexedDB/DB/sunucu oturumu yok; New Conversation/kapatma/dil değişimi temizler.
- Ham kullanıcı sorguları loglanmaz, analytics'e gönderilmez; üçüncü taraf AI API/aday yok; model tarayıcıya indirilmez (server-side local E5).
- Tıbbi uyarı kompakt ama görünür; asistan kısa kaynak temelli açıklama dışında tıbbi değerlendirme/öneri/uygunluk yapmaz; `medical_advice` notice korunur; kaynak yetersizse açıklama uydurmaz.
- CSP/CORS/security headers/kill switch/rate limit/timeout/backpressure ve `noindex` politikası korunur; yeni dış ağ çağrısı/secret yok.

---

## 9. Performans planı

- Yeni ağır bağımlılık/framework yok; SSR saf JS string template (Express), CSS/JS hafif vanilla modüller.
- Ölçümler (önce/sonra, yerel Chrome headless + `benchmark:phase6`):
  - LCP, CLS, FCP, INP (etkileşim gönderim/konuşma geçişi sırasında PerformanceObserver/Event Timing ile), sayfa yanıt süresi, ilk HTML boyutu, CSS/JS/locale asset boyutları (raw/gzip), sayılan istekler.
  - Server CPU/RAM: warm p50/p95, cold start, RSS/peak; widget lazy ilk yükleme byte/istek sayısı korunur.
  - Mevcut Phase 6 baseline ile karşılaştırma (LCP/CLS/INP, asset boyutu, sunucu kaynakları); hedefler: ilk HTML küçük (< ~20 KB raw hedefi), LCP ≤ 2,5 s (yerel çok daha düşük), CLS < 0,1, INP < 200 ms, yeni bağımlılık 0, ek maliyet 0.
- SSR yanıtları `Cache-Control: no-store` veya güvenli kısa cache? Landing sayfaları statik içerik gibi cache'lenebilir (`public, max-age=...` + Vary?); karar: SSR landing HTML `Cache-Control: public, max-age=300` (veya no-store; SEO için ikisi de uygun; performans için kısa public cache + ETag) — plan uygulama sırasında benchmark ile doğrulanacak; API/HTML konuşma yanıtı no-store.
- Mevcut DMDWarrior siteleri ve WordPress widget performansı etkilenmez; lazy loading korunur.

---

## 10. Uygulama adımları ve dosya planı

1. **Keşif & içerik:** mevcut UI/testlerin envanteri, logo asset talebi/doğrulaması, 10 dil SEO + konuşma metinlerinin taslağı (`docs/phases/PHASE-8-PLAN.md` onayı sonrası).
2. **Backend/SSR/SEO:** `src/server/app.js` route/redirect/404/robots/sitemap/header politikası; yeni `src/server/seo.js` (route map, absolute URL, metadata/hreflang/OG/Twitter/JSON-LD, SSR template, sitemap/robots üretimi); mevcut API/static/CORS/CSP davranışı korunur.
3. **Locales:** `web/ui/locales/*.json` 10 dilde genişletme (mevcut 42 anahtar korunur; yeni SEO/UI/conversation/topic anahtarları); parity testleri.
4. **Frontend:** yeni `web/ui/app.css`, SSR tabanlı `index.html`→template, `page.js` bootstrap, `ui-core.js` genişletme, yeni `conversation-core.js` (grounded reply + follow-up + validation), `ui-app.js` conversation UI + topic cards + tema + New Conversation; widget uyumlu mod; `web/embed/*` gerekli güncellemeler (loader davranışı korunarak).
5. **Testler:** `tests/ui/*` genişletme/yeni testler (URL/redirect/404, SSR metadata/canonical/hreflang/OG/lang/dir/H1, sitemap, robots/X-Robots, locale parity, grounded reply, follow-up, no-storage, conversation UI, widget regression); `scripts/verify/phase8-e2e.mjs`; `scripts/verify/ui-browser-audit.mjs` güncelleme (10 dil URL, tema, konuşma, takip, New Conversation, 320/768/1280, RTL, LCP/CLS/INP ölçümü, önce/sonra ekran görüntüleri `phase8-preview-*.png`); `tests/retrieval` regresyonları korunur (retrieval değişikliği planlanmıyor).
6. **Dokümanlar:** `docs/phases/PHASE-8-UI-SEO-REPORT.md` (önceki/sonraki tasarım ekran görüntüleri, 10 dil URL kontrol sonuçları, SEO metadata listesi, performans karşılaştırması, test sonuçları, değişen dosyalar, bilinen sınırlamalar, güvenlik değerlendirmesi, yayın/geri dönüş planı, ek maliyet), `docs/deployment/MULTILINGUAL-SEO.md` (route/hreflang/robots/sitemap/Search Console yayın sonrası kontrol listesi), PROJECT-STATUS.md, README.md, AGENTS.md, HOSTINGER/DEPLOYMENT/ROLLBACK güncellemeleri.
7. **Gate 8:** test/ ölçüm sonuçları ve ekran görüntüleri ürün sahibine sunulur; onay olmadan commit/push/deploy yok. Onay sonrası ayrı deploy onayıyla yayın + canlı smoke; rollback için önceki commit/deploy ve snapshot yapısı korunur.

**Muhtemel yeni/güncellenen dosyalar (uygulama başlamadı):**
- Yeni: `src/server/seo.js`, `web/ui/conversation-core.js`, `scripts/verify/phase8-e2e.mjs`, `docs/phases/PHASE-8-UI-SEO-REPORT.md`, `docs/deployment/MULTILINGUAL-SEO.md`, `docs/phases/artifacts/phase8-*.json`, `docs/phases/artifacts/phase8-preview-*.png`, logo asset (ürün sahibinden).
- Güncellenen: `src/server/app.js`, `src/server/runtime.js` (gerekirse config), `web/ui/index.html`/`app.css`/`page.js`/`ui-core.js`/`ui-app.js`, `web/ui/locales/*.json`, `web/embed/preview-wordpress.html`, `web/embed/loader.js`/`widget.js` (uyum), `tests/ui/*`, `tests/security/security.test.js` gerekli SEO/header güncellemeleri, `scripts/verify/*`, `package.json`, dokümanlar.

---

## 11. Test ve kabul planı (yeni Phase 8 testleri)

- **10 dil URL/HTTP:** `/`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar` → 200; `/en` → 301 `/`; trailing slash → 301; `?locale=` geçerli → 301 hedef; `/jp`, `/zh-cn`, `/pt-br`, rastgele yol → 404; yönlendirme döngüsü yok; no open redirect.
- **Canonical/hreflang:** her sayfada 1 self-referencing absolute canonical; 10 hreflang + x-default; değerler birebir eşleşir; trailing slash yok; `lang`/`dir` doğru (zh-Hans, pt-BR, ar rtl).
- **İlk HTML/SEO:** JS'siz fetch HTML'de localized title, description, OG/Twitter, H1, welcome description, 4 topic kartı, kaynak ifadesi, tıbbi uyarı, dil linkleri, JSON-LD; `index,follow` meta ve header; benzersiz title/description (10 dil).
- **Sitemap/robots/X-Robots:** sitemap XML parse, tam 10 URL, tümü 200, hreflang tutarlı, yasak URL yok; robots `Allow: /` + `Sitemap:` (public noindex URL'leri engelleyen `Disallow` yok); landing dışı `/api/search`, `/health`, `/preview/wordpress`, `/ui/*`/`/embed/*` noindex başlığı crawler'a görünür; landing'de `noindex` yok.
- **Dil değiştirme:** gerçek `<a href>` linkleri; `hreflang`/`lang`; dil seçimi bağlamı/geçmişi temizler; tarayıcı dili zorla yönlendirme yapmaz.
- **RTL/mobil/tablet/desktop:** ar RTL tüm bileşenler; 320/768/1280 px taşma yok; klavye Tab/Enter; focus yönetimi; tema açık/koyu/sistem; reduced motion.
- **Konuşma/takip/New Conversation:** gerçek API araması, kullanıcı+asistan mesajları, kaynak kartları 1–5, loading/aria-live, no_results/clarification, medical advice, error+retry, takip "What about exon 44?" doğru bağlam, yeni konu sıfırlama, New Conversation temizliği.
- **Gizlilik:** localStorage/sessionStorage/cookie/IndexedDB kullanılmıyor (browser CDP + unit spy); konuşma geçmişi reload/New Conversation sonrası yok; URL'de query yok; ham sorgu loglanmıyor; no-store.
- **Kaynak doğruluğu/guardrail:** asistan snippet'ı yalnız API kaynak metni; NCT/ekzon/ilaç değiştirilmez/uydurulmaz; tıbbi uyarı; `tests/retrieval` 180 + holdout 40 + regressions 25 korunur.
- **API/widget regression:** mevcut 176 test + `verify:e2e`, `verify:apps`, `security:audit`, preview lazy/CSP/canonical/hreflang, CORS.
- **Performans:** `verify:ui` genişletilmiş LCP/CLS/INP, asset byte, SSR HTML byte, server cold/warm/RSS; Phase 6 baseline karşılaştırması; yeni bağımlılık 0; `npm audit` 0.
- **Search Console yayın sonrası kontrol listesi:** property doğrulama, sitemap submit, 10 URL coverage/index kontrolü, hreflang/canonical raporu, preview/API noindex doğrulaması, 24–72 saat sonra kontrol (MULTILINGUAL-SEO.md).

---

## 12. Riskler, sınırlamalar ve açık kararlar (onay gerektirir)

1. **Orijinal logo:** Repo/mevcut `web/` içinde doğrulanmış resmi DMDWarrior logo dosyası yok (mevcut UI'da yalnızca metin "D" işareti var). Ürün sahibinin onaylı SVG/PNG logo dosyasını sağlaması veya "logo şu adresten alınabilir" demesi gerekiyor; aksi halde geçici marka işaretiyle devam edilir. Uydurma logo üretilmeyecek.
2. **SSR/CSP:** Yeni SSR HTML'de inline script/style kullanılmayacak (strict CSP korunur); metadata/hydration external asset ile yapılacak. JSON-LD dışında inline script yok.
3. **SEO davranış değişikliği:** Landing sayfaları artık indexlenebilir olacak; `X-Robots-Tag`/meta robots/robots.txt politikası ayrıştırılacak. Preview/API/embed noindex kalacak; mevcut DMDWarrior.com SEO ayarlarına dokunulmayacak. Bu değişiklik deploy sonrası Search Console'da doğrulanmalı.
4. **Dil URL'leri:** `/zh`, `/pt` internal kodları korunacak; `/zh-cn`/`/pt-br` 404 (yeni canonical değil); `zh-Hans`/`pt-BR` yalnız HTML lang/hreflang/OG locale değerleri. Eski `?locale=` geçerli değerleri 301 ile canonical URL'ye yönlendirilecek.
5. **Çeviri kalitesi:** 10 dilde yeni SEO/konuşma metinleri doğal çeviriyle hazırlanacak; 8 dil için ana dil hakemliği yok (önceki sınırlama). Ürün sahibi/ana dil incelemesi önerilir.
6. **Takip bağlamı:** Yalnız istemci belleği; 10 dil için takip kalıpları başlangıçta sınırlı kapsamda olacak; belirsiz takip açıklama soracak; kişisel sağlık bilgisi taşınmayacak. Gelecekte yeni dillerde kalıp genişletmesi gerekebilir.
7. **Staging/gerçek WordPress/CWV ve yük testi:** Phase 7'deki gibi ayrı staging ortamı yok; gerçek WordPress staging sayfası/CWV ölçümü ve staging yük testi bu fazda da ayrı hedef/onay gerektirir. Canlıya yük testi yapılmayacak; yerel CDP/benchmark kullanılacak.
8. **Deploy:** Bu plan onaylanmadan kod/commit/push/deploy yok. Uygulama ve Gate 8 onayı sonrası deploy ayrı onay gerektirir; geri dönüş Phase 7 commit `27d5b79`/deploy `01a2c72a...` ve snapshot `phase4-full-v1` üzerinden yapılabilir.
9. **Kapsam dışı:** Phase 9 oluşturma, ücretli API/LLM/GPU, yeni ücretli tasarım/font/ikon/analitik kütüphanesi, canlı WordPress tema/plugin değişikliği, mevcut DMDWarrior.com içerik/SEO değişikliği, canlı yük testi.

---

## 13. Acceptance criteria eşlemesi

| Phase 8 kabul kriteri | Plandaki karşılığı | Doğrulama |
|---|---|---|
| Modern, konuşma odaklı AI asistanı görünümü | §2 (welcome, textarea+ok, konuşma, kaynak kartları, tema, komutlar) | Browser ekran görüntüleri + UI testleri |
| 10 dilde eksiksiz çalışma | §2.4, §3, §4, §5; 10 locale parity | `npm test`, `verify:phase8-e2e`, `verify:ui` |
| 10 dilin bağımsız canonical URL'si | §5 route tablosu | HTTP/SSR testleri + sitemap doğrulaması |
| Landing page'ler teknik olarak indekslenebilir | §6 SSR/metadata/robots/sitemap/hreflang | İlk HTML testleri, robots/sitemap/header testleri, Search Console checklist |
| Özel sorgular ve sohbetler indekslenmemektedir | §6.3, §8, §4 (POST, URL yok, memory-only, noindex API/preview) | HTTP header/meta/URL/no-storage testleri |
| Mevcut AI modeli ve arama doğruluğu korunur | §3, §10; engine/snapshot değişmeden | 176 test + retrieval 180/40/25 + verify:e2e |
| Önceki regression testleri başarılı | §10–11 | `npm test`, `verify:apps`, `verify:e2e`, `retrieval*`, `security:audit`, `index:verify` |
| Gizlilik ve güvenlik standartları korunur | §8 | Security testleri, CSP/CORS/no-store/log/no-storage, browser CSP ihlali 0 |
| Ek aylık maliyet 0 USD | §1, §9, §12 | Bağımlılık/audit; ücretli servis yok |
| Kullanıcı tasarım/test/yayın planını onaylar | **Gate 8 — bu plan onayı** | Ürün sahibi onayı; onay olmadan uygulama/commit/push/deploy yok |

---

## 14. Onay için açık sorular

1. **Logo:** Onaylı orijinal DMDWarrior logosu için SVG/PNG dosyasını paylaşır mısınız (veya kullanmamızı istediğiniz resmi public asset adresi)?
2. **Tema tercihi:** Tema seçimi sayfa oturumu boyunca bellekte mi kalsın (öneri; hiçbir tarayıcı deposu kullanılmaz), yoksa yalnızca tema için istisna olarak `localStorage` kullanılmasını ister misiniz? (Sohbet geçmişi kesinlikle saklanmayacak.)
3. **Plan onayı:** Bu plan (kapsam, dosya yapısı, SSR/SEO yaklaşımı, testler, 0 USD bütçe) onaylanıyor mu? Onay sonrası uygulamaya başlayabilirim; **commit/push/deploy yine ayrı onayınızla** yapılacaktır.
4. **Yayın öncesi ek:** Gerçek WordPress staging sayfası/Core Web Vitals ölçümü ve ayrı staging yük testi için staging erişimi/URL şimdi sağlanacak mı, yoksa Phase 7'deki gibi ayrı onay/hedef olarak mı bırakılacak?

---

**Yayın tamamlandı — Gate 8 koşulları ve Header & Brand Consistency Refinement yerine getirildi.** Son commit `f733a0f` (önceki `b0b73db`) push edildi, Hostinger otomatik deploy ile canlıya alındı; `verify:live:phase8` 67/67 PASS, 10 dil canlı SEO kontrolü 10/10 PASS ve canlı header kontrolü 10/10 PASS. Ayrıntılar `docs/phases/PHASE-8-UI-SEO-REPORT.md` dosyasındadır; Phase 9 oluşturulmayacak.
