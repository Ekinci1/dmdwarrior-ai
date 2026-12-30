# Phase 9 — Automated Knowledge Synchronization & Advanced Search Intelligence — Implementation Plan

| Alan | Değer |
|---|---|
| Phase | Phase 9 — Automated Knowledge Synchronization & Advanced Search Intelligence (ürün sahibinin yeni talebi) |
| Plan tarihi | 30 Aralık 2026 |
| Durum | **UYGULAMA ONAYLANDI — yerel geliştirme ve testler sürüyor.** Canlı seed yükleme, Cron Job kurulumu, commit, push, deploy ve canlı yapılandırma değişiklikleri için ayrı açık onay gereklidir. |
| Onay | Ürün sahibi 30 Aralık 2026'da Phase 9 kapsamını, H1 çevirilerini, 4 saatlik cron sıklığını, `excerpt`/`sourceType` API alanlarını ve §4A'daki zorunlu ek gereksinimleri onayladı. |
| Öncelik | **1) Canlı otomatik içerik indeksleme ve yeniden deploy gerektirmeyen canlı arama güncellemesi.** 2) H1 düzeltmesi. 3) Search Intelligence (intent, kaynak seçimi, kaynak pasajı, takip önerileri, filtreler). |
| Başlangıç durumu | `main` temiz; son commit'ler `f733a0f` (Header & Brand Consistency Refinement) + `94f31b6` (docs); canlı `https://ai.dmdwarrior.com` `/health` 200, `phase4-full-v1` (9.030 doc / 40.736 chunk, hybrid, modelReady true). |
| Bütçe | **0 USD ek aylık maliyet** — yeni ücretli servis/API/LLM/GPU/hosting yükseltmesi yok; mevcut local E5 + Node + Hostinger cron kullanılır. |
| Kapsam dışı | Phase 10/11, canlı WordPress içerik oluşturma/düzenleme/silme, DMDWarrior.com SEO ayarları, canlıya yük testi, ücretli yükseltme. |
| Önemli not | `AGENTS.md` şu anda "Phase 9 yasaktır" diyor. Bu belge ürün sahibinin açık talebiyle **yalnızca planlama** amacıyla hazırlandı; uygulamaya başlamadan önce ürün sahibinin Phase 9 kapsamını ve `AGENTS.md` güncellemesini onaylaması gerekir. |

---

## 1. Yönetici özeti

Phase 8 sonunda canlı sistemde çalışan arama motoru, model ve snapshot sağlamdır; ancak **canlı otomatik içerik indeksleme hattı yoktur**. Mevcut yapı taşları (sitemap envanteri, artımlı job, record store, checkpoint, lock, snapshot writer, vector reuse, yerel E5 modeli, compact lexical index) yereldir ve parçalıdır:

- `run-job.mjs` yeni/değişen sayfaları keşfedip record store'a yazabilir; ancak snapshot üretmez, doğrulamaz veya canlıya almaz.
- `build-index.mjs` snapshot üretip `ACTIVE.json`'u günceller; ancak manuel çalıştırılır, sunucudaki `DATA_DIR`/`MODEL_DIR` yollarını kullanmaz ve canlı Node süreci `ACTIVE.json` değişimini algılamaz.
- Sunucu `buildRuntime()` sırasında snapshot'ı bir kez yükler; yeni snapshot için **restart/deploy gerekir**.
- Hostinger üzerinde aktif bir cron job olduğuna dair **hiçbir kanıt yoktur**; bu ortamda hPanel/SSH/API erişimi olmadığı için canlı cron durumu doğrulanamamıştır. Mevcut dokümanlar da cron'un kurulmadığını kaydeder. Bu nedenle Gate 9 açısından cron **aktif değil** kabul edilir.

Phase 9'un kritik hedefi şudur: **DMDWarrior'a yeni bir makale, klinik araştırma, sözlük terimi veya araç sayfası eklendiğinde, manuel commit/push/deploy veya restart olmadan artımlı senkronizasyon job'u yeni içeriği keşfeder, yalnız değişen parçaları embed eder, doğrulanmış yeni snapshot'ı atomik olarak aktive eder ve çalışan Node süreci yeni snapshot'ı güvenli biçimde devralır.**

Önerilen çalışma sırası:

