# Hostinger Node.js Deployment — DMDWarrior AI

> **Önemli:** `npm run index:sample` bir Phase 1 **geliştirme/demo** aracıdır; dağıtım build komutu **değildir**.
> `local-data/sample-corpus.jsonl`, `model-cache/` ve index snapshot'ları bilinçli olarak `.gitignore` içindedir
> (spec §7: repo'ya büyük model dosyaları / gerçek runtime index / local data commit edilmez).
> Üretim API'si 100 dokümanlık örnek korpusu değil, yerel aktif snapshot'ı kullanır.
> **30 Aralık 2026 durumu:** canlı ortam Phase 9 kodu (son commit `f6e36c9`; önceki Phase 8 `f733a0f` / `b0b73db`; Hostinger otomatik deploy ~17:03 UTC) + `phase4-full-v1` (9.030 doc / 40.736 chunk) sunuyor; `phase3-full-v1` rollback için korunuyor. Canlı smoke `verify:live:phase8` 67/67 + `verify:live:phase9` 29/29 PASS. Phase 8 kod rollback hedefi `f733a0f`; Phase 7 `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60`.
> Runtime paketi her zaman `npm run deploy:package` ile o anki aktif snapshot'tan üretilir (aşağıdaki örneklerdeki snapshot adı aktif snapshot ile değişir).
> **Phase 9 kodu canlıda; seed/cron hazırlığı tamam (30 Aralık 2026):** Hostinger kaynakları doğrulandı (RAM 6.144 MB, disk 211 GB boş, cron max 30 dk, Node 24). Yerel `runtime-seed/` + `local-data/runtime-seed.zip` hazır; adımlar `docs/deployment/PHASE-9-LIVE-ROLLOUT.md`. **Canlı seed yükleme ve Cron Job kurulumu yapılmadı; son onay bekliyor.** Seed `npm run sync:package` + non-destructive `import-seed` ile ayrı onayla yüklenir; 4 saatlik cron (`17 */4 * * *`) `scripts/index/sync-live.mjs` çalıştırır ve yeni snapshot'ı restart'sız aktive eder. Canlı kod commit `f6e36c9`; snapshot `phase4-full-v1`; `verify:live:phase9` 29/29 PASS.

## 1. Neden `npm run index:sample` başarısız oldu?

| Katman | Sorun |
|---|---|
| Build komutu yanlış | Hostinger/panel build komutu `npm run index:sample` çalıştırıyor. Bu komut `local-data/sample-corpus.jsonl` ister (git'te yok) → `ENOENT`. |
| Model eksik | `sample-corpus.jsonl` commit edilse bile `build-sample-index.mjs` `model-cache/Xenova/multilingual-e5-small/onnx/model_quantized.onnx` (~118 MB, git dışı) ister → ikinci hata. |
| Runtime verisi eksik | API (`npm run start`) `DATA_DIR/index/ACTIVE.json` + snapshot dosyaları ve `MODEL_DIR` model dosyaları olmadan başlayamaz. Bunlar da git'te yoktur. |
| Repo sürümü | Uzak repo `b4bee8b` (Phase 2) seviyesinde; Phase 3 API'si (`start` script'i, `src/server/*`) henüz push edilmedi. |

**Çözüm, `sample-corpus.jsonl` commit etmek değildir** (yanlış korpus + model yok + spec ihlali). Doğru çözüm:
1. Phase 3 + deploy düzeltmelerini push etmek,
2. Hostinger build komutunu `npm run build` (veya `npm ci`), start komutunu `npm run start` yapmak,
3. Runtime paketini (model + aktif snapshot) sunucuya ayrı yüklemek.

## 2. Runtime paketini oluştur (yerel makinede)

```bash
npm run deploy:package
# -> runtime-package/  (~276 MB)
#    runtime-package/model-cache/                 (E5 ONNX q8 + tokenizer, ~134 MB)
#    runtime-package/local-data/index/ACTIVE.json
#    runtime-package/local-data/index/snapshots/<aktif-snapshot>/...
#    (yerel ve canlı aktif snapshot: phase4-full-v1)
#    runtime-package/RUNTIME-README.txt
```

- Paket, aktif snapshot'ı `index:verify` benzeri checksum doğrulamasından geçirir ve model dosyalarını `model-manifest.json` SHA-256'larıyla doğrular.
- `runtime-package/` `.gitignore` içindedir; **commit edilmez**.

## 3. Runtime paketini sunucuya yükle

Öneri: git ile klonlanan uygulama klasörünün **dışında**, kalıcı bir klasöre yükleyin (böylece sonraki deploy'lar silmez):

```
/home/<kullanici>/dmdwarrior-ai-runtime/
  model-cache/...
  local-data/index/ACTIVE.json
  local-data/index/snapshots/<aktif-snapshot>/...   # phase3-full-v1 (canlı) / phase4-full-v1 (yerel)
```

- Yükleme yöntemi: Hostinger File Manager (zip yükleyip çıkarma), SFTP/SSH (`scp`/`rsync`) veya barındırmanın izin verdiği dosya yöneticisi.
- Yer kısıtı: runtime ~276 MB + `node_modules` birkaç yüz MB; kalıcı disk limitini hPanel'den doğrulayın.
- Alternatif: Paketi uygulama klasörü içine (`<app>/runtime-package/`) yüklerseniz env'lerde `DATA_DIR=./runtime-package/local-data`, `MODEL_DIR=./runtime-package/model-cache` kullanılabilir; ancak yeniden deploy'da silinme riskine karşı klasör dışına koymak daha güvenlidir.

## 4. Hostinger Node.js uygulama ayarları

| Ayar | Değer |
|---|---|
| Node.js sürümü | **24** |
| Root / application directory | Repo kökü (package.json'un olduğu yer) |
| **Build command** | **`npm run build`** (veya `npm ci`) — **`npm run index:sample` DEĞİL** |
| **Start command** | **`npm run start`** (`node src/server/index.js`) |
| Entry point (istenirse) | `src/server/index.js` |
| Health check path | `/health` |

`npm run build` yalnızca ön koşulları doğrular (Node ≥24, kaynak dosyalar, bağımlılıklar); **hiçbir indeks/model oluşturmaz**, `local-data/` veya `model-cache/` gerektirmez.

### Ortam değişkenleri (Environment variables)

```
HOST=0.0.0.0
PORT=<hosting/proxy tarafından verilen port; sabit gerekiyorsa 3000>
DATA_DIR=/home/<kullanici>/dmdwarrior-ai-runtime/local-data
MODEL_DIR=/home/<kullanici>/dmdwarrior-ai-runtime/model-cache
MODEL_ENABLED=true
SEARCH_MODE=hybrid
RATE_LIMIT_MAX=60
RATE_LIMIT_WINDOW_MS=60000
MAX_BODY_BYTES=8192
TRUST_PROXY=false
```

- `MODEL_ENABLED=false` yaparsanız model yüklemeden **lexical-only fallback** ile açılır (`/health` → `mode:"lexical", modelReady:false`) — ilk kurulum testi için faydalıdır; normal mod `true`.
- `HOST=0.0.0.0` yalnızca uygulama bir reverse proxy/LiteSpeed arkasından erişilecekse gereklidir.
- `TRUST_PROXY` yalnızca proxy güven sınırı doğrulandıktan sonra `true` yapılmalıdır (rate limit IP'si için).
- Gizli bilgi paylaşmayın; bu değişkenlerin hiçbiri secret değildir.

## 5. Doğrulama

1. Deploy sonrası tarayıcı/curl: `GET https://ai.dmdwarrior.com/health` → `200`.
   - Canlıdaki mevcut Phase 4 deploy'u: `{"status":"ok","service":"dmdwarrior-ai","index_version":"phase4-full-v1","documents":9030,"chunks":40736,"mode":"hybrid","modelReady":true}`
   - Rollback için `phase3-full-v1` sunucuda korunuyor (`{"status":"ok",..."index_version":"phase3-full-v1","documents":9150,"chunks":41336,...}`).
2. `POST https://ai.dmdwarrior.com/api/search` örnek gövde: `{"query":"Ekzon 44 için hangi araştırmalar var?","locale":"tr","limit":5}` → 5 gerçek DMDWarrior bağlantısı.
3. Hata durumları: boş sorgu → 400 `empty_query`; `locale:"xx"` → 400 `unsupported_locale`.
4. Başlamıyorsa: start logunda `Active index snapshot is missing` mesajı varsa `DATA_DIR`/`MODEL_DIR` yollarını kontrol edin; `model unavailable` varsa `MODEL_DIR` içindeki `Xenova/multilingual-e5-small` yapısını kontrol edin (uygulama yine de lexical fallback ile açılmalıdır).

## 6. Kaynak ihtiyacı

- Yerel ölçüm: API + model + tam snapshot ~**510 MB kararlı RSS**, ~**584 MB peak** (Node 24, i7-11800H). Phase 8 aynı benchmark script ölçümünde 569 MB RSS / 586 MB maxRSS, toplu e2e sonrası 628 MB RSS / 686 MB maxRSS görüldü (GC/ortam varyasyonu; yeni model/bağımlılık yok). Hostinger plan limitleri hPanel'den doğrulanmalıdır; RAM limiti yetersizse ücretsiz alternatifler (ör. `MODEL_ENABLED=false`, yalnız lexical fallback — kalite düşer) değerlendirilir; ücretli yükseltme kullanıcı onayı olmadan yapılmaz.
- Disk: runtime paketi ~276 MB + `node_modules` (~birkaç yüz MB).
- Üretimde tam indeks yeniden üretimi bu makinede yapılmaz; yeni snapshot yerelde üretilip yüklenir. Cron yalnızca onaylı Phase 6/7 planıyla kurulur.

## 6.1 Hostinger Build Command hâlâ `npm run index:sample` diyorsa

Bazı Hostinger panelleri build komutunu otomatik/daha önce kaydedilmiş olarak `npm run index:sample` çalıştırabilir. Bunu düzeltmek için panelde Build Command alanını `npm run build` yapın. Ek güvence olarak repodaki `index:sample` betiği artık bir yönlendiricidir: `local-data/sample-corpus.jsonl` yoksa (temiz klon/deploy) hata vermek yerine güvenli ön kontrolü (`build-check`) çalıştırır; yerelde korpus varsa Phase 1 örnek indeksini eskisi gibi üretir (açık geliştirme komutu: `npm run index:sample:dev`).

## 6.2 "App did not call listen() within 3 seconds" hatası

Hostinger, entry file'ın 3 saniye içinde `listen()` çağırmasını zorunlu tutar; `if (require.main === module)` benzeri koşullu başlatma desteklenmez. Bu projede `src/server/index.js` doğrudan `startServer()` çağırır ve `startServer()` HTTP portunu **hemen** dinlemeye başlar. **Availability fix (`d7fb578`, canlıda doğrulandı):** artık bootstrap middleware yok; tek Express app ilk istekten itibaren SSR/statik/SEO rotalarını sunar (10 dil landing, logo/H1/nav/dil+tema seçici, `/ui/*`, `/embed/*`, `/robots.txt`, `/sitemap.xml` cold start'ta da 200 HTML/asset). Snapshot/model/engine yüklenirken `/health` 503 `{"status":"initializing","phase":"loading_model|loading_index",...}` + `Retry-After: 5`; `/api/search` 503 `{"status":"error","error":"service_initializing"}` + `Retry-After: 5`; gerçek startup failure'da `/health` 503 `status:"unavailable", phase:"failed"` ve `/api/search` 503 `service_unavailable` + `Retry-After: 30`; hazır olunca `/health` 200. Entry file olarak `src/server/index.js` seçili olmalı ve deploy edilen commit `3dc8862` veya sonrası olmalıdır.

## 6.3 Phase 5/8 UI, WordPress embed ve çok dilli SEO yolları

Canlıda Phase 7 kodu vardır; Phase 8 kodu (Gate 8 onayı sonrası deploy edilirse) aynı yolları genişletir:

| Yol | İçerik |
|---|---|
| `GET /`, `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar` | Phase 8: 10 dilli SSR landing (index, follow; localized metadata/canonical/hreflang/JSON-LD). Phase 7'de yalnız `/` noindex statik shell idi. |
| `GET /en` | Phase 8: 301 → `/` |
| `GET /ui/*` | Paylaşılan CSS/JS (`ui-core.js`, `ui-app.js`, `conversation-core.js`, `page.js`), `locales/*.json`, `brand/*` (logo/favicon; noindex, cache `max-age=3600/600`) |
| `GET /embed/loader.js` | WordPress Custom HTML bloğunun küçük lazy loader'ı (~7,4 KB raw) |
| `GET /embed/launcher.css` | Harici, CSP-safe launcher stilleri (~2,2 KB raw) |
| `GET /embed/widget.js` | Loader tarafından tıklama sonrası yüklenen widget modülü |
| `GET /preview/wordpress` | Mock WordPress staging preview (`?locale=tr`, `?locale=ar`) — noindex, canonical/hreflang korunur |
| `GET /robots.txt` | Phase 8: yalnız `Allow: /` + `Sitemap: https://ai.dmdwarrior.com/sitemap.xml`; public noindex URL'leri için `Disallow` yok (crawler `X-Robots-Tag: noindex` başlığını okuyabilir; Google Search Central uyumu) |
| `GET /sitemap.xml` | Phase 8: tam 10 canonical landing URL'si + tutarlı hreflang; `lastmod` yok |

Phase 8'de landing dışı yollar (`/api/*`, `/health`, `/preview/*`, `/embed/*`, `/ui/*`, `/robots.txt`, `/sitemap.xml`, 404) `X-Robots-Tag: noindex` taşır; landing sayfaları `index, follow` + `public, max-age=300` döner. `npm run build` yeni `src/server/seo.js`, `web/ui/conversation-core.js` ve `web/ui/brand/*` dosyalarını kontrol eder; snapshot/model değişmediği için Phase 8 deploy'unda `deploy:package` gerekmez.

Phase 7'de dinamik yanıtlarda (`/`, `/preview/wordpress`, `/robots.txt`, API) `X-Robots-Tag: noindex, nofollow, noarchive` ve HTML/API'de `no-store` bulunur. Phase 8 deploy sonrası yalnız 10 landing sayfası `X-Robots-Tag: index, follow` + `Cache-Control: public, max-age=300` döner; diğer yollar noindex kalır ve `/robots.txt` public noindex URL'lerini `Disallow` ile engellemez.

**Phase 5 canlıda gözlenen durum (deploy edilmiş kod):** `public/` altındaki statik dosyalar (`/ui/*`, `/embed/*`) Passenger/LiteSpeed tarafından doğrudan sunuldu; platform CSS/JS'e `Cache-Control: public, max-age=604800` uyguladı ve bu statik yanıtlarda uygulamanın `X-Robots-Tag` başlığı görünmedi. SEO `/robots.txt` `Disallow: /` + HTML/API noindex ile korunuyor.

**Phase 6 kodu (canlıda):** statikler `web/` altına taşındı ve Express'ten sunuluyor; tüm `/ui/*` ve `/embed/*` yanıtlarında CSP/security/X-Robots başlıkları ile `Cache-Control` (CSS/JS `max-age=3600`, locale `max-age=600`) uygulanıyor; `ALLOWED_ORIGINS` tam eşleşmeli CORS allowlist'i (preflight + statik/locale/API ACAO) aktif. `/embed/launcher.css` harici dosyası strict CSP altında launcher stillerini sağlar. Ek Phase 6 env'leri: `KILL_SWITCH=false`, `MAX_CONCURRENT_SEARCHES=4`, `MAX_QUEUE_SIZE=16`, `QUEUE_TIMEOUT_MS=10000`, `REQUEST_TIMEOUT_MS=15000`, `HEADERS_TIMEOUT_MS=10000`, `KEEP_ALIVE_TIMEOUT_MS=5000`; `TRUST_PROXY` yalnızca `true`/`false`. Ayrıntı: `docs/deployment/WORDPRESS-EMBED.md`, `docs/deployment/ROLLBACK.md`; canlı doğrulama: `docs/phases/artifacts/phase6-live-smoke.json` (43/43 PASS).

## 7. Sık yapılan hatalar

- ❌ Build command = `npm run index:sample` → `ENOENT local-data/sample-corpus.jsonl`.
- ❌ `local-data/` veya `model-cache/` klasörünü git'e eklemek → repo şişer, spec §7 ihlali; üretim snapshot'ı da bu değildir.
- ❌ Runtime paketini yüklemeden `npm run start` → `Active index snapshot is missing` (API 503/başlamaz).
- ❌ Repo'da Phase 3 (`start` script'i) push edilmeden deploy → `npm run start` bulunamaz.
- ❌ `HOST` varsayılanı `127.0.0.1` bırakıp proxy üzerinden erişmeyi beklemek → `HOST=0.0.0.0` gerekir.
