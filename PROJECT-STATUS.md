# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0 + ürün sahibinin onayladığı Phase 8 ve Phase 9 ekleri (7 faz sonrası; Phase 9 kapsamı 30 Aralık 2026'da onaylandı)
- **Son faz:** Phase 9 — Automated Knowledge Synchronization & Advanced Search Intelligence (ürün sahibi onaylı; kod commit `f6e36c9` canlıya deploy edildi; Gate 9 canlı kabulü seed/cron/gerçek içerik kanıtı için koşullu)
- **Güncel durum:** **Canlı:** Phase 9 kodu `f6e36c9` Hostinger otomatik deploy ile yayında (30 Aralık 2026 ~17:03 UTC); snapshot `phase4-full-v1` (9.030 doc / 40.736 chunk). Yeni H1/filtreler/`sourceType` API/takip önerileri canlıda; **canlı seed yükleme, Hostinger 4 saatlik Cron Job kurulumu ve gerçek içerikle otomatik indeksleme kanıtı henüz yapılmadı** (ayrı onay + hPanel kaynak doğrulaması bekliyor). Gate 9 tamamlandı ilan edilmedi.
- **Onay durumu:** Gate 1–7, Gate 8 + Header Refinement ve Phase 9 kod deploy'u onaylı/canlıda. Phase 9 commit/push/deploy onayı kullanıldı; **canlı seed yükleme ve Cron Job kurulumu için ayrı onay gerekiyor**. Phase 10 backlog kaydedildi, Phase 10 başlatılmadı.
- **Maliyet:** 0 USD ek aylık maliyet (yeni bağımlılık/servis/font/ikon/API/LLM/analytics yok; doğrudan bağımlılıklar exact pinli; hosting paketi yükseltilmedi)
- **Git / deploy:** **Canlı:** son kod commit **`f6e36c9`** (`feat: implement Phase 9 automated knowledge sync and search intelligence`) `origin/main`'e push edildi; Hostinger otomatik deploy tamamlandı; canlı geçiş ~17:03 UTC doğrulandı. Snapshot `phase4-full-v1` (9.030 doc / 40.736 chunk); canlı `/health` 200. Canlı smoke: `phase8-live-smoke.json` **67/67 PASS**, `phase9-live-smoke.json` **29/29 PASS**. Phase 8 kod rollback hedefi `f733a0f`; Phase 7 `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60` korunuyor.
- **Header & Brand Consistency Refinement:** Referans Exon Deletion Tool header düzeni, 10 dilli yuvarlak dil seçici, lokalize 5 nav linki ve Light/Dark tema switch canlıda; commit `f733a0f`; Phase 9'da yalnız H1 metni 10 dilde onaylı başlıkla güncellendi, header sırası/logo/RTL/tema korundu.

---

## Phase 9 — kod canlıya deploy edildi; Gate 9 koşullu (30 Aralık 2026)

Phase 9 kodu ürün sahibi onayıyla commit/push/deploy edildi; **canlı seed yükleme, Hostinger cron kurulumu ve canlı yapılandırma değişikliği yapılmadı.** Plan `docs/phases/PHASE-9-PLAN.md`, uygulama raporu `docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md`, runbook `docs/deployment/AUTOMATED-INDEXING.md`, backlog `docs/phases/PHASE-10-BACKLOG.md`.

