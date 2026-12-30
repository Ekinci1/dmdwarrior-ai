# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0 + ürün sahibinin onayladığı Phase 8 eki (7 faz sonrası; Phase 9 yok)
- **Son faz:** Phase 8 — Conversational AI Experience & Multilingual SEO (ürün sahibi onaylı ek faz)
- **Güncel durum:** **LIVE — Gate 8 koşullu onayı + Header & Brand Consistency Refinement canlıda ve doğrulandı**; `https://ai.dmdwarrior.com` Phase 8 son kod commit `f733a0f` (snapshot `phase4-full-v1`) çalışıyor.
- **Onay durumu:** Gate 1–7 tamamlandı ve canlıda; Gate 8 koşullu onayı ve Header & Brand Consistency Refinement onayı sonrası son commit `f733a0f` push edildi, Hostinger otomatik deploy tamamlandı.
- **Maliyet:** 0 USD ek aylık maliyet (yeni bağımlılık/servis/font/ikon/API/LLM/analytics yok; doğrudan bağımlılıklar exact pinli)
- **Git / deploy:** **Canlı:** son kod commit **`f733a0f`** (Header & Brand Consistency Refinement; önceki Phase 8 `b0b73db` + docs `5ff4f15`) `origin/main`'e push edildi; Hostinger otomatik deploy tamamlandı (canlı header geçişi 30 Aralık 2026 ~15:39 UTC). Snapshot `phase4-full-v1` (9.030 doc / 40.736 chunk), canlı smoke **67/67 PASS**, 10 dil canlı SEO **10/10 PASS**, canlı header **10/10 PASS**. Phase 7 `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60` geri dönüş hedefi olarak korunuyor.
- **Header & Brand Consistency Refinement:** Referans Exon Deletion Tool header düzeni, 10 dilli yuvarlak dil seçici, lokalize 5 nav linki ve Light/Dark tema switch canlıda; commit `f733a0f`.

---

## Güncel checkpoint (Phase 8 — canlıda)

Phase 8 kapsamı tamamlandı, Gate 8 koşulları doğrulandı, canlıya deploy edildi ve doğrulandı:

