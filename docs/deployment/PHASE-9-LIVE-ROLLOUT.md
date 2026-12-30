# Phase 9 — Live Rollout Runbook (Seed + Cron + Rollback + Monitoring)

> **Durum:** Hazırlık tamamlandı; **canlı seed yükleme ve Hostinger Cron Job kurulumu henüz yapılmadı.** Bu belge, ürün sahibinin son onayı sonrası uygulanacak adımları ve hPanel ekranına girilecek komutları içerir. HPanel/SSH/API erişimi bu ajan ortamında yoktur; canlı komutlar ürün sahibi tarafından hPanel/terminal üzerinden uygulanır. Parola/token sohbete yazılmaz. Ek maliyet 0 USD; hosting yükseltmesi yapılmaz; diğer DMDWarrior uygulamalarına ve mevcut cron job'lara dokunulmaz; canlıya yük testi yapılmaz.
>
> **Uygulama sırası (onay sonrası):** §2 preflight + backup → §3 seed upload + checksum doğrulama + `import-seed --dry-run` → onaylı `import-seed` → §5.1 `sync-live --dry-run` → §5.2 `sync-live --force-rebuild` (ilk excerpt'li snapshot + hot reload kanıtı) → §4 hPanel Cron Job (`17 */4 * * *`) → ilk zamanlanmış çalışma + §7 izleme. Rollback: §6.

## 1. Doğrulanan Hostinger kaynakları (ürün sahibi hPanel verisi)

| Kaynak | Doğrulanan değer | Phase 9 değerlendirmesi |
|---|---|---|
| Plan | Cloud Professional | Yükseltme gerekmiyor |
| Aktif site | 9 | Diğer siteler etkilenmeyecek |
| RAM limiti | 6.144 MB | Yerel ölçüm: normal API ~610–656 MB RSS, hot reload tepe ~746 MB, sync build tepe ~846 MB (ayrı süreç). Eşzamanlı ~1,5–1,7 GB < 6,1 GB; yeterli |
| Ortalama RAM | 736 MB | Bol boşluk |
| Gözlenen maksimum RAM | 1.613 MB | Build/hot reload ile dahi limitin çok altında kalması beklenir; 24–72 saat izlenecek |
| Ortalama CPU / maksimum | %3 / %13 | 4 saatte bir kısa build (~27 sn CPU yerel) ortalama CPU'yu düşük etkiler |
| Disk | 250 GB toplam / 39 GB kullanılan / **211 GB boş** | Phase 9 kalıcı ~1,2 GB + build stage ~158 MB + seed ~60 MB; yeterli |
| Inode | 3.000.000 limit / 812.529 kullanılan | ~9.030 record + snapshot dosyaları küçük; yeterli |
| I/O limiti | 40.960 KB/s (~40 MB/s) | Build karışık okuma/yazma (~158 MB snapshot + ~200 MB okuma) 26 sn yerel sürede ~15–20 MB/s ortalama; Hostinger I/O kısıtı build'i yavaşlatabilir. `--max-duration-ms 300000` (5 dk) ve cron max 30 dk yeterli payı verir. Hot reload ~158 MB okuma I/O kısıtıyla birkaç saniye sürebilir; async'tir, arama kesintisi yapmaz. |
| Maksimum işlem | 400 | Tek Node cron süreci + kısa Node child işlemleri; yeterli |
| Node.js | 24 | Uyumlu |
| Node binary | `/opt/alt/alt-nodejs24/root/bin/node` | Cron komutunda tam yol kullanılacak |
| Cron max süresi | 30 dakika | `--max-duration-ms 300000` (5 dk) güvenli sınırın çok altında |
| Mevcut cron'lar | `Clinical Trials Sync` (30 dk), `PublishPilot Keepalive` (5 dk) | **Değiştirilmeyecek**; yeni job ayrıca eklenecek |
| Önerilen yeni cron | `17 */4 * * *` | Her 4 saatte bir, saat 17. dakikada; günde 6 çalışma, haftada 42 |

**Not:** Hostinger cron saat dilimi hPanel ekranındaki saat dilimine göre yorumlanır; kurulumda kontrol edin. 4 saatlik aralık `--cron-interval-hours 4` ile aynıdır; 9.030 doküman 300 sayfa/çalışma ile 5,17 günde taranır.

## 2. Ön koşul: kalıcı DATA_DIR / MODEL_DIR, izinler ve deployment güvenliği

Mevcut dokümanlarda kayıtlı runtime klasörü `/home/u574320886/dmdwarrior-ai-runtime`'tır; **hPanel Node.js env ekranında `DATA_DIR` ve `MODEL_DIR` değerleriyle birebir doğrulayın.** Aşağıdaki komutlar hPanel terminal/SSH'de çalıştırılır (parola/secret yazdırmaz):

```bash
# 2.1 App root ve hPanel env değerlerini doğrula (secret göstermez)
echo "HOME=$HOME  USER=$(whoami)"
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds" || exit 1
# Not: config/.env yalnız DATA_DIR/MODEL_DIR gibi non-secret satırları filtreler; dosya yoksa hPanel Node.js env ekranını kullanın.
grep -E '^(DATA_DIR|MODEL_DIR|MODEL_ENABLED|SEARCH_MODE|NODE_VERSION)=' config/.env 2>/dev/null || true
echo "=== hbuilds ==="; ls -la
echo "=== hbuilds/current ==="; ls -la current 2>/dev/null
echo "=== hbuilds/current/nodejs ==="; ls -la current/nodejs 2>/dev/null
readlink -f "$HOME/domains/ai.dmdwarrior.com/hbuilds/current" 2>/dev/null || true
# current/ VE current/nodejs/ içinde uygulama script'ini ara (hPanel iki yoldan birini gösterebilir):
find "$HOME/domains/ai.dmdwarrior.com/hbuilds/current" -maxdepth 6 -path '*/scripts/index/sync-live.mjs' 2>/dev/null
# Bulunan ilk script'ten gerçek APP_DIR'ı türet (scripts/index/sync-live.mjs -> 3 seviye yukarı):
APP_DIR=$(f=$(find "$HOME/domains/ai.dmdwarrior.com/hbuilds/current" -maxdepth 6 -path '*/scripts/index/sync-live.mjs' -print -quit 2>/dev/null); [ -n "$f" ] && dirname "$(dirname "$(dirname "$f")")")
echo "APP_DIR=$APP_DIR"
[ -n "$APP_DIR" ] && ls -l "$APP_DIR/package.json" "$APP_DIR/scripts/index/import-seed.mjs" "$APP_DIR/scripts/index/sync-status.mjs" "$APP_DIR/scripts/index/rollback.mjs" 2>&1
```

**Yol farkı (zorunlu kontrol):** hPanel Node.js ekranı uygulama kökünü `.../hbuilds/current/nodejs/` gösterirken çalışma zamanı günlükleri `current/nodejs/console.log` altında tutulur; depo dosyaları ise `current/` altında olabilir. İki yolu da `ls -la` ile kontrol edin; **gerçek `APP_DIR`, içinde `package.json` (`"name": "dmdwarrior-ai"`), `src/`, `scripts/index/sync-live.mjs` bulunan dizindir.** `sync-live.mjs` `current/scripts/index/sync-live.mjs` ise `APP_DIR=.../hbuilds/current`; `current/nodejs/scripts/index/sync-live.mjs` ise `APP_DIR=.../hbuilds/current/nodejs` olur. `APP_DIR` boş çıkarsa **durdurun**, tahminle yol kullanmayın.

Beklenen: `sync-live.mjs` uygulama kökünde (`<APP_DIR>/scripts/index/sync-live.mjs`) bulunmalı (`import-seed.mjs`, `sync-status.mjs`, `rollback.mjs` da aynı klasörde olmalı); `DATA_DIR`/`MODEL_DIR` hPanel env ekranında (veya env dosyasında) aşağıdaki kalıcı yollarla aynı olmalı:

```bash
DATA_DIR=/home/u574320886/dmdwarrior-ai-runtime/local-data
MODEL_DIR=/home/u574320886/dmdwarrior-ai-runtime/model-cache
```

`$HOME` `/home/u574320886` değilse veya `<APP_DIR>` farklıysa tüm komutlarda bu değerleri kullanın; **tahminle yol kullanmayın.**

```bash
# 2.2 Dizinler, izinler, sahiplik ve kalıcı konum doğrulaması
RUNTIME="$HOME/dmdwarrior-ai-runtime"
ls -ld "$RUNTIME" "$RUNTIME/local-data" "$RUNTIME/model-cache"
readlink -f "$RUNTIME"
test -d "$RUNTIME/local-data/index/snapshots/phase4-full-v1" && echo "OK phase4 snapshot"
test -d "$RUNTIME/model-cache/Xenova/multilingual-e5-small" && echo "OK model cache"
test -r "$RUNTIME/local-data/index/ACTIVE.json" && test -r "$RUNTIME/model-cache/model-manifest.json" && echo "OK readable"
du -sh "$RUNTIME/local-data/index" "$RUNTIME/model-cache" "$RUNTIME/local-data/content" 2>/dev/null || true
df -h "$RUNTIME" | tail -1
df -i "$RUNTIME" | tail -1

# 2.3 Yazılabilirlik testi (geçici dosya silinir; DATA_DIR içine yazılabiliyor mu?)
mkdir -p "$RUNTIME/local-data/content" "$RUNTIME/local-data/inventory" "$RUNTIME/local-data/jobs"
touch "$RUNTIME/local-data/jobs/.write-test" && rm -f "$RUNTIME/local-data/jobs/.write-test" && echo "OK DATA_DIR writable"
test -w "$RUNTIME/local-data/content" && test -w "$RUNTIME/local-data/index" && echo "OK content+index writable"
# 2.4 Kalıcı verinin repo dışında olduğunu doğrula
case "$(readlink -f "$RUNTIME")" in "$(readlink -f "$HOME/domains/ai.dmdwarrior.com")"*) echo "RISK: runtime app klasörü içinde"; exit 1;; *) echo "OK runtime repo dışında";; esac
```

**Deployment güvenliği:** `npm run build`/`npm start` yalnız uygulama kodunu çalıştırır; `DATA_DIR`/`MODEL_DIR` bu klasörün dışında olduğu için deploy silmez/değiştirmez. Her deploy sonrası `ACTIVE.json` hash'i ve `/health` `index_version` değerini kontrol edin:

```bash
RUNTIME="$HOME/dmdwarrior-ai-runtime"
sha256sum "$RUNTIME/local-data/index/ACTIVE.json" > "$HOME/phase9-active-before.sha256"
# deploy sonrası:
sha256sum -c "$HOME/phase9-active-before.sha256"
curl -sS https://ai.dmdwarrior.com/health
```

Deploy öncesi normalde `ACTIVE.json` `snapshots/phase4-full-v1` gösterir; seed import `ACTIVE.json`'a dokunmaz. **Backup (seed/rollback öncesi önerilir):**

```bash
mkdir -p "$HOME/dmdwarrior-ai-runtime/backups"
( cd "$HOME/dmdwarrior-ai-runtime/local-data" || exit 1
  ITEMS=""
  for p in index/ACTIVE.json index/LAST_GOOD.json content inventory jobs; do [ -e "$p" ] && ITEMS="$ITEMS $p"; done
  tar -czf "$HOME/dmdwarrior-ai-runtime/backups/pre-phase9-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" $ITEMS
  echo "backup items:$ITEMS"
)
ls -lh "$HOME/dmdwarrior-ai-runtime/backups"/pre-phase9-*.tar.gz | tail -1
```

Not: `content/records` ~56 MB, inventory ~4 MB; backup ~15–25 MB sıkıştırılmış. Snapshot dosyaları `phase4-full-v1` zaten korunuyor; gerekirse ayrıca yedeklenebilir.

## 3. Seed paketi (yerel olarak hazırlandı)

Yerel paket `runtime-seed/` (gitignored) `npm run sync:package` ile üretildi; yükleme için zip: `local-data/runtime-seed.zip` (gitignored).

| Öğe | Değer |
|---|---|
| Dosya sayısı | **9.031** (9.030 record + `inventory/inventory.json`) |
| Açık boyut | **62.212.919 bayt (~59,3 MB)** |
| `SEED-MANIFEST.json` SHA-256 | `8f8d02a893b3941c02ef4964382d03c4f6467d9d5f39acf1f3aa3f925f50b1d1` |
| `runtime-seed.zip` boyut / SHA-256 | 23.893.175 bayt / `9e3eb651b4dbb52753e87bc58f3da6a7f7384ae63700d4624c2e3ef4cde27328` |
| Yerel manifest doğrulaması | 9.031/9.031 SHA-256 + byte doğrulandı; 0 hata |
| İçerik | Yalnız yayımlanmış herkese açık content record'ları + inventory; `ACTIVE.json`, model, raw cache, jobs, secret yok |

### 3.1 Yükleme (onay sonrası; hPanel File Manager / SFTP)

1. `local-data/runtime-seed.zip` dosyasını sunucuda repo dışına yükleyin: `$HOME/dmdwarrior-ai-runtime/seed-upload/runtime-seed.zip` (klasör yoksa oluşturun).
2. Checksum doğrulaması:

```bash
sha256sum "$HOME/dmdwarrior-ai-runtime/seed-upload/runtime-seed.zip"
# Beklenen: 9e3eb651b4dbb52753e87bc58f3da6a7f7384ae63700d4624c2e3ef4cde27328
```

3. Zip'i ayrı bir klasöre açın (runtime verisinin üzerine değil). `unzip` yoksa hPanel File Manager'da zip'e sağ tıklayıp **Extract** ile `seed-upload/extracted` altına açın:

```bash
RUNTIME="$HOME/dmdwarrior-ai-runtime"
mkdir -p "$RUNTIME/seed-upload/extracted" "$RUNTIME/runtime-seed"
# unzip varsa:
command -v unzip >/dev/null && unzip -q -o "$RUNTIME/seed-upload/runtime-seed.zip" -d "$RUNTIME/seed-upload/extracted"
# Zip içinde runtime-seed/ kökü varsa:
if [ -d "$RUNTIME/seed-upload/extracted/runtime-seed" ]; then
  cp -a "$RUNTIME/seed-upload/extracted/runtime-seed/." "$RUNTIME/runtime-seed/"
else
  cp -a "$RUNTIME/seed-upload/extracted/." "$RUNTIME/runtime-seed/"
fi
ls -l "$RUNTIME/runtime-seed/SEED-MANIFEST.json" "$RUNTIME/runtime-seed/inventory/inventory.json"
```

Not: Zip içeriği yalnız `SEED-MANIFEST.json`, `content/records/*.json` ve `inventory/inventory.json` olmalıdır; `runtime-seed/` içine başka dosya koymayın (manifest dışı dosyalar import edilmez). Zip tek başına yeterlidir; `seed-upload/extracted` klasörü import sonrası silinebilir.

4. Seed kaynak checksum doğrulaması (manifest'teki tüm dosyalar; yazma yapmaz):

```bash
/opt/alt/alt-nodejs24/root/bin/node -e "const fs=require('fs'),c=require('crypto'),p=require('path');const d=process.argv[1];const m=JSON.parse(fs.readFileSync(p.join(d,'SEED-MANIFEST.json')));let bad=0;for(const f of m.files){const b=fs.readFileSync(p.join(d,...f.path.split('/')));if(b.length!==f.bytes||c.createHash('sha256').update(b).digest('hex')!==f.sha256){bad++;console.log('BAD',f.path)}}console.log('checked',m.files.length,'bad',bad);process.exit(bad?1:0)" "$HOME/dmdwarrior-ai-runtime/runtime-seed"
```

Beklenen çıktı: `checked 9031 bad 0`.

### 3.2 Dry-run import (yazma yok)

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current"   # preflight ile doğrulanan app root; farklıysa gerçek yolu kullanın
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" \
MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/import-seed.mjs \
  --seed "$HOME/dmdwarrior-ai-runtime/runtime-seed" \
  --data-dir "$HOME/dmdwarrior-ai-runtime/local-data" \
  --dry-run
```

Beklenen: `total: 9031`, `copied: 9031` (hedef boşsa) veya mevcut aynı dosyalar `skipped_identical`; `conflicts_preserved: 0`; `invalid: []`. **Dry-run hiçbir dosya yazmaz.** `conflicts_preserved > 0` çıkarsa mevcut canlı dosyalar korunur; hangi dosyaların çakıştığını `conflict_samples` listesinden inceleyin; `--overwrite-existing` kullanmayın (gerekirse ayrı onay).

### 3.3 Gerçek import (son onay sonrası; non-destructive)

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current"   # preflight ile doğrulanan app root; farklıysa gerçek yolu kullanın
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" \
MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/import-seed.mjs \
  --seed "$HOME/dmdwarrior-ai-runtime/runtime-seed" \
  --data-dir "$HOME/dmdwarrior-ai-runtime/local-data"
```

Beklenen: `copied` + `skipped_identical` = 9031, `conflicts_preserved: 0`, `invalid: []`. Import `ACTIVE.json`/`LAST_GOOD.json`/jobs/checkpoint'e dokunmaz; runtime'a restart gerekmez. Doğrulama:

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current"
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-status.mjs --data-dir "$HOME/dmdwarrior-ai-runtime/local-data"
find "$HOME/dmdwarrior-ai-runtime/local-data/content/records" -name '*.json' | wc -l   # beklenen 9030
sha256sum "$HOME/dmdwarrior-ai-runtime/local-data/index/ACTIVE.json" | diff - "$HOME/phase9-active-before.sha256" && echo "OK ACTIVE unchanged"
```

## 4. Hostinger hPanel Cron Job komutu

**Zamanlama:** `17 */4 * * *` (kullanıcı onayı; mevcut iki cron'a dokunulmaz).

**hPanel → Advanced → Cron Jobs → Add New Cron Job** ekranında **Özel / Custom** komut seçeneğini kullanın. **Node.js Cron Job seçeneğini kullanmayın**; Node.js seçeneği hazır bir komut oluşturuyorsa listede DMDWarrior AI için ikinci bir cron satırı oluşmadığını mutlaka kontrol edin (mevcut `Clinical Trials Sync` ve `PublishPilot Keepalive` dışında yalnızca bir DMDWarrior AI job'u olmalı). Aşağıdaki komut tek satırdır; `$HOME` genişlemesine güvenmemek için mutlak yollar kullanılır (kullanıcı `u574320886` varsayılır; preflight `$HOME` farklıysa değiştirin). **Preflight'ta bulunan `APP_DIR` `.../hbuilds/current` değilse `cd` kısmındaki yolu `APP_DIR` ile değiştirin.**

```bash
cd /home/u574320886/domains/ai.dmdwarrior.com/hbuilds/current && DATA_DIR=/home/u574320886/dmdwarrior-ai-runtime/local-data MODEL_DIR=/home/u574320886/dmdwarrior-ai-runtime/model-cache /opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4 --trigger cron >> /home/u574320886/dmdwarrior-ai-runtime/local-data/jobs/cron.log 2>&1
```

`$HOME` değişkeni genişletilecekse eşdeğeri:

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current" && DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" /opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4 --trigger cron >> "$HOME/dmdwarrior-ai-runtime/local-data/jobs/cron.log" 2>&1
```

- **Ön koşullar (cron eklemeden önce):**
  1. Preflight'ta doğrulanan `APP_DIR` için `test -f "$APP_DIR/scripts/index/sync-live.mjs" && echo OK` — `APP_DIR` `.../hbuilds/current` veya `.../hbuilds/current/nodejs` olabilir; cron `cd` kısmı **gerçek `APP_DIR`** olmalıdır.
  2. `mkdir -p "$HOME/dmdwarrior-ai-runtime/local-data/jobs"` ve `test -w "$HOME/dmdwarrior-ai-runtime/local-data/jobs" && echo OK jobs writable` (yoksa `>>` yönlendirmesi başarısız olur).
  3. `/opt/alt/alt-nodejs24/root/bin/node --version` → `v24.x`.
  4. Cron komutunu eklemeden önce aynı satırı `--trigger manual` ve `--dry-run` ile terminalde bir kez çalıştırıp çıktının `"status":"dry_run"` döndüğünü görün (yazma yok).
- Hostinger Cron Job'ın environment variable'ları miras almasına güvenilmez; `DATA_DIR`/`MODEL_DIR` komut içinde açıkça verilir. Node tam yolu kullanılır.
- Cron 4 saatte bir çalışır; çakışma `sync.lock` ile engellenir; job max 5 dk deadline (Hostinger 30 dk limitinin çok altında); çıktı `DATA_DIR/jobs/cron.log`'a yazılır ve 5 MB'ta rotasyona girer; ham sorgu loglanmaz.
- Cron eklenirken açıklama/etiket olarak `DMDWarrior AI Phase 9 sync` kullanılabilir; mevcut `Clinical Trials Sync` ve `PublishPilot Keepalive` job'larına dokunulmaz.

## 5. İlk senkronizasyon prosedürü (onay sonrası)

Seed import sonrası **önce manuel doğrulama**, sonra ilk snapshot ve cron:

1. **Dry-run (yazma yok; sitemap read-only):**

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current"   # preflight ile doğrulanan app root
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-live.mjs --dry-run --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4
```

Beklenen: `status:"dry_run"`, `pending.before.total: 0` (seed aktif snapshot ile eşleşiyorsa), `record_store_empty` oluşmaz; hata yok. Dry-run lock almaz/yazmaz.

2. **İlk gerçek snapshot (önerilen; onay kapsamında):** mevcut `phase4-full-v1` snapshot `excerpts` sidecar'ı içermediği için, seed kayıtlarından yeni format snapshot üretip canlı `excerpt`'i açmak ve hot reload/validation hattını doğrulamak üzere:

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current"   # preflight ile doğrulanan app root
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-live.mjs --force-rebuild --trigger manual --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4
```

Beklenen: `status:"success"`, `snapshot.activated: true`, yeni `live-YYYYMMDDTHHMMSSZ` snapshot, `snapshot.validation.ok: true` (26 kontrol), embedded 0/reused 40.736, `pending.after.total: 0`, eski `phase4-full-v1` korunur. Runtime `INDEX_WATCH_INTERVAL_MS` (varsayılan 30 sn) içinde yeni snapshot'ı yükler ve **ancak başarılı yükleme sonrası** `LAST_GOOD.json`'u günceller. Doğrulama:

```bash
curl -sS https://ai.dmdwarrior.com/health          # yeni index_version, 9030/40736, hybrid, modelReady true
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-status.mjs --data-dir "$HOME/dmdwarrior-ai-runtime/local-data"
# UI'da excerpt kontrolü: POST /api/search {"query":"What is exon skipping in Duchenne muscular dystrophy?","locale":"en"}
# yanıt result.excerpt güvenli tam cümle (<=240) döndürmeli; description korunur.
cat "$HOME/dmdwarrior-ai-runtime/local-data/index/LAST_GOOD.json"   # runtime başarılı yükleme sonrası yeni sürümü göstermeli
```

Not: `--force-rebuild` yeni snapshot'ı üretip `ACTIVE.json`'u atomik değiştirir; runtime hot reload başarılı olduktan sonra `LAST_GOOD.json`'u günceller. Runtime `INDEX_WATCH_ENABLED=false` ise hot reload yapılmaz; bu durumda yeni snapshot'ın canlıya alınması için yapılandırma onayıyla restart gerekir (varsayılan açıktır).

3. **Cron'u ekle** (§4 komutu ile `17 */4 * * *`) ve ilk zamanlanmış çalışmayı bekle (veya onaylı ilk manuel cron benzeri çalışmayı aynı env/komutla `--trigger manual` çalıştır). `DATA_DIR/jobs/last-success.json` + `cron.log` + `sync:status` kontrol edilir. İlk çalışma 0 değişiklik gösterebilir (içerik değişmemişse); **Gate 9 için gerçek yeni/güncellenmiş içerik bir sonraki zamanlanmış çalışmada added/updated > 0 üretmeli ve canlı aramaya yansımalıdır.**

4. **Gerçek içerik kabulü (Gate 9):** DMDWarrior'a yeni bir makale/terim/araştırma eklendiğinde (canlı WordPress'i test için değiştirmeyin), zamanlanmış cron `added/updated > 0` ile yeni `live-*` snapshot üretir; `/health` yeni `index_version` döner; restart/deploy olmadan `POST /api/search` yeni içeriği bulur ve `excerpt` döner. Kanıtlar: `jobs/last-success.json`, `/health`, canlı arama yanıtı, `sync:status`. Bu kanıt olmadan Phase 9 tamamlandı ilan edilmez.

## 6. Rollback prosedürü

1. **Cron'u durdur:** hPanel → Advanced → Cron Jobs → eklenen `sync-live.mjs` job'unu pasifleştir/sil (diğer iki cron'a dokunma).
2. **Gerekirse kill switch:** hPanel Node.js env `KILL_SWITCH=true` + restart → `/health` `status:"disabled"`, API 503; sorun giderilince `KILL_SWITCH=false` + restart.
3. **Snapshot rollback (hot reload ile):**

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current"   # preflight ile doğrulanan app root
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/rollback.mjs \
  --data-dir "$HOME/dmdwarrior-ai-runtime/local-data" --list
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/rollback.mjs \
  --data-dir "$HOME/dmdwarrior-ai-runtime/local-data" --to phase4-full-v1 --dry-run
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/rollback.mjs \
  --data-dir "$HOME/dmdwarrior-ai-runtime/local-data" --to phase4-full-v1
```

`rollback.mjs` `ops.lock` alır, hedef snapshot checksum doğrular, `ACTIVE.json`'u atomik değiştirir; çalışan runtime hot reload ile restart'sız devralır ve başarılı yükleme sonrası `LAST_GOOD.json`'u günceller. Doğrulama: `/health` `index_version:"phase4-full-v1"`, `documents:9030`, `chunks:40736`; `sync:status`. Runtime kapalıysa bir sonraki başlangıç ACTIVE'i yükleyip LAST_GOOD'u günceller. Eski `live-*` snapshot'ları hemen silme; sorun çözülünce `rollback --to <live-*>` ile ileri alınabilir.
4. **ACTIVE bozuksa:** çalışan runtime startup'ta `LAST_GOOD.json`'dan otomatik kurtarır ve `ACTIVE.json`'u onarır; o da bozuksa `phase4-full-v1` snapshot'ı checksum doğrulanıp manuel `cp` + atomik `mv` ile `ACTIVE.json`'a yazılır (`ROLLBACK.md` §3).
5. **Kod rollback:** Hostinger panelinden önceki deploy/commit (`f733a0f`, Phase 8) veya `git revert`; runtime verisi (`DATA_DIR`/`MODEL_DIR`) deploy tarafından silinmez/değiştirilmez; `phase4-full-v1` snapshot ve model korunur. Seed import non-destructive olduğu için mevcut kayıtlar korunur; istenirse §2 backup'tan `content`/`inventory` geri alınır.
6. **WordPress / diğer uygulamalar:** Dokunulmadı; rollback gerekmez. Canlıya yük testi yapılmaz.

## 7. 24–72 saatlik izleme planı (RAM, CPU, disk, arama sağlığı)

**Başlangıç referansı (hPanel, DMDWarrior Phase 9 öncesi):** RAM ortalama 736 MB / max 1.613 MB (6.144 MB limit); CPU ort. %3 / max %13; disk 39/250 GB; inode 812.529/3.000.000; I/O limiti 40.960 KB/s. Yeni job 4 saatte bir çalışacak; ilk çalışmalar `17 */4 * * *` saatlerinde ~17:17, 21:17, 01:17 (hPanel saat dilimi) civarında görülür.

| Zaman | Kontroller | Beklenen / Alarm eşiği |
|---|---|---|
| **0–2 saat** (seed + ilk sync + cron sonrası) | `curl -sS https://ai.dmdwarrior.com/health`; `sync:status`; `jobs/last-success.json`; `jobs/cron.log`; `verify:live:phase9` (düşük hacimli); hPanel RAM/CPU grafiği | `/health` 200; yeni `live-*` snapshot (force-rebuild sonrası); `last-success.status:"success"`, `snapshot.validation.ok:true`, `pending.after.total:0`; RAM artışı ~650–850 MB ek; hata yoksa devam |
| **2–12 saat** (ilk 1–2 cron) | hPanel RAM/CPU/disk/I/O; `sync:status`; `last-success`/`last-failure`; `pending`; `cron.log` boyutu; `POST /api/search` sabit örnekler (NCT04906460, exon skipping, Türkçe konstipasyon, weather no_results) | Cron çalışmaları `success`; `duration_ms` < 300.000; `deadline.exceeded:false`; RAM toplamı 6.144 MB altında (hedef < 3 GB); CPU ortalama <%15, tepe <%40; disk kullanımı ~+1–2 GB içinde; hata/5xx yok |
| **12–24 saat** | Aynı kontroller + `LAST_GOOD` versiyonu = `/health` `index_version`; `pending` 0; `reconcile` due/age; snapshot retention/disk; `/health` yanıt süresi; UI smoke (landing + arama, düşük hacim) | Cron düzenli; `LAST_GOOD` yalnız başarılı runtime yüklemesiyle güncel; `reconcile.oldest_verification_age_hours` hedef pencere içinde; disk/inode artışı retention ile sınırlı; arama kalitesi/yanıt süresi stabil |
| **24–72 saat** (günde 2–3 kontrol) | Trend: RAM max, CPU max, disk/inode, I/O throttle, 429/5xx (Hostinger logu; ham sorgu yok), `jobs/last-failure.json`, `cron.log` rotasyonu, gerçek içerik varsa yeni snapshot + canlı arama + `excerpt` doğrulaması | 72 saat sonunda kararlı; RAM maksimum < 4 GB, CPU tepe <%50, disk boş > 180 GB, inode bol; `last-failure` yok veya açıklanmış geçici hata; gerçek içerik canlı aramada bulunuyorsa Gate 9 kapanır |

**Alarm / müdahale eşikleri:**
- RAM toplamı sürekli > 4 GB veya max > 5 GB → cron'u geçici durdur; `sync:status`/`jobs` incele; gerekirse `INDEX_WATCH_ENABLED=false` ile hot reload kapat veya cron saatini düşük trafiğe al; ücretli yükseltme yok.
- CPU tepe > %50 veya `deadline.exceeded:true` tekrarlıyorsa → `--max-pages` düşür (örn. 200) / `--max-duration-ms 300000` koru; reconciliation pencere hesabını güncelle.
- Disk boş < 180 GB veya inode artışı beklenmedik → retention/log rotation kontrolü; eski `live-*` snapshot'ları silmeden önce `rollback --list` ve `last-good` doğrula.
- Cron `failed`/validation hatası → `ACTIVE` değişmez, eski snapshot çalışmaya devam eder; `jobs/last-failure.json` incele, düzelt, sonraki cron'u bekle veya manuel `sync-live --dry-run`.
- Arama 5xx/503 veya kalite regresyonu → önce kill switch/rollback (`ROLLBACK.md`), snapshot rollback `phase4-full-v1`; ham sorgu loglanmaz.
- I/O throttling şüphesi (build süresi > 5 dk) → hPanel I/O grafiği; `--max-pages` düşür veya cron saatini düşük trafiğe al; ücretli yükseltme yok.

**İzleme komutları:**

```bash
cd "$HOME/domains/ai.dmdwarrior.com/hbuilds/current"
DATA_DIR="$HOME/dmdwarrior-ai-runtime/local-data" MODEL_DIR="$HOME/dmdwarrior-ai-runtime/model-cache" \
/opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-status.mjs --data-dir "$HOME/dmdwarrior-ai-runtime/local-data"
ls -lh "$HOME/dmdwarrior-ai-runtime/local-data/jobs" | tail -20
tail -n 30 "$HOME/dmdwarrior-ai-runtime/local-data/jobs/cron.log"
curl -sS https://ai.dmdwarrior.com/health
```

**Onay notu:** Bu belgedeki hiçbir canlı işlem (seed upload/import, force-rebuild, cron ekleme, rollback) bu oturumda çalıştırılmamıştır. Ürün sahibinin son onayı sonrası uygulanır; hPanel erişimi bu ajan ortamında olmadığı için komutlar hPanel/terminal üzerinden çalıştırılır. Ek maliyet 0 USD'dir.