- **H1:** 10 dilde yeni H1 (`en`: `AI-Powered Duchenne Information Assistant`) SSR + client; `productName` `DMDWarrior AI` korunur; tek H1, header sırası/orijinal logo/RTL/tema/dil seçici korunur; SEO title/description/canonical/hreflang/sitemap/robots/JSON-LD değişmez.
- **Otomatik indeksleme:** `src/config/paths.js` ile `DATA_DIR`/`MODEL_DIR` ortak sözleşmesi; `scripts/index/sync-live.mjs` + `src/indexer/sync.js` (sitemap → incremental fetch/record → checkpoint → durable pending → staged build → `validateSnapshotCandidate` → ops lock → atomic `ACTIVE.json` → retention/log rotasyonu → job raporu; `LAST_GOOD.json` yalnız çalışan runtime başarıyla yükleyip devraldıktan sonra güncellenir). `sync-live.mjs` varsayılan `--max-pages 300`, `--max-duration-ms 300000`, `--concurrency 2`, `--rate-ms 350`, `--cron-interval-hours 4`; 4 saatlik cron/42 çalışma-hafta ile 9.030 doc 7 günlük reconciliation penceresine sığar (31 çalışma ≈ 5,17 gün, haftada 3.570 sayfa yeni içerik boşluğu); deadline fetch + build + validation + activation + retention aşamalarını kapsar.
- **Durable pending:** record store ile aktif snapshot belgeleri karşılaştırılır; build/validation/activation başarısız olsa bile kayıtlar kalıcıdır ve sonraki cron sitemap değişikliği olmasa da pending kayıtları yeniden işler (`pending.json` + türetilebilir karşılaştırma).
- **Periodic reconciliation:** `reconcileAfterHours` (varsayılan 168 saat) ile eski kayıtlar `last_verified_at` üzerinden yeniden doğrulanır; yeni/güncellenmiş içerik önceliklidir; due/gecikme raporlanır.
- **Snapshot güvenliği:** build stage + `excerpts.json`/`excerpts.bin` sidecar; validation schema/checksum/URL/metadata/vektör/duplicate/excerpt/coverage drop/embedding uyumu; hata halinde `ACTIVE` değişmez. Retention taban snapshot'lar + aktif + last-good + son 5 `live-*`.
- **Hot reload + LAST_GOOD:** `src/server/runtime.js` `ACTIVE.json` değişimini izler, doğrulanmış snapshot'ı restart'sız devralır; bozuk aday eski engine'i etkilemez; başlangıçta bozuk `ACTIVE` varsa `LAST_GOOD.json`'dan otomatik kurtarır ve `ACTIVE`'i onarır.
- **Safe removal:** 5xx/429/401/403/timeout/boş sitemap/temporary redirect silmez; kalıcı redirect yalnız envanterde doğrulanmış hedefe kaldırır; duplicate URL validation ile engellenir.
- **Seed/deploy güvenliği:** `package-seed.mjs` (`runtime-seed/`, SHA-256 manifest) + `import-seed.mjs` non-destructive (eksik kopyalar, aynı atlar, farklı mevcut dosyayı korur; `--overwrite-existing` açık onay ister); `verify:deploy-safety` build/seed sonrası kalıcı verinin değişmediğini doğrular. `.gitignore`'a `runtime-seed/` eklendi.
- **Search Intelligence:** deterministik 11 sınıf intent; bounded kaynak seçimi; güvenli `excerpt` (tek tam cümle, ≤240 kod noktası, kaynak alt dizisi); 10 dilde en fazla 3 takip önerisi (personal sorguda yok); `POST /api/search` opsiyonel `sourceType` (`all` varsayılan, geriye uyumlu) + kompakt UI filtre chip'leri (10 dil, RTL, yalnız JS belleği, URL/storage yok).
- **Yerel doğrulama:** `npm test` **222/222 PASS**; `npm run lint` 0; `npm run build` OK; `npm run verify:phase9` **57/57 PASS**; `npm run verify:ui` **125/125 PASS** (LCP 32 ms, CLS 0, INP 16 ms); `npm run verify:phase8` **119/119 + 40/40**; `npm run verify:e2e` **96/96 + 25/25**; `npm run verify:deploy-safety` PASS; `npm run security:audit` PASS; retrieval ana 180 **100/100 + 50/50 + 10/10 + 10/10 + 10/10**, holdout **20/20 + 20/20**, regresyon **25/25** (Phase 9 kodu + yeni `phase9-eval-v1` snapshot formatı ile yeniden çalıştırıldı; `phase9-*-eval-summary.json`).
- **Final pre-deployment doğrulamaları (30 Aralık 2026):** (1) Reconciliation kapasitesi 300 sayfa/çalışma ile 7 günlük pencereye uyarlandı (5,17 gün, 3.570 sayfa/hafta boşluk, yeni içerik öncelikli); (2) `LAST_GOOD.json` yalnız runtime başarılı yükleme/devralma sonrası güncellenir; başarısız hot reload, bozuk ACTIVE restart ve sync activation testleri geçti; (3) Full-scale benchmark (`phase9-resource-benchmark.json`): build 25,4 sn + validation 1,26 sn, build RSS tepe 846 MB / CPU 27,1 sn; hot reload 760 ms, RSS tepe 746 MB; taze restart 2,33 sn, RSS 613 MB; yeni snapshot 158,2 MB (excerpts 28,3 MB); (4) Retrieval 180+40+25 yeni formatla yeniden çalıştırıldı, hybrid tüm kabul metrikleri korundu ve excerpt üretimi doğrulandı; (5) Hostinger production readiness kontrol listesi (RAM/CPU/disk/cron/DATA_DIR/MODEL_DIR) rapora eklendi — hPanel doğrulaması bekliyor. Ayrıntı: `docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md` §17.
- **Canlı deploy doğrulaması (30 Aralık 2026):** commit `f6e36c9` push + Hostinger otomatik deploy; canlı geçiş ~17:03 UTC (`503 initializing` → `200`); `/health` 200 `phase4-full-v1` / 9030 / 40736 / hybrid / modelReady. `verify:live:phase8` **67/67 PASS**, `verify:live:phase9` **29/29 PASS** (10 dil H1/header/SEO, robots/sitemap, locale anahtarları, client bundle, `sourceType` API filtresi + 400 invalid, advice/absent NCT, allowlist/gizlilik). Canlı H1 yeni başlık; `phase4-full-v1` sidecar içermediği için canlı `excerpt` henüz yok (description fallback). Canlı 429 rate-limit davranışı gözlendi (60/60 sn) ve düşük hacimli smoke script'i `Retry-After` ile uyumlu.
- **Açık kalan / ayrı onay bekleyen canlı işler:** (1) Hostinger hPanel RAM/CPU/disk/cron limitleri ve `DATA_DIR`/`MODEL_DIR` mutlak yollarının ürün sahibi doğrulaması (§17.5; bu ortamda hPanel/SSH/API erişimi yok, doğrudan doğrulanamadı); (2) kaynak yeterliliği doğrulandıktan sonra `runtime-seed/` yükleme + `import-seed` için ayrı onay; (3) Hostinger 4 saatlik Cron Job kurulumu için ayrı onay; (4) gerçek yeni/güncellenmiş DMDWarrior içeriğinin zamanlanmış cron ile keşfi + canlı aramada bulunması; (5) canlı `excerpt` doğrulaması (yeni snapshot sidecar'ı için `--force-rebuild` veya ilk içerik değişimi); (6) rollback/kill-switch canlı tatbikatı. **Gate 9 bu kanıtlar olmadan tamamlandı ilan edilmedi.**
- **Bilinen sınırlamalar:** Hostinger RAM/CPU/disk/cron limitleri hPanel erişimi olmadan doğrulanamaz; `phase4-full-v1` snapshot'ta `excerpts` sidecar'ı yoktur; full-scale build RSS tepe 846 MB, hot reload 746 MB, normal API ~610–656 MB; Hostinger eşzamanlı bellek limiti doğrulanmalı; lexical-only fallback'te excerpt üretilmez; reconciliation büyük hacimde 5,17 günlük tam turu aşabilir (due/age raporlanır); Phase 9 yeni H1/filtre/öneri çevirileri ana dil incelemesi bekleyebilir. Riskler: `docs/deployment/RISK-REGISTER.md` R-28–R-35.
- **Phase 10 backlog:** `docs/phases/PHASE-10-BACKLOG.md` (P10-01–P10-15); **Phase 10 başlatılmadı, uygulanmadı.**
- **STOP / sıradaki güvenli adım:** Kaynak yeterliliği hPanel'den doğrulandıktan sonra canlı seed yükleme + Cron Job kurulumu için ayrı onay bekleniyor; Gate 9 gerçek içerik + canlı excerpt kanıtı olmadan kapanmayacak. Mevcut canlı sistem `f6e36c9` / `phase4-full-v1` üzerinde çalışıyor.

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
- **Phase 10 backlog:** Majör olmayan iyileştirmeler/optimizasyonlar `docs/phases/PHASE-10-BACKLOG.md` dosyasına kaydedildi (P10-01–P10-15); **Phase 10 onaylanmadı ve başlatılmadı**, hiçbir maddesi uygulanmadı.
- **Korunanlar:** Orijinal logo asset'leri; Arapça RTL; sohbet/composer; model/Hybrid Search/snapshot; `sitemap.xml`/canonical/hreflang/SSR/robots/metadata; WordPress lazy widget; yeni bağımlılık yok (0 USD).
- **Yerel doğrulama:** `npm test` **195/195 PASS**, lint 0, build OK, `verify:phase8` **119/119 + 40/40**, `verify:ui` **118/118**, `verify:e2e` **96/96 + 25/25**, `security:audit` PASS; LCP 56 ms, CLS 0, INP 24 ms; SSR HTML 13.911 B raw / 3.946 B gzip. Önce/sonra ekran görüntüleri: `docs/phases/artifacts/phase8-header-before-*.png` ve `phase8-header-after-*.png`; ayrıntı `docs/phases/PHASE-8-UI-SEO-REPORT.md` §12.
- **Canlı doğrulama (30 Aralık 2026):** Commit `f733a0f` push + Hostinger otomatik deploy; `phase8-live-smoke.json` **67/67 PASS**, `phase8-live-header-report.json` **10/10 PASS**, `phase8-live-seo-report.json` allOk=true; canlı yanıt medyanı 82,7 ms (min 72,2 / max 281,6 ms, düşük hacimli; yük testi değil).

### Bekleyen / sıradaki güvenli adım

1. **Search Console (ayrı operasyonel iş):** `https://ai.dmdwarrior.com` property doğrulama, `https://ai.dmdwarrior.com/sitemap.xml` submit, 10 URL inspection + 24–72 saat coverage/hreflang/canonical kontrolü (`docs/deployment/MULTILINGUAL-SEO.md`). Gerçek Googlebot erişimi ve Hostinger edge davranışı böylece doğrulanır.
2. **Hostinger hPanel manuel kontrolü:** CPU, RAM, RSS/CPU grafikleri ve 24–72 saat izleme (`docs/deployment/MAINTENANCE.md`); canlı yanıt süresi ölçümü 88,5 ms medyan.
3. **Ayrı onaylı operasyonel işler:** Phase 9 commit/push/deploy, `runtime-seed/` yükleme + `import-seed`, Hostinger 4 saatlik Cron Job kurulumu ve gerçek içerik/canlı excerpt doğrulaması; gerçek WordPress staging embed + CWV ölçümü; tanımlı staging hedefiyle staging yük testi (canlıya yük testi yasak); canlı kill-switch/rollback tatbikatı; ana dil konuşuru çeviri incelemesi. Phase 10+ oluşturulmayacak.

## Bilinen limitasyonlar / riskler

- Staging WordPress/CWV ve ayrı staging yük testi yok; canlıya yük testi yapılmadı.
- Landing sayfalarının Google'da indekslenmesi Search Console adımlarına bağlı; `/zh`/`/pt` URL'leri canonical, `/zh-cn`/`/pt-br` 404.
- Hostinger hPanel CPU/RAM değerleri bu ortamdan okunamıyor; manuel panel kontrolü bekliyor. Hostinger edge spoofed Googlebot UA'larına 403 döndürebiliyor; gerçek Googlebot erişimi Search Console ile doğrulanmalı.
- Takip kalıpları 10 dilde sınırlı kapsamda; kapsanmayan ifadeler yeni konu veya açıklama isteği olarak işlenir.
- Orijinal açık/koyu logo iki tema için ayrı yüklenir (~102 KB toplam görsel); tasarım/oran/renk değiştirilmedi; favicon/assistant simgesi orijinal ekten türetildi.
- Server bellek ölçümünde RSS 569–628 MB / maxRSS 586–689 MB aralığı görüldü (aynı model/snapshot; GC/ortam varyasyonu); hPanel izlemesi devam etmeli.
- Phase 7'den devam eden sınırlamalar: lexical-only fallback 81/100, ilgisiz boş 6/10; tek Node süreci + tek ONNX oturumu; bellek-içi rate limit restart'ta sıfırlanır; Hostinger idle kapanması (~1–2 sn init).
- Risk register: `docs/deployment/RISK-REGISTER.md` (Phase 8 R-23–R-27 + Phase 9 R-28–R-35).
- Phase 9 canlı kabul bekleyen kontroller: Hostinger cron aktifliği/4 saatlik çalışma kanıtı, gerçek yeni/güncellenmiş içerik keşfi + canlı arama, canlı `excerpt` doğrulaması, hPanel RAM/CPU/disk limitleri, canlı rollback tatbikatı; `phase4-full-v1` snapshot'ta `excerpts` sidecar'ı yoktur.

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
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` … `PHASE-7-DEPLOYMENT-REPORT.md`, `PHASE-8-PLAN.md`, `PHASE-8-UI-SEO-REPORT.md`, `PHASE-9-PLAN.md`, `PHASE-9-AUTOMATION-SEARCH-REPORT.md`
- `docs/deployment/DEPLOYMENT.md`, `MAINTENANCE.md`, `ROLLBACK.md`, `RISK-REGISTER.md`, `HOSTINGER.md`, `WORDPRESS-EMBED.md`, `MULTILINGUAL-SEO.md`, `AUTOMATED-INDEXING.md`
- `src/config/paths.js`, `src/indexer/{sync,snapshot-build,snapshot-validation,pending,log-rotation,snapshot,snapshot-writer,job}.js`, `src/search/{engine,intents,excerpts}.js`, `src/server/{app,seo,runtime,index}.js`
- `web/ui/{index.html,app.css,page.js,ui-app.js,ui-core.js,conversation-core.js,locales/*.json,brand/*}`, `web/embed/*`
- `tests/ui/*`, `tests/security/security.test.js`, `tests/integration/*`, `tests/retrieval/*`
- `scripts/verify/phase8-e2e.mjs`, `phase8-live-smoke.mjs`, `phase9-e2e.mjs`, `phase9-deployment-safety.mjs`, `ui-browser-audit.mjs`, `phase7-e2e.mjs`, `build-check.mjs`; `scripts/index/{sync-live,sync-status,import-seed}.mjs`, `scripts/deploy/package-seed.mjs`
- `docs/phases/artifacts/phase8-e2e-report.json`, `phase8-ui-browser-audit.json`, `phase8-resource-benchmark.json`, `phase8-live-smoke.json`, `phase8-live-seo-report.json`, `phase8-preview-*.png`, `phase9-e2e-report.json`, `phase9-deployment-safety.json`, `phase9-resource-benchmark.json`, `phase9-live-smoke.json`, `phase9-eval-summary.json`, `phase9-holdout-eval-summary.json`, `phase9-regression-eval-summary.json`
- Git dışı: `model-cache/`, `local-data/` (snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, records, inventory)

**Phase 9 kodu `f6e36c9` ile canlıya deploy edildi (30 Aralık 2026 ~17:03 UTC); canlı smoke 67/67 + 29/29 PASS. Gate 9 koşullu: canlı seed yükleme, Hostinger 4 saatlik cron kurulumu, hPanel kaynak doğrulaması ve gerçek yeni/güncellenmiş içeriğin cron ile canlı aramaya yansıması + canlı excerpt doğrulaması ayrı onay/doğrulama bekliyor. Phase 10 başlatılmadı; Phase 10+ oluşturulmayacak.**