- **Konuşma odaklı AI asistanı UI:** merkezi karşılama, geniş yuvarlatılmış textarea + gönder oku, 4 localized konu kartı, kullanıcı/asistan balonları, en fazla 5 kaynak kartı, takip composer'ı (mobilde sabit alt alan), New Conversation, Light/Dark/System tema seçici, erişilebilir loading/no_results/clarification/error+retry durumları, `medical_advice` uyarısı, kompakt görünür tıbbi uyarı, Arapça RTL, 320/768/1280 responsive, `#c10000` marka rengi ve orijinal DMDWarrior logo/favicon asset'leri (yalnızca boyutlandırıldı).
- **Kaynak temelli kısa yanıtlar:** yeni LLM/üretken model yok; `web/ui/conversation-core.js` yalnızca API sonuçlarındaki doğrulanmış alanları kullanır; en iyi sonucun yayımlanmış `description` alanından ≤240 kod noktası alıntı + kaynak kartları; kaynak yetersizse `assistantNoResults`; tıbbi öneri/teşhis/uygunluk kararı yok.
- **Geçici takip bağlamı:** yalnızca JS belleğinde; 10 dilde takip kalıpları; `What is exon skipping?` → `What about exon 44?` bağlamı; exact NCT/ekzon/ilaç token'ları korunur; kişisel/sağlık bilgisi (`my son is constipated`, `oğlum kabız oldu`) sonraki sorguya taşınmaz; belirsiz takip açıklama ister; New Conversation / sayfa yenileme / dil değişimi temizler.
- **Gizlilik:** sohbet/sorgu/kişisel/sağlık verisi hiçbir tarayıcı deposunda veya sunucuda tutulmaz; `localStorage` yalnızca onaylı `ddw-theme` (`light|dark|system`) anahtarını kullanır; widget'ta depolama yapılmaz; sorgular yalnız POST `/api/search` gövdesinde, URL'de query yok, ham sorgu loglanmaz.
- **10 dil URL/SSR/SEO:** `/` (en), `/tr`, `/zh` (`zh-Hans`), `/hi`, `/es`, `/fr`, `/de`, `/pt` (`pt-BR`), `/ru`, `/ar` (RTL); Express SSR ilk HTML'de unique localized title/description, self canonical, 10 hreflang + x-default, OG/Twitter, tek H1, 4 konu kartı, localized içerik, JSON-LD (`WebApplication` + `Organization`, doğrulanmış veri, rating/review yok) ve strict CSP + JSON-LD SHA-256 hash. `/en` → 301 `/`; trailing slash → 301 canonical; geçerli `?locale=` → 301 ilgili URL; geçersiz dil yolları (`/jp`, `/zh-cn`, `/pt-br`, `/foo`, `/tr/extra`) gerçek 404 HTML/noindex; `/api/*` 404 JSON kalır; tarayıcı diline zorunlu yönlendirme yok.
- **robots.txt / sitemap.xml:** yalnız 10 landing URL indekslenebilir (`X-Robots-Tag: index, follow`, meta `index, follow`, cache `public, max-age=300`); API/preview/health/embed/static/404 noindex kalır. `robots.txt` yalnız `User-agent: *`, `Allow: /` ve `Sitemap:` içerir; public noindex URL'leri `Disallow` ile engellenmez, böylece crawler `X-Robots-Tag: noindex` başlığını okuyabilir (Google Search Central uyumu). `sitemap.xml` tam 10 canonical URL ve tutarlı hreflang seti içerir, uydurma `lastmod` yoktur.
- **Personal/genetik veri guard'ı:** 10 dilde kişisel/sağlık/genetik bilgi içeren önceki sorgular (`my son has exon 44 deletion`, `oğlumda ekzon 44 delesyonu var`, `tengo una deleción del exón 44`, `у меня делеция экзона 44` vb.) `topicTerms: null` ile işaretlenir; takip sorgusuna önceki bilgi/ekzon numarası taşınmaz; genel yayın içeriği soruları (`What is exon 44 deletion?`) yanlışlıkla personal sayılmaz. Birim, browser ve e2e testleriyle doğrulandı.
- **WordPress widget / preview:** single Custom HTML block + `/embed/loader.js` lazy yapısı korundu; tıklamadan önce yalnız loader + küçük launcher CSS + favicon; tıklama sonrası widget/CSS/JS/locale; canonical/hreflang/URL değiştirilmez; preview noindex kalır; widget'ta da konuşma, New Conversation, tema seçici ve RTL çalışır.
- **Dokümantasyon:** `docs/phases/PHASE-8-PLAN.md`, `docs/phases/PHASE-8-UI-SEO-REPORT.md`, `docs/deployment/MULTILINGUAL-SEO.md` (Google Search Console yayın sonrası kontrol listesi dahil), README/AGENTS/deployment notları güncellendi.

### Phase 8 yerel doğrulama sonuçları