1. **9A — H1 düzeltmesi** (bağımsız, düşük riskli, 10 dil + SSR/client + testler).
2. **9B — Otomatik indeksleme ve canlı aktivasyon** (öncelik; cron, seed veri, `DATA_DIR` uyumu, birleşik sync job, snapshot doğrulama, hot reload, job raporları, gerçek içerik doğrulaması).
3. **9C — Search Intelligence** (deterministik intent + kaynak seçimi, kaynak pasajı, takip önerileri, arama filtreleri; mevcut E5+hybrid ve guardrail'ler korunarak).
4. **9D — Dokümantasyon, test/regression, onaylı deploy, Hostinger cron kurulumu ve canlı doğrulama.**

Her aşama ayrı onay kapısına tabidir; özellikle **cron kurulumu, canlı yapılandırma, seed/runtime yükleme, commit/push/deploy ayrı açık onay gerektirir**.

---

## 2. Başlangıç envanteri ve baseline (kanıta dayalı)

### 2.1 Git / canlı durum

| Kontrol | Sonuç | Kanıt |
|---|---|---|
| Çalışma ağacı | Temiz (`main`) | `git status --short` boş; `94f31b6` docs, `f733a0f` feat, `b0b73db` Phase 8 |
| Canlı `/health` | 200 — `status:"ok"`, `index_version:"phase4-full-v1"`, `documents:9030`, `chunks:40736`, `mode:"hybrid"`, `modelReady:true` | 30 Aralık 2026 salt-okunur GET |
| Canlı snapshot | `phase4-full-v1` (129,4 MB) | `local-data/index/snapshots/phase4-full-v1/manifest.json` |
| Rollback | `phase3-full-v1`, `phase2-full-v1`, Phase 7 kod `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60` korunuyor | `docs/deployment/ROLLBACK.md`, `PROJECT-STATUS.md` |
| Hostinger erişimi | Bu ortamda hPanel / SSH / hosting API erişimi **yok**; yalnızca HTTP gözlemi yapılabiliyor | Oturum ortamı kısıtı |

### 2.2 Mevcut test ve kalite baseline'ı (Phase 9 başlangıcı)

| Kontrol | Baseline sonuç |
|---|---|
| `npm test` (bu plan oturumunda yeniden çalıştırıldı) | **195/195 PASS** |
| `npm run verify:phase8` (son artefakt) | **119/119** + 40/40 topic query |
| `npm run verify:ui` (son artefakt) | **118/118 PASS** |
| `npm run verify:e2e` (son artefakt) | **96/96 PASS** + 25/25 kullanıcı regresyonu |
| `npm run security:audit` (son artefakt) | PASS (`npm audit` 0, secret 0, runtime outbound 0) |
| Retrieval — ana 180 (`phase7-eval-summary.json`) | hybrid: pozitif **100/100**, exact guardrail **50/50**, ilgisiz boş **10/10**, olmayan NCT **10/10**, medical advice **10/10**; p50 9,86 ms / p95 17,42 ms |
| Retrieval — holdout 40 | hybrid: **20/20** pozitif + **20/20** ilgisiz boş |
| Retrieval — regresyon 25 | **25/25** |
| Yerel browser (Phase 8 son çalışma) | LCP 56 ms, CLS 0, INP 24 ms; SSR HTML 13.911 B raw / 3.946 B gzip; CSP/JS hatası 0 |
| Yerel server belleği (Phase 8 artifact) | RSS 569–628 MB / maxRSS 586–689 MB (model + snapshot; hPanel limiti bilinmiyor) |
| Canlı yanıt süresi (Phase 8 düşük hacimli kontrol) | min 72,2 ms / medyan 82,7 ms / max 281,6 ms (ilk cold istek); yük testi değildir |
| Disk — yerel runtime | model-cache 134 MB, aktif snapshot 129,4 MB (chunks.json 43,0 MB dahil), content records 55,8 MB (9.030 dosya), raw önbellek 2.267 MB (sunucuya taşınmamalı) |

### 2.3 Mevcut otomatik indeksleme denetimi (soru-soru)

| # | Soru | Kanıta dayalı cevap | Durum |
|---|---|---|---|
| 1 | Hostinger üzerinde gerçekten aktif bir Cron Job var mı? | Bu ortamda hPanel/SSH/API erişimi yok; canlı HTTP üzerinden cron görülemez. Repo dokümanları (`PHASE-7-DEPLOYMENT-REPORT.md`, `MAINTENANCE.md`, `PROJECT-STATUS.md`) cron'un kurulmadığını söylüyor. Aktif olduğuna dair kanıt yok. | **DOĞRULANAMADI — aktif kabul edilmiyor** |
| 2 | Hangi script çalıştırılıyor? | Canlıda zamanlanmış script yok. Repoda manuel `scripts/index/run-job.mjs` (fetch/record/checkpoint) ve `scripts/index/build-index.mjs` (snapshot) var; ikisini birleştiren canlı sync script'i yok. | Eksik |
| 3 | Hangi sıklıkla çalışıyor? | Zamanlama yok. Öneri: başlangıç **4 saatte bir** (aşağıda §4.7). | Yok |
| 4 | En son başarılı çalışma ne zaman? | Canlı cron çalışması yok. Yalnızca yerel manuel job: `job-2026-12-30T11-58-46-867Z-ngh9.json`, 11:58:46–11:58:49 UTC, 9.030 skip / 0 hata (içerik değişikliği yok). Snapshot build: `phase4-full-v1`, 11:59:56 UTC. | Yalnız yerel manuel |
| 5 | En son başarısız çalışma oldu mu? | Canlı cron geçmişi yok; hPanel logu olmadan geçmiş bilinemez. Kayıtlı yerel job dosyalarında hata kaydı yok. | Doğrulanamadı |
| 6 | Yeni DMDWarrior içerikleri otomatik keşfediliyor mu? | `planIndexJob` sitemap'te yeni URL'leri `add` olarak planlıyor; `tests/integration/job.test.js` kapsıyor. Ancak canlıda çalışan job/cron ve snapshot aktarımı yok. | Yerel mantık var, canlı otomatik yok |
| 7 | Güncellenen içerikler yeniden indeksleniyor mu? | Job, `lastmod` değişince sayfayı yeniden çeker ve `content_hash` karşılaştırır; ancak `lastmod` güvenilmezse/eksikse TTL mantığı sınırlı; snapshot rebuild otomatik değil. | Yerel kısmi, canlı yok |
| 8 | Silinen içerikler doğru şekilde kaldırılıyor mu? | Sitemap'ten düşen kayıtlar fetch ile doğrulanır; 404/410/redirect → `unavailable` record (snapshot dışı); 401/403/5xx → kayıt korunur. Testli. Canlı otomatik yok. | Yerel mantık var, canlı yok |
| 9 | Yeni oluşturulan indeks canlı arama sistemine otomatik yansıyor mu? | **Hayır.** `src/server/runtime.js` snapshot'ı başlangıçta bir kez yükler; `ACTIVE.json` değişimini izlemez. Yeni snapshot için restart/deploy gerekir. | Kritik eksik |
| 10 | Manuel restart veya deployment gerekiyor mu? | **Evet, şu an gerekiyor.** Hot reload mekanizması yok. | Kritik eksik |
| 11 | `DATA_DIR` ve `MODEL_DIR` doğru kullanılıyor mu? | Sunucu runtime'ı ikisini kullanıyor. Ancak `run-job.mjs` yolları repo içi `local-data/...` olarak sabit; `build-index.mjs` `MODEL_DIR`'i dikkate alıyor fakat `DATA_DIR`'i kullanmıyor, records/index yolları repo içi varsayılan. Cron bu haliyle yanlış dizine yazar. | Düzeltilmesi gerekli |
| 12 | Runtime dosyaları yeni deployment sırasında korunuyor mu? | Tasarım gereği `DATA_DIR`/`MODEL_DIR` repo dışındaki kalıcı klasörü gösteriyor; ancak canlıdaki gerçek dizin yapılandırması ve deploy sonrası korunumu bu ortamdan doğrulanamaz. | Doğrulanamadı |

**Sonuç:** Phase 9'da yalnızca cron komutu eklemek yeterli değildir. Dört parça birlikte tamamlanmalıdır: (1) sunucuda kalıcı seed record store + doğru `DATA_DIR`/`MODEL_DIR` yolları, (2) fetch + snapshot build + doğrulama + atomik aktivasyonu tek akışta yapan artımlı sync job, (3) `ACTIVE.json` değişince snapshot'ı restart'sız devralan runtime, (4) Hostinger cron kurulumu + gerçek çalışma/gerçek içerik kanıtı.

### 2.4 Kullanıcının hPanel'de doğrulaması gereken adımlar (bu ortamda erişim yok)

1. hPanel → **Advanced → Cron Jobs**: mevcut cron listesini kontrol edin; `ai.dmdwarrior.com` veya `index` içeren bir job varsa komutunu, sıklığını ve son çalışma/log durumunu not edin (parola/token paylaşmayın).
2. hPanel → **Node.js / Web Hosting** ortam değişkenleri: `DATA_DIR`, `MODEL_DIR`, `HOST`, `PORT`, `MODEL_ENABLED`, `SEARCH_MODE` değerlerinin gerçek mutlak yollarını doğrulayın.
3. hPanel → **File Manager / Disk**: `DATA_DIR` ve `MODEL_DIR` klasörlerinin repo dışında kalıcı olduğunu, yazma izni bulunduğunu ve boş disk alanını doğrulayın.
4. Hostinger cron limitleri: minimum aralık, maksimum çalışma süresi, environment variable desteği ve Node 24 binary yolu. Bunlar bilinmeden cron komutu kesinleştirilemez.
5. hPanel kaynak limitleri (RAM/CPU/process) ve mevcut `ai.dmdwarrior.com` kullanım grafiği; hot reload + build job için bellek başlığı yeterli mi?

Bu bilgiler gelmeden canlı cron kurulumu ve Gate 9'un "canlıda gerçekten çalışıyor" kriteri tamamlanmış sayılmayacaktır.

---

## 3. Tasarım ilkeleri ve değişmeyecek sınırlar

- **Yeni üretken LLM / ücretli API yok.** E5 embedding modeli (`Xenova/multilingual-e5-small`, q8, 384 boyut) ve hibrit arama korunur; model yalnızca yerel `MODEL_DIR`'den yüklenir (`allowRemoteModels=false`).
- **Kaynak sınırları değişmez:** yalnızca yayımlanmış, izinli `https://dmdwarrior.com` içerikleri; WP REST/admin/draft/comment/private veri yok; sitemap + yayımlanmış HTML/JSON-LD/adapters kullanılır.
- **Gizlilik:** ham kullanıcı sorguları, sohbet, sağlık/genetik veriler loglanmaz/saklanmaz; localStorage yalnızca `ddw-theme`; yeni job logları yalnızca operasyonel sayaçlar/süre/hata sınıfı içerir.
- **Güvenlik:** exact-origin CORS, strict CSP, rate limit, concurrency gate, kill switch, no-store, timeout'lar, URL allowlist korunur; yeni API alanları katı doğrulanır.
- **SEO dondurulmuş:** URL yapısı, redirect'ler, canonical, hreflang, sitemap.xml, robots.txt, SSR metadata/OG/Twitter, JSON-LD ve indeksleme politikası değişmez. Yalnızca onaylı H1 metni değişir. Arama sonuçları/filtreler/sohbet URL'si oluşturulmaz.
- **Performans:** canlı sunucuya yük testi yok; tüm ölçümler yerel; Hostinger limitleri aşılmamalı; gerekirse iş durdurulup ücretsiz alternatif raporlanır.
- **Değişmez sözleşme:** sonuçlar yalnızca yüklü snapshot'tan gelir; en fazla 5 sonuç; skor/vektör/internal debug public yanıtta yok; exact NCT/ekzon/ilaç guardrail'leri korunur; tıbbi öneri/uygunluk kararı yok.

---

## 4. İş paketi 9B — Otomatik içerik indeksleme ve canlı aktivasyon (öncelik)

> Bu paket tamamlanmadan Phase 9 tamamlanmış sayılmaz. Sıra: 4.1 → 4.8.

### 4.1 Yol yapılandırması ve sunucu seed'i

**Hedef:** Runtime ve tüm indeksleme script'leri aynı `DATA_DIR` / `MODEL_DIR` sözleşmesini kullanmalı.

- Yeni ortak yardımcı (ör. `src/config/paths.js`): `resolveDataDir(env, rootDir)`, `resolveModelDir(env, rootDir)`, `resolveIndexRoot(dataDir)`, `resolveContentPaths(dataDir)`.
- `run-job.mjs`, `build-index.mjs`, yeni `sync` script'i, `verify-index.mjs`, `rollback.mjs`, `package-runtime.mjs` aynı yardımcıyı kullanacak; CLI `--data-dir` / `--model-dir` ve env desteği eklenecek. Varsayılanlar yerel geliştirmede `./local-data` ve `./model-cache` olarak kalacak.
- Sunucuya bir defalık seed (ayrı onayla, runtime paketiyle birlikte veya ayrı paketle):
  - `DATA_DIR/content/records/{type}/{locale}/*.json` (~55,8 MB, 9.030 dosya — yalnızca yayımlanmış herkese açık içerik kayıtları; secret/private veri yok),
  - `DATA_DIR/inventory/inventory.json` (mevcut envanter),
  - boş yazılabilir `DATA_DIR/content/`, `DATA_DIR/jobs/`, `DATA_DIR/raw/` dizinleri (raw önbellek sunucuda sınırlı tutulacak / isteğe bağlı).
- Seed yükleme aracı (`npm run sync:package` veya `deploy:package` seçeneği) dosya sayısı + SHA-256 manifest üretir; yükleme sonrası doğrulama adımı dokümante edilir. `records` boşsa job'un tüm 9.030 sayfayı yeniden çekmesi engellenir.
- Runtime dosyaları repo dışında kalıcı klasörde tutulmaya devam eder; deploy bu klasörü silmemelidir.

### 4.2 Birleşik artımlı sync job (`scripts/index/sync-live.mjs` + `src/indexer/sync.js`)

Tek komut, kontrollü sırayla:

1. **Lock:** `DATA_DIR/content/sync.lock` (mevcut `acquireLock`, `wx` + stale süre; ikinci çalışma exit 2, `lock_busy` raporu). Dry-run lock almaz.
2. **Sitemap + envanter:** Mevcut `collectSitemapEntries` + `buildInventory` kullanılır; sitemap'ler taze çekilir (düşük hızlı, allowlist, timeout). Envanter `DATA_DIR/inventory/` altına yazılır; önceki envanterle karşılaştırılır.
3. **Planlama:** Mevcut `planIndexJob` genişletilir:
   - yeni URL → `add`;
   - `lastmod` değişmiş veya URL değişmiş → `refresh`;
   - `lastmod` aynı → `skip` (ancak periyodik güvenlik taraması: `lastmod` güvenilmezliğine karşı ayarlanabilir TTL / örneklemeli yeniden doğrulama; varsayılan düşük maliyetli);
   - eksik URL → `verify_removed` fetch ile doğrulama; yalnız 404/410/redirect → `unavailable`; 401/403/5xx/timeout → mevcut kayıt korunur, hata sayılır;
   - yeni dil sürümü → ilgili locale URL'si sitemap'te görünürse otomatik `add`; olmayan çeviri URL'si üretilmez; canonical/hreflang yalnızca kaynaktan okunur (URL uydurulmaz).
4. **Batch fetch:** Mevcut `fetchPageOutcome` (retry + exponential backoff, timeout, max bytes, rate limiter, allowlist, manual redirect) ile `--concurrency` (öneri 2–3) ve `--rate-ms` (öneri 350–500) sınırları altında. `--max-pages` (final kapasite: 300; 9.030 doküman / 4 saatlik cron / 7 gün için bkz. §4A.2) ve `--max-duration-ms` (ör. 300.000 ms, hPanel cron limitine göre ayarlanır) ile sınırlandırılır. Checkpoint her sayfadan sonra atomik yazılır; süre dolunca yeni sayfa başlatılmaz, mevcut istekler tamamlanır, checkpoint + rapor yazılır, kalan iş bir sonraki cron çalışmasına kalır. `SIGINT`/`SIGTERM` graceful.
5. **Record store:** Değişen/yeni sayfalar `processPageToRecord` ile normalize edilir; Phase 4 adapter'ları (CT/Dictionary/Exon Tool) aynen çalışır; `content_hash` karşılaştırılır; değişmediyse yeni sürüm üretilmez. Duplicate önleme: `document_id` + normalize URL + kapsam kontrolü.
6. **Değişiklik yoksa:** Snapshot yeniden yazılmaz, sadece başarı raporu (0 değişiklik) yazılır. **Not:** yalnız "0 değişiklik" job'u yeni içerik keşfinin kanıtı sayılmaz; gerçek içerik doğrulaması §4.8'de zorunludur.
7. **Değişiklik varsa:** Aynı çalışma içinde veya ikinci aşamada (ayrı child process) snapshot build tetiklenir (§4.3).
8. **Hata yönetimi:** Kaynak sayfa hatası (transient/blocked) diğer sayfaları ve mevcut snapshot'ı etkilemez; job `failed` sayacı ile tamamlanır, snapshot yine de değişenlerle üretilebilir; kritik hata (sitemap alınamadı, record store bozuk, snapshot doğrulama başarısız) → hiçbir aktivasyon yapılmaz, eski snapshot yürürlükte kalır, exit non-zero, yapılandırılmış job raporu yazılır.

CLI taslağı:

```bash
node scripts/index/sync-live.mjs --dry-run
node scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350
```

`--dry-run` ağ üzerinden sitemap planı yapar, sayfa fetch etmez, record/snapshot yazmaz, lock almaz.

### 4.3 Artımlı snapshot build

`build-index.mjs` içindeki mantık yeniden kullanılabilir modüle (`src/indexer/snapshot-build.js`) taşınır:

- Aktif snapshot'tan (veya belirtilen `--reuse-from`) mevcut chunk vektörleri hash eşlemesiyle yeniden kullanılır (`sha256(title + "\n" + chunkText)`); **yalnızca yeni/değişen chunk'lar** yerel E5 q8 ile embed edilir. Değişmeyen içerik yeniden embed edilmez.
- Lexical index (compact BM25) her build'de yeniden üretilir (mevcut `buildLexicalIndex`; 40k chunk için yerel ~6–7 sn).
- `preparedIndexInputs` sıralaması deterministik kalır; `unavailable` kayıtlar snapshot dışında kalır.
- Snapshot sürüm adı: `live-YYYYMMDDTHHMMSSZ` (regex `[a-zA-Z0-9._-]+` uyumlu, tekil). Eski snapshot'lar silinmez; retention politikası (§4.5) uygulanır.
- Build ayrı child process'te çalışabilir (cron job'un kendisi Node süreci; sunucu app süreci ayrı). Böylece model yükleme/embedding sırasında Express event loop'u bloke olmaz. Bellek ölçümü yapılmadan canlı cron'a açılmaz (§4.9 riski).
- Build çıktısı: stage dizini + manifest + `build_metrics` (model_load_ms, embedding_ms, lexical_build_ms, reused_chunks, embedded_chunks, toplam süre, bellek örnekleri).

