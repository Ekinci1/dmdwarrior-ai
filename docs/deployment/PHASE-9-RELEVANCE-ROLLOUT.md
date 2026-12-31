# Phase 9 — Search Relevance Rollout Runbook (Production Metadata + Coordinated Deploy)

Bu runbook, **Multilingual Search Relevance & Chronological Ranking Fix** için üretim verisini (mevcut production `DATA_DIR` record store + aktif snapshot) esas alan ülke metadata zenginleştirmesini, snapshot aktivasyonunu, kod deploy sırasını, Cron Job koordinasyonunu ve rollback'i tanımlar. **Bu belgedeki canlı komutlar henüz çalıştırılmadı**; commit/push, production deploy ve canlı metadata/snapshot güncellemesi ayrı ürün sahibi onayı gerektirir. Yerel `local-data/` snapshot/record dosyaları production'a **kopyalanmaz/yüklenmez**; migration kiti yalnızca koddur.

> **Temel ilke:** Yeni snapshot, sunucudaki **mevcut production record store** üzerinden ve **mevcut aktif production snapshot'ının vektörleri yeniden kullanılarak** üretilir. Ülke metadata'sı yalnızca yayımlanmış Clinical Trials Hub sayfalarının JSON-LD `MedicalStudy.studyLocation` alanından doğrulanır. Mevcut production içerik/başlık/chunk/tarih/NCT alanları ezilmez; sadece her clinical trial kaydına `trial.countries` eklenir/güncellenir. Eski snapshot ve değişen kayıtların yedeği korunur.

## 1. Ön koşullar ve preflight (read-only)

1. `docs/deployment/PHASE-9-LIVE-ROLLOUT.md` §2'deki yöntemle gerçek `APP_DIR`, `DATA_DIR` ve `MODEL_DIR` yollarını doğrula (tahmin kullanma):
   ```bash
   APP_DIR=/home/u574320886/domains/ai.dmdwarrior.com/hbuilds/current   # preflight'ta bulunan gerçek APP_DIR
   DATA_DIR=/home/u574320886/dmdwarrior-ai-runtime/local-data
   MODEL_DIR=/home/u574320886/dmdwarrior-ai-runtime/model-cache
   test -f "$APP_DIR/scripts/index/sync-live.mjs" && echo "OK APP_DIR"
   test -d "$APP_DIR/node_modules/@huggingface/transformers" || echo "WARN node_modules yolu doğrulanmalı"
   test -r "$DATA_DIR/index/ACTIVE.json" && test -w "$DATA_DIR/content/records" && test -w "$DATA_DIR/index" && echo "OK DATA_DIR writable"
   ```
2. Mevcut production durumunu kaydet (read-only):
   ```bash
   curl -sS https://ai.dmdwarrior.com/health
   cat "$DATA_DIR/index/ACTIVE.json"
   cat "$DATA_DIR/index/LAST_GOOD.json" 2>/dev/null || true
   find "$DATA_DIR/content/records" -name '*.json' | wc -l   # beklenen 9030 (güncel içerik farklıysa gerçek sayı)
   sha256sum "$DATA_DIR/index/ACTIVE.json" > "$HOME/relevance-active-before.sha256"
   ```
3. **Kanıt:** `/health` mevcut snapshot'ı (şu an `live-20261230T183009Z`), 9030 doc / 40736 chunk, `hybrid`, `modelReady:true` döndürmeli. Farklıysa migration yine mevcut production `DATA_DIR`'yı esas alır; beklenmeyen durumda durup incele.

## 2. AI Cron Job'u geçici durdur (yalnızca DMDWarrior AI job'u)

1. hPanel → Advanced → Cron Jobs ekranında **yalnızca DMDWarrior AI** job'unu (`17 */4 * * *`, `scripts/index/sync-live.mjs`) geçici olarak pasifleştir/durdur.
2. `Clinical Trials Sync` ve `PublishPilot Keepalive` job'larına **dokunma**; yeni/duplicate job oluşturma.
3. Çalışan sync kalmadığını doğrula:
   ```bash
   ls -l "$DATA_DIR/content/sync.lock" "$DATA_DIR/index/ops.lock" 2>/dev/null || true
   test ! -e "$DATA_DIR/content/sync.lock" && test ! -e "$DATA_DIR/index/ops.lock" && echo "OK no active locks"
   ```
   - Kilit varsa hemen silme; çalışan job bitene kadar bekle. Migration script'i `sync.lock` + `ops.lock`'u kendisi de alır; kilit doluysa **exit 2** ile hiçbir yazma yapmadan durur (çakışma koruması iki katmanlıdır).

