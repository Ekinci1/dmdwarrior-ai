# Maintenance & Monitoring Guide — DMDWarrior AI (Phase 7/8/9)

> Bu belge bakım, izleme ve acil müdahale planını tanımlar. Ücretli servis/APM/analitik kullanılmaz (0 USD hedefi). Ham kullanıcı sorguları hiçbir yerde loglanmaz/saklanmaz. **Canlı (30 Aralık 2026):** Phase 9 kodu `f6e36c9`; ürün sahibi `/health` doğrulaması 200 / `modelReady:true` / hybrid / snapshot `live-20261230T183009Z`. **Availability fix durumu:** `service_unavailable` cold-start sorunu için tek app + readiness + UI hazırlanıyor düzeltmesi `d7fb578` ile canlıda ve doğrulandı (`npm test` 231/231, `verify:ui` 125/125; rapor §20). Dry-run cache fix `ba1a958` canlıda; `sync-live --dry-run` 27.737 dosya hash karşılaştırmasında 0 fark. Gateway/cron izleme için `docs/deployment/AUTOMATED-INDEXING.md` ve `PHASE-9-LIVE-ROLLOUT.md`.

## 1. Günlük / haftalık bakım özeti

| Sıklık | İş | Komut / yöntem |
|---|---|---|
| Her deploy sonrası | Sağlık + örnek aramalar + CORS/CSP + UI smoke + SEO/sitemap | `docs/deployment/DEPLOYMENT.md` §6; Phase 8 deploy sonrası `npm run verify:live:phase8` (read-only, yük testi değil) → `phase8-live-smoke.json`; Phase 7 rollback kontrolünde `phase7-live-smoke.mjs` |
| Phase 8 deploy sonrası 24–72 saat | Search Console indeks/kapsam/hreflang/canonical + sitemap | `docs/deployment/MULTILINGUAL-SEO.md` §5 checklist (property, sitemap submit, 10 URL inspection, coverage/hreflang) |
| Haftalık (yerel) | Bağımlılık ve secret denetimi | `npm audit --json`, `npm run security:audit` |
| Aylık / içerik değişiminde | Artımlı senkronizasyon / cron durumu | `npm run sync:status -- --data-dir "$DATA_DIR"`; manuel önizleme `node scripts/index/sync-live.mjs --dry-run`; ayrıntı `AUTOMATED-INDEXING.md` |
| Cron (Phase 9, ayrı onay) | 4 saatte bir artımlı senkronizasyon | `scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4`; job raporları `DATA_DIR/jobs/` |
| İçerik değişiminde | CT/sözlük/tool metadata zenginleştirme | `npm run enrich:apps -- --dry-run`, sonra `npm run enrich:apps` |
| Snapshot yenileme | Yeni sürüm üret, doğrula, runtime paketi yükle | `npm run index:build -- --version <ver> --reuse-from phase4-full-v1`, `npm run index:verify`, `npm run deploy:package` (veya onaylı cron otomatik yapar) |
| Seed (Phase 9, ayrı onay) | Kalıcı DATA_DIR record store seed | `npm run sync:package` → `node scripts/index/import-seed.mjs --seed runtime-seed --data-dir "$DATA_DIR" --dry-run` → onaylı import |
| Model güncellemesi (nadiren) | Yerel model doğrulama, yeni manifest/pin | `npm run verify:model`; model-cache SHA-256 manifest |
| Çeyreklik | Risk register + rollback tatbikatı (staging/onaylı pencere) | `docs/deployment/RISK-REGISTER.md`, `docs/deployment/ROLLBACK.md` |

## 2. İndeks yenileme prosedürü

