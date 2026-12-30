# Automated Content Indexing & Live Snapshot Activation (Phase 9)

> **Durum:** Phase 9 kodu canlıya deploy edildi (`f6e36c9`, 30 Aralık 2026 ~17:03 UTC); canlı smoke `verify:live:phase8` 67/67 ve `verify:live:phase9` 29/29 PASS. Hostinger kaynakları ürün sahibi hPanel verisiyle doğrulandı ve yeterli (bkz. `docs/deployment/PHASE-9-LIVE-ROLLOUT.md` §1 ve `PHASE-9-AUTOMATION-SEARCH-REPORT.md` §19). Seed paketi yerel hazır; **canlı seed yükleme, Hostinger 4 saatlik Cron Job kurulumu (`17 */4 * * *`) ve gerçek içerikle canlı kabul, son ürün sahibi onayı bekliyor.** Bu belge kurulum/operasyon runbook'udur; canlı rollout adımları `PHASE-9-LIVE-ROLLOUT.md`'dedir.

## 1. Mimari özet

```
Hostinger Cron (4 saatte bir)
  └─ node scripts/index/sync-live.mjs
       ├─ sync lock (DATA_DIR/content/sync.lock)             → çakışan cron engellenir
       ├─ sitemap + inventory (read-only, allowlisted)       → DATA_DIR/inventory/
       ├─ incremental fetch job (rate-limit, retry/backoff,
       │   timeout, checkpoint, batch limit, deadline)       → DATA_DIR/content/records + checkpoint
       ├─ durable pending comparison (records ↔ active snapshot)
       ├─ staged snapshot build (local E5, vector reuse,
       │   excerpts sidecar, compact BM25)
       ├─ candidate validation (schema, URL, metadata,
       │   vectors, duplicates, excerpts, coverage drop, embedding)
       ├─ index ops lock + promote + atomic ACTIVE.json (LAST_GOOD updated by runtime after load)
       ├─ retention / log rotation / job report              → DATA_DIR/jobs/
       └─ exit code + structured report

Node API server (ayrı süreç)
  ├─ startup: ACTIVE doğrulanır; bozuksa LAST_GOOD'a otomatik düşer ve ACTIVE onarılır
  ├─ hot reload: ACTIVE.json değişimini izler (INDEX_WATCH_INTERVAL_MS, varsayılan 30 sn)
  │   → yeni snapshot'ı checksum doğrulamasıyla yükler, SearchEngine'i atomik değiştirir
  │   → aday bozuksa eski engine aramaya devam eder (restart/deploy gerekmez)
  └─ /health: güncel index_version / documents / chunks
```

**Yeni üretken LLM / ücretli API yok.** Embedding yalnızca `MODEL_DIR` altındaki mevcut yerel E5 q8 modeliyle yapılır (`allowRemoteModels=false`). Cron süreci Express sürecinden ayrı çalışır; canlı WordPress ve diğer DMDWarrior uygulamalarına yazma yapılmaz.

## 2. Kalıcı dizin sözleşmesi (DATA_DIR / MODEL_DIR)

Tüm runtime ve indeksleme script'leri `src/config/paths.js` üzerinden aynı yolları kullanır:

```
DATA_DIR/
  index/
    ACTIVE.json
    LAST_GOOD.json
    ops.lock                 (activation / rollback / retention kilidi)
    snapshots/
      phase4-full-v1/        (taban/rollback snapshot — korunur)
      live-YYYYMMDDTHHMMSSZ/ (yeni snapshot'lar)
  content/
    records/{type}/{locale}/*.json   (durable record store; seed edilir)
    checkpoint.json
    pending.json             (izleme özeti; kaldırılırsa record store'dan türetilir)
    sync.lock
  inventory/
    inventory.json
    entries.jsonl
  jobs/
    <job-id>.json
    latest.json
    last-success.json
    last-failure.json
    cron.log (+ .1/.2/.3 rotasyon)
  raw/                       (sınırlı fetch önbelleği; sunucuda gerekmez)
MODEL_DIR/
  model-manifest.json
  Xenova/multilingual-e5-small/...
```

- `DATA_DIR` ve `MODEL_DIR` **repo dışında kalıcı** bir klasör olmalıdır (deploy bu klasörü silmemelidir).
- `sync:live` `DATA_DIR` boşsa güvenli şekilde `record_store_empty` ile durur; tüm siteyi kazara baştan çekmez. Seed yüklemesi ayrı ve onaylı adımdır.