## 3. Backup (migration öncesi)

```bash
BACKUP_TS=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$HOME/dmdwarrior-ai-runtime/backups"
( cd "$DATA_DIR" && tar -czf "$HOME/dmdwarrior-ai-runtime/backups/pre-relevance-$BACKUP_TS.tar.gz" \
    index/ACTIVE.json index/LAST_GOOD.json content inventory jobs 2>/dev/null )
ls -lh "$HOME/dmdwarrior-ai-runtime/backups/pre-relevance-$BACKUP_TS.tar.gz"
```
Snapshot dizinleri zaten mevcut `snapshots/` altında korunur (migration önceki snapshot'ı silmez). Script ayrıca değişecek her trial kaydını `$DATA_DIR/backups/trial-countries-<UTC>/content/records/...` altına ve bir `manifest.json` + `ACTIVE.json.before` dosyasına yedekler.

## 4. Migration kitini yükle (kod only, veri yok)

Yerelde `npm run migration:kit` ile üretilen `local-data/relevance-migration-kit/` klasörü (47 dosya: `src/`, `scripts/index/backfill-trial-countries.mjs`, `package.json`, README) yüklenir. İçinde **snapshot, record, model, secret veya kullanıcı verisi yoktur.**

1. Klasörü/zip'i `$APP_DIR/.phase9-relevance-migration-kit` altına çıkar (APP_DIR içinde olması, Node'un mevcut `$APP_DIR/node_modules` bağımlılıklarını çözmesi içindir; `@huggingface/transformers` gibi yeni paket kurulmaz).
   ```bash
   test -f "$APP_DIR/.phase9-relevance-migration-kit/scripts/index/backfill-trial-countries.mjs" && echo "OK kit"
   test -f "$APP_DIR/.phase9-relevance-migration-kit/package.json" && echo "OK kit package"
   ```
2. Kit içindeki `MIGRATION-KIT-README.txt` aynı komutları özetler.

## 5. Dry-run (production DATA_DIR üzerinde, yazma yok)