- `npm test`: **194/194 PASS** (176 önceki + 18 yeni Phase 8 testi)
- `npm run lint`: 0 hata; `npm run build`: OK
- `npm run verify:phase8`: **119/119 PASS** + **40/40 topic query** (`phase8-e2e-report.json`)
- `npm run verify:ui`: **88/88 PASS** (`phase8-ui-browser-audit.json`, `phase8-preview-*.png`)
- `npm run verify:e2e`: **96/96 PASS** + 25/25 kullanıcı regresyonu
- `npm run verify:apps`: **40/40 PASS**
- `npm run security:audit`: PASS (`npm audit` 0, secret 0, offline model, dış ağ 0, third-party tracker 0)
- Retrieval: 180 hybrid **100/100** pozitif / **50/50** exact / **10/10** ilgisiz boş / **10/10** olmayan NCT / **10/10** medical advice; holdout 40 **20/20 + 20/20**; regresyon 25 **25/25** (arama motoru/snapshot değişmedi).
- Browser ölçümleri (yerel Chrome headless): LCP **44–76 ms**, CLS **0**, INP **24–48 ms** (son çalışma 76 ms / 32 ms), CSP ihlali 0, JS runtime hatası 0; SSR HTML **10.344 B raw / 2.897 B gzip**; 10 dil × 320/768/1280 taşma yok; Arapça RTL karşılama + konuşma; widget mobil taşma yok.
- Server (yerel): aynı benchmark script `phase8-resource-benchmark.json` RSS 569 MB / maxRSS 586 MB, warm p50 13,2 ms / p95 22,2 ms, concurrency 16 p95 118,7 ms (0 hata); e2e toplu sorgu sonrası RSS 625–628 MB / maxRSS 679–689 MB. Canlı yük testi yapılmadı.

### Phase 8 canlı doğrulama sonuçları (30 Aralık 2026)

- **Deploy:** Son commit `f733a0f` (Header & Brand Consistency Refinement; önceki `b0b73db`) push edildi; Hostinger otomatik deploy tamamlandı; canlı `https://ai.dmdwarrior.com/health` 200 (`phase4-full-v1`, 9030 doc / 40736 chunk, hybrid, modelReady true).
- **Live smoke (`phase8-live-smoke.json`):** **67/67 PASS** — 10 dil URL'si, canonical/hreflang, redirect/404, robots.txt, sitemap.xml, preview noindex/canonical etiketleri, CORS/static, exact NCT/exon, medical advice, no_results, 25 regresyon.
- **Canlı SEO (`phase8-live-seo-report.json`):** **allOk=true**, 10/10 landing HTTP 200 `index, follow`, doğru `lang`/`dir`, self canonical, 11 hreflang, 10 unique title/description, robots.txt yalnız `Allow: /` + `Sitemap:`, sitemap 10 canonical URL.
- **Canlı yanıt süreleri (düşük hacimli, yük testi değil):** 15 istekte min **71,3 ms**, medyan **88,5 ms**, max **364,7 ms** (ilk cold istek); landing'ler ilk istek sonrası ~79–102 ms.
- **Hostinger CPU/RAM:** HTTP endpoint'lerinde yayınlanmıyor ve bu çalışma ortamında hPanel/SSH/API erişimi yok; hPanel kaynak grafiklerinden manuel kontrol bekliyor. Yerel ölçüm: RSS 569–628 MB / maxRSS 586–689 MB.
- **Googlebot UA edge notu:** Hostinger/LiteSpeed edge, doğrulanmamış IP'lerden spoofed Googlebot/Bingbot UA'larına 403 döndürdü; uygulama seviyesi Googlebot UA testi yerel olarak geçer, normal UA ile public noindex başlıkları canlıda görünür. Gerçek Googlebot erişimi Search Console URL Inspection ile doğrulanmalı.

### Header & Brand Consistency Refinement (Phase 8 görsel iyileştirmesi — canlıda)