1. **Planlama:** `node scripts/index/run-job.mjs --mode incremental --dry-run --cached-sitemaps` (ağsız plan) veya onaylı fresh sitemap dry-run. Çıktıda `planned.add/refresh/skip/verify_removed` kontrol edilir.
2. **Çalıştırma (onaylı):** `node scripts/index/run-job.mjs --mode incremental --concurrency 3 --rate-ms 250` — lock dosyası çakışmayı engeller; checkpoint/resume; 4xx/5xx'te güvenli removal.
3. **Zenginleştirme:** `npm run enrich:apps` (önbellekteki HTML'den app metadata; ağ çağrısı yok).
4. **Build:** `npm run index:build -- --version <yeni-ver> --reuse-from phase4-full-v1` (vektörler büyük ölçüde yeniden kullanılır; sadece değişen chunk'lar embed edilir).
5. **Doğrulama:** `npm run index:verify` (23/23), `npm run test:retrieval`, `npm run test:retrieval:regressions`, `npm run test:retrieval:holdout`.
6. **Yayınlama:** `npm run deploy:package`; yüklenen snapshot dosyalarının SHA-256'sı sunucuda doğrulanır; `phase3/phase4` gibi önceki snapshot silinmez; `ACTIVE.json` atomik değiştirilir; Hostinger restart; `/health` ve smoke.
7. **Otomatik senkronizasyon (Phase 9, ayrı onay):** `npm run sync:live` sitemap → fetch/record → pending → staged snapshot build → validation → atomik `ACTIVE.json` + `LAST_GOOD.json` → retention/log rotasyonu → job raporu akışını yürütür. Hot reload sayesinde restart/deploy gerekmez. Cron kurulumu **ayrı ürün sahibi onayı** gerektirir; 4 saatlik başlangıç önerisi ve komut şablonu `AUTOMATED-INDEXING.md` §5'tedir. Seed yükleme ve gerçek içerik doğrulaması ayrı onaylarla yapılır.
8. **Cron başarı/başarısızlık kontrolü:** `npm run sync:status`; `DATA_DIR/jobs/last-success.json`, `last-failure.json`, `latest.json`; `counters.failed`, `reconciliation` due/age, `pending`, `snapshot.activated`, lock hatası. Başarısızlıkta `ACTIVE.json` ve önceki snapshot korunur; pending kayıtlar sonraki çalışmada yeniden denenir; loglarda sorgu/gizli veri yoktur.

## 3. 24–72 saatlik lansman izleme planı (ücretsiz, ham sorgu yok)

**Toplanacak metrikler (Hostinger hPanel/LiteSpeed erişim logları + uygulama sağlığı):**

| Metrik | Kaynak | Hedef / Alarm |
|---|---|---|
| `/health` erişilebilirliği | Harici basit HTTP kontrolü (ücretsiz seçenek veya manuel) | 5xx/503 yok; `/health` 200 `status:"ok"` |
| İstek sayısı ve hata oranı | Hostinger erişim logu (URL/status; body yok) | HTTP 5xx < %1; 429 oranı anormal artışta incele |
| /api/search p50/p95 | Erişim logu süreleri / kontrollü sentetik testler | p95 ≤ 200 ms (Hostinger dahil), yavaşlama trendi yok |
| Süreç RSS / CPU | hPanel kaynak grafikleri / SSH `ps` | RSS ≤ 700 MB, peak ≤ 750 MB (Phase 8 yerel ölçümü 569–628 MB RSS / 586–686 MB maxRSS); CPU sürekli doygun değil |
| Soğuk başlangıç / idle restart | console.log (`listening... initializing` → `runtime ready`); `/health` `phase` alanı | ~2,3 sn yerel (`phase: loading_model/loading_index` sırasında SSR/statik 200, `/api/search` 503 `service_initializing` + `Retry-After: 5`; hazır olunca `/health` 200; availability fix deploy sonrası) |
| No-result oranı (yalnız toplam sayı) | Uygulama sayacı yok; sentetik sorgu örneklemi ve/veya toplam | Ani artışta içerik/indeks kontrolü; sorgu içeriği kaydedilmez |
| Cron/job durumu (Phase 9) | `npm run sync:status`, `DATA_DIR/jobs/*.json`, cron.log | Son başarılı çalışma `status:"success"`, `snapshot.activated` veya pending=0; son başarısızlık `error_class`; lock çakışması yok; cron.log boyutu eşiğin altında |
| İndeks güncelliği (Phase 9) | `sync:status`: aktif snapshot created_at, pending, reconcile due/age, `has_excerpts` | Pending 0; reconciliation gecikmesi hedef pencere içinde; yeni içerik 1–2 cron döngüsünde canlıda |
| Kaynak tüketimi (Phase 9) | Job raporu `resources` (sync process RSS/CPU) + hPanel | Sync RSS artışı kabul edilebilir; sunucu RSS ≤ 700 MB hedefi; yetersizse ücretli yükseltme değil ücretsiz azaltma/rapor |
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
- `local-data/`, `model-cache/`, `.env`, `runtime-package/`, `runtime-seed/` git dışıdır; secret'lar sohbete/dokümana yazılmaz. Phase 9 job raporları yalnız operasyonel sayaç/kaynak bilgisi içerir; ham sorgu/kişisel veri içermez.

## 5. Bağımlılık ve model bakımı

- `npm audit` / `npm run security:audit` düzenli çalıştırılır; doğrudan bağımlılıklar exact pinlidir (`@huggingface/transformers 4.4.0`, `express 5.3.0`, ESLint araçları).
- Model `Xenova/multilingual-e5-small` q8, `model-cache/model-manifest.json` SHA-256 doğrulamasıyla yerel; runtime `allowRemoteModels=false`.
- Yeni model/snapshot sürümü yayınlanmadan önce `verify:model`, `index:verify`, retrieval + regresyon + holdout değerlendirmeleri çalıştırılır; önceki sürüm rollback için korunur.

## 6. Bilinen bakım sınırlamaları

- Rate limit bellek-içidir; süreç restart'ında sıfırlanır (tek instance).
- Hostinger Node süreci 5 dk istek gelmezse kapanabilir; ilk istek ~1–2 sn init döndürür (`503 initializing` → 200).
- Staging yük testi için ayrı staging ortamı henüz yok; canlıya yük testi yapılmaz. Gerçek WordPress staging entegrasyonu ve Core Web Vitals ölçümü yayın öncesi tamamlanmalıdır.
- Hostinger statik varlık davranışı Phase 6'da `web/` + Express sunumuyla düzeltildi; yine de deploy sonrası başlık doğrulaması yapılır.
- Phase 9: otomatik indeksleme kodu yerel olarak hazır/test edildi; canlı seed, Hostinger cron kurulumu, deploy ve gerçek içerik doğrulaması ayrı onay bekliyor. `phase4-full-v1` snapshot'ta `excerpts` sidecar'ı yoktur; ilk `--force-rebuild`/içerik değişimi yeni snapshot'ı sidecar'lı üretir. Hot reload geçici bellek tepe noktası yaratabilir; hPanel RAM limiti izlenmelidir.