### 4.4 Doğrulama ve atomik aktivasyon

Mevcut `writeSnapshot` yalnızca `loadSnapshot` (checksum/size/şema) doğrulaması yapıp hemen `ACTIVE.json`'u değiştiriyor. Phase 9'da bu iki adım ayrılır: **stage → doğrula → atomik aktive**.

Yeni doğrulama modülü `src/indexer/snapshot-validation.js` en az şunları kontrol eder:

- Snapshot şeması, manifest alanları, tüm dosya SHA-256 ve byte boyutları, chunk/document sayıları.
- Embedding model kimliği, dtype, boyut (384) önceki snapshot ile uyumlu; vektör uzunluğu `chunk_count × dim × 4`; tüm değerler finite; L2 normu ~1 (tolerans).
- `document_id` ve `chunk_id` tekilliği; chunk aralıklarının ardışık/eksiksiz olması; duplicate URL/çakışan çeviri grubu kontrolü.
- URL doğrulaması: `https://dmdwarrior.com`, query string yok, allowlist dışı host yok, sayfa/araç/terim/clinical trial türleri izinli; locale 10 dil içinde.
- Metadata şeması: `trial`/`term`/`tool`/`relatedLinks` yalnızca izinli alanlar; `relatedLinks` snapshot içi doğrulanmış URL'lerle sınırlı (mevcut adapter sözleşmesi).
- Kapsam kontrolü: manifest `documents_by_locale` ve `documents_by_type` envanterle tutarlı; beklenen kayıp (verified removals) dışında ani doküman düşüşü varsa (öneri: varsayılan > %2 veya > 25 doküman) aktivasyon **durdurulur** (`--allow-large-removal` açık onayı olmadan).
- `loadSnapshot` ile tam checksum doğrulaması (mevcut davranış korunur).
- Doğrulama başarısızsa: stage dizini silinir/loglanır, `ACTIVE.json` dokunulmaz, önceki snapshot çalışmaya devam eder, job raporunda `activation:false` + doğrulama hata sınıfları yer alır.
- Başarılıysa: `ACTIVE.json` önce `ACTIVE.json.tmp-<pid>` yazılıp `rename` ile atomik değiştirilir (mevcut `activateSnapshot`); eski snapshot klasörü rollback için korunur.
- `writeSnapshot` mevcut davranışını testler için geriye uyumlu biçimde koruyabilir; sync job `activate:false` + ayrı `activateSnapshot` akışını kullanır.

### 4.5 Snapshot retention / rollback