- **Kapsam:** Referans `https://dmdwarrior.com/duchenne-exon-deletion-tool/` header/tool-hero tasarımı. Header sırası: orijinal logo (`300px` max-w-full) → `<h1>DMDWarrior AI</h1>` → localized açıklama → yuvarlatılmış 10 dilli dil seçici (`EN — TR — ZH — HI — ES — FR — DE — PT — RU — AR`, aktif `#c10000`) → nav menüleri + Light/Dark switch. Tüm header bileşenleri desktop/tablet/mobilde yatay ortalanır; tek H1 korunur; `How can I help you today?` H2 olarak kalır.
- **Navigasyon (10 dile lokalize, 40/40 URL canlıda 200 + self canonical doğrulandı):** Home → AI localized home; Clinical Trials/Duchenne Dictionary/Exon Deletion Tool → DMDWarrior.com localized URL'ler; WhatsApp Channel → doğrulanmış kanal linki. Logo → localized DMDWarrior.com home. Harici linkler `target="_blank" rel="noopener noreferrer"` + external/WhatsApp ikonları.
- **Tema:** Referans `theme-switch` (64×40, `#c10000` thumb, sun/moon, `role="switch"`, nav sonunda); `ddw-theme` (`light|dark`) localStorage exception korunur; eski select kaldırıldı. New Conversation başlıktan konuşma ekranı araç çubuğuna taşındı.
- **Korunanlar:** Orijinal logo asset'leri; Arapça RTL; sohbet/composer; model/Hybrid Search/snapshot; `sitemap.xml`/canonical/hreflang/SSR/robots/metadata; WordPress lazy widget; yeni bağımlılık yok (0 USD).
- **Yerel doğrulama:** `npm test` **195/195 PASS**, lint 0, build OK, `verify:phase8` **119/119 + 40/40**, `verify:ui` **118/118**, `verify:e2e` **96/96 + 25/25**, `security:audit` PASS; LCP 56 ms, CLS 0, INP 24 ms; SSR HTML 13.911 B raw / 3.946 B gzip. Önce/sonra ekran görüntüleri: `docs/phases/artifacts/phase8-header-before-*.png` ve `phase8-header-after-*.png`; ayrıntı `docs/phases/PHASE-8-UI-SEO-REPORT.md` §12.
- **Canlı doğrulama (30 Aralık 2026):** Commit `f733a0f` push + Hostinger otomatik deploy; `phase8-live-smoke.json` **67/67 PASS**, `phase8-live-header-report.json` **10/10 PASS**, `phase8-live-seo-report.json` allOk=true; canlı yanıt medyanı 82,7 ms (min 72,2 / max 281,6 ms, düşük hacimli; yük testi değil).

### Bekleyen / sıradaki güvenli adım

1. **Search Console (ayrı operasyonel iş):** `https://ai.dmdwarrior.com` property doğrulama, `https://ai.dmdwarrior.com/sitemap.xml` submit, 10 URL inspection + 24–72 saat coverage/hreflang/canonical kontrolü (`docs/deployment/MULTILINGUAL-SEO.md`). Gerçek Googlebot erişimi ve Hostinger edge davranışı böylece doğrulanır.
2. **Hostinger hPanel manuel kontrolü:** CPU, RAM, RSS/CPU grafikleri ve 24–72 saat izleme (`docs/deployment/MAINTENANCE.md`); canlı yanıt süresi ölçümü 88,5 ms medyan.
3. **Ayrı onaylı operasyonel işler (yeni faz değil):** Gerçek WordPress staging embed + CWV ölçümü; tanımlı staging hedefiyle staging yük testi (canlıya yük testi yasak); cron kurulumu; canlı kill-switch/rollback tatbikatı; 8 dil için ana dil konuşuru çeviri incelemesi. **Phase 9 oluşturulmayacak.**

## Bilinen limitasyonlar / riskler

- Staging WordPress/CWV ve ayrı staging yük testi yok; canlıya yük testi yapılmadı.
- Landing sayfalarının Google'da indekslenmesi Search Console adımlarına bağlı; `/zh`/`/pt` URL'leri canonical, `/zh-cn`/`/pt-br` 404.
- Hostinger hPanel CPU/RAM değerleri bu ortamdan okunamıyor; manuel panel kontrolü bekliyor. Hostinger edge spoofed Googlebot UA'larına 403 döndürebiliyor; gerçek Googlebot erişimi Search Console ile doğrulanmalı.
- Takip kalıpları 10 dilde sınırlı kapsamda; kapsanmayan ifadeler yeni konu veya açıklama isteği olarak işlenir.
- Orijinal açık/koyu logo iki tema için ayrı yüklenir (~102 KB toplam görsel); tasarım/oran/renk değiştirilmedi; favicon/assistant simgesi orijinal ekten türetildi.
- Server bellek ölçümünde RSS 569–628 MB / maxRSS 586–689 MB aralığı görüldü (aynı model/snapshot; GC/ortam varyasyonu); hPanel izlemesi devam etmeli.
- Phase 7'den devam eden sınırlamalar: lexical-only fallback 81/100, ilgisiz boş 6/10; tek Node süreci + tek ONNX oturumu; bellek-içi rate limit restart'ta sıfırlanır; Hostinger idle kapanması (~1–2 sn init).
- Risk register: `docs/deployment/RISK-REGISTER.md` (Phase 8 riskleri dahil; R-23/R-24/R-25/R-26/R-27).