## 3. Seed paketi ve non-destructive import

Yerel makinede (mevcut yayımlanmış içerik record store'undan; `ACTIVE.json`/model/raw/jobs dahil edilmez):

```bash
npm run sync:package
# -> runtime-seed/ (gitignored)
#    SEED-MANIFEST.json (her dosya için sha256 + bytes)
#    content/records/...
#    inventory/inventory.json
```

Sunucuda onaylı yükleme sonrası (DATA_DIR doğru gösterilerek; önce `--dry-run`):

```bash
node scripts/index/import-seed.mjs --seed runtime-seed --data-dir "$DATA_DIR" --dry-run
node scripts/index/import-seed.mjs --seed runtime-seed --data-dir "$DATA_DIR"
```

Davranış:
- Kaynak dosyalar `SEED-MANIFEST.json` SHA-256 doğrulamasından geçer.
- Hedefte olmayan dosyalar kopyalanır.
- Aynı içerikteki dosyalar atlanır (`skipped_identical`).
- **Farklı içerikteki mevcut canlı dosyalar korunur** (`conflicts_preserved`); üzerine yazma yalnızca açık `--overwrite-existing` ile yapılır.
- `ACTIVE.json`, `LAST_GOOD.json`, job kayıtları, checkpoint ve `model-cache` seed tarafından asla değiştirilmez.
- `runtime-seed/`, `runtime-package/`, `local-data/` ve `model-cache/` git'e eklenmez.

## 4. Sync job davranışı

Komut:

```bash
node scripts/index/sync-live.mjs --dry-run
node scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350
```

Önemli seçenekler: `--mode incremental|full`, `--max-pages` (varsayılan 300), `--max-duration-ms`, `--concurrency`, `--rate-ms`, `--timeout-ms`, `--retries`, `--base-delay-ms`, `--reconcile-after-hours` (varsayılan 168), `--cron-interval-hours` (varsayılan 4), `--unknown-lastmod-refresh-hours` (24), `--keep` (5), `--force-rebuild`, `--allow-large-removal`, `--data-dir`, `--model-dir`.

### 4.1 Durable Pending Index State
- Fetch job record store'a yazdıktan sonra build/validation/activation başarısız olursa kayıtlar kalıcıdır; `ACTIVE.json` eski snapshot'ta kalır.
- Bir sonraki çalışma, sitemap'te yeni değişiklik olmasa bile record store ile aktif snapshot belgelerini (`document_id`, `content_hash`, `url`) karşılaştırır; pending add/update/remove varsa snapshot build/activation'ı yeniden dener.
- `DATA_DIR/content/pending.json` pending sayılarını ve ilk pending zamanını taşır; kaybolursa record store'dan yeniden türetilir.

### 4.2 Periodic Full Reconciliation
- `lastmod` güvenilmezliğine karşı yayımlanmış her kayıt `last_verified_at` üzerinden `reconcileAfterHours` (varsayılan 7 gün) sonunda `reconcile_due` olarak yeniden doğrulanır.
- Öncelik sırası: **yeni içerik / yeni dil sürümü → güncellenmiş/URL değişmiş → doğrulanmış silme → periyodik reconciliation**. Batch limiti yeni içeriği asla reconciliation arkasında bırakmaz.
- **Kapasite (9.030 doküman, 4 saatlik cron = 42 çalışma/hafta):** 7 günlük pencere için çalışma başına `ceil(9030/42)=215` sayfa gerekir. Varsayılan `--max-pages 300` ile haftalık kapasite 12.600 sayfadır; full reconciliation `ceil(9030/300)=31` çalışma ≈ **5,17 gün** sürer ve haftada **3.570 sayfa (~510/gün)** yeni/güncellenmiş içerik için boşluk kalır. `--max-pages 50` (2.100/hafta) 181 çalışma ≈ 30,17 gün sürdüğü için 7 günlük pencereyle uyumsuzdur.
- Rapor `reconcile.due_total`, `due_in_plan`, `oldest_verified_at`, `oldest_verification_age_hours` ve `reconcile.capacity` (`runs_per_week`, `weekly_capacity`, `required_pages_per_run_for_window`, `estimated_runs_for_due`, `estimated_days_for_due`, `new_content_headroom_pages_per_week`, `fits_window_with_max_pages`) alanlarını içerir; `sync:status` son raporu gösterir.

### 4.3 Güvenli içerik kaldırma
- 5xx/429/timeout/ağ hatası, 401/403/4xx erişim bloğu, eksik/boş sitemap cevabı ve geçici yönlendirmeler (302/303/307) **asla** geçerli içeriği silmez; mevcut kayıt korunur.
- Yalnız 404/410 veya **kalıcı** yönlendirme (301/308) kaldırma için değerlendirilir. Kalıcı yönlendirmede hedef URL allowlist'li, aynı origin'de ve güncel envanterde doğrulanmışsa eski kayıt `unavailable` olur; yeni canonical URL ayrı kayıt olarak indekslenir. Hedef doğrulanamıyorsa eski kayıt korunur (`redirect_not_removed` uyarısı).
- Sitemap boş/geçersiz dönerse (`sitemap_empty_or_invalid`) veya alınamazsa (`sitemap_fetch_failed`) hiçbir silme yapılmaz.

### 4.4 Kaynak korumalı zaman bütçesi ve build
- Tek `--max-duration-ms` bütçesi fetch + normalize + record + snapshot build + validation + activation + retention aşamalarını kapsar.
- Fetch aşamasında yeni sayfa başlatma durur; build embedding blokları arasında deadline kontrol edilir; validation sonrası süre aşıldıysa aday aktive edilmez ve stage silinir.
- Snapshot build mevcut aktif snapshot'tan değişmeyen chunk vektörlerini yeniden kullanır; yalnız yeni/değişen chunk'ları yerel E5 ile embed eder; compact lexical index ve `excerpts.json` + `excerpts.bin` sidecar'ı üretir.
- Build stage `.tmp-*` dizininde yapılır; `loadSnapshot` ile checksum/size doğrulanır.

### 4.5 Doğrulama ve atomik aktivasyon
`validateSnapshotCandidate` en az şunları doğrular: manifest/checksum/boyut, vektör uzunluğu/finite/L2 normalizasyonu, embedding model/dtype/dim uyumu, doküman/URL tekilliği ve allowlist, metadata alanları, chunk bütünlüğü, `excerpts` offset/metin eşleşmesi, önceki snapshot'a göre embedding uyumu ve ani büyük doküman düşüşü (varsayılan >25 veya >%2; `--allow-large-removal` gerekir).
- Doğrulama başarısızsa stage silinir, `ACTIVE.json` değişmez, eski snapshot çalışmaya devam eder.
- Başarılıysa `ops.lock` altında stage promote edilir ve `ACTIVE.json` atomik rename ile değiştirilir. **`LAST_GOOD.json` activation sırasında yazılmaz;** yalnız çalışan runtime yeni snapshot'ı checksum doğrulamasıyla başarıyla yükleyip engine'i devraldıktan sonra güncellenir (`loadInitial` veya başarılı `reloadCandidate`). Başarısız hot reload veya eski süreç LAST_GOOD'u değiştirmez.
- Retention: taban snapshot'lar (`phase4-full-v1`, `phase3-full-v1`, `phase2-full-v1`) ve aktif/son sağlam snapshot korunur; `live-*` snapshot'lardan en yeni `--keep` (varsayılan 5) adedi tutulur; eski `.prev-*` ve `.tmp-*` artıkları temizlenir.

### 4.6 LAST_GOOD kurtarma ve hot reload
- `src/indexer/snapshot.js` `LAST_GOOD.json`'u atomik saklar.
- Sunucu açılışta `ACTIVE.json` hedefini doğrulayamazsa `LAST_GOOD.json`'daki son doğrulanmış snapshot'ı yükler ve `ACTIVE.json`'u onarır; başarılı yükleme sonrası LAST_GOOD'u doğrular. `LAST_GOOD` yalnız yeni snapshot runtime tarafından başarıyla yüklenip devralındıktan sonra ilerler.
- `src/server/runtime.js` `ACTIVE.json` değişimini `INDEX_WATCH_INTERVAL_MS` (varsayılan 30000 ms) aralıkla izler; doğrulanmış yeni snapshot'ı yükleyip `SearchEngine` referansını atomik değiştirir. Aday bozuksa generic logla eski engine aramaya devam eder. `INDEX_WATCH_ENABLED=false` ile izleme kapatılabilir.
- Rollback (`scripts/index/rollback.mjs`) `ops.lock` alır ve `ACTIVE.json`'u günceller; hot reload rollback'i restart'sız devralır ve başarılı yükleme sonrası LAST_GOOD güncellenir. Rollback sırasında runtime kapalıysa LAST_GOOD önceki kalır; sonraki başlangıç geçerli ACTIVE'i yükleyip LAST_GOOD'u günceller.

## 5. Hostinger Cron kurulumu (ayrı onay gerekir)

**Doğrulanan Hostinger değerleri (ürün sahibi hPanel, 30 Aralık 2026):** Node 24 binary `/opt/alt/alt-nodejs24/root/bin/node`; Cron Job maksimum süresi **30 dakika**; RAM limiti 6.144 MB; disk 211 GB boş; I/O 40.960 KB/s; mevcut cron'lar `Clinical Trials Sync` (30 dk) ve `PublishPilot Keepalive` (5 dk) **değiştirilmez**. Yeni DMDWarrior AI cron zamanlaması: **`17 */4 * * *`** (4 saatte bir, saat 17. dakika). Ayrıntılı preflight, seed import, ilk senkronizasyon, rollback ve 24–72 saat izleme adımları `docs/deployment/PHASE-9-LIVE-ROLLOUT.md`'dedir.

- hPanel → Advanced → Cron Jobs → Add New Cron Job ekranına girilecek komut (preflight `DATA_DIR`/`MODEL_DIR`/app root doğrulamasından sonra; parola/token gerekmez):

```bash
cd /home/u574320886/domains/ai.dmdwarrior.com/hbuilds/current && DATA_DIR=/home/u574320886/dmdwarrior-ai-runtime/local-data MODEL_DIR=/home/u574320886/dmdwarrior-ai-runtime/model-cache /opt/alt/alt-nodejs24/root/bin/node scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4 --trigger cron >> /home/u574320886/dmdwarrior-ai-runtime/local-data/jobs/cron.log 2>&1
```

- hPanel Cron Jobs ekranında **Özel / Custom** komut seçeneği kullanılır; Node.js seçeneğiyle ikinci bir hazır komut eklenmediği doğrulanır (yalnızca bir DMDWarrior AI job'u olmalı).
- Ön koşul: `DATA_DIR/jobs` dizini mevcut ve yazılabilir olmalı; `sync-live.mjs` uygulama kökünde bulunmalı (`PHASE-9-LIVE-ROLLOUT.md` §2/§4). hPanel'in gösterdiği `hbuilds/current/` ile `hbuilds/current/nodejs/` yolları preflight'ta karşılaştırılır; gerçek `APP_DIR`, içinde `package.json` + `src/` + `scripts/index/sync-live.mjs` bulunan dizindir. Yollar farklıysa tahmin etmeyin, preflight çıktısındaki mutlak yolları kullanın.
- Hostinger Cron Job'ın environment variable'ları miras almasına güvenilmez; `DATA_DIR`/`MODEL_DIR` komut içinde açıkça verilir; kullanıcı shell'i gerekmez.
- Cron job'un bitişik aralıkta ikinci kez tetiklenmesi `sync.lock` ile engellenir.
- `jobs/` altında `last-success.json` / `last-failure.json` / `latest.json` oluşur; ham kullanıcı sorgusu yazılmaz.
- Kurulum ve canlı seed yükleme ayrı açık onay gerektirir; bu oturumda yapılmadı.

## 6. İzleme, log rotasyonu ve saklama

```bash
npm run sync:status -- --data-dir "$DATA_DIR"
```

Özet: aktif snapshot + oluşturma zamanı + doc/chunk + dil/tür dağılımı + `has_excerpts`; `LAST_GOOD`; pending (add/update/remove/orphan, ilk pending zamanı); son başarılı/başarısız çalışma; cron log boyutu; job rapor sayısı.

Saklama politikası (job çalışmasında uygulanır):
- Job raporları: en yeni 200 dosya / 30 gün (aşanlar silinir; `latest.json`, `last-success.json`, `last-failure.json` korunur).
- Cron logu: 5 MB eşiğinde yerinde rotasyon; dosyanın son yarısı korunur, kalan kısım `.1` olarak saklanır, en fazla 3 yedek (`.1`–`.3`).
- Snapshot'lar: taban snapshot'lar + aktif + son sağlam + son 5 `live-*`; stale `.tmp-*` ve 7 günden eski `.prev-*` temizlenir.
- Raw fetch cache sunucuda tutulmaz; `DATA_DIR/raw` yalnızca sınırlı sitemap önbelleği içindir.

Job raporu alanları: `job_id, trigger, mode, started_at, finished_at, duration_ms, status, error_class, deadline, lock, plan, reconcile, batch, counters, failures, warnings, pending{before,after}, snapshot{needed,built,version,previous,validation,activated,embedded_chunks,reused_chunks,documents,chunks,metrics}, counts{by_locale,by_type}, resources{rss_*,cpu_*,scope}, retention, notes`.

## 7. Yerel doğrulama ve testler

```bash
npm test                         # Phase 9 unit/integration dahil
npm run lint
npm run build
npm run verify:phase9            # H1, SEO regression, sourceType, excerpt sanitization, locale/follow-ups
npm run verify:ui                # 10 dil, filtreler, follow-up tıklama, RTL, responsive, storage
npm run verify:e2e
npm run verify:deploy-safety     # build/seed paketleme kalıcı veriyi değiştirmez
npm run security:audit
npm run test:retrieval
npm run test:retrieval:holdout
npm run test:retrieval:regressions
```

Offline fixture testleri (`tests/integration/phase9-sync.test.js`, `phase9-ops.test.js`, `phase9-search.test.js`, `tests/unit/intents.test.js`, `excerpts.test.js`) yeni/updated/unchanged/deleted/multilingual içerik, lock, deadline, pending recovery, reconciliation önceliği, güvenli removal, LAST_GOOD, hot reload, validation, retention, seed non-destructive import, filtre ve follow-up davranışlarını kapsar.

## 8. Gate 9 canlı kabul prosedürü (ayrı onaylarla)

1. **Deploy onayı:** commit/push/deploy; `/health` 200. — **Tamamlandı (30 Aralık 2026): `f6e36c9`, `verify:live:phase8` 67/67 + `verify:live:phase9` 29/29 PASS.**
2. **Seed yükleme onayı:** `runtime-seed` sunucuya yüklenir, `import-seed --dry-run` sonra gerçek import; `pending`/record sayısı doğrulanır. — **Bekliyor (paket hazır; `PHASE-9-LIVE-ROLLOUT.md` §3).**
3. **Cron kurulum onayı:** hPanel'de job oluşturulur; en az bir zamanlanmış çalışma `DATA_DIR/jobs/last-success.json` ve `cron.log` ile kanıtlanır (yalnız manuel çalıştırma veya 0 değişiklik yeterli değildir). — **Bekliyor (`PHASE-9-LIVE-ROLLOUT.md` §4).**
4. **Gerçek içerik testi:** yeni yayımlanmış veya güncellenmiş gerçek DMDWarrior içeriği (canlı WP içeriği test amaçlı oluşturulmaz/değiştirilmez) cron ile keşfedilir; job raporunda added/updated > 0; yeni `live-*` snapshot aktive olur; restart/deploy olmadan `/health` yeni versiyonu gösterir; canlı `POST /api/search` bu içeriği bulur.
5. **Excerpt doğrulaması:** yeni snapshot `excerpts` sidecar'ı içerdiğinden canlı `POST /api/search` sonuçlarında `excerpt` güvenli tam cümle olarak döner (veya güvenli cümle yoksa yoktur); UI snippet'i kaynak metninden gelir. Mevcut `phase4-full-v1` sidecar içermediği için ilk `--force-rebuild` veya ilk gerçek içerik değişimiyle yeni snapshot gerekir.
6. **Rollback:** önceki snapshot + `rollback --to <önceki>` veya `ACTIVE.json`/LAST_GOOD ile doğrulanır.
7. **Kaynak tüketimi:** hPanel CPU/RAM/disk grafikleri ve job raporu `resources` alanı kontrol edilir; canlıya yük testi yapılmaz. Limit yetersizse iş durdurulur, ücretsiz alternatif raporlanır.

Bu adımlar tamamlanmadan Phase 9 "tamamlandı" ilan edilmez; kalan kontroller raporda açıkça belirtilir.