`--fetch-live` yalnızca allowlisted `https://dmdwarrior.com` Clinical Trials Hub sayfalarını **read-only** okur (trial başına tek URL; başlangıçta 52 grup; sıralı, 350 ms aralık, retry'li). Veri yazmaz, kilit almaz, cache oluşturmaz/kullanmaz; rapor `$HOME` altına yazılır.

```bash
/opt/alt/alt-nodejs24/root/bin/node "$APP_DIR/.phase9-relevance-migration-kit/scripts/index/backfill-trial-countries.mjs" \
  --data-dir "$DATA_DIR" --model-dir "$MODEL_DIR" --dry-run --fetch-live \
  --report "$HOME/relevance-dry-run-$BACKUP_TS.json"
```

**Beklenen (başlangıç durumu):** `status:"success"`, `records_total:9030`, `trial_groups:52`, `groups_fetched:52`, `groups_no_verified_locations:0`, `failures_total:0`, `records_changed:520` (52 deneme × 10 dil; production'da daha yeni içerik varsa gerçek trial kayıt saysına göre değişir), `records_unchanged:0`. Rapor dosyasında `failures` boş olmalı. **Herhangi bir fetch/parse hatası varsa `--apply`'a geçme; incele.**

## 6. Apply + snapshot build/validate/activate (kilitli, production kaynaklı)

Cron duraklatılmış ve dry-run temizken tek komutla:

```bash
/opt/alt/alt-nodejs24/root/bin/node "$APP_DIR/.phase9-relevance-migration-kit/scripts/index/backfill-trial-countries.mjs" \
  --data-dir "$DATA_DIR" --model-dir "$MODEL_DIR" --apply --fetch-live --build-snapshot \
  --report "$HOME/relevance-apply-$BACKUP_TS.json"
```

Bu komut sırayla:
1. `content/sync.lock` + `index/ops.lock` alır (doluysa exit 2, hiçbir şey yazmaz).
2. Değişecek trial kayıtlarını `$DATA_DIR/backups/trial-countries-<UTC>/` altına yedekler; yalnızca `trial.countries` alanını atomik yazar (`RecordStore.write`). Başlık/açıklama/chunk/tarih/NCT/status gibi diğer tüm alanlar ve production'da daha yeni içerik korunur.
3. Yeni snapshot'ı **production record store'dan** `buildIncrementalSnapshot` ile üretir; vektörleri mevcut aktif snapshot'tan yeniden kullanır (yalnızca yeni/değişmiş chunk varsa local E5 ile embed eder; ücretli servis yok).
4. Adayı mevcut aktif snapshot'a karşı `validateSnapshotCandidate` (checksum/URL/metadata/vektör/excerpt/coverage/embedding) ile doğrular.
5. Başarılıysa `promoteStagedSnapshot` + `activateSnapshot` ile yeni `live-<UTC>` snapshot'ını atomik aktive eder; **önceki snapshot'ı silmez**.
6. Raporu `$DATA_DIR/jobs/trial-countries-backfill-<UTC>.json` ve `--report` yoluna yazar; kilitleri serbest bırakır.

**Beklenen:** `status:"success"`, `records_changed:520`, `backup_dir` dolu, `snapshot.activated:true`, `snapshot.validation_ok:true`, `snapshot.documents:9030`, `snapshot.chunks:40736`, `reused_chunks:40736`, `embedded_chunks:0` (production'da aktif snapshot'tan sonra değişmiş chunk varsa yalnızca o kadar embed; bu normaldir). Hata olursa staged aday silinir, `ACTIVE.json` değişmez, eski snapshot ve yedekler korunur; sorun giderilmeden ilerleme.

**Ön-deploy doğrulaması:**
```bash
curl -sS https://ai.dmdwarrior.com/health        # yeni index_version; eski kod snapshot'ı güvenle yükler (trial.countries public değil)
cat "$DATA_DIR/index/ACTIVE.json"                # yeni live-* snapshot
ls "$DATA_DIR/index/snapshots"                   # önceki live-20261230T183009Z hâlâ mevcut (rollback)
ls "$DATA_DIR/backups"/trial-countries-*         # 520 kayıt + manifest
```
Runtime `INDEX_WATCH_ENABLED` açıksa (varsayılan 30 sn) eski kod çalışan süreç yeni snapshot'ı yükler; yükleme başarısızsa eski engine/`LAST_GOOD` korunur. `INDEX_WATCH_ENABLED=false` ise yeni snapshot'ın yüklenmesi için deploy/restart beklenir; bu durumda da yeni kod deploy'u aktif snapshot'ı yükler.

## 7. Kod deploy (onaylı commit/push sonrası)

1. Onaylı commit/push ile Hostinger otomatik deploy/build/start tetiklenir (`npm run build` / `npm run start`).
2. Yeni kod açılışta **zaten aktif olan ülke metadata'lı snapshot'ı** yükler; böylece "yeni kod + eski snapshot" aralığı oluşmaz. Hostinger init penceresinde availability fix davranışı geçerlidir (`/health` 503 + `Retry-After`, `/` 200 HTML, `/api/search` 503 `service_initializing`; hazır olunca 200).
3. Deploy sonrası:
   ```bash
   curl -sS https://ai.dmdwarrior.com/health
   sha256sum "$DATA_DIR/index/ACTIVE.json"
   ```
   `/health` yeni kod + yeni snapshot (aynı `live-*`), 9030/40736, `hybrid`, `modelReady:true` olmalı. `ACTIVE.json` hash'i migration sonrası değerle aynı kalmalı (deploy persistent veriyi değiştirmez).

## 8. Canlı doğrulama (düşük hacimli, read-only; yük testi değil)

```bash
EXPECTED_INDEX_VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).index_version)" "$DATA_DIR/index/ACTIVE.json")" \
  npm run verify:live:relevance
EXPECTED_INDEX_VERSION="$EXPECTED_INDEX_VERSION" npm run verify:live:phase9
EXPECTED_INDEX_VERSION="$EXPECTED_INDEX_VERSION" npm run verify:live:phase8
```
- `verify:live:relevance` (yeni): 10 dilde Türkiye klinik deneme sorgusu aynı doğrulanmış/tekil NCT listesini döndürmeli; `Recruiting`, `EnrollingByInvitation` ve merkez hasta kabul durumları ayrışmalı; `Aziz'in hikayesi` yalnız Aziz hikâyesini döndürmeli; public alan/URL allowlist korunmalı. İstekler 1,1 sn aralıklıdır; yük testi değildir.
- `verify:live:phase9` / `phase8`: SEO/H1/robots/sitemap/CORS/API sözleşmeleri; `EXPECTED_INDEX_VERSION` verilerek yeni snapshot doğrulanır.

## 9. AI Cron Job'u yeniden etkinleştir

Tüm doğrulamalar geçtikten sonra hPanel → Cron Jobs ekranında **aynı DMDWarrior AI job'unu** (`17 */4 * * *`) yeniden etkinleştir; yeni/duplicate job ekleme; diğer iki cron'a dokunma. Sonraki çalışma `jobs/last-success.json`, `jobs/cron.log`, `sync:status` ve `snapshot.validation.ok` ile izlenir. Cron artık ülke metadata'lı record store ve aktif snapshot üzerinden normal artımlı senkronizasyonuna devam eder. Kit klasörü `$APP_DIR/.phase9-relevance-migration-kit` başarıyla doğrulandıktan sonra silinebilir; backup'lar ve eski snapshot'lar saklanır.

## 10. Rollback (herhangi bir aşamada)

1. Sorun görülürse **önce AI Cron Job'u tekrar durdur** (çakışma olmasın).
2. **Kod rollback:** Hostinger panelinden önceki deploy/commit (`74a1492`) geri alınır; eski kod yeni snapshot'ı güvenle okuyabilir (ülke filtresi eski davranışa döner; snapshot/veri silinmez). Alternatif `git revert` + onaylı deploy.
3. **Snapshot rollback:**
   ```bash
   /opt/alt/alt-nodejs24/root/bin/node scripts/index/rollback.mjs --data-dir "$DATA_DIR" --to live-20261230T183009Z
   ```
   (veya migration raporundaki `snapshot.previous_snapshot` / `rollback.mjs --list` ile bulunan önceki sürüm). Runtime hot reload ile eski snapshot'ı yükler; `LAST_GOOD` başarılı yükleme sonrası güncellenir. Runtime kapalıysa sonraki başlangıç `ACTIVE`'i yükler.
4. **Record rollback (gerekirse):** Cron durdurulmuşken backup manifestindeki dosyaları geri kopyala:
   ```bash
   cp -a "$DATA_DIR/backups/trial-countries-<UTC>/content/records/." "$DATA_DIR/content/records/"
   cp -f "$DATA_DIR/backups/trial-countries-<UTC>/ACTIVE.json.before" "$DATA_DIR/index/ACTIVE.json"  # istenirse
   ```
   `phase4-full-v1` eski snapshot'ı ve `$HOME/.../pre-relevance-*.tar.gz` backup'ı da mevcuttur.
5. `ACTIVE`/`LAST_GOOD` bozulursa varsayılan runtime `LAST_GOOD` kurtarma devreye girer; `KILL_SWITCH=true` acil durdurma seçeneği korunur. Sorun çözülmeden cron yeniden etkinleştirilmez.

## 11. Yerel doğrulama kanıtı (migration provası)

- `tests/integration/phase9-relevance-migration.test.js`: kilit çakışması (exit 2, yazma yok), dry-run read-only, apply'ın yalnızca `trial.countries` eklemesi/diğer alanları koruması, backup manifest, idempotent ikinci dry-run, eksik cache'te fail-closed, `--build-snapshot` ile vektör reuse + doğrulama + aktivasyon + önceki snapshot'ın korunması.
- `local-data/tmp-backfill-sim.mjs` (gitignored) ile gerçek boyutlu (9.030 kayıt / 40.736 chunk) üretim benzeri provada: 520/520 trial kaydı güncellendi, 9030 doküman/40736 chunk, 40736 reuse/0 embed, 520 dosya yedek, diğer alanlar birebir korundu, önceki snapshot korundu, ikinci dry-run 0 değişiklik.
- Yerel aday snapshot `phase9-relevance-local-v1` yalnızca test kanıtıdır; production'a yüklenmez.

## 12. Uygulama kaydı — 31 Aralık 2026 (tamamlandı)

- **Preflight / backup:** `/health` 200 `live-20261230T183009Z`; 9030 kayıt; backup `backups/pre-relevance-20261231T062915Z.tar.gz` (14.195.006 bayt, 9.092 entry, okunabilir, SHA-256 `0d9fc23cd20f09c30ef6e6192252228b60ad8d1c6c70bc55fdfea6f2458d0ce6`).
- **Cron:** SSH'ta `crontab` yok; yalnız AI wrapper dosyası `phase9-cron.sh` → `phase9-cron.sh.paused-relevance-migration` taşınarak geçici durduruldu; hPanel job tanımına ve diğer cron'lara dokunulmadı. Başarı sonrası dosya geri taşındı, `-rwx------`, `sh -n` OK. **hPanel UI'daki job pasif/aktif durumu SSH'tan doğrulanamaz;** manuel pasifleştirildiyse aynı job (`17 */4 * * *`) yeniden etkinleştirilmeli.
- **Kit:** Zip SHA-256 `C03719F2814B3A7A5A85EF9755B81B96A483E299D673A3A678DBCE6CB338446C` doğrulandı. Windows zip'inde backslash separator ve `000` dizin izinleri nedeniyle `unzip` bozuk ağaç oluşturdu; Python normalize çıkarma (`\` → `/`, üst klasör strip, dir 755 / file 644) ile 47 dosya çıkarıldı; dependency resolution ve `node --check` OK; kit sonra `APP_DIR`'dan silindi.
- **Dry-run:** `status:success`, 9030 kayıt, 52 trial grubu, 52 fetch, 0 hata, 520 değişiklik, 0 değişmeyen; read-only.
- **Apply + snapshot:** 520 kayıt güncellendi; backup `DATA_DIR/backups/trial-countries-20261231T063806Z/` (520 dosya, manifest, `ACTIVE.json.before`; diğer alanlar 520/520 korundu); yeni snapshot `live-20261231T063806Z` (9030 doc / 40736 chunk / 40736 reuse / 0 embed, 26 validation check, aktive); önceki `live-20261230T183009Z` korundu; job raporu `jobs/trial-countries-backfill-20261231T063806Z.json`.
- **Runtime devralma:** deploy öncesi `/health` ve `LAST_GOOD.json` yeni `live-20261231T063806Z` gösterdi; eski kod uyumlu.
- **Deploy:** commit `787e6ee` push → Hostinger otomatik deploy (version `01a2cad3-96ad-7391-a908-104487ca596a`); ~5 sn `503 initializing` sonrası `/health` 200 `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady true.
- **Canlı smoke (düşük hacim, read-only, yük testi değil):** `verify:live:relevance` 23/23, `verify:live:phase9` 27/27, `verify:live:phase8` 67/67 PASS. TR 10-dil NCT listesi aynı; recruiting/davetle/merkez kabul ayrımı ve Aziz kişi izolasyonu canlıda doğrulandı.
- **Rollback:** snapshot `live-20261230T183009Z`, record backup `DATA_DIR/backups/trial-countries-20261231T063806Z/`, tar backup, önceki canlı commit `2b6fd59` / version `01a2c876-0f7b-7010-a6dc-fbfb7ec063dd`.
- **Kapsam:** Canlı yük testi yok; 0 USD; yeni bağımlılık yok; Phase 10 başlatılmadı. Gate 9 gerçek zamanlanmış cron + yeni/güncellenmiş içerik + canlı excerpt kanıtına bağlı kalmaya devam ediyor.