- Varsayılan retention: taban `phase4-full-v1` + son `N=5` `live-*` snapshot (ayarlanabilir `--keep 5`). `.tmp-*` ve eski `.prev-*` artıkları başarısız build sonrası temizlenir; başarılı deploy'da silinmez.
- Rollback: `npm run index:rollback -- --list` ve `--to <sürüm>` aynen çalışır; hot reload sayesinde `ACTIVE.json` rollback'i de restart'sız devralınır (yine doğrulama sonrası). Manuel acil durumda eski snapshot + restart yolu da korunur.
- Disk bütçesi: her snapshot ~129 MB + (eğer 9C kaynak pasajı sidecar'ı eklenirse ~+43 MB); 5 live snapshot ~650–860 MB + seed 56 MB. hPanel disk limiti doğrulanmadan `keep` değeri 5'ten fazla artırılmaz.

### 4.6 Canlı hot reload (restart/deploy gerektirmeyen aktivasyon)

`src/server/runtime.js` yeniden düzenlenir:

- Yeni `RuntimeIndex` / `IndexHolder` yapısı: aktif `SearchEngine` + `snapshot` bilgisi tek bir referans olarak tutulur; `createApp`'e geçen nesne her aramada güncel engine'i çağıran ince bir proxy olur (veya `createApp` `engineProvider` destekler).
- `startServer()` modeli bir kez yükler; arama motoru oluşturulduktan sonra `INDEX_WATCH_ENABLED` (varsayılan `true`, env ile kapatılabilir) ve `INDEX_WATCH_INTERVAL_MS` (varsayılan `30000`) ile periyodik izleme başlar (timer `unref()`).
- İzleme `DATA_DIR/index/ACTIVE.json` dosyasının `mtimeMs` + boyut/içerik hash'ini karşılaştırır. Değişiklik yoksa hiçbir iş yapmaz.
- Değişiklik varsa: yeni `resolveActiveSnapshot` → `loadRuntimeSnapshot` (tüm checksum/size doğrulamaları) → yeni `SearchEngine` (mevcut yüklenmiş embedder paylaşılır, model yeniden yüklenmez) → başarılıysa referans atomik olarak değiştirilir. Devam eden aramalar kendi engine referanslarıyla tamamlanır; yeni aramalar yeni snapshot'ı görür.
- Başarısızlıkta (bozuk/yarım snapshot, eksik dosya, model uyumsuzluğu): hata sınıfı generic loglanır, eski engine aramaya devam eder; tekrar denemelerde backoff uygulanır.
- `/health` mevcut güvenli alanları korur; yeni snapshot devralındıktan sonra `index_version`, `documents`, `chunks` güncel değerleri döner. Public yanıta dosya yolu, iç içe log veya private bilgi eklenmez.
- Testler: geçici dizinde v1→v2 `ACTIVE.json` swap → hot reload sonrası arama yeni dokümanı bulur; bozuk snapshot swap → eski sürüm çalışmaya devam eder; eşzamanlı arama sırasında swap → hata yok; reload sırasında bellek/CPU ölçümü.

**Bellek riski:** Aynı anda eski + yeni snapshot yüklenirken geçici bellek artışı olabilir (mevcut runtime RSS ~570–630 MB). Uygulamadan önce yerel benchmark ile peak ölçülür; Hostinger RAM limiti yeterli değilse ücretsiz azaltma seçenekleri değerlendirilir (reload'u düşük trafikte başlatma, eski engine'i aktif arama kalmayınca bırakma, retention/küçük yardımcı yapılar, `INDEX_WATCH_ENABLED=false` geçici fallback). **Ücretli RAM yükseltmesi yapılmaz; limit yetersizse iş durdurulur ve raporlanır.**

### 4.7 Zamanlama (Hostinger Cron)

- Öneri: **başlangıç 4 saatte bir** (`0 */4 * * *`), düşük trafikli saatlerde; içerik yayın temposu ve gerçek çalışma süreleri ölçüldükten sonra 2 saatte bir seçeneği değerlendirilir. Hostinger minimum aralık/maks süre limiti bilinmeden kesinleştirilmez.
- Her çalışma bounded: `--max-pages` ve `--max-duration-ms`; kalan iş sonraki tetiklemeye devam eder (checkpoint + record store). Çakışma lock ile engellenir; timeout fetch ve job seviyesinde uygulanır; retry/backoff mevcut fetch katmanında.
- Cron komutu **gerçek mutlak yollar ve env ile** ürün sahibi tarafından hPanel'de eklenecek (bu plan aşamasında kurulmaz). Şablon:

```bash
# Yollar ve Node binary yolu hPanel'den doğrulanacak; değerler tahmin edilmeyecek.
cd <APP_DIR> && DATA_DIR=<DATA_DIR> MODEL_DIR=<MODEL_DIR> <NODE24_BIN> scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4 >> <DATA_DIR>/jobs/cron.log 2>&1
```

- Log dosyasına yalnızca structured job özeti/generic hata sınıfı yazılır; ham sorgu yoktur. Yeni ücretli izleme servisi kullanılmaz.
- Cron kurulumu ayrı açık onay gerektirir; onay sonrası ilk gerçek çalışma hPanel cron logu + `DATA_DIR/jobs/` raporu ile doğrulanır.

### 4.8 Operasyonel job raporu (monitoring)

Her çalışma `DATA_DIR/jobs/<job_id>.json` (ve `latest.json` işaretçisi) yazar; isteğe bağlı `--report-dir`:

```json
{
  "job_id": "sync-...",
  "trigger": "cron|manual",
  "mode": "incremental",
  "started_at": "...",
  "finished_at": "...",
  "duration_ms": 0,
  "status": "success|failed|interrupted|lock_busy|dry_run",
  "error_class": null,
  "lock": { "acquired": true, "stale_ms": 0 },
  "plan": { "totalInventory": 0, "add": 0, "refresh": 0, "skip": 0, "verify_removed": 0, "deferred": 0 },
  "counters": { "added": 0, "updated": 0, "removed": 0, "unchanged": 0, "kept": 0, "skipped_unchanged": 0, "failed": 0, "failed_transient": 0, "failed_blocked": 0 },
  "batch": { "max_pages": 50, "processed": 0, "remaining": 0, "duration_limit_reached": false },
  "snapshot": { "built": false, "version": null, "previous": "phase4-full-v1", "validation": { "passed": true, "checks": 0, "failed": [] }, "activated": false, "embedded_chunks": 0, "reused_chunks": 0, "documents": 0, "chunks": 0 },
  "counts": { "by_locale": {}, "by_type": {} },
  "resources": { "rss_start_mb": null, "rss_peak_mb": null, "rss_end_mb": null, "cpu_user_ms": null, "cpu_system_ms": null, "scope": "sync process only; server CPU/RAM hPanel'den" },
  "retention": { "kept": [] },
  "notes": []
}
```

Ham sorgu, sağlık verisi veya kişisel veri bu raporlara asla yazılmaz. Sunucu CPU/RAM değerleri uygulama sürecinden ölçülemez; hPanel manuel kontrolü gerekir. Public endpoint eklenmez; raporlar hPanel/File Manager veya onaylı erişimle okunur (`npm run sync:status` CLI özeti).

### 4.9 Gerçek canlı doğrulama ve kabul kriteri

- **Önce** tüm yerel fixture testleri (new/updated/unchanged/deleted/multilingual/duplicate/lock/timeout/retry/checkpoint/resume/snapshot validation/auto activation/rollback/source failure/hot reload) geçer.
- **Sonra** onaylı deploy + cron kurulumu sonrası **gerçek yayımlanmış** yeni veya doğrulanmış güncellenmiş bir DMDWarrior içeriği kullanılır (canlı WordPress içeriği test için oluşturulmaz/değiştirilmez/silinmez).
  - Mevcut aktif snapshot (`phase4-full-v1`) ile canlı sitemap/hash karşılaştırılır; fark varsa gerçek içerik olarak kullanılır.
  - Gerçek yeni/güncellenmiş içerik yoksa: fixture testleri tamamlanır, gerçek içerik doğrulaması "ilk yayımlanacak içerik için bekleyen kontrol" olarak açıkça kaydedilir; Gate 9 **tamamen tamamlandı** ilan edilmez.
  - Kabul kanıtı: cron job raporunda add/update > 0, yeni snapshot aktive, `/health` yeni `index_version`, **restart/deploy olmadan** canlı `POST /api/search` sonuçlarında yeni içerik URL'si/kaynak titri dönüyor, eski snapshot rollback için duruyor.
- Hatalı güncelleme simülasyonu (bozuk/eksik stage veya doğrulama hatası) sonrasında aktif indeksin bozulmadığı ve eski aramanın sürdüğü yerel test + onaylı canlı/rollback tatbikatıyla doğrulanır.

---

## 4A. Onaylı zorunlu ek teknik gereksinimler

Bu bölüm ürün sahibinin uygulama onayıyla plana eklenmiştir ve 9B/9C/9D için bağlayıcıdır.

### 4A.1 Durable Pending Index State

- Record store güncellendikten sonra snapshot build, validation veya activation başarısız olursa değişiklikler kaybolmaz: kayıtlar `DATA_DIR/content/records` altında kalıcıdır, `ACTIVE.json` eski snapshot'ta kalır.
- Sync job her çalışmada, sitemap değişikliği olmasa bile, record store ile aktif snapshot belgelerini (`document_id`, `content_hash`, `url`, `status`) karşılaştırarak **pending** değişiklikleri hesaplar: yeni yayımlanmış kayıt, hash/URL değişmiş kayıt, yayımdan kalkmış (`unavailable`) kayıt. Pending varsa snapshot build/validation/activation yeniden denenir; yoksa normal sitemap planı işlenir.
- Bu karşılaştırma türetilebilir ve kendi kendini onaran yapıdadır; ayrıca `DATA_DIR/content/pending.json` güncel pending özeti (sayılar + ilk/son değişiklik zamanı) atomik yazılır. Build/validate/activate başarısızsa sonraki cron aynı kayıtları tekrar dener; başarıda pending temizlenir.

### 4A.2 Periodic Full Reconciliation

- `planIndexJob`'a düşük maliyetli, checkpoint destekli periyodik yeniden doğrulama eklenir (`reconcileAfterHours`, varsayılan 168 saat / 7 gün, env/CLI ile ayarlanabilir; `last_verified_at` eski olan içerikler `reconcile_due` ile sıraya alınır).
- Öncelik sırası: (1) yeni içerik ve yeni dil sürümleri (`add`), (2) güncellenmiş/URL değişmiş/yeniden yönlendirilmiş içerik, (3) doğrulanmış silme kontrolleri, (4) periyodik reconciliation. Reconciliation işleri günlük `max-pages` bütçesini tüketmeyecek şekilde batch/limit ile aşamalı yürür; `last_verified_at` güncellenerek ilerleme checkpoint'lenir.
- **Kapasite hesabı (final):** 4 saatlik cron günde 6, haftada 42 çalışma yapar. 9.030 dokümanın 7 günde taranması için çalışma başına `ceil(9030/42) = 215` sayfa gerekir; varsayılan `--max-pages 300` ile haftalık kapasite **12.600** sayfa, full reconciliation **ceil(9030/300)=31 çalışma = 5,17 gün** sürer ve haftada **3.570 sayfa (~%28 / ~510 sayfa/gün)** yeni/güncellenmiş içerik tamponu kalır. Yeni içerik her zaman reconciliation öncesi önceliklidir; yoğun yeni içerikte reconciliation gecikmesi `reconcile.capacity` ve `sync:status` ile raporlanır. `--max-pages 50` ile kapasite 2.100/hafta (181 çalışma ≈ 30,17 gün) olduğundan 7 günlük pencereyle uyumsuzdur ve varsayılan yapılmamıştır.
- **Rapor:** bekleyen reconciliation sayısı, en eski doğrulama yaşı/gecikmesi (saat), bu çalışmada doğrulanan/atlanan sayısı, `capacity` (runs_per_week, weekly_capacity, required_pages_per_run_for_window, estimated_days_for_due, new_content_headroom_pages_per_week, fits_window_with_max_pages); `sync:status` ve job raporunda görünür. Sitemap `lastmod` eksik veya hatalı olsa dahi tüm içerik hedef süre içinde yeniden doğrulanır.

### 4A.3 Production Resource Protection

- Tek `--max-duration-ms` bütçesi tüm aşamaları kapsar: fetch + normalize + record write + snapshot build + validation + activation + retention. Her aşama başında/sonuçta kalan süre kontrol edilir; build embedding blokları arasında deadline kontrolü yapılır, süre aşılırsa stage iptal edilir ve `ACTIVE.json` değiştirilmez.
- Kaynak kullanımı: `--concurrency` (varsayılan 2), `--rate-ms` (350), batch sınırları, build ayrı child process/process içi kontrollü akış; RSS/heap/CPU `process.resourceUsage()` + `process.memoryUsage()` ile raporlanır. Hot reload tek seferde bir yükleme yapar, eski engine'i aktif arama bitene kadar bırakmaz; bellek artışı yerel benchmark ile ölçülür.
- Dış kaynaklara düşük hacimli, allowlist'li, düşük hızlı istekler yapılır; DMDWarrior.com ve üç uygulamanın performansını etkilememek için canlıya yük testi yapılmaz. Hostinger RAM/CPU/disk limiti yetersizse iş durdurulur, ücretsiz alternatifler raporlanır; ücretli yükseltme yapılmaz.

### 4A.4 Last Known Good Snapshot Recovery

- **Çalışan runtime** yeni snapshot'ı doğrulayıp engine'i başarıyla devraldıktan sonra `DATA_DIR/index/LAST_GOOD.json` atomik olarak güncellenir (`index_version`, `active`, `verified_at`). Snapshot activation (`ACTIVE.json`) tek başına LAST_GOOD'u güncellemez; başarısız hot reload eski engine'i ve önceki LAST_GOOD'u korur.
- Sunucu başlangıçta `ACTIVE.json` hedefini doğrular; eksik/bozuk/checksum hatası varsa `LAST_GOOD.json`'daki son doğrulanmış snapshot'ı yükler ve `ACTIVE.json`'u güvenli biçimde onarır. Aday snapshot yüklenemezse eski engine çalışmaya devam eder.
- `DATA_DIR/index/ops.lock` (index mutasyon kilidi) activation, rollback ve retention işlemlerini serileştirir; sync job lock'u ayrıca çakışan cron çalışmalarını engeller. Hot reload yalnız doğrulanmış tamamlanmış snapshot'ları yükler; yarım stage/`.tmp-*` dizinlerini yok sayar. Rollback retention'ın silmeyeceği şekilde aktif + son sağlam snapshot'ı korur; rollback sonrası LAST_GOOD çalışan runtime yüklemeyi tamamlayınca güncellenir.

### 4A.5 Safe Content Removal

- Geçici HTTP hataları (5xx/429/timeout/ağ), eksik sitemap cevabı, 401/403/4xx erişim blokları, geçici yönlendirmeler (302/303/307) ve kaynak erişim sorunları **asla** geçerli içeriği silmez; mevcut kayıt korunur ve hata sayılır.
- Yalnız 404/410 veya **kalıcı** yönlendirme (301/308) kanıtıyla kaldırma değerlendirilir. Kalıcı yönlendirmede hedef URL allowlist'li, aynı origin'de ve güncel envanterde doğrulanmışsa eski kayıt `unavailable` yapılır; yeni canonical URL indekslenir; iki URL aynı anda aktif snapshot'ta duplicate olarak bulunmaz (snapshot validation normalize URL tekilliğini zorlar). Hedef envanterde doğrulanamıyorsa eski kayıt korunur.
- Sitemap'in tamamı alınamazsa/boş dönerse job silme planı uygulamaz; hata raporlanır ve mevcut indeks korunur.

### 4A.6 Persistent Deployment Safety

- `DATA_DIR` (`index/`, `content/records`, `content/checkpoint`, `inventory/`, `jobs/`) ve `MODEL_DIR` repo dışında kalıcı dizinlerdir; deploy/build/start komutları yalnız uygulama kodunu günceller, bu dizinleri silmez veya üzerine yazmaz. Deploy doğrulama adımı bu dizinlerin `ACTIVE.json` snapshot'ını, record store'u, checkpoint'i, inventory'yi, model-cache'i ve job kayıtlarını koruduğunu doğrular.
- Seed paketi ayrı ve **non-destructive** çalışır: hedefte aynı dosya varsa SHA-256 eşitse atlanır; farklıysa mevcut canlı veri korunur, çakışma raporlanır; üzerine yazma yalnız açık `--overwrite-existing` ve onayla mümkündür. Seed hiçbir zaman `ACTIVE.json`'u eski bir sürümle değiştirmez.
- Deploy/seed sırasında sync job veya restart varsa index ops lock'u ile koordine edilir; `güncel snapshot` deploy paketiyle ezilmez.

### 4A.7 Log Rotation and Monitoring

- Saklama politikası: job raporları varsayılan son 200 dosya / 30 gün; cron logu boyut eşiği (ör. 5 MB) aşınca en fazla 3 döndürülmüş yedekle rotate/truncate edilir (mevcut dosya okunabilir kalır); `.tmp-*` stage dizinleri ve başarısız build artıkları temizlenir; snapshot retention taban snapshot + son 5 live snapshot; raw fetch cache isteğe bağlı ve sınırlı TTL; eski inventory yalnız son N kopya.
- `npm run sync:status` CLI aracı: son başarılı çalışma, son başarısız çalışma, bekleyen içerik/pending sayısı, reconciliation gecikmesi, aktif snapshot + belge/chunk sayısı, indeks güncelliği, son job kaynak tüketimi (RSS/CPU/süre), cron log durumu. Raporlar `DATA_DIR/jobs/` altında yapılandırılmış JSON'dur; public endpoint değildir, ham kullanıcı sorgusu içermez.

### 4A.8 Gate 9 Production Acceptance (güncellenmiş)

Phase 9 tamamlandı ilan edilmeden önce kanıtlarla doğrulanacaklar: (1) Hostinger Cron Job gerçekten aktif, (2) zamanlanmış görev başarıyla çalışmış, (3) gerçek yeni yayımlanmış veya güncellenmiş DMDWarrior içeriği keşfedilmiş, (4) içerik indekslenmiş, (5) yeni snapshot manuel müdahale olmadan devreye alınmış, (6) yeni içerik canlı AI aramasında bulunabiliyor, (7) **Relevant Source Excerpts** canlı sonuçlarda güvenli ve kaynak metninden doğrulanmış biçimde çalışıyor. Yalnız manuel script veya sıfır değişiklikli cron kaydı yeterli değildir. Canlı seed/cron/deploy ayrı onaylarla yapılır.

---

## 5. İş paketi 9A — Header H1 düzeltmesi

- Header'daki tek `<h1>` İngilizce için **kesin olarak** `AI-Powered Duchenne Information Assistant` olur.
- `DMDWarrior AI` ürün/marka adı olarak korunur (logo alt metni, varsa marka etiketi, SEO title/description ve ürün adı alanları değişmez).
- Orijinal logo, header sırası (logo → H1 → açıklama → 10 dilli dil seçici → navigasyon + Light/Dark tema toggle), ortalanmış tasarım, navigasyon linkleri, dil seçici ve RTL korunur.
- SSR (`src/server/seo.js`) ve client (`web/ui/ui-app.js` / `web/ui/ui-core.js`) aynı locale anahtarını (`headerHeadline`) kullanır; SSR HTML ve istemci sonrası H1 birebir aynıdır. Sayfada yalnızca bir H1 olur; karşılama başlığı H2 olarak kalır.
- SEO title/description/canonical/hreflang/URL/sitemap/robots/JSON-LD değişmez.
- 10 dil locale dosyasına yeni anahtar eklenir (tüm dillerde aynı anahtar seti, boş değer yok):

| Locale | Öneri |
|---|---|
| en | AI-Powered Duchenne Information Assistant |
| tr | Yapay Zekâ Destekli Duchenne Bilgi Asistanı |
| zh | AI 驱动的杜氏肌营养不良信息助手 |
| hi | AI-संचालित ड्यूशेन जानकारी सहायक |
| es | Asistente de información sobre Duchenne impulsado por IA |
| fr | Assistant d'information sur Duchenne propulsé par l'IA |
| de | KI-gestützter Duchenne-Informationsassistent |
| pt | Assistente de informações sobre Duchenne com tecnologia de IA |
| ru | ИИ-ассистент по информации о Дюшенне |
| ar | مساعد معلومات دوشين المدعوم بالذكاء الاصطناعي |

- Testler: 10 dil H1 metni, SSR/client eşleşmesi, tek H1, header sırası, RTL, tema toggle, mobile/tablet/desktop taşma yok, canonical/hreflang/sitemap regresyonu, WordPress widget uyumluluğu, browser audit + ekran görüntüsü.

---

## 6. İş paketi 9C — Advanced Search Intelligence

Tüm maddeler mevcut E5 + hibrit aramayı, eşikleri ve guardrail'leri koruyarak **deterministik** biçimde uygulanır; yeni LLM yok. Her değişiklik ana 180 + holdout 40 + regresyon 25 setlerinde re-validate edilir; kalite düşerse geri alınır.

### 6.1 Advanced Query Understanding

Yeni genişletilmiş deterministik intent analizi (`src/search/intents.js` veya yeni `query-intent.js`; 10 dil için yerelleştirilmiş ipuçları + mevcut identifier çıkarıcıları):

- Sınıflar: `general_duchenne_info`, `medical_term`, `clinical_trial_search`, `drug_treatment_search`, `research_news`, `genetic_term`, `exon_variant`, `daily_care`, `country_clinical_research`, `exact_nct`, `exact_drug_treatment` (exact ekzon ayrıca mevcut identifier filtresiyle).
- Exact NCT / ilaç alias / ekzon guardrail'leri **her şeyden önce** uygulanır; intent sınıflandırması bu token'ları değiştirmez, filtreyi gevşetmez, başka NCT/ekzon/ilaç sonucu üretmez.
- Örnekler test edilir:
  - `Türkiye'deki klinik araştırmalar` → clinical trial + country signal önceliği;
  - `CK nedir?` → dictionary/definition önceliği;
  - `Ekzon 44 delesyonu` → tool + doğrulanmış exon 44 içerikleri;
  - `Satellos hakkında son gelişmeler` → güncel araştırma makaleleri;
  - `NCT06138639` → exact trial match (mevcut davranış);
  - `How can Duchenne families manage daily care?` → yayımlanmış bakım rehberleri.
- Tıbbi teşhis/tedavi önerisi veya hasta uygunluk kararı üretilmez; `medical_advice` notice mekanizması korunur.
- Intent ağırlıkları sabit, küçük ve sınırlı (mevcut `definitionBoost` / `exonToolBoost` / `filterTrialBoost` mantığıyla aynı ölçek) tutulur; testlerle ölçülür. Aşırı karmaşık kural motoru kurulmaz.

### 6.2 Intelligent Source Selection

- Intent → kaynak türü önceliği haritası (`dictionary`, `clinical_trial`, `tool`, `article`) ile relevance gate'i geçen sonuçlara küçük tip bonusu uygulanır.
- Belirli kaynak tercih edildi diye gerçekten alakalı diğer tür sonuçlar elenmez; tip bonusu bir filtre değildir (kullanıcı filtresi ayrı §6.5).
- Hybrid ranking, semantik benzerlik, lexical eşleşme, relevance threshold, relative gap ve max 5 sonuç korunur; yetersizse sonuç doldurulmaz.
- Ölçüm: ana 180 (pozitif 100/100, exact 50/50, ilgisiz boş 10/10, absent NCT 10/10, advice 10/10), holdout 40 (20/20 + 20/20), regresyon 25 (25/25) ve yeni Phase 9 intent/source testleri.

### 6.3 Relevant Source Excerpts

- Amaç: sonuç açıklamasını (description) koruyarak, sorguya en yakın **tek** doğrulanmış kaynak bölümünden güvenli bir pasaj (`excerpt`) sunmak; yeni bilgi üretmemek.
- Teknik yaklaşım (değerlendirilen seçenek): Snapshot build sırasında chunk metinleri zaten `chunks.json`'da tutuluyor (43 MB); runtime bu dosyayı bellek tasarrufu için parse etmiyor. Build sırasında opsiyonel kompakt bir `excerpts` sidecar'ı (offset'li, lazy okunabilen chunk metin parçaları) üretilir veya chunk metni yalnızca en iyi chunk için lazy yüklenir. API sonucuna **opsiyonel** `excerpt` alanı eklenir (yalnız güvenli pasaj varsa); `description` alanı aynen kalır. Sidecar yoksa veya güvenli pasaj yoksa eski `description` davranışı/yalnız bağlantı fallback'i kullanılır.
- Seçim kuralları:
  - Yalnızca en iyi sonucun tek bir kaynak parçasından; kaynak dışı kelime/cümle eklenmez.
  - Tam cümle sınırları içinde alınır; eksik/yarım veya bağlamından koparılmış cümle gösterilmez; olumsuzluk/koşul/sınırlama ifadeleri korunur (ör. "not", "may", "only", "approved for...").
  - İstatistik/sonuç/tarih değiştirilmez.
  - Uzunluk Phase 8 kuralıyla uyumlu ≤ 240 kod noktası; `web/ui/conversation-core.js` en iyi sonuç için `excerpt` varsa onu güvenle kısaltır, yoksa mevcut description davranışına döner; kaynak URL'si ve varsa `updatedAt` gösterilmeye devam eder.
  - API `sanitizeResult` yalnız izinli alanları döndürür; iç debug/skor/vektör yok. Bu alan eklemesi geriye uyumludur (eski istemciler yok sayar); `AGENTS.md` sonuç alanları listesi uygulama onayında `excerpt` ile güncellenir.
- Testler: excerpt kaynak chunk metninin birebir alt dizisi; olumsuzlama/sınırlama korunur; yarım cümle yok; yoksa fallback; en fazla 240 kod noktası; kaynak URL/updatedAt; UI'da güvenli `textContent`.

### 6.4 Contextual Follow-up Recommendations

- Asistan yanıtının sonunda en fazla **3** ilgili takip sorusu önerilir; öneriler deterministik, yerelleştirilmiş kontrollü şablonlardan gelir (locale dosyalarında 10 dil; yeni LLM yok).
- Kaynak: mevcut doğrulanmış konu etiketleri, Duchenne Dictionary terimleri, sonuç türleri, `termName`, `nctIds`, `relatedLinks`, doğrulanmış ekzon/ilaç grupları. Örnek: `What is exon skipping?` → `What is exon 44 skipping?` / `Which exon skipping therapies are approved?` / `Are there ongoing exon skipping clinical trials?` (şablonlar ilgili terim/ekzon sonuçlarda doğrulandığında gösterilir).
- Yalnızca sonuç üretme olasılığı yüksek, sonuçlarla ilgili sorular tercih edilir; her öneri tıklanabilir buton/çip olur, tıklanınca aynı `POST /api/search` akışıyla aranır (yeni URL/query param yok).
- Kişisel/gizlilik izolasyonu: kullanıcının ham kişisel/sağlık/genetik sorgusu veya önceki kişisel bağlamı öneri üretmek için kullanılmaz; `isPersonalHealthQuery` yaklaşımı korunur; kişiselleştirilmiş tedavi/uygunluk önerisi üretilmez; öneri geçmişi saklanmaz.
- Uygulama: `web/ui/conversation-core.js` içinde saf `buildFollowUpSuggestions({response, results, locale, messages})`; `ui-app.js` mesaj sonunda erişilebilir öneri listesi render eder; `aria` etiketleri, RTL, klavye, mobil taşma yok; `ui-core.js` `mapResults` yeni öneri alanlarını güvenle işler.
- Testler: 10 dil, maksimum 3, ilgisiz/kişisel bağlamda üretilmeme, tıklama akışı, storage'a yazmama, browser audit.

### 6.5 Advanced Search Filters

- UI: composer altında kompakt, isteğe bağlı filtre şeridi (segmented chips / erişilebilir radio grubu):
  - `All Sources` (varsayılan)
  - `News & Articles`
  - `Clinical Trials`
  - `Duchenne Dictionary`
  - `Exon Deletion Tool`
- 10 dile doğal çeviri (yeni locale anahtarları); Arapça RTL; mobilde yatay kaydırılabilir kompakt satır / dar alanda taşma yok; arama kutusunun sade görünümü bozulmaz; varsayılan seçim `All Sources`.
- API: `POST /api/search` body'sine opsiyonel `sourceType` alanı eklenir (`"all"|"article"|"clinical_trial"|"dictionary"|"tool"`, varsayılan `"all"`); mevcut `{query, locale, limit}` istekleri değişmeden çalışır (geriye uyumlu). Geçersiz değer → 400 `invalid_source_type`. `ALLOWED_BODY_KEYS` güncellenir; gövde boyutu/limit sınırları korunur.
- Engine: `search(..., { sourceType })`; `"all"` dışında aday havuzu ilgili `source_type` ile sınırlanır; exact NCT/ekzon/ilaç guardrail'leri filtreden sonra da uygulanır; yetersizse sonuç doldurulmaz; max 5 korunur. Filtreleme gerçekten sonuçları etkiler.
- Durum yönetimi: seçim yalnızca sayfa JS belleğinde tutulur; URL/query/history/localStorage/sessionStorage'ya yazılmaz; New Conversation / dil değişimi / sayfa yenileme varsayılan `All Sources`'a döner. Sohbet follow-up'ları aktif filtreyi bellek içinde taşır.
- UI/SEO: filtre sonuçları için yeni indekslenebilir URL yok; SEO yapısı değişmez; sohbet deneyimi klasik arama motoruna dönüşmez.
- Testler: API backward compatibility, geçersiz filtre 400, 4 tür + all için gerçek sonuç farkı, exact guardrail + filtre, UI klavye/erişilebilirlik, 10 dil, Arapça RTL, 320/768/1280 taşma yok, storage'da filtre yok, browser audit.

---

## 7. Uygulama sırası, dosya değişiklikleri ve test planı

### 7.1 Aşamalar ve onay kapıları

| Aşama | İçerik | Onay |
|---|---|---|
| 9.0 | Plan onayı; `AGENTS.md` / `PROJECT-SPECIFICATION.md` kapsam notunun ürün sahibi tarafından güncellenmesi (Phase 9 izni + sonuç alanı `excerpt` vb.) | Ürün sahibi |
| 9A | H1 düzeltmesi + locale/testler + yerel browser audit | Yerel testlerden sonra ara rapor |
| 9B | Path config, seed paketleme, sync-live job, snapshot-build/validation/activation, retention, hot reload, job raporları, tüm fixture testleri | Yerel testlerden sonra ara rapor |
| 9C | Intent, source selection, excerpts sidecar/API/UI, follow-ups, filters, retrieval/UI testleri | Yerel testlerden sonra ara rapor |
| 9D | Dokümantasyon + tüm regression + güvenlik/performans; **commit/push/deploy onayı**; deploy sonrası **seed yükleme + cron kurulumu onayı**; gerçek içerik doğrulaması | Ayrı ayrı açık onay |

### 7.2 Planlanan yeni / güncellenecek dosyalar

**Yeni (uygulamada):**
- `docs/phases/PHASE-9-PLAN.md` (bu belge)
- `docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md` (uygulama raporu — 16 zorunlu başlık)
- `docs/deployment/AUTOMATED-INDEXING.md`
- `src/config/paths.js`
- `src/indexer/sync.js`, `src/indexer/snapshot-build.js`, `src/indexer/snapshot-validation.js`, `src/server/index-holder.js` (veya runtime içi modül)
- `scripts/index/sync-live.mjs`, `scripts/index/sync-status.mjs` (veya eşdeğer CLI)
- Testler: `tests/unit/paths.test.js`, `tests/integration/sync-job.test.js`, `tests/integration/snapshot-validation.test.js`, `tests/integration/hot-reload.test.js`, `tests/unit/intents.test.js`, `tests/integration/phase9-search.test.js`, `tests/ui/filters.test.js`, `tests/ui/follow-ups.test.js` + mevcut test güncellemeleri.

**Güncellenecek (uygulamada):**
- `src/indexer/job.js`, `scripts/index/run-job.mjs`, `scripts/index/build-index.mjs`, `scripts/index/verify-index.mjs`, `scripts/index/rollback.mjs`, `scripts/deploy/package-runtime.mjs`, `package.json`
- `src/server/runtime.js`, `src/server/app.js`
- `src/search/engine.js`, `src/search/intents.js`, (gerekirse) `src/search/query-intent.js`
- `src/server/seo.js`, `web/ui/ui-core.js`, `web/ui/ui-app.js`, `web/ui/conversation-core.js`, `web/ui/app.css`, 10 × `web/ui/locales/*.json`
- `docs/deployment/MAINTENANCE.md`, `ROLLBACK.md`, `RISK-REGISTER.md`, `DEPLOYMENT.md`, `HOSTINGER.md`
- `PROJECT-STATUS.md`, `README.md`
- `AGENTS.md` / `PROJECT-SPECIFICATION.md` yalnızca ürün sahibi onayıyla kapsam güncellemesi.

### 7.3 Test matrisi

**Automatic indexing (fixture tabanlı, offline, deterministik):**
- new content detection; updated content detection; unchanged content skipping; deleted content verification (404/410/redirect vs 401/403/5xx protection); multilingual synchronization (10 dil, eksik çeviri URL üretmeme); duplicate prevention; cron lock; timeout and retry/backoff; checkpoint and resume (`--max-pages` / kesinti sonrası); batch limit + duration limit; snapshot validation (checksum, vector dim/norm, URL, metadata, duplicate, ani düşüş); automatic live index activation; rollback; source failure recovery; hot reload (success + corrupt snapshot failure); structured job report; `DATA_DIR`/`MODEL_DIR` path uyumu; seed package checksum.
- Yerel testlerde gerçek ağ kullanılmaz; HTTP/fetch fixture'larla sahte sitemap + HTML + model (mevcut test desenleri) kullanılır; gerçek model gerektiren build testi ayrı ve yerel modelle sınırlıdır.

**Search Intelligence:**
- intent classification (11 sınıf, 10 dil örnekleri); intelligent source selection; exact NCT matching; exact exon matching; exact treatment matching; ambiguous query handling; irrelevant query rejection; relevant source excerpts; follow-up recommendations; source filtering; personal information isolation; API validation geriye uyumluluk; medical advice notice; ilgisiz/absent NCT regresyonu.

**UI & SEO:**
- yeni H1 10 dilde; SSR/client H1 eşleşmesi; tek H1; mobile/tablet/desktop; Arabic RTL; Light/Dark; reload'da tema `ddw-theme` dışında storage yok; filters/follow-ups no URL/storage; WordPress widget uyumluluğu; canonical/hreflang/sitemap/robots regression; CSP/JS hata 0; browser audit + ekran görüntüleri.

**Mevcut regression'lar (tamamı korunur):**
- `npm test` (mevcut 195 test + yeni testler), `npm run lint`, `npm run build`
- `npm run verify:phase8` (119/119 + 40/40 topic query), `npm run verify:ui` (118/118), `npm run verify:e2e` (96/96 + 25/25)
- `npm run test:retrieval` (180), `test:retrieval:holdout` (40), `test:retrieval:regressions` (25)
- `npm run verify:apps` (40/40), `npm run index:verify`, `npm run security:audit`
- Yerel `benchmark:phase6` / gerekli yeni Phase 9 resource benchmark (hot reload + sync job sırasında RSS/CPU); **canlıya yük testi yapılmaz.**

---

## 8. Riskler ve önlemler

| Risk | Etki | Önlem |
|---|---|---|
| Hostinger cron/erişim limitleri bilinmiyor (aralık, süre, env, disk) | Gate 9 canlı kriteri tamamlanamaz | Ürün sahibi hPanel doğrulaması; bounded job (`max-pages`, `max-duration-ms`); 4 saatlik başlangıç; gerekirse daha düşük sıklık; ücretli yükseltme yok |
| Sunucu RAM limiti yetersiz (runtime ~570–630 MB + build/hot reload peak) | OOM / arama kesintisi | Uygulama öncesi yerel peak ölçümü; cron build'i ayrı process ve düşük concurrency; hot reload idle/low-traffic ve tek seferlik; gerekirse `INDEX_WATCH_ENABLED=false` geçici; yetersizse durup ücretsiz alternatif raporlama |
| Seed records yüklenmezse ilk cron 9.030 sayfayı yeniden çeker | Kaynak yükü, uzun süre | `sync:package` ile seed yükleme + checksum doğrulama; seed yoksa sync job güvenli durur |
| `DATA_DIR`/`MODEL_DIR` yanlış yapılandırması | Yanlış dizine yazma / snapshot bulunamaması | Path helper + startup/CLI doğrulaması; hPanel env doğrulaması; deploy sonrası `/health` |
| Hatalı snapshot aktifleşir | Arama bozulur | Stage→validate→atomic swap; bozuk snapshot'ta eski engine korunur; retention + rollback; hot reload hata testi |
| `lastmod` güvenilmezliği / kaçırılan güncelleme | Eski içerik | `lastmod` + `content_hash` + periyodik örneklemeli yeniden doğrulama/TTL; sitemap dışı silme yalnız fetch doğrulamasıyla |
| Yeni içerik embedding kalitesi/uyumsuzluğu | Karma sonuçlar | Model/dtype/dim doğrulaması; vector reuse hash eşlemesi; retrieval regression'ları |
| Hot reload sırasında istek gecikmesi/CPU | Kısa süreli gecikme | Yeni engine hazırlanmadan swap yok; eski engine in-flight istekleri tamamlar; düşük trafik; interval ayarı |
| Filtre/öneri/pasaj özellikleri arama kalitesini düşürür | Kalite regresyonu | Deterministik, küçük ağırlıklar; 180+40+25 re-validation; düşerse geri alma; guardrail'ler öncelikli |
| Excerpt cümle bütünlüğünü/olumsuzlamayı bozar | Tıbbi yanlış anlaşılma | Tam cümle, tek kaynak, birebir alt dizi, sınırlama koruma testleri; güvenli değilse yalnız bağlantı/description fallback |
| Takip önerileri kişisel veri taşır | Gizlilik | Yalnız yayımlanmış sonuç metadata'sı; personal guard; saklama yok; testler |
| Gerçek yeni içerik bulunamazsa | Gate 9 koşullu kalır | Canlı WP içeriği oluşturulmaz/değiştirilmez; fixture testleri + "ilk gerçek içerik için bekleyen kontrol" kaydı; tamamlandı ilan edilmez |
| Yeni bağımlılık/maliyet | 0 USD hedefi ihlali | Yeni bağımlılık yok; yalnız Node built-in + mevcut bağımlılıklar; ücretli servis/API/GPU yok |

---

## 9. Dokümantasyon ve raporlama yükümlülükleri

Uygulama tamamlandığında `docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md` aşağıdaki 16 başlığı içerecek (doğrulanmamış veri tahmin edilmeden):

1. Mevcut Cron Job durumu (hPanel kanıtı veya açık kısıt)
2. Gerçek canlı indeksleme doğrulaması (job raporu + `/health` + canlı arama)
3. Cron Job çalışma sıklığı
4. Otomatik güncelleme akışı
5. Son başarılı indeksleme zamanı
6. Önceki ve sonraki indeks kapsamı
7. 10 dilde içerik sayıları
8. Kaynak türlerine göre içerik sayıları
9. Yeni/güncellenmiş gerçek içeriğin canlı arama sonucu
10. Search Intelligence test sonuçları
11. Performans ve kaynak tüketimi
12. Güvenlik ve gizlilik değerlendirmesi
13. Değiştirilen dosyalar
14. Bilinen sınırlamalar
15. Yayın ve rollback planı
16. Ek aylık işletme maliyeti (**0 USD**)

Ayrıca `docs/deployment/AUTOMATED-INDEXING.md` (mimari, komutlar, cron, doğrulama, izleme, sorun giderme), `MAINTENANCE.md`, `ROLLBACK.md`, `RISK-REGISTER.md`, `PROJECT-STATUS.md`, `README.md` güncellenecek.

---

## 10. Gate 9 kabul kriterleri — kanıt eşlemesi

| Gate 9 kriteri | Plan karşılığı | Durum (plan aşaması) |
|---|---|---|
| Yeni H1 10 dilde uygulanmış | §5, 9A | Planlandı — onay bekliyor |
| Otomatik içerik indeksleme canlıda gerçekten çalışıyor | §4.1–4.4, §4.7; hPanel cron + gerçek job raporu | Planlandı — canlı erişim/onay bekliyor |
| Yeni yayımlanan içerikler otomatik keşfediliyor ve indeksleniyor | §4.2, §4.8; gerçek içerik kanıtı | Planlandı — gerçek içerik bekliyor |
| Yeni indeks güvenli şekilde canlı aramaya yansıyor | §4.4, §4.6 hot reload + `/health` + canlı arama | Planlandı |
| Manuel deployment ihtiyacı olmadan içerik güncelleniyor | §4.6, §4.7 | Planlandı |
| Dört ana bilgi kaynağı destekleniyor | WP articles/news, CT hub, Dictionary, Exon Tool mevcut adapter + envanter | Mevcut korunur |
| Advanced Query Understanding çalışıyor | §6.1 | Planlandı |
| Intelligent Source Selection çalışıyor | §6.2 | Planlandı |
| Relevant Source Excerpts çalışıyor | §6.3, §4A.8; kaynak chunk metninden güvenli pasaj testleri + Gate 9 canlı doğrulaması | Planlandı — onaylı, uygulama sürüyor |
| Follow-up Recommendations çalışıyor | §6.4 | Planlandı |
| Advanced Search Filters çalışıyor | §6.5 | Planlandı |
| Önceki fazların tüm regression testleri başarılı | §7.3 | Baseline 195/195; uygulama sonrası yeniden |
| SEO altyapısı korunmuş | §3, §5, §6.5; canonical/hreflang/sitemap/robots testleri | Korunacak |
| Güvenlik ve gizlilik korunmuş | §3, §4.8; security audit + testler | Korunacak |
| Mevcut arama kalitesi düşmemiş | 180 + 40 + 25 re-validation | Baseline %100/100/25; korunacak |
| Ek aylık maliyet 0 USD | Yeni ücretli servis/yok; mevcut stack | 0 USD |

**Gate 9 tamamlandı olarak işaretlenmeyecek** eğer: Hostinger cron aktif değilse, en az bir gerçek başarılı çalışma kaydı yoksa, gerçek yeni/güncellenmiş içerik canlı aramada bulunmuyorsa veya hPanel CPU/RAM/disk doğrulaması eksikse. Bu durumlarda Phase 9 "koşullu / bekleyen kontrol" olarak raporlanır; Phase 10/11 oluşturulmaz.

---

## 11. Onay istenen kararlar

1. **Phase 9 kapsamı ve `AGENTS.md` istisnası:** Ürün sahibi Phase 9'u yeni onaylı faz olarak kabul ediyor ve uygulama sırasında `AGENTS.md`/`PROJECT-SPECIFICATION.md` kapsam güncellemesine izin veriyor mu? (Mevcut `AGENTS.md` Phase 9'u yasaklıyor.)
2. **H1 çevirileri:** §5 tablosundaki 10 dil metni onaylanıyor mu?
3. **Cron erişimi/doğrulaması:** hPanel'de cron var mı, yok mu; Hostinger cron limitleri ve Node 24 yolu nedir? Cron kurulumunu ürün sahibi mi yapacak yoksa onaylı bir erişim yöntemi mi sağlanacak? Parola/token sohbete yazılmayacak.
4. **Önerilen cron sıklığı:** Başlangıç 4 saatte bir mi, 2 saatte bir mi?
5. **Seed yükleme:** `DATA_DIR` altına `content/records` + envanter seed'inin bir defalık yüklenmesi onaylanıyor mu? (Sunucu disk alanı yeterli mi?)
6. **Excerpt API alanı:** Sonuçlara opsiyonel `excerpt` alanı eklenmesi (kaynak chunk metninden güvenli pasaj; `description` korunur) onaylanıyor mu?
7. **Geriye uyumluluk:** `POST /api/search` için opsiyonel `sourceType` alanı ve varsayılan `"all"` onaylanıyor mu?
8. **Uygulama sonrası kapılar:** 9A/9B/9C yerel testlerinden sonra ara rapor; commit/push/deploy ve cron/seed yükleme için ayrı ayrı açık onay; canlıya yük testi yok.

**STOP — Phase 9 planı onay bekliyor.** Bu aşamada hiçbir kod, cron, canlı yapılandırma, commit, push veya deploy işlemi yapılmadı; mevcut canlı sistem `f733a0f` / `phase4-full-v1` üzerinde çalışmaya devam ediyor.
