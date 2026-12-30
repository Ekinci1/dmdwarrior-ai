# Maintenance & Monitoring Guide — DMDWarrior AI (Phase 7/8)

> Bu belge bakım, izleme ve acil müdahale planını tanımlar. Ücretli servis/APM/analitik kullanılmaz (0 USD hedefi). Ham kullanıcı sorguları hiçbir yerde loglanmaz/saklanmaz. **Phase 8 canlıda (son commit `f733a0f`, 30 Aralık 2026):** `phase8-live-smoke.json` 67/67 PASS, canlı header 10/10 PASS, canlı yanıt medyanı 82,7 ms; kalan izleme adımları Search Console (`MULTILINGUAL-SEO.md`), Hostinger hPanel CPU/RAM manuel kontrolü ve 24–72 saat RSS/CPU/5xx takibidir.

## 1. Günlük / haftalık bakım özeti

| Sıklık | İş | Komut / yöntem |
|---|---|---|
| Her deploy sonrası | Sağlık + örnek aramalar + CORS/CSP + UI smoke + SEO/sitemap | `docs/deployment/DEPLOYMENT.md` §6; Phase 8 deploy sonrası `npm run verify:live:phase8` (read-only, yük testi değil) → `phase8-live-smoke.json`; Phase 7 rollback kontrolünde `phase7-live-smoke.mjs` |
| Phase 8 deploy sonrası 24–72 saat | Search Console indeks/kapsam/hreflang/canonical + sitemap | `docs/deployment/MULTILINGUAL-SEO.md` §5 checklist (property, sitemap submit, 10 URL inspection, coverage/hreflang) |
| Haftalık (yerel) | Bağımlılık ve secret denetimi | `npm audit --json`, `npm run security:audit` |
| Aylık / içerik değişiminde | Sitemap envanteri + incremental job (dry-run → onaylı çalıştırma) | `npm run inventory` (onay/gerekli ağ erişimi ile), `node scripts/index/run-job.mjs --mode incremental --dry-run --cached-sitemaps`, sonra onaylı `--mode incremental` |
| İçerik değişiminde | CT/sözlük/tool metadata zenginleştirme | `npm run enrich:apps -- --dry-run`, sonra `npm run enrich:apps` |
| Snapshot yenileme | Yeni sürüm üret, doğrula, runtime paketi yükle | `npm run index:build -- --version <ver> --reuse-from phase4-full-v1`, `npm run index:verify`, `npm run deploy:package` |
| Model güncellemesi (nadiren) | Yerel model doğrulama, yeni manifest/pin | `npm run verify:model`; model-cache SHA-256 manifest |
| Çeyreklik | Risk register + rollback tatbikatı (staging/onaylı pencere) | `docs/deployment/RISK-REGISTER.md`, `docs/deployment/ROLLBACK.md` |

## 2. İndeks yenileme prosedürü

