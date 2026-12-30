# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0 + ürün sahibinin onayladığı Phase 8 eki (7 faz sonrası; Phase 9 yok)
- **Son faz:** Phase 8 — Conversational AI Experience & Multilingual SEO (ürün sahibi onaylı ek faz)
- **Güncel durum:** **IMPLEMENTED (yerel) — GATE 8 ONAYI BEKLİYOR**; commit/push/deploy yapılmadı.
- **Onay durumu:** Gate 1–7 tamamlandı ve canlıda; Phase 8 planı onaylandı, uygulama ve yerel testler tamamlandı. **Gate 8 (tasarım/test/yayın planı) ve ayrı commit/push/deploy onayı bekleniyor.**
- **Maliyet:** 0 USD ek aylık maliyet (yeni bağımlılık/servis/font/ikon/API/LLM/analytics yok; doğrudan bağımlılıklar exact pinli)
- **Git / deploy:** **Canlı `https://ai.dmdwarrior.com` hâlâ Phase 7** (`27d5b79` + docs `45b4a6e`, Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60`, snapshot `phase4-full-v1` 9.030 doc / 40.736 chunk, canlı smoke 35/35). Phase 8 değişiklikleri yalnızca yerel çalışma ağacında; commit/push/deploy yapılmadı.

---

## Güncel checkpoint (Phase 8 — Gate 8 öncesi)

Phase 8 kapsamı yerel olarak tamamlandı ve doğrulandı:

- **Konuşma odaklı AI asistanı UI:** merkezi karşılama, geniş yuvarlatılmış textarea + gönder oku, 4 localized konu kartı, kullanıcı/asistan balonları, en fazla 5 kaynak kartı, takip composer'ı (mobilde sabit alt alan), New Conversation, Light/Dark/System tema seçici, erişilebilir loading/no_results/clarification/error+retry durumları, `medical_advice` uyarısı, kompakt görünür tıbbi uyarı, Arapça RTL, 320/768/1280 responsive, `#c10000` marka rengi ve orijinal DMDWarrior logo/favicon asset'leri (yalnızca boyutlandırıldı).
- **Kaynak temelli kısa yanıtlar:** yeni LLM/üretken model yok; `web/ui/conversation-core.js` yalnızca API sonuçlarındaki doğrulanmış alanları kullanır; en iyi sonucun yayımlanmış `description` alanından ≤240 kod noktası alıntı + kaynak kartları; kaynak yetersizse `assistantNoResults`; tıbbi öneri/teşhis/uygunluk kararı yok.
- **Geçici takip bağlamı:** yalnızca JS belleğinde; 10 dilde takip kalıpları; `What is exon skipping?` → `What about exon 44?` bağlamı; exact NCT/ekzon/ilaç token'ları korunur; kişisel/sağlık bilgisi (`my son is constipated`, `oğlum kabız oldu`) sonraki sorguya taşınmaz; belirsiz takip açıklama ister; New Conversation / sayfa yenileme / dil değişimi temizler.
- **Gizlilik:** sohbet/sorgu/kişisel/sağlık verisi hiçbir tarayıcı deposunda veya sunucuda tutulmaz; `localStorage` yalnızca onaylı `ddw-theme` (`light|dark|system`) anahtarını kullanır; widget'ta depolama yapılmaz; sorgular yalnız POST `/api/search` gövdesinde, URL'de query yok, ham sorgu loglanmaz.
- **10 dil URL/SSR/SEO:** `/` (en), `/tr`, `/zh` (`zh-Hans`), `/hi`, `/es`, `/fr`, `/de`, `/pt` (`pt-BR`), `/ru`, `/ar` (RTL); Express SSR ilk HTML'de unique localized title/description, self canonical, 10 hreflang + x-default, OG/Twitter, tek H1, 4 konu kartı, localized içerik, JSON-LD (`WebApplication` + `Organization`, doğrulanmış veri, rating/review yok) ve strict CSP + JSON-LD SHA-256 hash. `/en` → 301 `/`; trailing slash → 301 canonical; geçerli `?locale=` → 301 ilgili URL; geçersiz dil yolları (`/jp`, `/zh-cn`, `/pt-br`, `/foo`, `/tr/extra`) gerçek 404 HTML/noindex; `/api/*` 404 JSON kalır; tarayıcı diline zorunlu yönlendirme yok.
- **robots.txt / sitemap.xml:** yalnız 10 landing URL indekslenebilir (`X-Robots-Tag: index, follow`, meta `index, follow`, cache `public, max-age=300`); API/preview/health/embed/static/404 noindex kalır. `robots.txt` yalnız `User-agent: *`, `Allow: /` ve `Sitemap:` içerir; public noindex URL'leri `Disallow` ile engellenmez, böylece crawler `X-Robots-Tag: noindex` başlığını okuyabilir (Google Search Central uyumu). `sitemap.xml` tam 10 canonical URL ve tutarlı hreflang seti içerir, uydurma `lastmod` yoktur.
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

### Bekleyen / sıradaki güvenli adım

1. **Gate 8 onayı:** Ürün sahibinin tasarımı, test sonuçlarını ve yayın planını (`docs/phases/PHASE-8-UI-SEO-REPORT.md`) incelemesi/onaylaması.
2. **Ayrı commit/push/deploy onayı:** Onay olmadan commit, push veya Hostinger deploy yapılmayacak. Onay sonrası deploy `npm run build` + `npm run start` ile yapılır; snapshot/model değişmediği için runtime paket gerekmez.
3. **Deploy sonrası (ayrı onayla):** `npm run verify:live:phase8` read-only smoke; Search Console sitemap submit + 24–72 saat kapsam/hreflang/canonical kontrolü (`docs/deployment/MULTILINGUAL-SEO.md`).
4. **Ayrı operasyonel işler (yeni faz değil):** Gerçek WordPress staging embed + CWV ölçümü; tanımlı staging hedefiyle staging yük testi (canlıya yük testi yasak); cron kurulumu; canlı kill-switch/rollback tatbikatı; Hostinger limit/RSS doğrulaması; 8 dil için ana dil konuşuru çeviri incelemesi.

## Bilinen limitasyonlar / riskler

- Staging WordPress/CWV ve ayrı staging yük testi yok; canlıya yük testi yapılmadı.
- Landing sayfalarının Google'da indekslenmesi deploy sonrası Search Console adımlarına bağlı; `/zh`/`/pt` URL'leri canonical, `/zh-cn`/`/pt-br` 404.
- Takip kalıpları 10 dilde sınırlı kapsamda; kapsanmayan ifadeler yeni konu veya açıklama isteği olarak işlenir.
- Orijinal açık/koyu logo iki tema için ayrı yüklenir (~102 KB toplam görsel); tasarım/oran/renk değiştirilmedi; favicon/assistant simgesi orijinal ekten türetildi.
- Server bellek ölçümünde RSS 569–628 MB aralığı görüldü (aynı model/snapshot; GC/ortam varyasyonu); Hostinger deploy sonrası RSS/CPU izlenmeli.
- Phase 7'den devam eden sınırlamalar: lexical-only fallback 81/100, ilgisiz boş 6/10; tek Node süreci + tek ONNX oturumu; bellek-içi rate limit restart'ta sıfırlanır; Hostinger idle kapanması (~1–2 sn init).
- Risk register: `docs/deployment/RISK-REGISTER.md` (Phase 8 riskleri eklendi).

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
- `docs/phases/artifacts/phase8-e2e-report.json`, `phase8-ui-browser-audit.json`, `phase8-resource-benchmark.json`, `phase8-preview-*.png`
- Git dışı: `model-cache/`, `local-data/` (snapshot `phase4-full-v1` + `phase3-full-v1` + `phase2-full-v1` + `phase1-sample-v1`, records, inventory)

**STOP — Gate 8 onayı ve ayrı commit/push/deploy onayı bekleniyor. Phase 9 oluşturulmayacak.**