## Phase 1–7 özeti (tamamlandı, Gate 1–7 onaylı — canlı geçmişi)

- **Phase 1:** E5 q8 model, 100 doc örneklem; hybrid 70/70.
- **Phase 2:** tam envanter, `phase2-full-v1`, coverage 8/8, verify 21/21.
- **Phase 3:** WP page'leri çıkarıldı; kompakt lexical index; `phase3-full-v1`; API; canlıya alındı.
- **Phase 4:** CT/Dictionary/Exon Tool adapter'ları; `phase4-full-v1` (9.030 doc / 40.736 chunk); tip-duyarlı sıralama + sanitize metadata; canlı smoke 11/11.
- **Phase 5:** 10 dilli UI + lazy WordPress embed + preview; 34/34 live smoke; commit `4668e16`.
- **Phase 6:** CORS allowlist, strict CSP/security headers, kill switch, concurrency/backpressure, timeout'lar, `public/` → `web/` statik sunum, audit/pinleme, 0 USD; commit `1b39006` + `c0c17e8`.
- **Phase 7:** kullanıcı regresyon düzeltmeleri (`ali taghizadeh`, `ENDEAVOR` 10 dil, Türkçe konstipasyon), `src/search/expansions.js`, 176 test, E2E 93/93 + 25/25, live smoke 35/35; commit `27d5b79` + docs `45b4a6e`; canlı deploy `01a2c72a-4837-75ca-98b1-65512e192c60`.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` … `PHASE-7-DEPLOYMENT-REPORT.md`, `PHASE-8-PLAN.md`, `PHASE-8-UI-SEO-REPORT.md`
- `docs/deployment/DEPLOYMENT.md`, `MAINTENANCE.md`, `ROLLBACK.md`, `RISK-REGISTER.md`, `HOSTINGER.md`, `WORDPRESS-EMBED.md`, `MULTILINGUAL-SEO.md`
- `src/server/app.js`, `src/server/seo.js`, `src/server/runtime.js`, `src/server/index.js`
- `web/ui/{index.html,app.css,page.js,ui-app.js,ui-core.js,conversation-core.js,locales/*.json,brand/*}`, `web/embed/*`
- `tests/ui/*`, `tests/security/security.test.js`, `tests/integration/*`, `tests/retrieval/*`
- `scripts/verify/phase8-e2e.mjs`, `phase8-live-smoke.mjs`, `ui-browser-audit.mjs`, `phase7-e2e.mjs`, `build-check.mjs`
- `docs/phases/artifacts/phase8-e2e-report.json`, `phase8-ui-browser-audit.json`, `phase8-resource-benchmark.json`, `phase8-live-smoke.json`, `phase8-live-seo-report.json`, `phase8-preview-*.png`
- Git dışı: `model-cache/`, `local-data/` (snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, records, inventory)

**Phase 8 canlıda ve doğrulandı — Gate 8 koşulları yerine getirildi.** Kalan işler Search Console, Hostinger hPanel CPU/RAM manuel kontrolü, gerçek WordPress staging/CWV ve ayrı staging yük testidir; Phase 9 oluşturulmayacak.