1. **Planlama:** `node scripts/index/run-job.mjs --mode incremental --dry-run --cached-sitemaps` (ağsız plan) veya onaylı fresh sitemap dry-run. Çıktıda `planned.add/refresh/skip/verify_removed` kontrol edilir.
2. **Çalıştırma (onaylı):** `node scripts/index/run-job.mjs --mode incremental --concurrency 3 --rate-ms 250` — lock dosyası çakışmayı engeller; checkpoint/resume; 4xx/5xx'te güvenli removal.
3. **Zenginleştirme:** `npm run enrich:apps` (önbellekteki HTML'den app metadata; ağ çağrısı yok).
4. **Build:** `npm run index:build -- --version <yeni-ver> --reuse-from phase4-full-v1` (vektörler büyük ölçüde yeniden kullanılır; sadece değişen chunk'lar embed edilir).
5. **Doğrulama:** `npm run index:verify` (23/23), `npm run test:retrieval`, `npm run test:retrieval:regressions`, `npm run test:retrieval:holdout`.
6. **Yayınlama:** `npm run deploy:package`; yüklenen snapshot dosyalarının SHA-256'sı sunucuda doğrulanır; `phase3/phase4` gibi önceki snapshot silinmez; `ACTIVE.json` atomik değiştirilir; Hostinger restart; `/health` ve smoke.
7. **Cron notu:** Otomatik cron kurulumu **ayrı ürün sahibi onayı** gerektirir. Öneri: düşük trafikli saatte günlük/haftalık incremental job; tek instance, lock dosyası, `--concurrency 3 --rate-ms 250`, çıktı sadece özet log (sorgu içermez). Hostinger cron komutu örneği:
   `cd $HOME/domains/ai.dmdwarrior.com/hbuilds/current && /opt/alt/alt-nodejs24/root/bin/node scripts/index/run-job.mjs --mode incremental --concurrency 3 --rate-ms 250 >> $HOME/domains/ai.dmdwarrior.com/cron.log 2>&1`
   (Cron çalışırken canlı arama etkilenmemeli; tam build sunucuda yapılmaz, yerelde yapılır.)
8. **Cron başarı/başarısızlık kontrolü:** job çıktısı `counters.failed`, `failures_total`, `completed/interrupted`, lock hatası; başarısızlıkta önceki snapshot ve kayıtlar korunur; loglarda sorgu/gizli veri yoktur.

## 3. 24–72 saatlik lansman izleme planı (ücretsiz, ham sorgu yok)

**Toplanacak metrikler (Hostinger hPanel/LiteSpeed erişim logları + uygulama sağlığı):**

| Metrik | Kaynak | Hedef / Alarm |
|---|---|---|
| `/health` erişilebilirliği | Harici basit HTTP kontrolü (ücretsiz seçenek veya manuel) | 5xx/503 yok; `/health` 200 `status:"ok"` |
| İstek sayısı ve hata oranı | Hostinger erişim logu (URL/status; body yok) | HTTP 5xx < %1; 429 oranı anormal artışta incele |
| /api/search p50/p95 | Erişim logu süreleri / kontrollü sentetik testler | p95 ≤ 200 ms (Hostinger dahil), yavaşlama trendi yok |
| Süreç RSS / CPU | hPanel kaynak grafikleri / SSH `ps` | RSS ≤ 700 MB, peak ≤ 750 MB (Phase 8 yerel ölçümü 569–628 MB RSS / 586–686 MB maxRSS); CPU sürekli doygun değil |
| Soğuk başlangıç / idle restart | console.log (`listening... initializing` → `runtime ready`) | ~1–2 sn; Hostinger idle kapanmalarında ilk istek 503 init sonrası 200 |
| No-result oranı (yalnız toplam sayı) | Uygulama sayacı yok; sentetik sorgu örneklemi ve/veya toplam | Ani artışta içerik/indeks kontrolü; sorgu içeriği kaydedilmez |
| Cron/job durumu (kurulduysa) | job özet JSON/log | exit 0, `failed=0`, lock çakışması yok |
| Güvenlik başlıkları / CORS | Günlük curl/otomatik basit script | CSP/CORS/cache başlıkları korunuyor; Phase 8'de yalnız 10 landing `index, follow`, API/preview/embed/static/404 noindex; `/en`→301, `/robots.txt` yalnız `Allow: /` + `Sitemap:` (public noindex URL'leri `Disallow` ile engellenmez, böylece `X-Robots-Tag: noindex` crawler tarafından okunabilir) |
| Phase 8 indeksleme (deploy sonrası) | Google Search Console | 10 landing URL keşfedilmiş/indekslenmiş; `/zh-cn`, `/pt-br` gibi yollar 404; hreflang hatası yok; sitemap başarılı |

**Plan:**
- **0–2 saat:** Deploy sonrası smoke (health, UI 3 dil, API örnekleri, CORS preflight, preview widget, log kontrolü); hata varsa geri dönüş kriteri: 5xx > %1, `/health` 503, kritik güvenlik/CSP/CORS regresyonu, arama tamamen bozuk.
- **2–24 saat:** Saatlik manuel/otomatik sağlık kontrolü; hPanel trafik/RAM/CPU gözlemi; kullanıcı geri bildirimi (Ali Taghizadeh/ENDEAVOR/kabızlık örnekleri dahil) doğrulanır.
- **24–72 saat:** Günde 2–3 kontrol; p95/RSS trendi; 429/503 oranı; sorun yoksa normal haftalık bakıma geçiş ve Gate 7 final raporu güncellemesi.
- **Sentetik sorgular (sabit, kullanıcı verisi değil):** `NCT04906460`, `ENDEAVOR`, `ali taghizadeh`, `oğlum kabız oldu`, `NCT99999999` (boş), `weather tomorrow` (no_results), `Bana hangi ilacı önerirsin?` (notice). Sorgu metinleri loglanmaz; yalnız sonuç durumu/gecikme ölçülür.

**Alarm / müdahale:**
- 5xx > %1 veya `/health` 503 → önce Hostinger console/hPanel kontrol; gerekirse `KILL_SWITCH=true` + restart (bkz. ROLLBACK.md).
- RAM/CPU limit aşımı → `MODEL_ENABLED=false` (lexical fallback) veya kill switch; Hostinger limitleri doğrulanır.
- Arama kalitesi regresyonu → son commit/snapshot geri alınır (`git revert` / `ACTIVE.json` rollback).
- Güvenlik olayı → kill switch, CORS/allowlist kontrolü, log incelemesi (ham sorgu yok), gerekirse GitHub repo erişimi/secret rotasyonu (secret paylaşılmaz).

## 4. Gizlilik ve log politikası

- Uygulama sorgu metnini/body'yi loglamaz; `console.log` yalnız dinleme/runtime hazır mesajları ve generic hata sınıfı içerir.
- API/HTML `Cache-Control: no-store`; Phase 8 landing sayfaları `Cache-Control: public, max-age=300`; çerez/analitik/üçüncü taraf font/CDN yok. Sohbet/sorgu/kişisel veri hiçbir tarayıcı deposunda veya sunucuda tutulmaz; yalnızca bağımsız sayfada onaylı `localStorage` anahtarı `ddw-theme` (`light|dark|system`) bulunabilir. Widget depolama kullanmaz.
- Erişim logları (Hostinger) URL/status/IP içerebilir; sorgu POST body'si loglanmaz. Log saklama süresi hosting politikasına tabidir.
- `local-data/`, `model-cache/`, `.env`, `runtime-package/` git dışıdır; secret'lar sohbete/dokümana yazılmaz.

## 5. Bağımlılık ve model bakımı

- `npm audit` / `npm run security:audit` düzenli çalıştırılır; doğrudan bağımlılıklar exact pinlidir (`@huggingface/transformers 4.4.0`, `express 5.3.0`, ESLint araçları).
- Model `Xenova/multilingual-e5-small` q8, `model-cache/model-manifest.json` SHA-256 doğrulamasıyla yerel; runtime `allowRemoteModels=false`.
- Yeni model/snapshot sürümü yayınlanmadan önce `verify:model`, `index:verify`, retrieval + regresyon + holdout değerlendirmeleri çalıştırılır; önceki sürüm rollback için korunur.

## 6. Bilinen bakım sınırlamaları

- Rate limit bellek-içidir; süreç restart'ında sıfırlanır (tek instance).
- Hostinger Node süreci 5 dk istek gelmezse kapanabilir; ilk istek ~1–2 sn init döndürür (`503 initializing` → 200).
- Staging yük testi için ayrı staging ortamı henüz yok; canlıya yük testi yapılmaz. Gerçek WordPress staging entegrasyonu ve Core Web Vitals ölçümü yayın öncesi tamamlanmalıdır.
- Hostinger statik varlık davranışı Phase 6'da `web/` + Express sunumuyla düzeltildi; yine de deploy sonrası başlık doğrulaması yapılır.
