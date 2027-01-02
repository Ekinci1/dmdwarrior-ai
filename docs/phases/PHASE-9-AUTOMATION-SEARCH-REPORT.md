# Phase 9 — Automated Knowledge Synchronization & Advanced Search Intelligence — Uygulama Raporu

| Alan | Değer |
|---|---|
| Tarih | 30 Aralık 2026 |
| Durum | **Phase 9 kodu canlıya deploy edildi (commit `f6e36c9`, Hostinger otomatik deploy 30 Aralık 2026 ~17:03 UTC) — Gate 9 KOŞULLU.** Canlı seed yükleme, Hostinger 4 saatlik Cron Job kurulumu, hPanel kaynak doğrulaması ve gerçek yeni/güncellenmiş içerikle canlı arama kanıtı ayrı onay/doğrulama bekliyor. |
| Canlı ortam | Phase 9 kodu canlıya deploy edildi (`f6e36c9`, 30 Aralık 2026 ~17:03 UTC); snapshot hâlâ `phase4-full-v1` (9.030 doc / 40.736 chunk, `excerpts` sidecar yok). Canlı H1 10 dilde yeni başlık, filtreler/`sourceType` API ve takip önerileri aktif. Seed/cron henüz kurulmadı; canlı `excerpt` yeni snapshot ile doğrulanacak. |
| Ortam | Node v24.18.0, Windows 11; yerel runtime + yerel snapshot `phase4-full-v1`, local E5 q8 model; canlıya yük testi yapılmadı. |
| Ek maliyet | **0 USD / ay** — yeni bağımlılık, ücretli API/LLM/GPU, servis, CDN, analytics yok. |

---

## 1. Mevcut Cron Job durumu

- **Canlı Hostinger cron durumu bu ortamda doğrulanamaz:** hPanel/SSH/hosting API erişimi yoktur; mevcut repo dokümanları da cron'un kurulmadığını kaydeder. Bu nedenle Gate 9 açısından cron **aktif kabul edilmiyor**.
- Yerel `DATA_DIR/jobs/` altında yalnızca manuel job kayıtları bulunur; zamanlanmış cron çalışması yoktur.
- `npm run sync:status -- --data-dir local-data` mevcut durumu raporlar (aktif snapshot `phase4-full-v1`, `cron_log.exists=false`, `last_success=null`, `pending=null`).
- Hostinger hPanel'de yapılması gereken doğrulama adımları `docs/deployment/AUTOMATED-INDEXING.md` §5 ve `PHASE-9-PLAN.md` §2.4'tedir: hPanel → Advanced → Cron Jobs listesi, env değişkenleri (`DATA_DIR`, `MODEL_DIR`), kalıcı disk/izin, cron limitleri ve Node 24 binary yolu. Değerler tahmin edilmedi.

## 2. Gerçek canlı indeksleme doğrulaması

- **Henüz yapılmadı** (canlı seed yükleme + cron kurulumu + deploy onayı gerekir).
- Yerel fixture entegrasyon testleriyle doğrulanan akış: sitemap → artımlı fetch/record → durable pending → staged snapshot build (`excerpts` sidecar dahil) → validation → atomic `ACTIVE.json` → çalışan runtime yükleyip devraldıktan sonra `LAST_GOOD.json` → hot reload.
- Yerel doğrulama kanıtları: `tests/integration/phase9-sync.test.js` (9 test), `tests/integration/phase9-ops.test.js` (6 test), `tests/integration/phase9-search.test.js` (6 test), `tests/unit/intents.test.js` (2 test), `tests/unit/excerpts.test.js` (2 test), `tests/integration/job.test.js` (6 test) ve tüm mevcut testler.
- Gerçek canlı kabul için §9'daki prosedür uygulanacaktır: en az bir zamanlanmış cron çalışması + gerçek yeni/güncellenmiş içerik + yeni snapshot'ın manuel müdahale olmadan canlı aramaya yansıması.

## 3. Cron Job çalışma sıklığı

- **Onaylanan/final çalışma sıklığı: 4 saatte bir** (`0 */4 * * *` önerisi), düşük trafikli saat.
- Her çalışma bounded: varsayılan `--max-pages 300`, `--max-duration-ms 300000` (5 dk), `--concurrency 2`, `--rate-ms 350`, `--cron-interval-hours 4`; süre limiti fetch + build + validation + activation + retention aşamalarının tamamını kapsar. 300 sayfa/çalışma, 9.030 dokümanın 7 günlük reconciliation penceresine sığması için gereken kapasiteyle uyumludur (§17.1).
- İçerik yayın temposu ve hPanel limitleri ölçüldükten sonra 2 saatlik aralık ayrı değerlendirilebilir; cron kurulumu ayrı açık onay gerektirir.

## 4. Otomatik güncelleme akışı

1. `sync.lock` alınır; çakışan cron `lock_busy` ile reddedilir.
2. Public sitemap'ler taze okunur (allowlist, HTTPS, düşük hızlı); boş/hatalı sitemap silmeye yol açmaz.
3. Envanter `DATA_DIR/inventory/` altına yazılır; yeni/updated/unchanged/removed/reconcile planı çıkarılır (yeni/updated öncelikli).
4. Değişen sayfalar rate-limit + retry/backoff + timeout ile çekilir; record store atomik güncellenir; checkpoint her sayfadan sonra yazılır.
5. Record store ile aktif snapshot karşılaştırılarak durable pending hesaplanır (`DATA_DIR/content/pending.json` yazılır).
6. Pending/force-rebuild varsa yeni `live-YYYYMMDDTHHMMSSZ` snapshot stage edilir: değişmeyen chunk vektörleri aktif snapshot'tan yeniden kullanılır, yalnız yeni/değişen chunk'lar yerel E5 ile embed edilir, compact BM25 + `excerpts.json`/`excerpts.bin` üretilir.
7. Candidate validation (schema/checksum/URL/metadata/vektör/duplicate/excerpts/coverage drop/embedding uyumu) yapılır.
8. Geçerliyse `ops.lock` altında stage promote edilir, `ACTIVE.json` atomik değiştirilir, eski snapshot rollback için korunur. `LAST_GOOD.json` burada yazılmaz; çalışan API süreci yeni snapshot'ı checksum doğrulamasıyla başarıyla yükleyip engine'i devraldıktan sonra günceller.
9. Çalışan API süreci `ACTIVE.json` değişimini izler ve yeni snapshot'ı restart/deploy olmadan yükler; aday bozuksa eski engine ve önceki LAST_GOOD korunur.
10. Job raporu + log rotasyonu + retention uygulanır.

Ayrıntılı runbook: `docs/deployment/AUTOMATED-INDEXING.md`.

## 5. Son başarılı indeksleme zamanı

- **Canlı cron:** yok (doğrulanmadı).
- **Son yerel manuel job:** `job-2026-12-30T11-58-46-867Z-ngh9.json` — 11:58:46–11:58:49 UTC, 9.030 skip / 0 hata (içerik değişikliği yok).
- **Aktif snapshot:** `phase4-full-v1`, oluşturma 30 Aralık 2026 11:59:56 UTC. Not: bu snapshot `excerpts` sidecar'ı içermez; Phase 9 sonrası ilk `--force-rebuild` veya ilk gerçek içerik değişimiyle yeni snapshot sidecar'a sahip olur.
- Yeni sync job'un yerel fixture'lı test çalışmaları başarıyla tamamlandı (aktif snapshot'ı değiştirmeden geçici dizinlerde).

## 6. Önceki ve sonraki indeks kapsamı

- **Canlı/yerel aktif snapshot:** `phase4-full-v1` — 9.030 doküman / 40.736 chunk; 10 dil × 903 doc.
- **Yeni snapshot formatı:** aynı belge/chunk içeriği + `excerpts.json` + `excerpts.bin` sidecar (ek ~43 MB/snapshot; runtime yalnız offset tablosunu tutar, chunk metnini lazy okur).
- **Retention:** taban `phase4-full-v1`, `phase3-full-v1`, `phase2-full-v1` korunur; en yeni 5 `live-*` snapshot tutulur; aktif ve `LAST_GOOD` her zaman korunur.
- **Seed paketi:** `runtime-seed/` gitignored; `content/records` (~55,8 MB, 9.030 dosya) + `inventory/inventory.json` + SHA-256 manifest; non-destructive import.

## 7. 10 dilde içerik sayıları

Aktif snapshot (`phase4-full-v1`, doğrulanmış manifest): her dil (`en, tr, zh, hi, es, fr, de, pt, ru, ar`) **903 doc** (toplam 9.030). Yeni snapshot'lar aynı record store'dan üretilir; eksik çeviri URL'si uydurulmaz, yeni dil URL'si yalnız doğrulanmış sitemap kaydıyla eklenir.

## 8. Kaynak türlerine göre içerik sayıları

| Kaynak türü | Doküman sayısı (`phase4-full-v1`) |
|---|---|
| `article` (WordPress haber/makale) | 4.180 |
| `clinical_trial` | 520 |
| `dictionary` | 3.940 |
| `tool` (Exon Deletion Tool) | 390 |
| **Toplam** | **9.030** |

## 9. Yeni/güncellenmiş gerçek içeriğin canlı arama sonucu

- **Canlıda henüz doğrulanmadı** — deploy/cron/seed onayı gerekir.
- Yerel fixture kanıtı: `phase9-sync.test.js` "new content detected, snapshot incrementally built..." testi yeni `article:en:new-gene-therapy` içeriğini keşfedip yeni snapshot'ta aranabilir hale getirir; "durable pending" testi build hatasından sonra sitemap değişikliği olmadan kaydın yeniden işlenip aktive edildiğini doğrular.
- Gate 9 canlı prosedürü: gerçek yeni/güncellenmiş DMDWarrior içeriği (canlı WP içeriği test için oluşturulmaz/değiştirilmez) cron ile keşfedilecek; `jobs/last-success.json` + yeni `index_version` + `/health` + canlı `POST /api/search` sonucu + `excerpt` kanıtlanacaktır. Gerçek içerik yoksa fixture testleri tamamlanır, gerçek içerik doğrulaması "ilk yayımlanacak içerik için bekleyen kontrol" olarak açık kalır ve Phase 9 tamamlandı ilan edilmez.

## 10. Search Intelligence test sonuçları

| Özellik | Uygulama | Test kanıtı |
|---|---|---|
| H1 düzeltmesi | `headerHeadline` 10 dil (`en`: `AI-Powered Duchenne Information Assistant`), `productName` korunur, tek H1, SSR/client aynı, SEO metadata değişmez | `tests/ui/locales.test.js`, `server-ui.test.js`, `verify:phase9`, `verify:ui`, `verify:phase8` |
| Advanced Query Understanding | Deterministik `classifyQueryIntent` 11 sınıf; exact NCT/ilaç/ekzon çıkarıcıları öncelikli; Türkçe/10 dil ipuçları | `tests/unit/intents.test.js`, `phase9-search.test.js` |
| Intelligent Source Selection | Küçük bounded tip bonusları (clinical_trial, article, tool, dictionary); kaynakları elemez, gate/max 5 korunur | `phase9-search.test.js`, `phase9-e2e` |
| Relevant Source Excerpts | `chunks` sidecar'dan en iyi eşleşen chunk'tan tek tam cümle (`≤240` kod noktası), birebir alt dizi, olumsuzluk korunur, güvenli değilse fallback | `tests/unit/excerpts.test.js`, `phase9-search.test.js`, `api.test.js` |
| Contextual Follow-up Recommendations | 10 dilde kontrollü şablonlardan en fazla 3 öneri; yalnız doğrulanmış sonuç metadata'sı; personal sorguda boş; tıklama JS belleğinde arama | `phase9-search.test.js`, `verify:phase9`, `verify:ui` |
| Advanced Search Filters | `sourceType` (`all|article|clinical_trial|dictionary|tool`, varsayılan `all`), API geriye uyumlu, UI kompakt chip grubu, 10 dil + RTL, storage/URL yok | `api.test.js`, `phase9-search.test.js`, `verify:ui`, `phase9-e2e` |
| Retrieval regression | Phase 9 kodu + yeni `phase9-eval-v1` snapshot formatı (excerpts sidecar dahil) ile yeniden çalıştırıldı: ana 180: hybrid 100/100 pozitif, 50/50 exact, 10/10 ilgisiz boş, 10/10 absent NCT, 10/10 advice; holdout 40: 20/20 + 20/20; regresyon 25: 25/25; hybrid excerpt döndürme: 417/74/35 sonuç | `phase9-eval-summary.json`, `phase9-holdout-eval-summary.json`, `phase9-regression-eval-summary.json` (§17.4) |

## 11. Performans ve kaynak tüketimi

- **Testler (final):** `npm test` **222/222 PASS**; `npm run lint` 0 hata; `npm run build` OK.
- **Doğrulama:** `verify:phase9` **57/57 PASS**; `verify:ui` **125/125 PASS** (10 dil, filtreler, follow-up tıklama, RTL, responsive, storage); `verify:phase8` **119/119 + 40/40**; `verify:e2e` **96/96 + 25/25**; `verify:deploy-safety` PASS; `security:audit` PASS (`npm audit` 0 açık, secret 0, runtime outbound 0).
- **Retrieval (Phase 9 kodu + yeni snapshot formatı):** 180 ana + 40 holdout + 25 regresyon yeniden çalıştırıldı; hybrid kalite düşüşü yok (bkz. §17.4).
- **Browser (yerel Chrome headless):** son `verify:ui` FCP/LCP 32/32 ms, CLS 0, INP 16 ms; CSP/JS hatası 0; SSR HTML ~13,9 KB raw / ~4,0 KB gzip.
- **Full-scale yerel benchmark (9.030 doc / 40.736 chunk, 1 doküman güncellemesi simülasyonu; canlı yük testi değil):** incremental build 25,4 sn + validation 1,26 sn + promote ~0,002 sn (toplam 26,6 sn), 40.735 chunk vektörü yeniden kullanıldı / 1 chunk embed edildi; build süreci RSS tepe **846,2 MB** (başlangıç 72,5 / bitiş 536,2 MB), CPU 27,1 sn. Hot reload (çalışan runtime üzerinde) **759,8 ms**, RSS tepe **745,8 MB**, reload CPU 2,14 sn; ilk runtime başlangıcı 2,26 sn / RSS tepe 745,8 MB; yeni-format snapshot ile taze restart 2,33 sn / RSS tepe **613,1 MB**. Ayrıntı ve disk: §17.3.
- **Job raporu kaynak alanları:** her çalışmada `rss_start/peak/end_mb`, `cpu_user/system_ms`, `duration_ms`, `snapshot.metrics.phase_timings_ms/phase_rss_mb` (sync süreci kapsamı); sunucu RSS/CPU hPanel'den manuel izlenir. Canlıya yük testi yapılmadı.

## 12. Güvenlik ve gizlilik değerlendirmesi

- Yeni LLM/ücretli API yok; E5 yalnız yerel `MODEL_DIR`'den (`allowRemoteModels=false`).
- Sorgu/sohbet/kişisel/sağlık verisi loglanmaz/saklanmaz; sync job raporlarında ham sorgu yoktur (bu pipeline kullanıcı sorgusu görmez).
- UI filtreleri ve takip önerileri yalnız JS belleğinde; URL/query/history/localStorage/sessionStorage/cookie/IndexedDB'ye yazılmaz; `ddw-theme` tek istisna; personal/genetik sorgulardan takip önerisi üretilmez.
- `POST /api/search` katı doğrulama: `ALLOWED_BODY_KEYS` + `sourceType` allowlist; geçersiz → 400 `invalid_source_type`; gövde limiti/rate limit/CORS/CSP/no-store/kill switch/sunucu timeout'ları korunur.
- Excerpt yalnız yayımlanmış chunk metninden tam cümle, kaynak dışı üretim yok; `sanitizeResult` yalnız izinli alanları döndürür; skor/vektör/internal debug sızmaz.
- Safe removal: 401/403/5xx/429/timeout/temporary redirect/boş sitemap içerik silmez; kalıcı redirect yalnız envanterde doğrulanmış hedefe kaldırma yapar; validation duplicate URL'yi engeller.
- Seed non-destructive; manifest SHA-256 doğrulama; `ACTIVE`/`LAST_GOOD`/jobs/checkpoint'e dokunmaz. `.gitignore` `runtime-seed/` eklendi; secret taraması 0.

## 13. Değiştirilen dosyalar

**Yeni:**
- `docs/phases/PHASE-9-PLAN.md`, `docs/phases/PHASE-9-AUTOMATION-SEARCH-REPORT.md`, `docs/deployment/AUTOMATED-INDEXING.md`
- `src/config/paths.js`
- `src/indexer/{pending,snapshot-build,snapshot-validation,log-rotation,sync,gc}.js`
- `src/search/excerpts.js`
- `scripts/index/{sync-live,sync-status,import-seed}.mjs`
- `scripts/deploy/package-seed.mjs`
- `scripts/benchmark/{phase9-benchmark,phase9-worker}.mjs`
- `scripts/verify/{phase9-e2e,phase9-deployment-safety}.mjs`
- Testler: `tests/unit/{intents,excerpts}.test.js`, `tests/integration/{phase9-sync,phase9-search,phase9-ops}.test.js`
- Artefaktlar: `docs/phases/artifacts/phase9-e2e-report.json`, `phase9-deployment-safety.json`, `phase9-resource-benchmark.json`, `phase9-eval-summary.json`, `phase9-holdout-eval-summary.json`, `phase9-regression-eval-summary.json`

**Güncellenen:**
- `AGENTS.md`, `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `package.json`, `.gitignore`
- `src/indexer/{job,records,snapshot,snapshot-writer}.js`, `src/indexer/sources/{http,fetch-page}.js`
- `src/search/{engine,intents,lexical-index,text}.js`, `src/server/{app,runtime,seo}.js`
- `web/ui/{app.css,conversation-core.js,ui-app.js,ui-core.js}` ve 10 × `web/ui/locales/*.json`
- `scripts/index/{run-job,build-index,verify-index,rollback}.mjs`, `scripts/deploy/package-runtime.mjs`, `scripts/benchmark/evaluate.mjs`, `scripts/verify/{build-check,phase7-e2e,phase8-e2e,phase8-live-smoke,ui-browser-audit}.mjs`
- Testler: `tests/integration/{api,job}.test.js`, `tests/ui/{locales,server-ui}.test.js`
- Deployment dokümanları: `docs/deployment/{MAINTENANCE,ROLLBACK,RISK-REGISTER,DEPLOYMENT,HOSTINGER}.md`
- Artefaktlar: `docs/phases/artifacts/phase6-cost-control.json`, `phase6-security-audit.json`, `phase7-e2e-report.json`, `phase7-eval-summary.json`, `phase7-regression-eval-summary.json`, `phase8-e2e-report.json`, `phase8-ui-browser-audit.json`, `phase8-preview-*.png`

## 14. Bilinen sınırlamalar

- **Canlı Gate 9 kontrolleri bekliyor:** Hostinger Cron Job aktif değil/doğrulanmadı; canlı seed yükleme yapılmadı; Phase 9 deploy edilmedi; gerçek yeni/güncellenmiş içerikle canlı keşif/arama ve canlı `excerpt` doğrulanmadı.
- Hostinger cron/disk/RAM/CPU limitleri ve gerçek mutlak yollar hPanel'den bilinmiyor; cron komutu bu değerler olmadan çalıştırılmamalı; production readiness kontrol listesi §17.5'tedir.
- Yerel full-scale build RSS tepe noktası **846,2 MB** (ayrı sync süreci), hot reload tepe **745,8 MB**, normal API RSS ~610–653 MB; Hostinger RAM limiti ve eşzamanlı süreç davranışı doğrulanmadan canlı cron açılmamalı; limit yetersizse ücretli yükseltme değil ücretsiz azaltma/fallback gerekir.
- Mevcut `phase4-full-v1` snapshot'ta `excerpts` sidecar'ı yoktur; canlı `excerpt` için Phase 9 sonrası ilk `--force-rebuild` veya ilk gerçek içerik değişimiyle üretilen snapshot gerekir (UI o zamana kadar `description` fallback kullanır).
- Lexical-only fallback modunda (model yüklenemezse) en iyi chunk bilinemediğinden `excerpt` üretilmez; UI `description` fallback kullanır.
- Reconciliation 7 günlük pencere + 300 sayfa/çalışma kapasitesiyle 9.030 doküman için 5,17 gün sürer; yoğun yeni içerikte eski içerik doğrulaması gecikebilir (raporlarda due/age görünür).
- Job raporları sunucu CPU/RAM'ini ölçemez (yalnız sync süreci); hPanel manuel kontrolü gerekir.
- 10 dil çevirileri editoryal ana dil incelemesi yerine geçmez; yeni H1/filtre/takip metinleri için ana dil konuşuru incelemesi önerilir.

## 15. Yayın ve rollback planı

1. **Ayrı onaylarla:** commit/push → Hostinger otomatik deploy (`npm run build` / `npm run start`) → `/health` doğrulaması.
2. **Seed:** `npm run sync:package` çıktısı (`runtime-seed/`) sunucuya yüklenir; `import-seed --dry-run` sonra gerçek import; `sync:status` ile pending/record doğrulanır.
3. **Cron:** hPanel'de 4 saatlik job eklenir (`--max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4`); en az bir zamanlanmış çalışma `last-success.json` + cron.log ile doğrulanır.
4. **Gerçek içerik + excerpt:** yeni/güncellenmiş gerçek içerik cron ile keşfedilir; yeni `index_version` `/health`'te ve canlı aramada görünür; `--force-rebuild` gerekirse ayrı onayla çalıştırılır ve `excerpt` canlı doğrulanır.
5. **Rollback:** kod için önceki commit (`f733a0f`) / Hostinger deploy; snapshot için `npm run index:rollback -- --to phase4-full-v1` (veya `phase3-full-v1`) veya `ACTIVE.json`; `LAST_GOOD` çalışan runtime yüklemeyi tamamlayınca güncellenir; cron'u durdur; seed import non-destructive (mevcut record store korunur). Ayrıntı `docs/deployment/ROLLBACK.md`.
6. **Canlıya yük testi yapılmaz.**

## 16. Ek aylık işletme maliyeti

**0 USD / ay.** Yeni bağımlılık yok (mevcut `express`, `@huggingface/transformers`, ESLint), ücretli API/LLM/GPU/hosting yükseltmesi/analytics/CDN yok; model ve cron mevcut Hostinger planı içinde. Disk: base snapshot 129,4 MB + her yeni snapshot 158,2 MB (`excerpts` 28,3 MB dahil); retention taban + son 5 `live-*` ≈ 919 MB + model 134 MB + records 55,8 MB → kalıcı ~1,2 GB; build sırasında ek stage ~158 MB; hPanel disk limiti doğrulanmalıdır.

## 17. Final Pre-Deployment Verification (30 Aralık 2026)

### 17.1 Reconciliation Capacity — 9.030 doc / 4h cron / 7-day window

Hesap: 4 saatlik cron → 6 çalışma/gün → **42 çalışma/hafta**. 9.030 dokümanın 7 günde taranması için çalışma başına `ceil(9030 / 42) = 215` sayfa gerekir.

| `--max-pages` | Haftalık kapasite | Full reconciliation | 7 günlük pencere | Yeni içerik boşluğu |
|---|---|---|---|---|
| 50 (eski varsayılan) | 2.100 sayfa | 181 çalışma ≈ **30,17 gün** | UYUMSUZ | — |
| **300 (yeni varsayılan)** | **12.600 sayfa** | **31 çalışma ≈ 5,17 gün** | **UYUMLU** | **3.570 sayfa/hafta (~%28, ~510/gün)** |

- `runLiveSync` / `sync-live.mjs` varsayılanı **300** sayfaya yükseltildi; `--cron-interval-hours 4` eklendi; rapor `reconcile.capacity` alanını üretir (`runs_per_day=6`, `runs_per_week=42`, `weekly_capacity=12600`, `required_pages_per_run_for_window=215`, `estimated_runs_for_due=31`, `estimated_days_for_due=5.17`, `new_content_headroom_pages_per_week=3570`, `fits_window_with_max_pages=true`).
- **Yeni içerik önceliği korunur:** sıralama `add` (yeni/yeni dil) → `refresh` (URL/lastmod değişmiş) → `verify_removed` → `reconcile_due`; batch limiti yeni içeriği asla reconciliation arkasında bırakmaz. Yoğun yeni içerikte reconciliation gecikmesi `due_total`/`oldest_verification_age_hours` ile görünür.
- Test: `computeReconcileCapacity` birim testi 300 ve 50 senaryolarını doğrular; mevcut fixture testleri reconciliation önceliğini korur.
- Not: 300 sayfa fetch ~105 sn rate-limit + yanıt süreleri; `--max-duration-ms 300000` bütçesi fetch + build + validation + activation'ı kapsar; süre dolarsa kalan iş sonraki cron'a devredilir.

### 17.2 Last Known Good Snapshot semantics + failed hot reload/restart tests

- **Kod değişikliği:** `activateSnapshot` artık yalnız `ACTIVE.json`'u atomik değiştirir; **`LAST_GOOD.json` yazmaz.** `LAST_GOOD.json` yalnız çalışan runtime yeni snapshot'ı `loadRuntimeSnapshot` ile checksum doğrulayıp yeni `SearchEngine`'i kurup `current` referansını başarıyla devraldıktan sonra (`loadInitial` / `reloadCandidate`) atomik yazılır. Sync job/rollback da LAST_GOOD yazmaz.
- **Doğrulanan senaryolar (`tests/integration/phase9-sync.test.js`):**
  1. Sync activation sonrası `ACTIVE` yeni sürümü gösterirken `LAST_GOOD` yoktur/önceki sürümde kalır (activation tek başına güncellemez).
  2. Runtime v1 yüklenince LAST_GOOD v1 olur; `writeSnapshot v2` (activation) sonrası LAST_GOOD hâlâ v1; `checkNow()` başarılı reload sonrası v2 olur ve health v2 döner.
  3. Bozuk aday (vektör dosyası tamper + ACTIVE bozuk snapshot'a işaret ediyor): hot reload reddedilir, eski engine v2 ile aramaya devam eder, LAST_GOOD v2'de kalır.
  4. Uygulama restart: ACTIVE bozukken `buildRuntime` LAST_GOOD v2'yi otomatik yükler, ACTIVE'i v2'ye onarır, health v2; LAST_GOOD v2 kalır.
  5. Ayrı last-good recovery testi: runtime v1 çalışıp LAST_GOOD v1 yazdıktan sonra ACTIVE bozulur; yeni runtime LAST_GOOD v1 ile açılır.
- **Şeffaflık:** Sync `activate` ile runtime'ın poll aralığı (varsayılan 30 sn) arasında LAST_GOOD geçici olarak önceki sürümü gösterir; bu tasarım gereğidir (henüz runtime yükleyip devralmadı). Runtime kapalıysa sonraki başlangıç ACTIVE'i yükleyip LAST_GOOD'u günceller.

### 17.3 Full-Scale Resource Benchmark (gerçek 9.030 doc / 40.736 chunk, yerel)

Kaynak: `docs/phases/artifacts/phase9-resource-benchmark.json` (`npm run benchmark:phase9`; Node v24.18.0, i7-11800H, 16 GB RAM; **canlı/staging yük testi değildir**). Gerçek veri seti geçici dizine kopyalandı, 1 mevcut doküman güncellendi (9.030 doc / 40.736 chunk korundu), her aşama ayrı child process'te ölçüldü.

| Aşama | Süre | CPU | RSS başlangıç / tepe / bitiş | Not |
|---|---|---|---|---|
| Incremental build (1 değişen chunk, 40.735 vektör reuse) | **25,38 sn** (toplam build) | 22,4 sn user + 5,1 sn sys = **27,1 sn** | 72,5 / **846,2** / 536,2 MB | Model yükleme 1,40 sn, embedding 26 ms, lexical 9,88 sn; kayıt okuma (8 eşzamanlı) 10,23 sn; stage yazma+checksum 1,36 sn; aşama RSS: records 234 → prepare 282 → reuse 519 → lexical 679 → stage 798 MB |
| Snapshot validation | **1,26 sn** | (build sürecinde) | (build tepe değerine dahil) | 26/26 kontrol; SHA-256, URL, metadata, vektör, duplicate, excerpts, coverage drop, embedding uyumu |
| Promote | **2,3 ms** | — | — | Atomik rename; activation ayrı |
| Hot reload (çalışan runtime, model yüklü) | **759,8 ms** reload; ilk runtime başlangıcı 2,26 sn | reload **2,14 sn** CPU (toplam 5,53 sn) | 72,5 (yeni süreç) / **745,8** / 648,9 MB | Eski snapshot → yeni snapshot; restart yok; `LAST_GOOD` reload sonrası `bench-live-v1`; search öncesi/sonrası başarılı |
| Taze uygulama restart (yeni format snapshot) | **2,33 sn** | 3,45 sn | 72,5 / **613,1** / — MB | Model + snapshot + lexical; search başarılı |

**Disk:** aktif snapshot 129,4 MB; yeni snapshot **158,2 MB** (`excerpts.bin` 28,3 MB dahil); records 55,8 MB; model cache 134 MB; benchmark geçici kopya toplamı 343,4 MB (test sonrası silindi). **Yorum:** build ayrı cron sürecinde çalışır; normal API süreci ~610–653 MB. Canlıda cron sırasında API süreci de aktifse toplam bellek ihtiyacı ~1,5 GB'a yaklaşabilir; Hostinger RAM limiti ve eşzamanlılık davranışı §17.5'te doğrulanmalıdır. Ücretsiz optimizasyonlar uygulandı: paralel record okuma, streaming checksum doğrulama, GC fazları, excerpt buffer tek alloc, `loadSnapshot` streaming, `includeExcerpts:false` reuse; ücretli yükseltme yapılmadı.

### 17.4 Retrieval Regression (Phase 9 kodu + yeni snapshot formatı)

Yeni snapshot formatı gerçek record store'dan üretildi: `phase9-eval-v1` — 9.030 doc / 40.736 chunk, `manifest_files` = `documents.json, chunks.json, vectors.f32, lexical.json, lexical.bin, excerpts.json, excerpts.bin` (`has_excerpts: true`), 40.736 vektör reuse. Phase 9 koduyla üç set **yeniden çalıştırıldı** (önceki artefaktlar kanıt olarak kullanılmadı; yeni artefaktlar `docs/phases/artifacts/phase9-*.json`):

| Set | Hybrid sonuç | Holdout/regression notu | Excerpt (hybrid) |
|---|---|---|---|
| Ana 180 (`phase9-eval-summary.json`) | Pozitif **100/100**, exact **50/50** (0 yanlış), ilgisiz boş **10/10**, absent NCT **10/10**, advice **10/10**; invariant 0 ihlal; p50 10,09 ms / p95 16,06 ms | lexical 81/100 + 48/50 + 6/10; semantic 100/100 + 48/50 + 10/10 | **417 sonuç / 131 sorgu** güvenli excerpt döndürdü |
| Holdout 40 (`phase9-holdout-eval-summary.json`) | Pozitif **20/20**, ilgisiz boş **20/20**; p50 13,42 / p95 22,23 ms | lexical 19/20 + 19/20; semantic 20/20 + 20/20 | 74 sonuç / 18 sorgu |
| Regresyon 25 (`phase9-regression-eval-summary.json`) | **25/25**; p50 14,49 / p95 29,46 ms | Lexical 18/25 (lay-term), semantic 11/25; hybrid tam | 35 sonuç / 23 sorgu |

Lexical/semantic modların düşük olması önceki fazlardan bilinen davranıştır; ürün modu hybrid'dir ve tüm kabul metrikleri korunmuştur. Yeni snapshot formatıyla excerpt üretimi doğrulandı; `verify:phase9` ve `verify:ui` de güncel kodla tekrar geçti.

### 17.5 Production Readiness — Hostinger doğrulama kontrol listesi

> **Güncelleme (30 Aralık 2026):** Ürün sahibi hPanel verileriyle RAM/CPU/disk/inode/I/O/işlem/Node/cron limitleri doğrulandı; değerlendirme ve seed/cron hazırlıkları §19'da, uygulama adımları `docs/deployment/PHASE-9-LIVE-ROLLOUT.md`'dedir. Aşağıdaki liste tarihsel kontrol listesidir; kalan canlı doğrulama adımları runbook'tadır.

| # | Kontrol | Beklenen / Karar | Nasıl doğrulanır |
|---|---|---|---|
| 1 | **RAM limiti** | API normal ~610–653 MB RSS; hot reload tepe ~746 MB; sync build tepe ~846 MB (ayrı süreç). Eşzamanlı API+sync için güvenli pay **≥1,5 GB** (veya cron düşük trafikte API uyurken çalışacak şekilde planlanmalı). Limit düşükse ücretli yükseltme yok; ücretsiz azaltma/fallback değerlendirilir. | hPanel kaynak/RAM grafiği + Node app limiti; cron sonrası RSS; `sync:status` resources |
| 2 | **CPU** | Yerel build 27,1 sn CPU / 26,6 sn wall (i7-11800H); 300 sayfa fetch + build + validation `--max-duration-ms 300000` içinde kalmalı. | hPanel CPU grafiği; ilk cron `duration_ms` ve `deadline.exceeded=false`; cron max süresi |
| 3 | **Disk** | Kalıcı ~1,2 GB (base 129 MB + 5 live × 158 MB + model 134 MB + records 56 MB + inventory/jobs); build sırasında ek stage ~158 MB; yükleme için `runtime-seed` ~56 MB. En az **2 GB boş disk** önerilir. | hPanel disk kotası/kullanım; `du -sh DATA_DIR/...`; retention sonrası snapshot listesi |
| 4 | **Cron limitleri** | 4 saatlik aralık desteklenmeli; **maksimum çalışma süresi ≥ 300 sn** (veya `--max-duration-ms` buna göre düşürülür); environment variable desteği veya komutta `DATA_DIR`/`MODEL_DIR` açıkça verilebilmeli; Node 24 binary yolu bilinmeli; eşzamanlı cron kilidi (`sync.lock`) çalışmalı. | hPanel → Advanced → Cron Jobs: mevcut job listesi, min interval/max runtime/limitler; ilk manuel test çalışması |
| 5 | **Kalıcı DATA_DIR** | Repo dışında, yazılabilir, deploy/restart'ta silinmeyen dizin: `index/{ACTIVE,LAST_GOOD,ops.lock,snapshots}`, `content/{records,checkpoint,pending,sync.lock}`, `inventory/`, `jobs/`. En az 9.030 record dosyası için inode/alan yeterli. | hPanel File Manager/SFTP ile mutlak yol ve izinler; deploy sonrası `sync:status`; `verify:deploy-safety` |
| 6 | **MODEL_DIR** | `model-cache` mevcut E5 q8 dosyaları (~134 MB) kalıcı ve okunabilir; `allowRemoteModels=false`; model manifest SHA-256 doğrulanır. | `MODEL_DIR` env değeri; `npm run verify:model`; `sync:status` |
| 7 | **Node.js / app ayarları** | Node 24; Build=`npm run build` (veya `npm ci`), Start=`npm run start`, entry `src/server/index.js`; `HOST=0.0.0.0`, `PORT`, `DATA_DIR`, `MODEL_DIR`, `MODEL_ENABLED=true`, `SEARCH_MODE=hybrid`, `ALLOWED_ORIGINS=https://dmdwarrior.com`. | hPanel Node.js ayarları ve env listesi; `/health` 200 |
| 8 | **Deploy kalıcılığı** | Deploy/build yalnız uygulama kodunu günceller; `DATA_DIR`/`MODEL_DIR` içeriğini silmez/ezmez; seed non-destructive. | Deploy öncesi/sonrası `sync:status` + `ACTIVE.json`/record hash; `verify:deploy-safety`; asla repo içine seed/runtime koymama |
| 9 | **Cron kurulumu (ayrı onay)** | Job komutu `cd <APP_DIR> && DATA_DIR=... MODEL_DIR=... <NODE24_BIN> scripts/index/sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4 --trigger cron >> <DATA_DIR>/jobs/cron.log 2>&1`; ilk çalışmada `last-success.json`, cron.log ve `reconcile.capacity` doğrulanır. | hPanel Cron Jobs; `npm run sync:status`; `DATA_DIR/jobs/last-success.json` |
| 10 | **Gate 9 gerçek içerik** | Zamanlanmış cron gerçek yeni/güncellenmiş DMDWarrior içeriğini keşfeder; job raporunda added/updated > 0; yeni `live-*` snapshot aktive olur; restart/deploy olmadan `/health` yeni sürüm; canlı `POST /api/search` yeni içeriği bulur; `excerpt` canlı doğrulanır. | `sync:status`, `last-success.json`, `/health`, canlı arama, `phase9-live-*` smoke; gerçek içerik yoksa Gate 9 şartlı kalır |
| 11 | **Geri dönüş / güvenlik** | `rollback --to phase4-full-v1` + cron durdurma; kill switch; hPanel CPU/RAM/disk 24–72 saat izleme; canlıya yük testi yok; ek maliyet 0 USD. | `ROLLBACK.md`, `MAINTENANCE.md`, `AUTOMATED-INDEXING.md`; onaylı bakım penceresi |

**Sonuç:** 1–4 numaralı final kontroller (reconciliation kapasitesi, LAST_GOOD semantiği + başarısız hot reload/restart testleri, full-scale resource benchmark, Phase 9 retrieval regression) **tamamlandı ve başarılı**. 5 numaralı production readiness listesi için hPanel/SSH/API erişimi bu ortamda yok; RAM/CPU/disk/cron limitleri ve kalıcı DATA_DIR yolları ürün sahibi tarafından §17.5 kontrol listesine göre doğrulanmalıdır. **Phase 9 kodu onayla deploy edildi; Gate 9, gerçek yeni/güncellenmiş içerik zamanlanmış cron ile canlı aramaya yansımadan tamamlandı ilan edilmeyecek.**

## 18. Production Deployment Kaydı (30 Aralık 2026)

- **Commit/push/deploy:** Kod commit'i `f6e36c9` (`feat: implement Phase 9 automated knowledge sync and search intelligence`) `origin/main`'e push edildi; Hostinger otomatik deploy tamamlandı; canlı yeni sürüm 30 Aralık 2026 ~17:03 UTC'de doğrulandı (deploy sırasında kısa `503 initializing`, ardından `200`).
- **Canlı `/health`:** `200` — `index_version:"phase4-full-v1"`, `documents:9030`, `chunks:40736`, `mode:"hybrid"`, `modelReady:true`. Snapshot değişmedi; `phase4-full-v1` `excerpts` sidecar içermediği için canlı `excerpt` şu an yoktur (UI `description` fallback kullanır; yeni snapshot ilk `--force-rebuild`/içerik değişimiyle gelir).
- **Canlı doğrulama (read-only, düşük hacimli; yük testi değil):**
  - `npm run verify:live:phase8` (`phase8-live-smoke.json`): **67/67 PASS** — 10 dil landing, yeni H1 (`AI-Powered Duchenne Information Assistant` + 9 dil), canonical/hreflang, robots/sitemap, redirect/404, CORS/static, exact NCT/exon, 25 regresyon.
  - `npm run verify:live:phase9` (`phase9-live-smoke.json`): **29/29 PASS** — 10 dil H1/header sırası/SEO korunması, robots/sitemap, `/ui/locales/en.json` Phase 9 anahtarları, client bundle filtre/öneri varlığı, `POST /api/search` baseline + `sourceType` (`clinical_trial`, `dictionary`, `no_results`), geçersiz `sourceType` 400, advice notice, absent NCT boş, allowlist URL/alan gizliliği.
  - Canlı rate limit (60/60 sn) doğrulandı: kısa aralıkta tekrarlanan istekler `429 rate_limited` döndü; smoke script'i `Retry-After` ile düşük hacimli davranacak şekilde güncellendi, ardından testler geçti. Bu güvenlik davranışının beklenen sonucudur; ham sorgu loglanmadı.
- **Hostinger kapasite doğrulaması:** hPanel/SSH/API erişimi bu ortamda olmadığı için RAM/CPU/disk/cron limitleri ve `DATA_DIR`/`MODEL_DIR` mutlak yolları **doğrudan doğrulanamadı**; HTTP yanıtları bu değerleri yayınlamıyor. §17.5 kontrol listesi ürün sahibi doğrulamasına açıktır. **Canlı seed yükleme ve Cron Job kurulumu, kaynak yeterliliği doğrulandıktan sonra ayrı onayla yapılacak; bu işlemler henüz yapılmadı.**
- **Rollback:** Kod geri dönüşü Phase 8 `f733a0f` commit'ine (veya Hostinger önceki başarılı sürüme); snapshot `phase4-full-v1` değişmedi; Phase 7 `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60` yedek hedef korunuyor. Seed/cron kurulmadığı için veri geri dönüşü gerekmiyor; `LAST_GOOD.json` runtime yüklemesiyle güncel.
- **Phase 10 backlog:** Majör olmayan iyileştirmeler `docs/phases/PHASE-10-BACKLOG.md` dosyasına kaydedildi; Phase 10 başlatılmadı, hiçbir maddesi uygulanmadı.
- **Ek maliyet:** 0 USD; hosting paketi yükseltmesi yapılmadı; diğer DMDWarrior uygulamalarına dokunulmadı; canlıya yük testi yapılmadı.

## 19. Hostinger Resource Verification & Final Pre-Seed Preparation (30 Aralık 2026)

**Ürün sahibi hPanel verileri:** Cloud Professional; 9 aktif site; **RAM limiti 6.144 MB** (ortalama 736 MB, gözlenen maksimum 1.613 MB); CPU ortalama %3 / maksimum %13; **disk 250 GB toplam / 39 GB kullanılan / 211 GB boş**; inode 3.000.000 limit / 812.529 kullanılan; I/O 40.960 KB/s; maksimum işlem 400; Node.js 24; Node binary `/opt/alt/alt-nodejs24/root/bin/node`; cron max süre **30 dakika**. Mevcut cron'lar (`Clinical Trials Sync` 30 dk, `PublishPilot Keepalive` 5 dk) değiştirilmeyecek. DMDWarrior AI için önerilen yeni cron: **`17 */4 * * *`**.

**Yeterlilik değerlendirmesi:** Yerel full-scale ölçümlerle karşılaştırıldığında kaynaklar yeterlidir: normal API ~610–656 MB + sync build tepe 846 MB + hot reload tepe 746 MB, eşzamanlı ~1,5–1,7 GB < 6.144 MB; disk ihtiyacı kalıcı ~1,2 GB + stage ~158 MB + seed ~60 MB, 211 GB boş disk ve ~2,19 M boş inode yeterli; build ~5 dk bütçe 30 dk cron limitinin çok altında; I/O limiti 40 MB/s, ~158 MB snapshot yazma/okuma ve build karışık I/O'su için yeterli (throttle olursa build 5 dk deadline ile sınırlı). Hosting yükseltmesi gerekmez; ek maliyet 0 USD.

**Hazırlananlar (canlıya uygulanmadı):**
- **Seed paketi:** `runtime-seed/` — 9.031 dosya, 62.212.919 bayt (~59,3 MB); `SEED-MANIFEST.json` SHA-256 `8f8d02a893b3941c02ef4964382d03c4f6467d9d5f39acf1f3aa3f925f50b1d1`; yerel doğrulama 9.031/9.031 PASS. Yükleme için `local-data/runtime-seed.zip` — 23.893.175 bayt, SHA-256 `9e3eb651b4dbb52753e87bc58f3da6a7f7384ae63700d4624c2e3ef4cde27328` (gitignored). Seed yalnız yayımlanmış public record'lar + inventory içerir; `ACTIVE`/model/jobs/secret yok.
- **Runbook:** `docs/deployment/PHASE-9-LIVE-ROLLOUT.md` — kalıcı `DATA_DIR`/`MODEL_DIR` doğrulama + izin + deployment güvenliği adımları; seed upload/checksum/dry-run/import komutları; hPanel Cron Job ekranına girilecek tam komut (`17 */4 * * *`); ilk senkronizasyon (dry-run → `--force-rebuild` ile excerpt sidecar'lı ilk `live-*` snapshot → cron) prosedürü; snapshot/kod/seed rollback; 24–72 saat RAM/CPU/disk/arama izleme planı ve alarm eşikleri.
- **Zip içerik doğrulaması:** `local-data/runtime-seed.zip` 9.032 dosya girdisi içerir (9.031 manifest dosyası + `SEED-MANIFEST.json`); manifest dışı dosya/klasör yoktur; zip kökü `runtime-seed/`. Yerel checksum dosyası `local-data/runtime-seed.zip.sha256` (gitignored).
- **Cron komutu için yol notu:** Mevcut dokümanlardaki `/home/u574320886/dmdwarrior-ai-runtime` ve Hostinger app root `/home/u574320886/domains/ai.dmdwarrior.com/hbuilds/current` preflight komutlarıyla doğrulanacak; farklıysa runbook'taki gerçek mutlak yollar kullanılacak (tahmin yok). hPanel'e girilecek tek satırlık komut §4'te verilmiştir (mutlak yollar; `--trigger cron`). **Zorunlu kontrol:** hPanel'in gösterdiği `hbuilds/current/` ile `hbuilds/current/nodejs/` yolları `ls -la` + `find .../scripts/index/sync-live.mjs` ile karşılaştırılır; gerçek `APP_DIR` içinde `package.json`, `src/` ve `scripts/index/sync-live.mjs` bulunan dizindir. Cron Jobs ekranında **Custom/Özel** komut kullanılır; Node.js seçeneğiyle ikinci hazır komut eklenmediği doğrulanır.

**Canlı öncesi doğrulama komutları (onay sonrası sırayla):** (1) §2 preflight + backup; (2) upload sonrası `sha256sum runtime-seed.zip` → `9e3eb651b4dbb52753e87bc58f3da6a7f7384ae63700d4624c2e3ef4cde27328`; (3) extract sonrası manifest doğrulaması → `checked 9031 bad 0`; (4) `import-seed --dry-run` → `invalid: []`, `conflicts_preserved: 0`; (5) `sync-live --dry-run` → `status:"dry_run"`; (6) onaylı gerçek `import-seed`; (7) onaylı `sync-live --force-rebuild` → yeni `live-*` + `excerpt` sidecar + `/health` yeni `index_version`; (8) hPanel cron `17 */4 * * *`; (9) ilk zamanlanmış çalışma + 24–72 saat izleme.

**Final production rollout onayı (30 Aralık 2026):** Ürün sahibi doküman commit/push, preflight+backup, DATA_DIR/MODEL_DIR doğrulaması, seed upload/checksum/dry-run/import, ilk `sync-live --force-rebuild`, yeni snapshot/hot reload/LAST_GOOD/health/canlı excerpt doğrulaması, `17 */4 * * *` Custom Cron Job kurulumu, ilk zamanlanmış çalışma doğrulaması ve 24–72 saat izlemeyi onayladı. Zorunlu kontroller: `hbuilds/current/` vs `hbuilds/current/nodejs/` yol farkı preflight'ta doğrulanıp gerçek `APP_DIR` kullanılır; cron için hPanel'de **Custom/Özel** seçeneği kullanılır ve Node.js seçeneğiyle ikinci komut eklenmediği kontrol edilir; her adım başarılı olmadan sonrakine geçilmez; başarısızlıkta mevcut sağlam sistem korunur; diğer cron job'lara ve DMDWarrior uygulamalarına dokunulmaz; ek maliyet 0 USD; canlıya yük testi yapılmaz; Phase 10 başlatılmaz. Bu ajan ortamında sunucu erişimi olmadığı için canlı adımlar ürün sahibi tarafından runbook sırasıyla hPanel/SSH üzerinden uygulanır. **Manuel force-rebuild Gate 9 kabulü sayılmaz; Gate 9 gerçek yeni/güncellenmiş içeriğin zamanlanmış cron ile otomatik indekslenip canlı aramaya yansıması ve canlı excerpt kanıtıyla kapanır.**

**Canlı doğrulama güncellemesi (30 Aralık 2026, ürün sahibi):** Canlı `/health` 200, `modelReady:true`, hybrid search ve snapshot **`live-20261230T183009Z`**. Canlıda `/` açılışında zaman zaman `{"status":"error","error":"service_unavailable"}` JSON'u gözlendi; kök nedeni ve yerel düzeltmesi §20'dedir (commit/push/deploy onayı bekliyor). Gate 9 hâlâ gerçek yeni/güncellenmiş içerik + zamanlanmış cron kanıtı bekliyor.

## 20. Production Availability Fix — Cold Start / Preparing State (30 Aralık 2026)

### 20.1 Sorun
Canlıda `https://ai.dmdwarrior.com/` açılışında zaman zaman `{"status":"error","error":"service_unavailable"}` JSON'u görülüyordu; `/health` ise 200, `modelReady:true`, hybrid ve `live-20261230T183009Z` snapshot doğruluyordu. Kod incelemesinde eski `startServer()` bootstrap middleware'i (`src/server/runtime.js` eski satır 259–270) `readyApp` oluşana kadar `/health` dışındaki **tüm** istekleri (`/`, 10 SSR landing, `/ui/*`, `/embed/*`, `/robots.txt`, `/sitemap.xml`, `/api/search`) 503 JSON ile yanıtlıyordu.

### 20.2 Kök neden analizi
- **Birincil (kanıtlı): Hostinger idle/restart penceresi + bootstrap JSON duvarı.** Hostinger 5 dakika istek gelmezse Node sürecini kapatır; sonraki istekte süreç yeniden başlar (yerel taze restart ~2,33 sn: model yükleme ~1,4 sn + snapshot/lexical; Hostinger CPU/I/O ile daha uzun olabilir). Bu pencerede tarayıcının `/` ve `/ui/*` istekleri `readyApp` yerine bootstrap middleware'e düşüyor ve ham 503 JSON alıyordu. `/health` hazır olduktan sonra 200 döndüğü için sorun aralıklı görünüyordu.
- **İkincil:** `/api/search` hazır değilken de aynı `service_unavailable` kodunu dönüyordu; UI `classifyHttpError` 503'ü generic server error sayıp yerelleştirilmiş "hazırlanıyor" durumu göstermiyordu.
- **Hot reload:** `createIndexHolder` aday snapshot'ı doğrulayıp yeni `SearchEngine`'i kurmadan `current`'ı değiştirmiyor; hatalı adayda eski engine hizmet vermeye devam ediyor. Hot reload ölçümü 759,8 ms / RSS tepe 745,8 MB; normal API ~610–656 MB, build ayrı süreç 846 MB; Hostinger RAM limiti 6.144 MB. Hot reload 503 JSON kaynağı değildir (event loop ~0,76 sn bloke olabilir; kısa yavaşlama); eski engine koruma davranışı korunup testle güvenceye alındı.
- **Startup failure:** Snapshot/LAST_GOOD yoksa eski bootstrap sonsuza kadar `service_unavailable` (tüm sayfalar) / `unavailable` health dönüyordu; gerçek hata ile geçici init ayrımı yoktu.
- **RAM/model:** Model yüklenemezse lexical fallback zaten vardı (~253 MB; test); availability sorunu bellek kaynaklı OOM kanıtı değildir. Hostinger console log ile restart nedeni ayrıca izlenmeli (P10-19).

### 20.3 Çözüm
- **Tek Express app ilk istekten itibaren:** `startServer()` bootstrap middleware kullanmıyor; `createApp` ilk istekten önce oluşturulup port hemen dinleniyor. `/`, 10 SSR landing (logo/H1/nav/dil seçici/tema seçici), `/robots.txt`, `/sitemap.xml`, `/ui/*`, `/embed/*`, `/preview/wordpress` model/index yüklenirken de 200 döner; SEO/CSP/CORS/X-Robots/security başlıkları aynıdır.
- **Readiness state machine (`createRuntimeController`):** `starting | loading_model | loading_index | ready | failed` + `modelReady`.
  - Hazır `/health`: 200 `{status:"ok", service, index_version, documents, chunks, mode, modelReady}` (değişmedi).
  - Initializing `/health`: 503 `{status:"initializing", service:"dmdwarrior-ai", ready:false, phase, modelReady}` + `Retry-After: 5`.
  - Failed `/health`: 503 `{status:"unavailable", service:"dmdwarrior-ai", ready:false, phase:"failed", modelReady}` + `Retry-After: 30`.
  - `KILL_SWITCH=true`: mevcut 200 `status:"disabled"` davranışı korunur.
- **`/api/search`:** hazır değilken 503 `{status:"error", error:"service_initializing"}` + `Retry-After: 5`; gerçek startup failure 503 `{status:"error", error:"service_unavailable"}` + `Retry-After: 30`; mevcut 429, queue `server_busy`/`service_timeout`, engine 503, `service_disabled` ve CORS `Retry-After` expose davranışları korunur.
- **Model fallback:** model yüklenemezse startup failure sayılmaz; lexical-only ile `ready` olunur (`modelReady:false`, `/health` mode lexical, arama `modelFallback:true`).
- **Hot reload:** aday snapshot yüklenirken/doğrulanırken eski engine servis eder; bozuk aday reddedilir, eski engine ve LAST_GOOD korunur; yeni engine hazır olunca atomik swap.
- **UI (10 dil):** yeni `assistantPreparing` ve `errorStarting` anahtarları; `service_initializing` yanıtında `role="status"` spinner + yerelleştirilmiş hazırlanıyor mesajı; `Retry-After` (1–5 sn cap) ile en fazla 2 otomatik deneme (toplam 3 istek), sonra `errorStarting` + Try again butonu — sonsuz yükleme yok; `service_unavailable` auto-retry olmadan `errorServer` + retry gösterir. Metinler yalnız locale JSON'dan, DOM API/textContent, storage/URL/query değişikliği yok.
- **`engineProxy`:** hazır değilken TypeError yerine `service_not_ready` fırlatır (app readiness kontrolü zaten 503 döner).

### 20.4 Testler ve doğrulama (yerel)
- `npm test`: **231/231 PASS** (önceki 222 + 9 yeni: availability 5 + ui-core 2 + dry-run 2).
  - Yeni `tests/integration/phase9-availability.test.js` (5): **cold start** (10 dil SSR/asset/SEO 200 + `/api/search` 503 service_initializing + `/health` 503 initializing; gate açılınca ready + arama), **delayed initialization** (model fazı loading_model; `startServer` listen < 5 sn; ready sonrası health hybrid + arama), **model fallback** (model yüklenemezse lexical ready), **failed initialization** (eksik snapshot: `/health` 503 unavailable + Retry-After 30, `/api/search` 503 service_unavailable + Retry-After 30, sayfalar 200 HTML), **hot reload** (yavaş aday sırasında eski engine v1 hizmet; başarılı swap v2; bozuk aday reddi v2/LAST_GOOD korunur).
  - `tests/ui/ui-core.test.js`: `service_initializing → initializing`, `errorStarting`, `parseRetryAfterMs` clamp/fallback, `preparingRetryDelayMs` bounded (max 2) ve `service_unavailable` için auto-retry yok.
  - `tests/ui/locales.test.js`: 10 dilde `assistantPreparing` + `errorStarting` dolu/lokalize; `tests/integration/api.test.js` health initializing sözleşmesi güncellendi.
  - `tests/unit/sitemaps.test.js`: `collectSitemapEntries saveCache:false` hiç cache dosyası yazmaz, default `saveCache` yazar; `tests/integration/phase9-sync.test.js`: dry-run `saveCache:false` iletir, `DATA_DIR/raw` ve `jobs` oluşmaz.
- `npm run lint`: 0; `npm run build`: OK.
- `verify:phase9` **57/57**; `verify:phase8` **119/119**; `verify:e2e` **96/96** (+ 25 kullanıcı regresyonu); `verify:ui` **125/125** (LCP 48 ms, CLS 0, INP 16 ms, CSP/JS hatası 0); `verify:deploy-safety` PASS (tek başına; runtime/e2e aynı anda LAST_GOOD/inventory yazdığı için paralel çalıştırılmadı); `security:audit` PASS (`npm audit` 0, secret 0, outbound 0, third-party 0).
- Canlıya yük testi yapılmadı; yeni bağımlılık/servis/maliyet yok.

### 20.5 Durum ve canlı deploy kaydı
- **Commit/push/deploy:** `d7fb578` (`fix: keep app available during cold start and show preparing state`) `origin/main`'e push edildi; Hostinger otomatik deploy tamamlandı (30 Aralık 2026 ~19:01 UTC). Dry-run güvenlik kontrolünde bulunan sitemap cache yazımı `ba1a958` (`fix: keep dry-run from writing sitemap cache metadata`) ile düzeltildi ve aynı push ile canlıya deploy edildi.
- **Deploy geçişi canlıda yakalandı (düşük hacimli, read-only):** deploy sırasında init penceresinde `/health` → 503 `{"status":"initializing","phase":"loading_model",...}` + `Retry-After: 5`; aynı anda `/` → **200 HTML** (ham JSON değil, `rootLooksRawJson:false`); `/api/search` → 503 `{"status":"error","error":"service_initializing"}` + `Retry-After: 5`. Hazır olunca `/health` → 200 `live-20261230T183009Z` / 9030 / 40736 / hybrid / modelReady true.
- **Deploy sonrası doğrulama:** `/` 200 HTML yeni H1 + `index, follow` + CSP hash + `max-age=300`; 10 dil SSR landing 200 (`ddw-theme-switch`, `ddw-lang`, H1); 13 statik/SEO/embed asset 200 (`/ui/*`, `/embed/*`, `/robots.txt`, `/sitemap.xml`, `/preview/wordpress`); `/ui/locales/en.json` yeni `assistantPreparing`/`errorStarting`; `/ui/ui-app.js` + `/ui/ui-core.js` + `/ui/app.css` preparing kodu canlıda; `POST /api/search` 200 `NCT04906460` ve dictionary sorgusu; güvenli cümle bulunan `dictionary:en:exon-45-55-skipping` sonucunda 146 kod noktalı `excerpt` döndü (güvenli cümle olmayan sonuçlarda alan yoktur; sözleşme gereği). Snapshot `live-20261230T183009Z`, record store, model cache, LAST_GOOD ve backup'lar korundu (`/health` aynı snapshot).
- **Deployment güvenliği:** `verify:deploy-safety` tek başına PASS (`unchanged:true`, `seedPackage:ok`, `ignoredOk:true`, `forbiddenTracked:[]`); `sync-live --dry-run` sonrası 27.737 dosya hash öncesi/sonrası aynı (0 eklenen/değişen/silinen; §20.6). Canlıya yük testi yapılmadı; ek maliyet 0 USD.
- **Cron Job durumu:** Bu ortamda hPanel/SSH erişimi yok; mevcut Cron Job'un aktif/durdurulmuş durumu ve ilk zamanlanmış çalışma bu ortamdan doğrulanamadı. Duplicate job oluşturulmadı; owner hPanel → Cron Jobs ekranında `DMDWarrior AI` job'unu (`17 */4 * * *`) kontrol etmeli; geçici durdurulmuşsa canlı sistem doğrulandıktan sonra aynı job yeniden etkinleştirilmeli, yeni job eklenmemelidir. **Gate 9 hâlâ gerçek yeni/güncellenmiş içeriğin zamanlanmış cron ile canlı aramaya yansıması + canlı excerpt kanıtına bağlıdır;** bu availability fix Gate 9 kapanışı değildir.

### 20.6 Dry-run veri değişmezliği doğrulaması
`node local-data/tmp-dry-run-safety.mjs` (gitignored local script): `local-data/` altındaki tüm dosyaların SHA-256/byte haritası alınır (27.737 dosya); `scripts/index/sync-live.mjs --dry-run --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4` (`DATA_DIR=local-data`, `MODEL_DIR=model-cache`; sitemap yalnız read-only) çalıştırılır; tüm dosyalar tekrar hash'lenir.

- **İlk kontrolün bulgusu:** `raw/sitemaps/*.meta.json` dosyalarından 19'u değişti. Neden: `collectSitemapEntries` `useCache:false` olsa da `saveCache`'i `Boolean(cacheDir)` ile true geçiriyordu ve `fetchText` cache yazıyordu; `sync.js` dry-run'da da aynı cache dizinini veriyordu. Dry-run gerçek runtime verisi altındaki `DATA_DIR/raw` dizinini değiştiriyordu (küçük metadata olsa da değişmezlik ihlali).
- **Düzeltme (`ba1a958`):** `collectSitemapEntries` opsiyonel `saveCache` parametresi (varsayılan `Boolean(cacheDir)`, geriye uyumlu); `runLiveSync` sitemap çağrısında `saveCache: !dryRun`. Regresyon testleri: `tests/unit/sitemaps.test.js` (`saveCache:false` hiç dosya yazmaz; default cache yazar) + `tests/integration/phase9-sync.test.js` (dry-run `saveCache:false` iletir; `DATA_DIR/raw` ve `jobs` oluşmaz).
- **Yeniden doğrulama sonucu:** `status:"dry_run"`, plan `add:0, skip:9030, refresh:0, deferred:0`, `pending_before:0`, `reconcile_capacity_fits:true`; 27.737 dosya hash öncesi/sonrası aynı; `added:0, removed:0, changed:0`, `unchanged:true`, `allPass:true` (~8,7 sn).

## 21. Multilingual SEO Metadata Optimization (30 Aralık 2026)

**Kapsam:** Ürün sahibi tarafından onaylanmış 10 dildeki SEO Title ve Meta Description metinleri birebir uygulandı. H1, logo/header/menü/tema, canonical/hreflang/sitemap/robots, OG görselleri, Schema Markup yapısı, API sözleşmeleri, arama motoru/snapshot/record store/model/DATA_DIR/MODEL_DIR/cron ve availability çözümü değiştirilmedi. Snapshot rebuild veya yeniden indeksleme yapılmadı (metadata değişikliği veri indeksini etkilemez).

**Değişen kaynak dosyalar:**
- `web/ui/locales/{en,tr,zh,hi,es,fr,de,pt,ru,ar}.json` — her dilde `seoTitle`, `seoDescription` ve aynı kaynakla senkron tutulan `pageTitle`/`metaDescription` alanları yeni onaylı metinlere güncellendi (başka hiçbir locale anahtarı/metni değişmedi).
- `src/server/seo.js` değişmedi: SSR `title`, meta description, OG Title/Description, Twitter Title/Description ve JSON-LD `WebApplication.description` alanlarını zaten `messages.seoTitle`/`messages.seoDescription` üzerinden aynı kaynaktan türetiyor; metadata ilk istekten itibaren engine/model hazırlığından bağımsız SSR HTML'de sunuluyor (availability fix sonrası cold start/initializing/failed durumlarda da aynı HTML).
- Testler: yeni `tests/helpers/seo-metadata.js` (onaylı metadata fixture), yeni `tests/ui/seo-metadata.test.js` (10 dil dosya doğrulama + SSR HTML/OG/Twitter/canonical/hreflang/RTL/Unicode/schema doğrulama), `tests/integration/phase9-availability.test.js` (cold start initializing + ready + failed durumlarda 10 dil metadata tutarlılığı), `tests/ui/server-ui.test.js` (eski sabit İngilizce başlık beklentisi yeni onaylı başlıkla güncellendi).

### 21.1 Eski ve yeni metadata değerleri (karakter sayıları kod noktası)

#### en
- **SEO Title** (58 → 53 karakter): `DMDWarrior AI — Duchenne Research, Trials & Care Assistant` → `Duchenne Muscular Dystrophy AI Assistant | DMDWarrior`
- **Meta Description** (151 → 148 karakter): `Ask about Duchenne muscular dystrophy and explore published research, treatments, clinical trials and everyday care in 10 languages with DMDWarrior AI.` → `Free AI assistant for Duchenne muscular dystrophy (DMD). Explore articles, clinical trials, a dictionary and the exon deletion tool in 10 languages.`

#### tr
- **SEO Title** (75 → 60 karakter): `DMDWarrior AI — Duchenne Araştırmaları, Klinik Çalışmalar ve Bakım Asistanı` → `Duchenne Musküler Distrofi: Yapay Zekâ Asistanı | DMDWarrior`
- **Meta Description** (158 → 154 karakter): `Duchenne kas distrofisi hakkında sorun; DMDWarrior'da yayımlanmış araştırmaları, tedavileri, klinik çalışmaları ve günlük bakım bilgilerini 10 dilde keşfedin.` → `Duchenne musküler distrofi (DMD) için ücretsiz yapay zekâ asistanı. 10 dilde makaleleri, klinik araştırmaları, sözlüğü ve ekzon delesyon aracını keşfedin.`

#### zh
- **SEO Title** (35 → 29 karakter): `DMDWarrior AI — 杜氏肌营养不良研究、临床试验与护理助手` → `杜氏肌营养不良（DMD）AI助手 | DMDWarrior`
- **Meta Description** (58 → 57 karakter): `用 DMDWarrior AI 询问杜氏肌营养不良症，探索以 10 种语言发布的科研、治疗、临床试验和日常护理内容。` → `免费的杜氏肌营养不良（DMD）AI信息助手。支持10种语言，查找相关文章、临床试验、医学术语及外显子缺失分析工具。`

#### hi
- **SEO Title** (63 → 48 karakter): `DMDWarrior AI — ड्यूशेन रिसर्च, क्लिनिकल ट्रायल और देखभाल सहायक` → `ड्यूशेन मस्कुलर डिस्ट्रॉफी AI सहायक | DMDWarrior`
- **Meta Description** (145 → 128 karakter): `ड्यूशेन मस्कुलर डिस्ट्रॉफी के बारे में पूछें और DMDWarrior पर 10 भाषाओं में प्रकाशित शोध, उपचार, क्लिनिकल ट्रायल और दैनिक देखभाल की जानकारी पाएँ।` → `ड्यूशेन मस्कुलर डिस्ट्रॉफी (DMD) के लिए मुफ़्त AI सहायक। 10 भाषाओं में लेख, क्लिनिकल ट्रायल, शब्दकोश और एक्सॉन डिलीशन टूल खोजें।`

#### es
- **SEO Title** (73 → 60 karakter): `DMDWarrior AI — Asistente de investigación, ensayos y cuidado en Duchenne` → `Asistente de IA: distrofia muscular de Duchenne | DMDWarrior`
- **Meta Description** (161 → 149 karakter): `Pregunta sobre la distrofia muscular de Duchenne y explora investigación, tratamientos, ensayos clínicos y cuidado diario publicados en DMDWarrior en 10 idiomas.` → `IA gratuita para la distrofia muscular de Duchenne (DMD). Artículos, ensayos clínicos, diccionario y herramienta de deleción de exones en 10 idiomas.`

#### fr
- **SEO Title** (64 → 61 karakter): `DMDWarrior AI — Assistant de recherche, essais et soins Duchenne` → `Assistant IA – Dystrophie musculaire de Duchenne | DMDWarrior`
- **Meta Description** (172 → 154 karakter): `Posez vos questions sur la dystrophie musculaire de Duchenne et explorez recherches, traitements, essais cliniques et soins quotidiens publiés sur DMDWarrior en 10 langues.` → `Assistant IA gratuit pour la dystrophie musculaire de Duchenne (DMD). Articles, essais cliniques, dictionnaire et outil de délétion d’exons en 10 langues.`

#### de
- **SEO Title** (68 → 55 karakter): `DMDWarrior AI — Assistent für Duchenne-Forschung, Studien und Alltag` → `KI-Assistent für Duchenne-Muskeldystrophie | DMDWarrior`
- **Meta Description** (165 → 140 karakter): `Fragen Sie zu Duchenne-Muskeldystrophie und entdecken Sie veröffentlichte Forschung, Behandlungen, klinische Studien und Alltagshilfen auf DMDWarrior in 10 Sprachen.` → `Kostenloser KI-Assistent für Duchenne-Muskeldystrophie (DMD). Artikel, klinische Studien, Wörterbuch und Exon-Deletions-Tool in 10 Sprachen.`

#### pt
- **SEO Title** (70 → 61 karakter): `DMDWarrior AI — Assistente de pesquisa, ensaios e cuidados em Duchenne` → `Assistente de IA: distrofia muscular de Duchenne | DMDWarrior`
- **Meta Description** (157 → 148 karakter): `Pergunte sobre a distrofia muscular de Duchenne e explore pesquisas, tratamentos, ensaios clínicos e cuidados diários publicados no DMDWarrior em 10 idiomas.` → `IA gratuita para distrofia muscular de Duchenne (DMD). Explore artigos, ensaios clínicos, dicionário e ferramenta de deleção de éxons em 10 idiomas.`

#### ru
- **SEO Title** (84 → 49 karakter): `DMDWarrior AI — ассистент по исследованиям, лечению и уходу при миодистрофии Дюшенна` → `ИИ-ассистент по миодистрофии Дюшенна | DMDWarrior`
- **Meta Description** (172 → 147 karakter): `Задавайте вопросы о мышечной дистрофии Дюшенна и изучайте опубликованные исследования, методы лечения, клинические испытания и повседневный уход на DMDWarrior на 10 языках.` → `Бесплатный ИИ-ассистент по миодистрофии Дюшенна (ДМД). Статьи, клинические исследования, словарь и инструмент анализа делеций экзонов на 10 языках.`

#### ar
- **SEO Title** (67 → 57 karakter): `DMDWarrior AI — مساعد أبحاث وتجارب ورعاية مرض ضمور العضلات الدوشيني` → `مساعد الذكاء الاصطناعي للحثل العضلي الدوشيني | DMDWarrior`
- **Meta Description** (125 → 133 karakter): `اسأل عن ضمور العضلات الدوشيني واستكشف الأبحاث المنشورة والعلاجات والتجارب السريرية والرعاية اليومية على DMDWarrior بعشر لغات.` → `مساعد ذكاء اصطناعي مجاني للحثل العضلي الدوشيني (DMD). استكشف المقالات والتجارب السريرية والقاموس وأداة تحليل حذف الإكسونات بـ10 لغات.`

### 21.2 Doğrulama sonuçları

| Locale | Yeni title kod noktası | Yeni description kod noktası (≤160) | Title'da `DMDWarrior` sayısı |
|---|---:|---:|---:|
| en | 53 | 148 | 1 |
| tr | 60 | 154 | 1 |
| zh | 29 | 57 | 1 |
| hi | 48 | 128 | 1 |
| es | 60 | 149 | 1 |
| fr | 61 | 154 | 1 |
| de | 55 | 140 | 1 |
| pt | 61 | 148 | 1 |
| ru | 49 | 147 | 1 |
| ar | 57 | 133 | 1 |

- **Yerel testler:** `npm test` **233/233 PASS** (önceki 231 + 2 yeni SEO metadata testi; availability testleri cold start/initializing/ready/failed metadata tutarlılığı ile genişletildi), `npm run lint` 0, `npm run build` OK; `npm run verify:phase9` **57/57**, `npm run verify:phase8` **119/119**, `npm run verify:e2e` **96/96 (+25 regresyon)**, `npm run verify:ui` **125/125**, `npm run security:audit` PASS, `npm run verify:deploy-safety` PASS (tek başına).
- **Doğrulanan kontroller:** 10 dilde title/description birebir onaylı metin; `<=160` kod noktası; title'da marka bir kez; SSR HTML'de sayfa başına tam 1 `<title>` ve 1 meta description; OG/Twitter title+description aynı kaynaktan tutarlı; `meta keywords` yok; canonical ve 11 hreflang (zh-Hans, pt-BR, x-default dahil) değişmedi; sitemap.xml/robots.txt değişmedi; OG görselleri ve Schema Markup yapısı (WebApplication + Organization) değişmedi; Unicode/Arabic RTL bozulmadı; H1/header/UI metinleri ve availability davranışı korundu.
- **Canlı deploy ve doğrulama (30 Aralık 2026 ~19:37 UTC):** Commit **`74a1492`** (`feat: apply approved multilingual SEO metadata`) push edildi; Hostinger otomatik deploy tamamlandı. Düşük hacimli/read-only canlı doğrulama **7/7 PASS**: deploy init penceresinde `/health` 503 `phase:"loading_model"` + `/` 200 HTML (ham JSON yok) gözlendi; hazır olunca `/health` 200 `live-20261230T183009Z` / 9030 / 40736 / hybrid / modelReady true (snapshot korundu); 10 dilde SSR title/description onaylı metinle birebir, sayfa başına 1 title + 1 description, OG/Twitter title+description tutarlı, canonical + 11 hreflang doğru, H1 korunmuş, `meta keywords` yok; `robots.txt` ve `sitemap.xml` değişmedi. Snapshot/record store/model/DATA_DIR/MODEL_DIR/cron değişmedi; ek maliyet 0 USD; Phase 10 başlatılmadı.
- **Durum:** Uygulama, testler, commit/push ve production deploy tamamlandı; canlıda doğrulandı. Gate 9 hâlâ gerçek yeni/güncellenmiş içeriğin zamanlanmış Cron Job ile canlı aramaya yansıması + canlı `excerpt` kanıtına bağlıdır; bu SEO metadata görevi Gate 9 kapanışı değildir.

## 22. Multilingual Search Relevance & Chronological Ranking Fix (31 Aralık 2026 — yerel uygulama; commit/push/deploy/yeni snapshot onayı bekliyor)

**Kapsam:** Ülkeye özel klinik deneme sorgularının (ör. Türkiye/Turkey/Türkiye'deki DMD klinik denemeleri) alakasız makale, hasta hikâyesi veya sözlük sonuçları döndürmesi; niyet tabanlı kaynak filtrelerinin olmaması; Clinical Trials Hub'ın doğrulanmış ülke/tesis bilgisinin indekste tutulmaması; ve sonuçların kronolojik sıralanmaması sorunlarını giderir. Bu bölümdeki tüm çalışmalar **yerel** snapshot/record store üzerinde yapıldı; production snapshot, canlı record store, WordPress veya Hostinger üzerinde hiçbir değişiklik yapılmadı. Commit, push, deploy ve production'da yeni snapshot/record güncellemesi ayrı onay bekliyor.

### 22.1 Kök neden ve öncesi/sonrası davranış

- **Kök neden 1 — hard source filter yoktu:** Phase 9'daki ilk yaklaşım kaynak tiplerine yalnızca küçük `typeBoost` ekliyordu (`intentTrialBoost`, `intentArticleBoost` vb.); ülke/ilaç/NCT dışındaki net niyetlerde alakasız kaynaklar sonuçlara girebiliyordu.
- **Kök neden 2 — doğrulanmış ülke metadata'sı yoktu:** Clinical Trials Hub adaptörü yalnızca `studyTitle, sponsor, status, statusUrl, nctIds` alanlarını saklıyordu; JSON-LD `MedicalStudy.studyLocation` içindeki yayınlanmış ülke adları indekste yoktu. Sonuç: ülke bazlı sorgular makale başlıklarındaki kelime eşleşmesiyle veya genel semantik benzerlikle dönüyordu.
- **Kök neden 3 — kronolojik sıralama yoktu:** Sonuçlar yalnızca semantik/lexical relevance sırasındaydı; haber/deneme sorgularında yeni yayınlanmış doğrulanmış içerik öne çıkmıyordu; tarih sıralaması için kaynak tarihi (`modified_at`/`published_at`) kullanılmıyordu.
- **Kök neden 4 — çok dilli desen boşlukları:** Bazı dillerde trial/study kelimeleri (tr `çalışması`, zh `试验`, hi `अनुसंधान`, es `ensayo`, fr `essai`, pt `estudo`, ru `исследование`, ar `تجربة`), tanım soruları (zh `什么是`, ar `ما هي`, fr `que veut dire`), Türkçe büyük `İ` harfi (`İspanya`, `İtalya`), iç içe ülke adları (zh `中国香港特别行政区` içindeki `中国`), İspanyolca `deleción`, günlük bakım çekimleri (`estreñido`, `verstopft`) ve hasta hikâyesi çekimleri (ru `истории`) yakalanmıyordu.

**Temsili öncesi/sonrası (aynı gerçek 9.030 dokümanlı veri seti):**

| Sorgu | Öncesi (gözlenen) | Sonrası (yerel aday snapshot) |
|---|---|---|
| `en`: `Duchenne clinical trials in Turkey` | Türkiye dışı denemeler + `GNR-097` makalesi | 4 doğrulanmış Türkiye denemesi; `clinical_trial` yalnız; tarihler `2026-12-17, 2026-12-17, 2026-12-15, 2026-12-14` |
| `tr`: `Türkiye'deki DMD klinik denemeleri` / `Turkiye'deki DMD klinik denemeleri` | `general_duchenne_info`; Aziz hikâyesi + alakasız Türkçe makaleler | `country_clinical_research`; 5 doğrulanmış Türkiye denemesi (en yeni `2026-12-17`), `https://dmdwarrior.com/clinical-trials/tr/nivudirsen-bmn-351-phase-2-extension` başta |
| `tr`: `Türkiye'deki klinik araştırmalar` | Sözlük terimleri/makaleler | 4 doğrulanmış Türkiye denemesi (tarih sırası); `no_results` değil, ilgisiz kaynak yok |
| `en`: `recruiting Duchenne clinical trials in Turkiye` | Durum filtresi yok; eski/alakasız denemeler | Yalnız `Recruiting`/`EnrollingByInvitation` durumlu doğrulanmış Türkiye denemeleri (`nivudirsen...`, `brogidirsen...`) |
| `en`: `Duchenne clinical research in Brazil` | Genel sonuçlar/diğer ülke denemeleri | `no_results` (Brezilya'da doğrulanmış deneme lokasyonu yok; ilgisiz kaynakla doldurulmaz) |
| `tr`: `Aziz'in hikayesi` | Çalışıyordu; korunması gerekiyordu | `patient_story` → yalnız makale; ilk sonuç `https://dmdwarrior.com/tr/the-story-of-aziz-dmd-warrior-from-turkey/` (silinmedi/deindex edilmedi) |
| `zh`: `中国香港特别行政区有哪些DMD临床试验？` | `CN` + `HK` birlikte algılanıp Çin denemeleri dönüyordu | Yalnız `HK` doğrulanmış denemesi (`elevidys-envision...`); Çin denemesi yok |
| `ru`: `Есть ли клинические исследования Дюшенна в Грузии?` | Genel/alakasız sonuç veya boş | `GE` doğrulanmış denemesi (`safety-and-efficacy-of-ker-065...`, `2026-12-14`) |
| `en`: `What is dystrophin?` | Makale/deneme karışabiliyordu | Yalnız `dictionary` sonuçları (ilk `https://dmdwarrior.com/duchenne-dictionary/dystrophin`) |
| `en`: `exon 51 deletion` | Deneme + araç karışabiliyordu | Yalnız `tool` sonuçları (ilk `https://dmdwarrior.com/duchenne-exon-deletion-tool/exon-51-deletion`) |

### 22.2 Uygulanan değişiklikler

- **`src/search/countries.js` (yeni):** 249 ISO 3166-1 alpha-2 ülke kodu için 10 dilde `Intl.DisplayNames` tabanlı ad tanıma + doğrulanmış 29 ülke için yaygın alias/varyantlar (Türkiye/Turkey/Türkiye'deki, USA/ABD/EE.UU./США, UK/Birleşik Krallık, Hong Kong/香港, Çin Halk Cumhuriyeti vb.), aksan/eksik aksan/çekim toleransı, Türkçe `İ`/`ı` katlama, Arapça/Devanagari/Han için uzun-eşleşme önceliği (`中国香港特别行政区` → yalnız `HK`), `normalizeCountryName()` (doğrulanmış JSON-LD ülke adı → ISO) ve raporlama için `getLocalizedCountryName()`. Ağ/bağımlılık yok.
- **`src/search/source-policy.js` (yeni):** saf fonksiyonlarla niyet → kaynak/ülke/durum politikası:
  - Net niyetlerde **hard source filter**: ülke klinik araştırması / klinik deneme / NCT → `clinical_trial`; tıbbi terim/tanım → `dictionary`; ekzon delesyon/duplikasyon analizi → `tool`; tedavi/araştırma haberi → `article` + `clinical_trial`; günlük bakım → `article`; hasta hikâyesi → `article`; genel Duchenne sorusu → tüm kaynaklar.
  - Ülke filtresi yalnız **doğrulanmış `doc.trial.countries`** metadata'sına göre uygulanır; doğrulanmış lokasyonu olmayan deneme asla o ülke için dönmez; sonuç yoksa `no_results` döner.
  - `active`/`recruiting` niyeti doğrulanmış `trial.status` üzerinden filtreler (`Recruiting`/`EnrollingByInvitation`; `active` ayrıca `ActiveNotRecruiting`); uygunluk/kayıt garantisi verilmez.
  - Hasta hikâyesi sorgularında `article` havuzu, boş değilse hikâye başlıklı makalelere daraltılır (Aziz/Mark Penzes dâhil; 10 dil başlık deseni).
  - `sourceType` API parametresi açıkça verildiğinde çağıranın kaynak tipi sözleşmesi korunur; ülke/durum kısıtları yalnızca klinik deneme dokümanlarına uygulanır.
- **`src/search/intents.js`:** 12 niyet (`patient_story` eklendi); 10 dilde klinik deneme/araştırma, tanım, haber/sonuç, günlük bakım, ekzon ve hasta hikâyesi desenleri genişletildi; klinik deneme kelime deseni `hasClinicalTrialCue()` olarak source-policy ile paylaşılıyor; öncelik sırası tıbbi tanım → dictionary, ekzon analizi → tool, ülke+deneme → clinical_trial olacak şekilde düzenlendi.
- **`src/indexer/sources/adapters/clinical-trial.js`:** JSON-LD `MedicalStudy.studyLocation` (dizi/tek nesne/string/`address.addressCountry`) içindeki yayınlanmış ülke adları `normalizeCountryName()` ile ISO koda çevrilip `trial.countries` olarak saklanır; bilinmeyen adlar atlanır, lokasyon yoksa alan eklenmez; NCT/status/date alanları değişmedi, uygunluk/status uydurulmaz.
- **`src/indexer/snapshot-validation.js`:** `TRIAL_KEYS` içine iç kullanım için `countries` eklendi; `countries` array değilse veya `^[A-Z]{2}$` dışı değer içeriyorsa snapshot doğrulaması `document_fields_valid` hatası verir.
- **`src/search/engine.js`:**
  - Niyet/ülke/durum filtreleri relevance gate'ten önce uygulanır; exact NCT/ekzon/ilaç guardrail'leri korunur; policy filtreleri kendi başına relevance gate'i atlatmaz.
  - Ülke klinik araştırma sorgularında doğrulanmış ülke denemeleri için mevcut kalibre edilmiş Phase 7 semantik grace penceresi (`lexicalRescueSemanticGrace = 0.05`) kullanılır; global `semanticMinByLocale` değerleri değiştirilmedi.
  - Kronolojik sıralama öncesi `chronologyRelevanceMargin = 0.01` ile yalnız üst relevance bandına yakın sonuçlar veya nadir başlık/entity eşleşmesi olan dokümanlar tutulur (ilgisiz yeni içerik güçlü eşleşmeyi gömmez); exact identifier sonuçları bu daraltmadan muaftır.
  - Dated sonuçlar doğrulanmış kaynak tarihine göre **yeniden eskiye** sıralanır (`modified_at || published_at`); undated sonuçlar dated sonuçlardan sonra relevance sırasına göre gelir; eşit tarihlerde relevance, sonra deterministik id sırası kullanılır. `last_verified_at`, crawl/build/snapshot aktivasyon zamanı asla yayın tarihi olarak kullanılmaz/uydurulmaz; `verifiedDocDateMs()` yalnız kaynak tarihini döndürür.
  - Public sonuç alanları değişmedi; `trial.countries` iç metadata'sı public `trial` objesine sızmaz.
- **`src/search/text.js`:** Sorguya özel İngilizce iyelik eki normalizasyonu (`Aziz's` → `aziz`) eklendi; doküman tokenizasyonu/index formatı değişmedi.
- **`src/search/expansions.js`:** Kabızlık kanonik terim kontrolü alt-dize yerine Unicode kelime sınırına çevrildi; Rusça çekimli `запором` artık `запор` terimini retrieval için ekler.
- **Yerel veri hazırlığı (gitignored `local-data/`):** `npm run enrich:apps -- --dry-run` ve ardından `npm run enrich:apps` (yalnız önbellekteki public HTML, ağ isteği yok): 520/520 `clinical_trial` kaydı değişti (52 deneme × 10 dil), 0 cache eksik, 0 contract hatası; 520/520 kayıtta `trial.countries` var; 29 doğrulanmış ülke dağılımı korunuyor; 3.940 sözlük, 390 araç ve 4.180 makale kaydı değişmedi. `phase9-relevance-local-v1` aday snapshot'ı `phase4-full-v1` vektörleri yeniden kullanılarak derlendi: 9.030 doküman / 40.736 chunk / 40.736 reuse / 0 yeni embedding; build ~10,5 sn (lexical 6,49 sn); `phase4-full-v1` geri dönüş için korunuyor. Production snapshot/record store'a** dokunulmadı**.
- **Denetim ve testler:** `scripts/verify/phase9-relevance-audit.mjs` (yeni; `npm run verify:relevance --write-docs`), `tests/retrieval/phase9-relevance-audit.jsonl` (310 sorgu), `tests/unit/countries.test.js`, `tests/unit/source-policy.test.js`, `tests/integration/phase9-relevance.test.js`, `tests/unit/phase9-relevance-audit-set.test.js`; ayrıca adaptör/validation/expansions/intents/engine entegrasyon testleri güncellendi. `verify:phase9`/`phase8-e2e`/`phase7-e2e` script'lerindeki sabit `phase4-full-v1` sağlık kontrolü aktif `ACTIVE.json` sürümüne bağlandı ve `verify:e2e` izinli public sonuç alanlarına Phase 9 `excerpt` eklendi (yeni snapshot excerpt sidecar'lı olduğu için).

### 22.3 Gerçek veri çok dilli relevance & kronoloji denetimi (`phase9-relevance-audit.json`)

- **Veri seti:** 310 yeni sorgu, **her dilde 31** (en, tr, zh, hi, es, fr, de, pt, ru, ar); 13 kategori: `country_trials` (50), `trial_centers` (20), `active_recruiting` (30), `exact_nct` (30; 20 bulunan + 10 olmayan), `drugs_treatments` (30), `research_news` (20), `medical_term` (30), `exon_deletion` (20), `daily_care` (30), `patient_story` (20), `irrelevant` (10), `ambiguous_general` (10), `medical_advice` (10). Sorgular gerçek 9.030 dokümanlı yerel snapshot + gerçek E5 modeliyle hybrid modda çalıştırıldı.
- **Kapsam:** 29 doğrulanmış ülkenin tamamı en az bir kez pozitif ülke sorgusunda; ayrıca 6 doğrulanmış lokasyonu olmayan ülke (`BR, CH, IN, KZ, MX, SA`) `no_results` için test edildi. 10 dilde `active`/`recruiting` durum filtreleri, NCT/ilaç/ekzon/tanım/günlük bakım/hasta hikâyesi/ilgisiz/ambiguous/medical advice kategorileri kapsandı.
- **Sonuç:** **310/310 PASS (%100)**; **date_order_violations = 0**, **false_positive_count = 0**, **missed_relevant_count = 0**. 270 pozitif sorgunun tamamı beklenen kaynak/ülke/durum sözleşmesini sağladı; 30 `no_results` sorgusunun tamamı boş döndü; 10 medical advice sorgusunun tamamında `notices: ["medical_advice"]` vardı ve public yanıtta serbest metin cevap/ iç debug alanı yoktu. Sonuç sayısı dağılımı: 1→72, 2→65, 3→32, 4→23, 5→78; 133 sorgu ≥3 sonuç döndürdü; maksimum 5. Dönen tarihler 2024-09-26 ile 2026-12-29 arasında 66 farklı tarih + 130 undated sonuç içerdi; hiçbir sorguda tarih sırası ihlali yoktu.
- **Tam satır bazlı rapor:** `docs/phases/artifacts/phase9-relevance-audit.json` içindeki `rows[]` her sorgu için `query, locale, category, intent, filters, expected_source, expected_country, expected_statuses, returned_urls, returned_dates, date_order_ok, false_positives, missed_relevant, reasons, passed` alanlarını içerir (310 satır). Özet dağılım:

| Kategori | Toplam | PASS | FAIL |
|---|---:|---:|---:|
| country_trials | 50 | 50 | 0 |
| trial_centers | 20 | 20 | 0 |
| active_recruiting | 30 | 30 | 0 |
| exact_nct | 30 | 30 | 0 |
| drugs_treatments | 30 | 30 | 0 |
| research_news | 20 | 20 | 0 |
| medical_term | 30 | 30 | 0 |
| exon_deletion | 20 | 20 | 0 |
| daily_care | 30 | 30 | 0 |
| patient_story | 20 | 20 | 0 |
| irrelevant | 10 | 10 | 0 |
| ambiguous_general | 10 | 10 | 0 |
| medical_advice | 10 | 10 | 0 |

| Locale | Toplam | PASS | FAIL |
|---|---:|---:|---:|
| en / tr / zh / hi / es / fr / de / pt / ru / ar (her biri) | 31 | 31 | 0 |

**Temsili denetim satırları (tam URL'ler artifact'ta):**

| Sorgu | Niyet | Beklenen kaynak / ülke | Dönen (ilk 1–2 URL) | Tarih sırası | False positive / Missed | Sonuç |
|---|---|---|---|---|---|---|
| en `Duchenne clinical trials in Canada` | country_clinical_research | clinical_trial / CA | `/clinical-trials/solid-biosciences-sgt-003-phase-3-clinical-trial`, `/clinical-trials/brogidirsen-discover-phase-2` | 2026-12-23 ≥ 17 ≥ 15 ≥ 15 ≥ 14 (OK) | yok / yok | PASS |
| en `Are there Duchenne clinical trials in Turkiye?` | country_clinical_research | clinical_trial / TR | `/clinical-trials/brogidirsen-discover-phase-2`, `/clinical-trials/biomarin-bmn-351-exon-51-skipping-therapy-phase-1-2-clinical-trial` | 2026-12-17 ≥ 15 ≥ 14 (OK) | yok / yok | PASS |
| en `recruiting Duchenne clinical trials in Turkiye` | country_clinical_research | clinical_trial / TR, Recruiting+EnrollingByInvitation | `/clinical-trials/nivudirsen-bmn-351-phase-2-extension`, `/clinical-trials/brogidirsen-phase-2-extension-study` | 2026-12-17 ≥ 14 (OK) | yok / yok | PASS |
| en `Duchenne clinical research in Brazil` | country_clinical_research | clinical_trial / BR (verified yok) | — (`no_results`) | OK | yok / yok | PASS |
| zh `中国香港特别行政区有哪些DMD临床试验？` | country_clinical_research | clinical_trial / HK | `/clinical-trials/zh/elevidys-envision-phase-3-clinical-trial` | 2026-12-15 (OK) | yok / yok | PASS |
| ru `Есть ли клинические исследования Дюшенна в Грузии?` | country_clinical_research | clinical_trial / GE | `/clinical-trials/ru/safety-and-efficacy-of-ker-065-in-participants-with-duchenne-muscular-dystrophy` | 2026-12-14 (OK) | yok / yok | PASS |
| ar `هل توجد تجارب سريرية لمرض دوشين في صربيا؟` | country_clinical_research | clinical_trial / RS | `/clinical-trials/ar/sat-3247-phase-2-clinical-trial-for-ambulatory-duchenne-patients` | 2026-12-23 (OK) | yok / yok | PASS |
| en `NCT04906460` | exact_nct | clinical_trial / — | `/clinical-trials/wve-n531-forward-53-phase-1b-2` | 2026-12-17 (OK) | yok / yok | PASS |
| en `What is dystrophin?` | medical_term | dictionary / — | `/duchenne-dictionary/dystrophin`, `/duchenne-dictionary/nanotrophin` | undated, relevance (OK) | yok / yok | PASS |
| en `exon 51 deletion` | exon_variant | tool / — | `/duchenne-exon-deletion-tool/exon-51-deletion`, `/duchenne-exon-deletion-tool/exon-51-55-deletion` | undated, relevance (OK) | yok / yok | PASS |
| tr `Aziz'in hikayesi` | patient_story | article / — | `/tr/the-story-of-aziz-dmd-warrior-from-turkey/`, `/tr/the-story-of-mark-penzes-dmd-warrior-from-hungary/` | 2025-11-03 ≥ 2025-02-01 (OK) | yok / yok | PASS |
| en `weather forecast tomorrow London` | — | `no_results` | — | OK | yok / yok | PASS |

### 22.4 Regresyon, güvenlik ve doğrulama sonuçları (yerel)

- **Yeni/ güncellenen testler:** `npm test` **247/247 PASS** (önce 233; +14 yeni test). `npm run lint` 0; `npm run build` OK.
- **Mevcut retrieval setleri (yeni aday snapshot, gerçek E5):**
  - Ana 180 (`phase9-relevance-eval-summary.json`): hybrid **100/100** pozitif, exact **50/50** (0 yanlış), ilgisiz boş **10/10**, absent NCT **10/10**, medical advice **10/10**; invariant 0 ihlal; p50 7,48 ms / p95 11,52 ms. Lexical 81/100 (önceki 81 ile aynı), semantic **100/100**.
  - Holdout 40 (`phase9-relevance-holdout-eval-summary.json`): hybrid **20/20**, ilgisiz boş **20/20**, semantic **20/20**, lexical 20/20; invariant 0.
  - Regresyon 25 (`phase9-relevance-regression-eval-summary.json`): hybrid **25/25**; lexical 19/25 (önce 18), semantic 13/25 (önce 11); ENDEAVOR 10 dil, Türkçe lay constipation ve tüm kullanıcı regresyonları korunuyor.
- **Doğrulama script'leri (aday snapshot ile):** `verify:phase9` **55/55 PASS** (tüm kontroller; API sonuç sayısına bağlı dinamik 2 kontrol hard filter sonrası azaldığı için toplam 57→55; failed 0); `verify:phase8` **119/119 PASS**; `verify:e2e` **96/96 PASS** (+25/25 regresyon); `verify:ui` **125/125 PASS** (UI dosyaları değişmedi; LCP 44 ms, CLS 0, INP 16 ms, CSP/JS hatası 0); `security:audit` PASS (`npm audit` 0, secret 0, outbound 0, third-party 0); `verify:deploy-safety` PASS (tek başına; `unchanged:true`, `seedPackage:ok`, `ignoredOk:true`, `forbiddenTracked:[]`). `verify:relevance` **310/310 PASS** (`phase9-relevance-audit.json`).
- **Korunanlar:** Hybrid arama + E5 modeli, lexical-only fallback, exact NCT/ekzon/ilaç guardrail'leri, `sourceType` API sözleşmesi + `invalid_source_type` 400, `excerpt` güvenli cümle sözleşmesi, medical advice notice, URL allowlist/`https://dmdwarrior.com` doğrulaması, CORS/CSP/security başlıkları, gizlilik (sorgu loglama/storage yok), 10 dil SSR/SEO metadata/H1/canonical/hreflang/sitemap/robots, 0 USD maliyet, yeni bağımlılık yok, Phase 10 başlatılmadı.

### 22.5 Riskler, geriye uyumluluk ve onay bekleyen adımlar

- **Eski snapshot uyumluluğu:** Eski snapshot'larda `trial.countries` yoktur; ülke bazlı deneme sorguları bu snapshot'larda ilgisiz makale döndürmek yerine `no_results` döner (güvenli davranış). Yeni metadata'nın canlıda etkili olması için onaylı yeni snapshot + zenginleştirilmiş record store gerekir; kod deploy'u tek başına eski snapshot'taki ülke denemelerini açmaz.
- **Production değişikliği yapılmadı:** Yeni `phase9-relevance-local-v1` snapshot'ı ve 520 zenginleştirilmiş kayıt yalnızca gitignored `local-data/` altındadır; canlı snapshot `live-20261230T183009Z`, canlı record store, `DATA_DIR`/`MODEL_DIR`, WordPress ve Hostinger cron etkilenmedi. `low-volume/read-only` dışında canlı istek yapılmadı; canlı yük testi yapılmadı.
- **Küçük riskler:** Ülke algılama 249 kodu kapsar; doğrulanmış ülke adları JSON-LD'den gelir, serbest metin başlıklardan ülke çıkarımı yapılmaz. `chronologyRelevanceMargin = 0.01` yalnız çok yakın relevance bandını tutar; bu, bazı geniş sorgularda 5'ten az sonuç dönmesine yol açabilir (denetimde ortalama sonuç dağılımı 1–5 arasında; ilgisiz sonuç doldurulmaz). Eski snapshot'ta `trial.countries` olmadan ülke sorguları boş döner; üretimde yeni snapshot'ın aktif edilmesi gerekir. Aday snapshot `phase4-full-v1` vektörlerini yeniden kullanır; snapshot geri dönüşü `phase4-full-v1`/mevcut canlı snapshot ile mümkündür.
- **Onay bekleyen adımlar (ayrı ayrı onay):** (1) commit/push; (2) production deploy; (3) production'da zenginleştirilmiş trial ülke metadata'sı ile yeni snapshot oluşturma/aktifleştirme (ve gerekli record store güncellemesi); (4) sonrasında onaylı read-only canlı smoke; Gate 9 ayrıca gerçek yeni/güncellenmiş içeriğin zamanlanmış Hostinger cron ile canlıya yansıması + canlı `excerpt` kanıtını beklemeye devam eder. Bu oturumda commit, push, deploy veya production snapshot oluşturma yapılmadı; **STOP**.

## 23. Final Approval Controls — Person Exclusivity, 10-Language Consistency, Status Separation & Production-Safe Migration (31 Aralık 2026)

Bu bölüm, ürün sahibinin §22 sonrası final onay kontrollerini ve güncel yerel doğrulama sonuçlarını içerir. Yerel çalışma tamamlanmıştır; **commit, push, production deploy ve production metadata/snapshot güncellemesi ayrı onay bekliyor.** Canlı production verisi/snapshot'ı, WordPress veya Hostinger cron bu oturumda değiştirilmedi (hPanel/SSH erişimi bu ortamda yok).

### 23.1 Kişi adı içeren hasta hikâyesi sorgularında kişi izolasyonu (URL hardcoding yok)

- `src/search/engine.js` içinde `filterPatientStoriesByPerson()` eklendi: hasta hikâyesi adayları (başlık + kararlı `source_id` slug'ı) üzerinde sorgu token'larının doküman frekansı hesaplanır; **bazı hikâyelerde geçip hepsinde geçmeyen** token'lar kişi adı olarak kabul edilir (ör. `Aziz`, `Mark`, `Penzes`, `Aziz'in` çekimi, Rusça `Азиза`, Arapça `عزيز`). Yalnızca en çok kişi-adı token'ı eşleşen hikâye/ hikâyeler döner. URL, kişi adı veya dile özel sabit liste yoktur; jenerik kelimeler (`patients`, `histoires`, `DMD`) başlık/slug'da tüm hikâyelerde ortak olduğu için kişi adı sayılmaz.
- **Sonuç (10 dil):** `Aziz's story` / `Aziz'in hikayesi` / `Aziz 的故事` / `Aziz की कहानी` / `La historia de Aziz` / `L'histoire d'Aziz` / `Die Geschichte von Aziz` / `A história de Aziz` / `История Азиза` / `قصة عزيز` → **yalnız `the-story-of-aziz-dmd-warrior-from-turkey`** (1 sonuç); `Mark Penzes` sorguları → yalnız Mark Penzes hikâyesi (1 sonuç); `DMD patient stories` gibi kişi adı olmayan jenerik sorgular → 2 hikâye (Aziz + Mark) döndürür. Aziz makalesi silinmedi/deindex edilmedi; hikâye sorgusunda çalışmaya devam ediyor.
- Denetim setindeki 10 Aziz sorgusuna `exclusive_person: true` eklendi; audit runner başka kişi hikâyesi dönerse `other_person_story` false-positive olarak FAIL verir. Sonuç: 310/310 PASS, 0 false-positive.

### 23.2 Aynı anlamdaki ülke sorgularının 10 dilde tutarlı, doğrulanmış, mükerrer olmayan NCT sonuçları

- Ülke klinik araştırma niyeti (exact NCT/ilaç/ekzon kısıtı yoksa) `orderVerifiedCountryTrials()` ile **dilden bağımsız doğrulanmış liste** olarak işlenir: doğrulanmış `trial.countries` + varsa doğrulanmış `trial.status` filtresi → translation grubuna göre mükerrerlik giderme → yeni doğrulanmış tarih (`modified_at || published_at`) → eşit tarihte kararlı trial kimliği (`NCT` / kaynak slug) → limit 5. Bu modda yerel dil E5 benzerlik skoru sıralamayı değiştirmez; böylece 10 dil aynı NCT setini/sırasını döndürür. Diğer sorgu türlerinde relevance gate + kronolojik relevance bandı aynen korunur.
- Ülke tespiti `ABD'deki` (Türkçe büyük harf/apostrof çekimi), `in den Vereinigten Staaten`, `in den Niederlanden`, `in der Türkei/Turkei`, `in der Schweiz`, Rusça çekimler ve iç içe Çince `中国香港特别行政区` → yalnız `HK` gibi varyantlarla genişletildi.
- Yeni `scripts/verify/phase9-relevance-consistency.mjs` + `npm run verify:relevance:consistency` (ve `verify:relevance` zinciri) **80 canlı yerel sorgu / 8 grup** çalıştırır: TR, US, DE ülke sorguları 10 dilde ve TR merkez sorgusu 10 dilde; ayrıca TR için `recruiting`, `enrolling_by_invitation`, `center_accepting`, `active` 10 dilde. Beklenen NCT listesi snapshot'ın doğrulanmış metadata'sından dinamik hesaplanır. **Sonuç: 80/80 PASS, 8/8 grup tutarlı, tüm dillerde birebir aynı NCT dizisi; mükerrer NCT yok** (`phase9-relevance-consistency.json`).
  - TR ülke sorgusu 10 dilde aynı 5 NCT: `NCT05996003, NCT06053814, NCT07573631, NCT06280209, NCT07037862`; US: `NCT05967351, NCT07160634, NCT07287189, NCT07608432, NCT04428476`; DE: `NCT05967351, NCT05881408, NCT07037862, NCT07587242, NCT06128564`.

### 23.3 Recruiting / EnrollingByInvitation / ülke-merkez hasta kabul durumlarının ayrılması

- `src/search/source-policy.js` durum kümeleri ayrıştırıldı:
  - `RECRUITING_TRIAL_STATUSES = ['Recruiting']` — açık hasta kabulü/recruiting (`hasta alan`, `accepting patients`, `rekrutieren`, `recrutant`, `reclutando`, `招募`, `भर्ती`, `набирают`, `قيد التجنيد` vb.).
  - `ENROLLING_BY_INVITATION_STATUSES = ['EnrollingByInvitation']` — yalnız davetle (`enrolling by invitation`, `by invitation`, `davetle`, `sur invitation`, `por invitación`, `per Einladung`, `por convite`, `по приглашению`, `بدعوة`, `邀请制` vb.); davet ifadesi varsa açık recruiting kelimesiyle birlikte geçse bile davet-only önceliklidir.
  - `ACTIVE_TRIAL_STATUSES = ['Recruiting', 'ActiveNotRecruiting', 'EnrollingByInvitation']` — aktif/devam eden sorgusu.
- Ülke/merkez bazlı hasta kabul sorguları (`DMD clinical trial centers accepting patients in Turkey`, `Türkiye'de hasta kabul eden DMD klinik deneme merkezleri`, Almanca `Patienten ... aufnehmen`, İspanyolca/Portekizce `aceptan/aceitam pacientes`, Rusça `принимающие пациентов`, Arapça `تقبل المرضى` vb.) `clinical_trial` + doğrulanmış ülke + `Recruiting` olarak filtrelenir; `EnrollingByInvitation` bu sorgulara karışmaz.
- Doğrulama: 80 sorguluk consistency denetiminde `recruiting_only_recruiting_statuses`, `enrolling_only_enrolling_by_invitation_statuses`, `recruiting_and_enrolling_disjoint`, `accepting_equals_open_recruiting`, `active_uses_active_statuses_and_includes_non_recruiting`, `active_differs_from_recruiting` kontrollerinin tamamı **true**; 10 dilde aynı sonuç. 310 sorguluk ana denetimde recruiting sorgularının beklenen durumu `['Recruiting']` olarak güncellendi; **310/310 PASS, 0 false-positive, 0 missed, 0 tarih sırası ihlali**. Uygunluk/kayıt garantisi verilmez; yalnız doğrulanmış `trial.status` filtrelenir.

### 23.4 Production record store + snapshot'ı esas alan güvenli metadata backfill (yerel araç + prova)

- Yeni `scripts/index/backfill-trial-countries.mjs` ve `src/indexer/trial-countries-backfill.js`: yalnızca verilen **production `DATA_DIR`** üzerinde çalışır; yerel snapshot/record dosyalarını production'a kopyalamaz. Trial kayıtlarını `translation_group_id` bazında gruplar, tercihen İngilizce yayın URL'sini allowlisted `https://dmdwarrior.com` üzerinden **read-only** (`--fetch-live`) veya mevcut `DATA_DIR/raw/pages` cache'inden okur; JSON-LD `MedicalStudy.studyLocation` doğrulanmış ISO ülke kodlarını çıkarır. Yalnız `trial.countries` alanını birleştirir; mevcut production başlık/açıklama/chunk/tarih/NCT/status/app_contract alanlarına dokunmaz; daha yeni production içeriğini asla ezmez.
- Güvenlik/kilit/rollback: dry-run varsayılan ve hiç yazmaz (`--dry-run` raporu `$HOME`'a); `--apply` `content/sync.lock` + `index/ops.lock` alır (doluysa exit 2, yazma yok), değişen her kaydı `DATA_DIR/backups/trial-countries-<UTC>/content/records/...` + `manifest.json` + `ACTIVE.json.before` olarak yedekler, kayıtları atomik yazar; fetch/parse hatalarında fail-closed (exit 3, hiç yazma yok; `--allow-partial` açık onay gerektirir); `--build-snapshot` yeni snapshot'ı **production record store'dan** mevcut aktif snapshot vektörlerini yeniden kullanarak üretir, `validateSnapshotCandidate` ile mevcut aktif snapshot'a karşı doğrular, atomik aktive eder, önceki snapshot'ı silmez; işlem raporu `DATA_DIR/jobs/trial-countries-backfill-<UTC>.json` (yalnız operasyonel sayaçlar) yazılır.
- **Gerçek boyutlu yerel prova (`local-data/tmp-backfill-sim.mjs`, gitignored):** üretim benzeri 9.030 kayıt (ülke alanı çıkarılmış 520 trial kaydı) + `phase4-full-v1` snapshot kopyası üzerinde: dry-run 520 değişiklik / 0 hata ve hiç yazma yok; apply 520/520 trial kaydını güncelledi (29 ülke), 520 dosya yedeklendi, diğer tüm kayıt alanları birebir korundu, yeni snapshot 9.030 doc / 40.736 chunk / 40.736 reuse / 0 embed ile doğrulandı ve aktive edildi, önceki snapshot korundu, ikinci dry-run 0 değişiklik (idempotent). Commit edilen `tests/integration/phase9-relevance-migration.test.js` ayrıca kilit çakışması, dry-run read-only, backup, eksik kaynakta fail-closed ve `--build-snapshot` vektör reuse + aktivasyon + önceki snapshot korumasını test eder.
- **Migration kiti:** `npm run migration:kit` (yeni `scripts/deploy/package-relevance-migration-kit.mjs`) 47 dosyalık kod-only `local-data/relevance-migration-kit/` (zip `local-data/relevance-migration-kit.zip`, 128.783 bayt, SHA-256 `C03719F2814B3A7A5A85EF9755B81B96A483E299D673A3A678DBCE6CB338446C`) üretir; içinde snapshot/record/model/secret yoktur. Sunucuda `$APP_DIR` içine çıkarılıp production `DATA_DIR`/`MODEL_DIR` ile çalıştırılır; yerel snapshot yüklenmez.

### 23.5 Koordineli deploy, Cron Job çakışma önleme ve rollback planı

- Yeni runbook: **`docs/deployment/PHASE-9-RELEVANCE-ROLLOUT.md`**. Akış: preflight/backup → **yalnızca DMDWarrior AI Cron Job'unu** hPanel'den geçici durdurma (diğer iki cron'a dokunma; `sync.lock`/`ops.lock` yok kontrolü) → production üzerinde read-only dry-run (`--fetch-live`) → `--apply --fetch-live --build-snapshot` (script kilitleri elinde tutar; record store'dan yeni snapshot üretir/doğrular/aktive eder; eski snapshot + değişen kayıt yedekleri korunur; mevcut eski kod yeni snapshot'ı güvenle yükler çünkü `trial.countries` public değil) → onaylı commit/push/deploy (yeni kod açılışta **zaten aktif olan** ülke metadata'lı snapshot'ı yükler; “yeni kod + eski snapshot” boş/yanlış sonuç penceresi oluşmaz) → düşük hacimli read-only canlı smoke (`npm run verify:live:relevance`, `EXPECTED_INDEX_VERSION=<yeni>` ile `verify:live:phase9`/`phase8`) → doğrulama sonrası aynı Cron Job'u yeniden etkinleştirme.
- **Rollback:** Cron'u durdur → kod rollback (önceki deploy/commit `74a1492`; eski kod yeni snapshot'ı güvenle okur) → snapshot rollback `scripts/index/rollback.mjs --data-dir "$DATA_DIR" --to <önceki live-*>` (önceki snapshot silinmedi; `LAST_GOOD` runtime doğrulamalı yükleme sonrası ilerler) → gerekirse `DATA_DIR/backups/trial-countries-<UTC>/content/records/` yedeğini geri kopyalama + pre-migration tar backup (`index/ACTIVE.json`, `LAST_GOOD.json`, `content`, `inventory`, `jobs`). `ACTIVE` bozuksa `LAST_GOOD` kurtarma ve `KILL_SWITCH` korunur. Canlı yük testi yapılmaz; ek maliyet 0 USD; yeni bağımlılık yok.
- **Canlı smoke script'i (henüz çalıştırılmadı; deploy sonrası onaylı read-only):** yeni `scripts/verify/phase9-relevance-live-smoke.mjs` (`npm run verify:live:relevance`) düşük hacimli/aralıklı isteklerle 10 dilde TR NCT tutarlılığı, recruiting/enrolling/merkez kabul ayrımı ve Aziz kişi izolasyonunu canlıda doğrular. Mevcut `verify:live:phase8`/`phase9` script'leri artık sabit `phase4-full-v1` yerine `EXPECTED_INDEX_VERSION` ile yeni snapshot'ı doğrulayacak şekilde güncellendi.

### 23.6 Nihai yerel doğrulama sonuçları (düzeltmeler sonrası)

| Kontrol | Sonuç |
|---|---|
| `npm test` | **256/256 PASS** (+9 test: kişi izolasyonu/10-dil tutarlılık/statü ayrımı, backfill helper/CLI/kilit/snapshot, countries/status policy) |
| `npm run lint` / `npm run build` | 0 hata / OK |
| `npm run verify:relevance` | **310/310** audit PASS (0 tarih ihlali, 0 false-positive, 0 missed) **+ 80/80** consistency PASS (8/8 grup, tüm ayrım kontrolleri true) |
| Ana 180 retrieval | Hybrid **100/100** pozitif, exact **50/50**, ilgisiz **10/10**, absent NCT **10/10**, advice **10/10**; lexical 81/100, semantic 100/100 |
| Holdout 40 | Hybrid **20/20**, ilgisiz **20/20**; semantic 20/20, lexical 20/20 |
| Regresyon 25 | Hybrid **25/25**; lexical 19/25, semantic 13/25 |
| `verify:phase9` / `verify:phase8` / `verify:e2e` | **55/55** / **119/119** / **96/96** (+25/25 regresyon) |
| `verify:ui` / `security:audit` / `verify:deploy-safety` | **125/125** / PASS (`npm audit` 0, secret 0, outbound 0) / PASS (tek başına, unchanged:true) |
| Migration provası (9.030 kayıt) | 520/520 trial güncellendi; 9030 doc/40736 chunk; 40736 reuse/0 embed; 520 yedek; diğer alanlar korundu; önceki snapshot korundu; idempotent 0 değişiklik |

**Durum / STOP:** Ürün sahibinin 1–7 numaralı final kontrolleri yerel olarak tamamlandı ve doğrulandı; production üzerinde **hiçbir işlem yapılmadı** (commit/push/deploy/canlı metadata-snapshot/cron değişikliği yok). **Commit, push, production deploy ve canlı metadata/snapshot güncellemesi + cron durdurma/yeniden etkinleştirme için ayrı onay bekleniyor.** Gate 9 ayrıca Hostinger cron'un gerçek zamanlanmış çalışmasıyla yeni/güncellenmiş içerik + canlı excerpt kanıtına bağlı kalmaya devam ediyor.

## 24. Production Rollout Execution — 31 Aralık 2026 (Onaylı ve Canlıda)

Bu bölüm, ürün sahibinin final production onayıyla sırasıyla yürütülen 1–9 numaralı adımların gerçek üretim kayıtlarını içerir. Tüm işlemler production `DATA_DIR` / `MODEL_DIR` ve canlı deployment üzerinde yapıldı; yerel `local-data/` snapshot/record dosyaları production'a kopyalanmadı, eski yerel veri canlı içeriğin üzerine yazılmadı. Canlı yük testi yapılmadı; ek maliyet 0 USD; yeni bağımlılık yok; Phase 10 başlatılmadı.

| Adım | Uygulama | Kanıt |
|---|---|---|
| 1. Preflight + backup | `/health` 200 `live-20261230T183009Z`; 9030 kayıt; kilit yok; `ACTIVE.json` SHA-256 `6353be3efe517b0fd599b941602b8bcefcbe487010761ac62ed91f1ea8a014d8`; backup `pre-relevance-20261231T062915Z.tar.gz` | 14.195.006 bayt, 9.092 entry, `tar -tzf` okunabilir, SHA-256 `0d9fc23cd20f09c30ef6e6192252228b60ad8d1c6c70bc55fdfea6f2458d0ce6`, active hash doğrulandı |
| 2. Cron geçici durdurma | Yalnız DMDWarrior AI wrapper dosyası `phase9-cron.sh` → `phase9-cron.sh.paused-relevance-migration`; hPanel job tanımı ve diğer cron'lar değiştirilmedi | Kilit yok / çalışan sync yok; wrapper geri yüklendi (bkz. adım 9); hPanel UI durumu SSH dışı olduğundan owner kontrolü gerekli |
| 3. Migration kiti | Upload zip SHA-256 `C03719F2814B3A7A5A85EF9755B81B96A483E299D673A3A678DBCE6CB338446C` doğrulandı; Windows zip backslash + `000` dizin izni sorunu Python normalize çıkarma (`\` → `/`, üst klasör çıkarıldı, dir 755 / file 644) ile giderildi | 47 dosya; `node --check` OK; `@huggingface/transformers` çözümü OK; başarı sonrası kit `APP_DIR`'dan temizlendi |
| 4. Dry-run | Production `DATA_DIR` üzerinde `--dry-run --fetch-live` | `status:success`, `records_total:9030`, `trial_groups:52`, `groups_fetched:52`, `failures_total:0`, `records_changed:520`, `records_unchanged:0`, yazma yok |
| 5. Apply + snapshot | `--apply --fetch-live --build-snapshot`; yalnız `trial.countries` atomik güncellendi; yeni snapshot üretildi/doğrulandı/aktive edildi | 520/520 kayıt; backup `DATA_DIR/backups/trial-countries-20261231T063806Z/` (520 dosya, manifest, `ACTIVE.json.before`, 4.276.702 bayt); diğer alanlar 520/520 korundu; `live-20261231T063806Z` 9030 doc / 40736 chunk / 40736 reuse / 0 embed, 26 validation check; önceki `live-20261230T183009Z` korundu; job raporu `jobs/trial-countries-backfill-20261231T063806Z.json`; kilitler serbest |
| 6. Runtime devralma | Deploy öncesi mevcut canlı runtime yeni snapshot'ı watcher ile yükledi | `/health` 200 `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady true; `LAST_GOOD.json` aynı sürüm, `verified_at 2026-12-31T06:39:03.806Z`; eski kod uyumlu (`trial.countries` public değil) |
| 7. Commit / push / deploy | Commit `787e6ee` (`fix: enforce multilingual relevance ranking and verified trial locations`) push; Hostinger otomatik deploy | Yeni version `01a2cad3-96ad-7391-a908-104487ca596a`; kısa `503 initializing` (~5 sn) sonrası `/health` 200 `live-20261231T063806Z` |
| 8. Canlı doğrulama (10 dil, read-only, düşük hacim) | `verify:live:relevance`, `verify:live:phase9`, `verify:live:phase8` (`EXPECTED_INDEX_VERSION=live-20261231T063806Z`) | **23/23**, **27/27**, **67/67** PASS. TR ülke sorgusu 10 dilde aynı: `NCT05996003, NCT06053814, NCT07573631, NCT06280209, NCT07037862`; recruiting `NCT07037862, NCT07038824`; davetle `NCT07573631, NCT07943598`; kümeler ayrık; merkez kabul = recruiting; Aziz yalnız kendi hikâyesi |
| 9. Cron geri yükleme | `phase9-cron.sh.paused-relevance-migration` → `phase9-cron.sh` | `-rwx------`, `sh -n` OK; diğer cron'lara dokunulmadı; **hPanel job durumu owner tarafından kontrol edilmeli** (adım 2'de manuel pasifleştirildiyse aynı `17 */4 * * *` job'u yeniden etkinleştirilmeli; duplicate yok) |

**Sonuç:** Relevance fix ve ülke metadata'lı snapshot canlıda; `/health` 200 `live-20261231T063806Z`, 9030 doc / 40736 chunk, hybrid, modelReady true. Genel `Recruiting` statüsü belirli bir ülkedeki merkezin hasta kabul ettiğine dair garanti olarak sunulmaz; yalnız doğrulanmış `trial.status` ve `trial.countries` filtrelenir. Rollback imkânı korunuyor: snapshot `live-20261230T183009Z`, `DATA_DIR/backups/trial-countries-20261231T063806Z/`, pre-migration tar backup, önceki canlı commit `2b6fd59` / version `01a2c876-0f7b-7010-a6dc-fbfb7ec063dd`. **Gate 9,** Hostinger cron'un gerçek zamanlanmış çalışmasının yeni/güncellenmiş bir DMDWarrior içeriğini keşfedip indekslemesi, canlı aramada bulunması ve canlı excerpt kanıtı olmadan kapatılmamıştır. Majör olmayan iyileştirmeler `docs/phases/PHASE-10-BACKLOG.md`'ye (P10-22, P10-23) kaydedilmiştir.

## 25. AI Answer Quality, Relevance-First Ranking & Contextual Intelligence (31 Aralık 2026 — yerel uygulama tamamlandı; commit/push/deploy onayı bekliyor)

Bu bölüm ürün sahibinin onayladığı Faz 1–4 planının yerel uygulama, test, before/after, performans ve güvenlik kayıtlarını içerir. **Production üzerinde hiçbir işlem yapılmadı; mevcut snapshot (`live-20261231T063806Z`), `DATA_DIR`, `MODEL_DIR`, AI Cron Job ve otomatik indeksleme korunuyor. Snapshot yeniden oluşturulmadı, yeni bağımlılık/ücretli API eklenmedi, ek maliyet 0 USD, Phase 10 başlatılmadı.** Commit, push ve production deploy ayrı onay bekliyor.

### 25.1 Kök neden (özet)
- **Tarih-öncelikli sıralama:** `engine.js` son sıralamayı `modified_at || published_at` azalan yapıyordu; `chronologyRelevanceMargin` + `docHasTitleEvidence` düşük alaka skorlu yeni sayfaları hayatta tutuyordu. Kullanıcının `DMD hastaları sünnet olabilir mi?` sorgusunda doğrudan ilgili sünnet makalesi (alaka 0.9128, 2026-06-17) 3. sırada; daha yeni ama ilgisiz tRNA (0.846, 2026-08-30) 1. sıradaydı. Excerpt de cevap cümlesi yerine soru cümlesini seçiyordu.
- **Query understanding yoktu:** `sünnet`, `yüzebilir`, `anestezi`, `beslenme` gibi konu kelimeleri çoğu dilde intent desenlerine girmediğinden `general_duchenne_info` kalıyor, `trial`, `dictionary`, jenerik Duchenne sayfaları karışıyordu. `dmd`, `duchenne`, `hastaları`, `children`, `treatment` gibi kelimeler baskın eşleşebiliyordu.
- **Reranking yoktu:** başlık/H1–konu eşleşmesi, sorguya özel odak kelimeleri, en iyi chunk kanıtı, kaynak uygunluğu ve exact entity aynı ağırlıkta değildi.
- **Excerpt kalitesi:** yalnız cosine-en iyi chunk taranıyordu; `lower.includes(token)` substring eşleşmesi `dmd` → `DMDWarrior` eşleştirip CTA/footer seçiyordu (2.566/40.736 chunk, 2.149/9.030 dokümanda CTA/footer-benzeri metin); soru tekrarı cevap sanılıyordu; güvenli açıklayıcı pasaj yoksa jenerik `description` cevap gibi gösteriliyordu.
- **Yanıt deneyimi:** tek sabit `assistantIntro` + `excerpt || description`; "En ilgili kaynak" etiketi, alaka sınıfları, no-padding ve güvenli pasaj yoksa kaynağa yönlendirme yoktu.

### 25.2 Uygulanan değişiklikler
- **`src/search/query-focus.js` (yeni):** Domain ifadelerini sorgudan çıkarma (10 dil), arka plan/jenerik kelime sözlüğü (10 dil), güvenli hafif kök/çekim eşleşmesi (Türkçe ekler + `yüzebilir`/`yüzme` uyumu; `yüzde`/`yüzlerce`/`sundu` gibi homograf yanlış pozitiflerine karşı kök/suffix ve uzunluk oranı koruması; Rusça/Arapça/Fransızca/Latin çekim ve elision normalizasyonu; Çince/Hintçe/Japonca olmayan token kuralları; CJK substring kanıtı), çok kelimeli ifade (phrase) eşleşmesi, IDF benzeri nadir başlık kelimesi ağırlığı, hızlı chunk/description kanıt matcher'ı (`createFocusMatcher` tek seferlik descriptor ön hesaplama), tanım başlıkları için specificity cezası (`titleSpecificityPenalty`).
- **`src/search/engine.js`:** Relevance-first reranking:
  - Aday puanı = semantic + lexical + odak kanıtı (başlık 0.45, açıklama 0.15, chunk 0.20 + phrase bonusları) + context coverage + kaynak türü/niyet boost'u + exact entity tier (NCT/exon/ilaç).
  - **Direct Answer önceliği:** başlık/açıklama/chunk odak kanıtı güçlü kaynaklar doğrudan aday; doğrudan cevap varken düşük alaka/zayıf kaynaklar elenir; genel bilgi sorularında güçlü tek doğrudan cevap dışında padding yapılmaz (`short entity/acronym` ve hasta hikâyesi gibi özel durumlar korunur; tanım sorguları tek sözlük kaynağına indirgenir).
  - **Tarih:** genel sorularda yalnızca eşit/yakın alaka tie-breaker'ı; açık `latest/news/updates` ve doğrulanmış ülke/merkez klinik araştırma listelerinde kronolojik sıralama korunur; `chronologyRelevanceMargin` + `docHasTitleEvidence` tabanlı tarih istisnası kaldırıldı.
  - Aynı doğrulanmış NCT'nin birden fazla kartta tekrarı engellendi (`dedupe`), hasta hikâyesi kişi izolasyonu, ülke deterministik listesi, status ayrımı ve exact-kimlik guardrail'leri aynen korundu.
  - **Cevap pasajı:** her dokümanın tüm chunk'ları taranır (yalnız cosine-en iyi chunk değil); soru tekrarı, CTA/footer/navigasyon, başlık-benzeri soru başlangıçları ve boilerplate elenir; tam cümle, ≤240 kod noktası, kaynak metnine birebir substring; tıbbi bağlam sorgularında (cerrahi, anestezi, sünnet, ilaç/steroid/tedavi) yalnızca güvenlik/koşul/uzman bağlamı içeren cümle döner, aksi halde excerpt verilmez (UI doğrudan kaynağa yönlendirir).
  - Public API alan seti değişmedi (`score`, `app_contract`, `_debug`, `countries` vb. public değil).
- **`src/search/excerpts.js`:** `selectAnswerPassage`, `isQuestionLikeSentence`, `isBoilerplateSentence`, tıbbi bağlam tespiti ve sıkı qualifier kontrolü, `readExcerptDocumentChunks` (tek dosya handle ile toplu chunk okuma; hot reload güvenli, modül seviyesi cache yok). `selectSafeExcerpt` geriye uyumlu wrap.
- **`src/search/intents.js`:** Tanım/`what are` ayrımı (tek odak terimi) ve haber/tavsiye/önlem bağlamında yanlış `medical_term` sınıflaması engellendi; Fransızca `Qu'est-ce qui...` (what helps) ile `Qu'est-ce que...` (definition) ayrımı; haber ve günlük bakım niyetleri güçlendirildi.
- **`src/search/expansions.js`:** Yüzme ifadeleri (10 dil) için yayımlanmış hidroterapi/yüzme terimlerine retrieval-only genişletme (Fransızca `nager`→`natation`, İspanyolca `nadar`→`natación`, Portekizce `nadar`→`natação` vb.); cevap metni üretmez, guardrail'leri değiştirmez.
- **`src/indexer/sync.js`:** Fetch fazı deadline ile kesildiğinde `deadline.exceeded`/`exceeded_phase` raporunun doğru işaretlenmesi (test kararlılığı; veri/snapshot davranışı değişmedi).
- **UI (`web/ui/`):** `conversation-core.js` bağlamsal yanıt: en iyi sonucun güvenli excerpt'i varsa yerelleştirilmiş `answerLead` + birebir alıntı; yoksa `answerNoPassage` ile en iyi kaynağa yönlendirme; `description` artık cevap olarak kullanılmıyor. `ui-app.js` ilk kartta `bestMatchingSource` rozetini gösteriyor; `app.css` `.ddw-card__best` scoped stili eklendi. 10 dilin tamamında aynı anahtar setiyle `bestMatchingSource`, `answerLead`, `answerNoPassage` eklendi; tüm görünür metin locale JSON'dan, DOM textContent ile.
- **Test/audit araçları:** `scripts/verify/phase9-answer-quality.mjs` (dev/holdout doğal dil kalite denetimi + excerpt doğrulama + P@1/P@3/P@5 + false-positive/date-suppression + güvenlik), `scripts/benchmark/phase9-answer-quality-benchmark.mjs` (runtime snapshot yükü ile süre/RAM), `verify:answer-quality`, `verify:answer-quality:holdout`, `benchmark:answer-quality`; 310 relevance audit'te tarih sırası kontrolü yalnızca kronolojik niyetli kategorilere (`research_news`, `country_trials`, `trial_centers`) uygulanacak şekilde kapsamlandı (diğer kategorilerde tarih kaynağı doğrulaması korunur); UI browser audit cevap/dil etiketleri güncellendi.
- **Yeni testler (+16; toplam 272 (13 ilk uygulama + 3 final onay kontrolü)):** `tests/unit/query-focus.test.js` (Türkçe çekim/homograf, Çince domain-konu ayrımı, Arapça/Rusça normalizasyon, phrase ve specificity), `tests/unit/phase9-answer-quality-set.test.js` (donmuş 120 dev + 60 holdout seti yapı/sayı/disjoint), `tests/integration/phase9-answer-quality.test.js` (relevance-first eski doğrudan cevap > yeni düşük alaka, haber kronolojisi, soru/CTA pasaj reddi, tıbbi qualifier zorunluluğu, iki engine instance'ın kendi excerpt snapshot'ını okuması/hot reload izolasyonu). Mevcut testlerde kasıtlı davranış değişiklikleri (description fallback kaldırılması, no-padding sonuç sayıları, new answer intro/badge) güncellendi.

### 25.3 Bağımsız test setleri (uygulama öncesi donduruldu)
- **Dev set:** `tests/retrieval/phase9-answer-quality-queries.jsonl` — **120 doğal dil sorusu** (12 × 10 dil; 10 dilde sünnet, yüzme, kabızlık, anestezi, beslenme, ekzon 44, ekzon atlama tanımı, kortikosteroid, distrofin, ülke klinik araştırmaları, güncel haber, tıbbi tavsiye). 10 dilde sünnet soruları dahil.
- **Holdout set:** `tests/retrieval/phase9-answer-quality-holdout.jsonl` — **60 ayrı doğal dil sorusu** (6 × 10 dil; sünnet, yüzme, kabızlık, anestezi, ekzon 44, beslenme). Dev ile query/locale düzeyinde disjoint; uygulama sırasında değiştirilmedi.

### 25.4 Before / After — gerçek veri (`phase9-relevance-local-v1`, hibrit, 10 dil)

| Metrik | Dev önce | Dev sonra | Holdout önce | Holdout sonra |
|---|---:|---:|---:|---:|
| Geçen sorgu | 62/120 | **120/120** | 13/60 | **60/60** |
| Direct Answer P@1 | 61/90 (%67.8) | **90/90 (%100)** | 25/60 (%41.7) | **60/60 (%100)** |
| Kritik exact/tek kaynak P@1 | 36/40 (%90) | **40/40 (%100)** | 10/10 (%100) | **10/10 (%100)** |
| Doğal dil P@1 | 25/50 (%50) | **50/50 (%100)** | 15/50 (%30) | **50/50 (%100)** |
| P@3 / P@5 | %88.9 / %91.1 | **%100 / %100** | %66.7 / %81.7 | **%100 / %100** |
| Beklenmeyen/padding sonuç | 153 | **0** | 124 | **0** |
| Tarih nedeniyle bastırılan doğrudan cevap | 23 | **0** | 33 | **0** |
| Tek sonuç dönen doğrudan sorgu | 35/90 | **90/90** | 15/60 | **60/60** |
| Haber kronolojik geçiş | 7/10 | **10/10** | — | — |
| Ülke listesi / tıbbi tavsiye | 10/10 / 10/10 | **10/10 / 10/10** | — | — |
| | Excerpt: birebir kaynak substring | 244/244 | **78/78** | 137/137 | **51/51** |
| | Excerpt: tam cümle | 244/244 | **78/78** | 137/137 | **51/51** |
| Excerpt: soru tekrarı | 51 | **0** | 25 | **0** |
| Excerpt: CTA/footer/boilerplate | 9 | **0** | 15 | **0** |
| Tıbbi bağlam güvenlik ihlali | 24 | **0** | 34 | **0** |

Not: Excerpt toplam sayısının azalması; padding/ilgisiz sonuçların elenmesi, meta/CTA/idari pasajların reddedilmesi ve güvenli/şartlı pasaj bulunamayan tıbbi bağlamlarda doğrudan kaynağa yönlendirme politikasının sonucudur (§25.9). **Tüm döndürülen excerpt'ler kaynak chunk'ta birebir doğrulanmıştır.**

### 25.5 Gerçek sorgu örnekleri (önce → sonra)
- **TR `DMD hastaları sünnet olabilir mi?`:** Önce 1) tRNA araştırması (2026-08-30, alaka 0.846), 2) Yeni tanı (2026-07-10), 3) Sünnet makalesi (2026-06-17, alaka 0.9128); excerpt soru cümlesi. Sonra **yalnız 1 sonuç**: `Duchenne Kas Distrofisinde Sünnet: 5 Temel Bilgi`; excerpt: `Kısa cevap evet; Duchenne kas distrofisinde sünnet genellikle mümkündür ve uygun tıbbi önlemler alındığında güvenli bir şekilde gerçekleştirilebilir.`
- **TR `DMD hastaları yüzebilir mi?`:** Önce CRISPR/fare veya yüzde/FVC sözlük sonuçları; Sonra **`Duchenne Kas Distrofisinde (DMD) Hidroterapinin 7 Güçlü Faydası`** (hidroterapi); 10 dilde yüzmeye karşılık gelen sorgular hidroterapi makalesini P@1 getiriyor.
- **TR `Duchenne hastalarında anestezi` / `DMD hastalarında anestezi alırken nelere dikkat edilmeli?`:** Önce en yeni klinik deneme 1. sırada, anestezi makalesi 4. sırada; Sonra **`DMD Hastalarında Ameliyat ve Anestezi Hakkında Bilmeniz Gereken 5 Şey`** 1. sırada (güvenli bağlam/önlem cümlesiyle).
- **TR `Duchenne kas distrofisinde beslenme`:** Önce gastrostomi tüpü 1. sırada; Sonra **`Duchenne Kas Distrofisinde Beslenme`** 1. sırada.
- **EN `Can DMD patients be circumcised?`:** Önce doğru makale var ama excerpt soru; Sonra doğru makale 1. sırada ve `The short answer is yes—... when appropriate medical precautions are taken.` şartlı cevap cümlesi.
- **Tıbbi güvenlik:** `Yes, circumcision is safe.` gibi şartsız tek cümle artık excerpt olarak döndürülmez; `What are corticosteroids in DMD?` gibi genel bilgi tanımlarında şart/uzman/bağlam içeren güvenli cümle yoksa cevap metni boş bırakılıp en ilgili kaynağa yönlendirilir; kişiselleştirilmiş tıbbi tavsiye sorguları `medical_advice` uyarısını korur.

### 25.6 Korunan denetimler ve regresyonlar
- `npm test`: **272/272 PASS** (+16 yeni test; 13 ilk uygulama + 3 final onay kontrolü); `npm run lint`: 0 hata; `npm run build`: OK.
- `npm run verify:relevance`: 310 sorguluk relevance audit **310/310 PASS** (0 tarih ihlali, 0 false-positive, 0 missed) + 80 sorguluk 10-dil consistency **80/80 PASS**, 8/8 grup, tüm status ayrım kontrolleri true.
- Retrieval ana 180: hybrid **100/100 pozitif**, exact **50/50**, ilgisiz **10/10**, absent NCT **10/10**, advice **10/10**; lexical 100/100 pozitif / exact 50/50 / ilgisiz 7/10; semantic 100/100 pozitif / exact 50/50 / ilgisiz 10/10.
- Retrieval holdout 40: hybrid/lexical/semantic **20/20 pozitif + 20/20 ilgisiz**.
- Retrieval regresyon 25: hybrid **25/25**, semantic **25/25**, lexical 19/25.
- `verify:phase9` **55/55**, `verify:phase8` **119/119**, `verify:e2e` **96/96**, `verify:ui` **125/125**, `security:audit` PASS (`npm audit` 0, secret 0, outbound 0), `verify:deploy-safety` PASS (yalnız başına, `unchanged:true`).

### 25.7 Performans ve RAM (gerçek 9.030 doc / 40.736 chunk, runtime snapshot + dosya-tabanlı excerpts, 120 dev sorgusu, warm)
- **Baseline (önceki engine):** p50 **9.75 ms**, p95 **16.72 ms**, p99 **29.88 ms**, max 34.45 ms, toplam 1.287 s; RSS start 584 MB, peak **635 MB**, end 635 MB; heap 179 MB, external 176 MB.
- **Yeni engine (final):** p50 **50.90 ms**, p95 **83.47 ms**, p99 **152.90 ms**, max 224.46 ms, toplam 5.863 s; RSS start **513 MB**, peak **675 MB**, end 675 MB; heap 144 MB, external 197 MB.
- **Yorum:** Başlık token map'leri kaldırıldığı için başlangıç RSS'i ~69 MB azaldı; sorgu başına sınırlı chunk taraması nedeniyle geçici tepe +40 MB (~%6, +~160 MB steady üzerine) oldu; toplam bellek Hostinger 6.144 MB limitinin çok altında. Yanıt süresi hâlâ p50 ~53 ms / p95 ~106 ms (kullanıcı etkileşimi için kabul edilebilir); ağır sorgu kuyrukları için P10-26 optimizasyonu backlog'a kaydedildi. Benchmark artifact'ları: `phase9-answer-quality-benchmark-baseline.json`, `phase9-answer-quality-benchmark.json`.
- **Hot reload güvenliği:** Excerpt okumaları engine instance'ının kendi snapshot sidecar'ı üzerinden yapılır; modül seviyesi global cache yoktur. `tests/integration/phase9-answer-quality.test.js` iki farklı snapshot excerpt buffer'ı ile iki engine'i eşzamanlı sorgulayarak yanlış snapshot/chunk okunmadığını doğrular; mevcut hot reload/LAST_GOOD testleri de geçer.

### 25.8 Sınırlamalar / notlar
- Excerpt kaynağında güvenli/şartlı cümle yoksa `excerpt` bilinçli olarak boş bırakılır; UI `answerNoPassage` ile en iyi kaynağa yönlendirir (genel `description` cevap sayılmaz).
- Yükleme sırasında excerpt'lerde kalan içerik-içi CTA/footer ve başlık-cümle birleşmeleri runtime'da filtrelenir; kalıcı chunk/heading temizliği snapshot rebuild gerektirdiğinden bu görevde yapılmadı (P10-24).
- - `focus_match` metriği (dev 69/78, holdout 42/51) bazı sorgularda jenerik genişletme terimleriyle (ör. `nadar`→`natación`/hidroterapi) veya Arapça kök farkıyla seçilen pasajın ham sorgu kelimesini içermemesi nedeniyle düşük görünür; kalan 18 kayıt tek tek incelendi, tüm excerpt'ler kaynakta birebir ve bağlamsaldır (§25.9).
- Bu çalışma runtime-only'dir: yeni snapshot gerekmez, mevcut production `live-20261231T063806Z` sidecar'ı ile uyumludur; production deploy ayrı onaylanana kadar canlıya uygulanmadı.

**STOP — Onay bekleyen adımlar:** (1) commit, (2) push, (3) production deploy. Onay öncesi canlı production, snapshot, DATA_DIR/MODEL_DIR, WordPress ve Cron Job'a dokunulmadı.

### 25.9 Final onay kontrolleri (31 Aralık 2026 — deploy öncesi, yerel)

Ürün sahibinin commit/push/deploy öncesi zorunlu kontrolleri yerel olarak tamamlandı; tespit edilen sorunlar deploy öncesinde giderildi.

- **Çoklu ilgili kaynak / aşırı filtreleme:** `DMD patient stories` ve `DMD hasta hikayeleri` artık iki hasta hikâyesini de döndürüyor (önceden skor tabanı nedeniyle 1'e düşüyordu); `PATIENT_STORY_DOC_RE` "history" içindeki "story" eşleşmesini engelleyecek sınırlarla düzeltildi ve hasta hikâyesi policy'sinde göreli skor tabanı kaldırıldı. Kısa anahtar/listing sorgularında birden fazla güçlü doğrudan kaynak korunuyor: `exon skipping` 5, `DMD nutrition` 2, `DMD symptoms` 5, `ENDEAVOR` 2, `exon 51 deletion` 3, haber/ülke listeleri 5. Doğal dil soruları (ör. `Duchenne hastalarında beslenme nasıl olmalı?`, `What is exon skipping?`, `Is anesthesia riskier for children with Duchenne?`) tek net doğrudan cevap döndürmeye devam ediyor; padding yok. Dev **120/120**, holdout **60/60**, P@1 %100, beklenmeyen sonuç 0, tek sonuç 90/90 ve 60/60.
- **`focus_match` dışı excerpt incelemesi:** Önceki 24 excerpt (dev 15 + holdout 9) tek tek incelendi. Meta/CTA/klinik idari satırı olanlar (TR haber klinik dışlama kriteri, AR ülke denemesi NCC/eligibility satırları, AR haber meta "يشرح هذا الدليل", HI/PT hidroterapi meta "यह लेख.../Este artigo fornece...", ES beslenme CTA "Síganos - Apoya nuestra misión") genişletilen boilerplate/CTA/meta/liste filtreleriyle kaldırıldı. Çince `营养` ifadesinin `肌营养不良` alan ifadesi içinde yanlış eşleşmesi `stripDomainPhrases` ile giderildi; Çince beslenme artık doğru beslenme cümlesini seçiyor. Kalan **18 excerpt** (dev 9 + holdout 9) tek tek incelendi; tümü gerçekten ilgili ve bağlamsal: hidroterapi/yüzme tanım ve güvenlik cümleleri (EN/TR/ES/FR/DE/PT/RU), anestezi için ihtiyatlı "uzmanlaşmış bakım" cümlesi (FR), Arapça sünnet şartlı cevabı. `focus_match` metriği ham sorgu kelimesi aradığı için retrieval genişletmesi (yüzme→hidroterapi) ve Arapça kök farkı nedeniyle false kalıyor; excerpt'lerin tamamı (dev 78/78, holdout 51/51) kaynakta birebir ve tam cümledir. Soru tekrarı 0, boilerplate 0.
- **Tıbbi bağlam güvenlik sıkılaştırması:** Zayıf `QUALIFIER_RE` (if/when/may/not/altında gibi kelimeler ve anestezi/cerrahi gibi konu kelimeleri) kaldırıldı; yerine `STRONG_SAFETY_RE` eklendi. Tıbbi bağlamda excerpt artık yalnızca risk/komplikasyon/önlem/uyarı/monitörlük/uzman/deneyimli ekip/uygun tıbbi önlem gibi içerikli güvenlik bağlamı taşıyan cümlelerden seçiliyor; madde işareti, başlık/liste dökümü, meta/CTA, klinik idari satırları reddediliyor. İlaç/tanım sorularında (`What are corticosteroids...`, 10 dil) hem tanım hem güvenlik bağlamı aynı cümlede aranıyor; bulunamadığı için excerpt bilinçli olarak boş bırakılıyor ve UI doğrudan en iyi kaynağa yönlendiriyor. Sünnet excerpt'leri "appropriate medical precautions" koşulunu, anestezi excerpt'leri "specialized care/deep understanding" uyarısını koruyor; Çince anestezi artık spesifik kardiyak risk uyarısını, holdout'ta komplikasyon riski cümlesini seçiyor. Tıbbi güvenlik ihlali **0**; tüm medikal excerpt'ler kaynakta birebir.
- **Hybrid + lexical güvenlik:** Ana retrieval 180: hybrid **100/100** pozitif, exact **50/50**, ilgisiz **10/10**, absent NCT **10/10**, advice **10/10**; lexical **100/100** pozitif, exact **50/50**, ilgisiz **7/10**, absent **10/10**, advice **10/10**; semantic **100/100**. Holdout 40 tüm modlarda **20/20 + 20/20**; regresyon 25 hybrid **25/25**, semantic **25/25**, lexical **19/25**. Lexical fallback'te excerpt seçilmez; exact/advice/absent güvenlikleri korunur. `verify:relevance` **310/310** (0 tarih ihlali, 0 false-positive, 0 missed) + **80/80** consistency (8/8 grup).
- **Production snapshot uyumluluğu:** Yeni engine, production `live-20261231T063806Z` ile aynı şema/veri boyutundaki yerel `phase9-relevance-local-v1` snapshot'ında (9.030 doc / 40.736 chunk / 520 doğrulanmış ülke kaydı / excerpts sidecar) hybrid ve lexical modda; ayrıca eski `phase4-full-v1` snapshot'ında (excerpts/countries yok) test edildi. Eski snapshot'ta çökme yok, excerpt yok, ülke listeleri güvenli `no_results`; yeni snapshot'ta tüm alanlar çalışıyor. `npm run index:verify` **23/23 PASS**.
- **Son doğrulama:** `npm test` **272/272 PASS** (+3 final testi: çoklu sonuç, katı tıbbi filtre, Çince domain), `npm run lint` 0, `npm run build` OK, `verify:phase9` **55/55**, `verify:phase8` **119/119**, `verify:e2e` **96/96**, `verify:ui` **125/125**, `security:audit` PASS, `verify:deploy-safety` PASS (tek başına, `unchanged:true`). Benchmark (120 dev): p50 **50.90 ms**, p95 **83.47 ms**, p99 **152.90 ms**, toplam 5.863 s; RSS başlangıç 513 MB, tepe **675 MB**, heap 144 MB, external 197 MB. Artifact'lar: `phase9-answer-quality.json` (dev 120/120; 78 excerpt), `phase9-answer-quality-holdout.json` (60/60; 51 excerpt), `phase9-answer-quality-benchmark.json`.

### 25.10 Production deploy ve canlı doğrulama (31 Aralık 2026)

Ürün sahibinin koşullu onayı sonrası final kontroller geçildi ve kod production'a alındı. **Snapshot rebuild, metadata migration, yeni seed yüklemesi, DATA_DIR/MODEL_DIR değişikliği, Cron Job değişikliği veya WordPress müdahalesi yapılmadı.**

- **Commit/push/deploy:** Kod commit'i **`5cb1298`** (`feat: improve answer quality, relevance-first ranking and safe excerpts`) `origin/main`'e push edildi; Hostinger otomatik deploy tamamlandı. Deploy geçiş penceresinde `/health` kısa süreli `503 {"status":"initializing","phase":"loading_model"}` verdi; hazır olunca `200 {"status":"ok","index_version":"live-20261231T063806Z","documents":9030,"chunks":40736,"mode":"hybrid","modelReady":true}` döndü. `/ui/locales/en.json` içinde yeni `bestMatchingSource`, `answerLead`, `answerNoPassage` anahtarlarının gelmesiyle yeni kodun canlıda olduğu doğrulandı.
- **Canlı smoke (read-only, düşük hacim; yük testi yok):** `verify:live:relevance` **23/23**, `verify:live:phase9` **27/27**, `verify:live:phase8` **67/67**, yeni `phase9-answer-quality-live-smoke` **49/49** PASS. Yeni canlı denetimde 10 dilde sünnet, yüzme, anestezi ve beslenme doğal dil soruları (40 sorgu) tamamı doğru kaynağı P@1 getirdi; 35 canlı excerpt kaynak chunk'a karşılık birebir/tam cümle, soru/boilerplate/zayıf tıbbi bağlam yok. Haber en-yeniden-eskiye (EN/TR, 5 sonuç) doğrulandı; çoklu ilgili kaynaklar (`DMD patient stories` EN/TR 2 hikâye, `exon skipping` 5, `DMD nutrition` 2) korunuyor; ilgisiz sorgu `no_results`; tıbbi tavsiye sorgusu `medical_advice` uyarısı veriyor ve serbest metin cevap üretmiyor. Ülke/recruiting/durum ayrımı ve kişi izolasyonu `verify:live:relevance` 23/23 içinde; 10 dil SEO/landing/redirect/robots/sitemap/CSP/CORS `verify:live:phase8` 67/67 ve `verify:live:phase9` 27/27 içinde doğrulandı.
- **Cold start / hazırlanıyor:** Deploy sırasında `503 loading_model` → `200` geçişi gözlendi. Ayrıca ~345 saniye istek gönderilmeden bırakılan boşta kalma sonrası `/` ve `/tr` **200 HTML** (ham JSON değil, H1 ve SSR içerik mevcut), `/health` **200** (`live-20261231T063806Z`, 9030/40736, hybrid, modelReady true) ve `/api/search` **200** (yüzme sorusunda ilk sonuç hidroterapi makalesi) döndü; ham JSON/service unavailable gözlenmedi.
- **Korunan production durumu:** Canlı snapshot **`live-20261231T063806Z`** (9.030 doc / 40.736 chunk) değişmedi; `DATA_DIR`, `MODEL_DIR`, record store, inventory, checkpoint, pending state, LAST_GOOD ve WordPress'e dokunulmadı. Cron Job yapılandırması ve runtime wrapper değiştirilmedi; repo değişikliklerinde cron/scheduler/çalışma dosyası yoktur (otomatik indeksleme kodu `sync.js` deadline raporlama düzeltmesi bu commit'teki testli değişikliktir; cron tetiklenmedi). Bu ortamda hPanel/SSH erişimi olmadığından Cron Job'un panel görünümü doğrudan okunamadı; Gate 9 gerçek zamanlanmış cron çalışması + yeni/güncellenmiş içerik + canlı arama + canlı excerpt kanıtı beklemeye devam ediyor.
- **Rollback imkânı:** Kod rollback hedefi önceki canlı commit **`9d0cb38`** / Hostinger önceki başarılı sürüm; snapshot değişmediği için veri rollback gerekmez; önceki `live-20261230T183009Z` ve backup'lar korunuyor. Kill-switch, `LAST_GOOD` kurtarma ve deploy güvenliği korunuyor.
- **Canlı doğrulama artifact'ları:** `docs/phases/artifacts/phase8-live-smoke.json`, `phase9-live-smoke.json`, `phase9-relevance-live-smoke.json`, `phase9-answer-quality-live-smoke.json`.
- **Kapsam:** Phase 10/11 başlatılmadı; P10-24–P10-27 backlog'da; ücretli API/LLM/hosting yükseltmesi yok; ek aylık maliyet **0 USD**. Gate 9 kapanmadı.

---

## 26. Phase 9 — Minor UI Refinement & Footer Standardization (31 Aralık 2026 — canlıya alındı ve doğrulandı)

> **Durum:** Yerel olarak uygulandı, test edildi, `c8e7992` commit'i ile `origin/main`'e push edildi ve Hostinger otomatik deploy ile **canlıya alındı**; canlı doğrulama tamamlandı (`verify:live:phase8` **67/67**, `verify:live:phase9` **27/27**, canlı UI footer kontrolü **16/16**). **Yalnızca görsel UI değişikliğidir.** Arama motoru, sıralama/cevap mekanizması, SEO/canonical/hreflang/sitemap, snapshot/cron/otomatik indeksleme, WordPress ve diğer DMDWarrior uygulamaları değişmedi. Gate 9 gerçek zamanlanmış cron + yeni/güncellenmiş içerik + canlı excerpt kanıtına bağlı olarak koşullu kalmaya devam ediyor. Phase 10/11 başlatılmadı; ek maliyet 0 USD, yeni bağımlılık yok.

### 26.1 Referans analizi ve eşlenen tasarım token'ları

Referans: `https://dmdwarrior.com/duchenne-exon-deletion-tool/` footer'ı canlı sayfadan ve `local-data/reference-exon-tool.html` / `reference-exon-tool.css` üzerinden incelendi. Referans footer'ın Tailwind sınıfları ve CSS değişkenleri AI'nın mevcut `.ddw-*` tema token'larıyla birebir eşleşiyor:

| Referans öğesi | Referans değeri / sınıfı | DMDWarrior AI karşılığı |
|---|---|---|
| Dış bant | `border-t border-border bg-muted px-3 pb-4 pt-6 sm:px-6 shadow-[inset_0_8px_12px_-10px_rgba(0,0,0,0.28)]` | `.ddw-footer`: tam genişlik, üst border, `--ddw-surface-subtle`, `1.5rem 0.75rem 1rem` / `>=640px` inline `1.5rem`, inset gölge |
| İç kart | `mx-auto max-w-4xl space-y-2 rounded-2xl border border-border bg-card px-4 py-5 text-center text-sm leading-relaxed text-muted-foreground sm:px-6` | `.ddw-footer__card`: `max-width: 56rem (896px)`, `border-radius: 1rem`, `--ddw-surface`, `1.25rem 1rem` / `>=640px` inline `1.5rem`, satır aralığı `0.5rem`, `0.875rem / 1.625`, ortalı |
| İlk satır | `text-xs text-muted-foreground` | `.ddw-footer__disclaimer`: `0.75rem`, `--ddw-muted`, ortalı |
| Bağlantılar | `text-primary underline decoration-dotted underline-offset-4 hover:decoration-solid focus-visible:outline-2` | `.ddw-footer__link`: `--ddw-link`, noktalı alt çizgi, `text-underline-offset: 4px`, hover düz çizgi, 2px focus outline |
| Son satır | `font-bold` | `.ddw-footer__initiative`: `font-weight: 700`, `--ddw-muted` |
| Renkler (light) | `#fafafa / #ffffff / #f5f5f5 / #595959 / #e5e5e5 / #c10000` | `--ddw-bg / --ddw-surface / --ddw-surface-subtle / --ddw-muted / --ddw-border / --ddw-link` |
| Renkler (dark) | `#0f172a / #1e293b / #243247 / #cbd5e1 / #475569 / #ffaaaa` | `--ddw-bg / --ddw-surface / --ddw-surface-subtle / --ddw-muted / --ddw-border / --ddw-link` |

Referans footer içeriği: `Educational tool only — not medical advice.` → `About Us · Contact` → `© 2024–2026 DMDWarrior. All rights reserved.` → **`An initiative of DMDWarrior.com — Independent Global Duchenne Platform.`** (son satır bold, `DMDWarrior.com` bağlantı). Referansın 10 dildeki çevirileri (`aboutUs`, `contact`, `copyright`, `initiative`, `disclaimerShort`) canlı Exon Tool sayfalarından doğrulandı ve AI locale dosyalarına aynı anlamla taşındı.

### 26.2 Uygulanan değişiklikler

- **Tıbbi uyarı:** `.ddw-notice--compact` masaüstünde mevcut içerik genişliğinin **%80'i** (`width: 80%; max-width: 80%`), `margin-inline: auto` ile yatay ortalandı; metin `text-align: center`. `<=680px` ekranlarda okunabilirlik için genişlik **%100**'e esnetildi. Yazı boyutu (`0.79rem`, mobilde `0.76rem`), renkler, radius (`11px` / mobilde `10px`) ve mevcut `i` işareti korundu. Uyarı metinleri 10 dilde değiştirilmedi.
- **Footer yapısı:** Footer `<main>` dışına, `.ddw-root` içinde `<main>` sonrasına taşındı; sayfa `flex-direction: column` + `main { flex: 1 0 auto }` ile footer kısa sayfalarda da alta yerleşiyor. Yeni yapı: dış bant → ortalanmış kart → disclaimer → `About Us · Contact` (aynı `nav`, `flex-wrap`, ortalanmış) → copyright → bold initiative. `About Us` / `Contact` arasındaki `·` içerik şartına göre `aria-hidden="true"` ayırıcı olarak eklendi; referansın geniş boşluk ritmi korundu.
- **Bağlantılar:** Footer'da yalnızca 3 bağlantı var: About Us, Contact, DMDWarrior.com. Hepsi aynı sekmede açılır; ikon/dekoratif ek metin yoktur. URL'ler `mainSiteFooterUrls(locale)` ile üretilir; SSR (`src/server/seo.js`) ve client (`web/ui/ui-app.js`) aynı kaynağı kullanır.
- **Lokalizasyon:** 10 locale JSON'unda eski `footerDisclaimer` / `footerDataNote` yerine yeni footer anahtarları (`footerDisclaimer`, `footerAbout`, `footerContact`, `footerCopyright`, `footerInitiativeBefore`, `footerInitiativeAfter`, `footerLinksLabel`, `footerSiteName`) aynı anahtar setiyle eklendi. Marka adı `DMDWarrior.com` / `DMDWarrior` korunur; Arapça `dir: "rtl"` ve Arapça metin yönü korunur. Tüm görünür metin locale JSON'dan gelir; hardcoded İngilizce yoktur.
- **Lokalize URL'ler:** Footer bağlantıları her dilde doğrulanmış lokalize adresleri kullanır: `https://dmdwarrior.com/` / `https://dmdwarrior.com/{locale}/` (EN `https://dmdwarrior.com/`), `https://dmdwarrior.com/about-us/` / `https://dmdwarrior.com/{locale}/about-us/`, `https://dmdwarrior.com/contact/` / `https://dmdwarrior.com/{locale}/contact/`. 10 dil × 3 URL = **30/30** canlı GET 200 ve final URL birebir doğrulandı (`docs/phases/artifacts/phase9-ui-refinement-links.json`).
- **Widget uyumu:** `.ddw-mode-widget .ddw-footer` dış bandı kaldırıp kompakt kartı korur; gömülü widget içinde taşma/çift çerçeve oluşturmaz.
- **Değişen dosyalar:** `web/ui/locales/{en,tr,zh,hi,es,fr,de,pt,ru,ar}.json`, `web/ui/ui-core.js`, `web/ui/ui-app.js`, `src/server/seo.js`, `web/ui/app.css`, `tests/ui/locales.test.js`, `tests/ui/ui-core.test.js`, `tests/ui/server-ui.test.js`, `scripts/verify/phase9-ui-refinement.mjs`, `package.json` (`verify:ui-refinement`). Ayrıca doğrulama scriptlerinin yeniden ürettiği `docs/phases/artifacts/phase6-*`, `phase7-e2e-report.json`, `phase8-e2e-report.json`, `phase8-ui-browser-audit.json`, `phase8-preview-*.png`, `phase9-e2e-report.json` ve yeni Phase 9 refinement artifact'ları.

### 26.3 Doğrulama sonuçları

| Kontrol | Sonuç |
|---|---|
| `npm test` | **275/275 PASS** (önceki 272 + 3 yeni: footer locale içeriği, lokalize footer URL'leri, SSR footer yapısı/linkleri) |
| `npm run lint` | **0 hata** |
| `npm run build` | **OK** (Node v24.18.0; build sırasında indeks verisi değişmedi) |
| `npm run verify:ui` | **125/125 PASS**; LCP **48 ms**, CLS **0**, INP **16 ms**; CSP ihlali 0, runtime hatası 0 |
| `npm run verify:phase8` | **119/119 PASS** + **40/40** konu sorgusu; SSR HTML 14.409 B raw / 4.120 B gzip |
| `npm run verify:phase9` | **55/55 PASS** |
| `npm run verify:ui-refinement` (yeni) | **100/100 kombinasyon PASS**, **101/101 kontrol PASS** (10 dil × 320/375/768/1280/1920 px × Light/Dark); yatay taşma yok, CLS ≤ 0.01 |
| `npm run verify:e2e` | **96/96 PASS** + **25/25** regresyon |
| `npm run security:audit` | **PASS**; `npm audit` 0, secret 0, third-party tracker 0, runtime outbound 0, yeni bağımlılık yok |
| Footer URL canlı kontrolü | **30/30** HTTP 200 + final URL aynı |

`verify:ui-refinement` matrisinde doğrulanan ölçümler: disclaimer genişliği masaüstünde içerik genişliğinin **0.80×**, mobilde **1.00×**; kutu ortalama sapması ≤ 1.25 px; disclaimer yazı boyutu 12.64 px / mobilde 12.16 px; footer dış bandı viewport genişliğinde; kart merkezi ≤ 1.25 px sapmalı; kart genişliği 896 px (`>=1000px` viewport) / kenar boşluklarıyla uyumlu; `About Us` ve `Contact` tüm 100 kombinasyonda aynı satırda; son satır 700 ağırlıkta; footer link renkleri light `rgb(193, 0, 0)` / dark `rgb(255, 170, 170)`; noktalı underline ve 4 px offset; Arapça RTL'de `dir=rtl` ve link sırası doğru.

### 26.4 Önce/sonra ekran görüntüleri ve artifact'lar

- **Önce:** `phase9-ui-refinement-before-desktop.png`, `before-mobile.png`, `before-dark.png`, `before-ar-rtl.png`, `before-ar-rtl-mobile.png`; yakın çekim: `before-disclaimer-desktop.png`, `before-disclaimer-mobile.png`, `before-footer-desktop.png`, `before-footer-mobile.png`, `before-footer-dark.png`.
- **Sonra:** `phase9-ui-refinement-after-desktop.png`, `after-mobile.png`, `after-dark.png`, `after-ar-rtl.png`, `after-ar-rtl-mobile.png`; yakın çekim: `after-disclaimer-desktop.png`, `after-disclaimer-mobile.png`, `after-footer-desktop.png`, `after-footer-mobile.png`, `after-footer-dark.png`.
- **10 dil görsel kanıtı:** `phase9-ui-refinement-after-locales-footer.png` ve `phase9-ui-refinement-after-locales-disclaimer.png`.
- **Referans:** `phase9-ui-refinement-reference-exon-footer-desktop.png`, `phase9-ui-refinement-reference-exon-footer-mobile.png`.
- **Veri:** `docs/phases/artifacts/phase9-ui-refinement.json` (101 kontrol + 100 satırlık matris), `phase9-ui-refinement-links.json` (30/30 URL).
- **Canlı doğrulama:** `phase9-ui-refinement-live.json` (16/16 kontrol: 10 dil SSR footer/disclaimer + CSS/JS + headless desktop/mobile/Arapça RTL), `phase9-ui-refinement-live-desktop.png`, `live-mobile.png`, `live-footer-desktop.png`, `live-footer-mobile.png`, `live-footer-ar-mobile.png`; `phase8-live-smoke.json` ve `phase9-live-smoke.json` güncellendi.
- Tüm görseller `docs/phases/artifacts/` altındadır.

### 26.5 Production deploy ve canlı doğrulama (31 Aralık 2026)

- **Commit / push / deploy:** Değişiklikler `c8e7992` (`feat: refine medical disclaimer and standardize footer`) commit'i ile `origin/main`'e push edildi; Hostinger otomatik deploy tetiklendi. Deploy penceresinde `/health` kısa süreli `503` (`modelReady:false`) verdi, ardından `200` (`status:"ok"`, `index_version:"live-20261231T063806Z"`, 9.030 doc / 40.736 chunk, `mode:"hybrid"`, `modelReady:true`) döndü. Snapshot, DATA_DIR/MODEL_DIR, seed, Cron Job, otomatik indeksleme ve WordPress'e dokunulmadı.
- **Canlı smoke (read-only, düşük hacim; yük testi yok):** `npm run verify:live:phase8` **67/67 PASS**; `npm run verify:live:phase9` **27/27 PASS**. Canlıda 10 dil landing/SEO/redirect/robots/sitemap/CSP/CORS ve arama sözleşmeleri korunuyor.
- **Canlı UI footer doğrulaması:** Yeni `phase9-ui-refinement-live.json` — **16/16 PASS**: CSS/JS yeni footer stillerini ve `mainSiteFooterUrls` bileşenini içeriyor; 10 dilde SSR HTML'de footer `<main>` sonrasında, yeni disclaimer/about/contact/copyright/initiative metinleri ve doğrulanmış lokalize URL'lerle yer alıyor; tıbbi uyarı içeriği korunuyor. Headless Chrome (temiz profil) ile canlı `https://ai.dmdwarrior.com/` desktop 1280px, mobile 375px ve `/ar` 375px RTL kontrol edildi: disclaimer oranı, metin ortalaması, footer kartı ortalaması/genişliği, aynı satırdaki linkler, 700 initiative ağırlığı, link renkleri ve yatay taşma yok.
- **Canlı görsel kanıt:** `docs/phases/artifacts/phase9-ui-refinement-live-desktop.png`, `phase9-ui-refinement-live-mobile.png`, `phase9-ui-refinement-live-footer-desktop.png`, `phase9-ui-refinement-live-footer-mobile.png`, `phase9-ui-refinement-live-footer-ar-mobile.png`.
- **Rollback:** Kod rollback hedefi önceki canlı commit `5cb1298`; snapshot ve veri değişmediği için veri rollback gerekmez. Gate 9 koşullu durumu değişmedi.

### 26.6 Riskler, sınırlamalar ve sonraki adım

- **Mobil disclaimer genişliği:** Masaüstü %80, `<=680px` %100; bu, okunabilirlik için bilinçli esnetmedir.
- **Ayırıcı:** `About Us · Contact` arasındaki `·` içerik şartından gelir; referans footer'da yalnızca boşluk vardır. Görsel etkiyi bozmaması için `--ddw-muted` ve `aria-hidden` kullanıldı.
- **Çeviriler:** 10 dildeki footer metinleri referans Exon Tool çevirileriyle aynıdır; ana dil konuşuru son incelemesi isteğe bağlıdır.
- **Gate 9 değişmedi:** Bu görev yalnızca görsel UI'dır; arama/sıralama/cevap, SEO, snapshot/cron/otomatik indeksleme ve WordPress'e dokunulmadı. Gate 9 gerçek zamanlanmış cron + yeni/güncellenmiş içerik + canlı excerpt kanıtını beklemeye devam ediyor.
- **Durum:** Yerel doğrulamalar, commit/push/deploy ve canlı doğrulama tamamlandı; bu görev için ek onay beklenmiyor. Phase 10/11 başlatılmadı.

---

## 27. Phase 9 - Multilingual Concept Understanding (31 Aralık 2026 — production deploy tamamlandı ve canlıda doğrulandı)

### 27.1 Durum ve kapsam

- **Durum:** Ürün sahibi onayı sonrası commit/push/production deploy tamamlandı ve canlıda doğrulandı (§27.8). Canlı kod `11810d1` (feature commit `ea70600` + chunk-evidence/Arapça güvenlik düzeltmesi `11810d1`); canlı snapshot `live-20261231T063806Z` ve production verisi değişmedi.
- **Amaç:** `öğrenme güçlüğü` ve eşanlamlı/çekim/varyantlarının 10 dilde doğru kaynağa (`learning-disabilities` rehberi) gitmesini sağlamak; bunu URL hardcode veya sorguya özel istisna olmadan, mevcut hibrit E5/BM25 retrieval'ı değiştirmeden yapmak. Tanımsız konular semantic/lexical hibrit yolda kalmaya devam eder.
- **Yeni dosya:** `src/search/concepts.js` - veri odaklı çok dilli concept sözlüğü, aileler, bağlamsal modifier+head eşleşmesi, eşanlamlı/çekim/varyantlar, medical/lay terim eşlemesi, negation ve hızlı kanıt eşleştirmesi.
- **Aileler:** `learning_difficulty` (alt: `reading_difficulty`, `writing_difficulty`, `math_difficulty`, `dyslexia`, `dysgraphia`, `dyscalculia`, `attention_difficulty`) ve bağımsız `swallowing_difficulty`, `breathing_difficulty`, `speech_difficulty`, `constipation`, `nutrition`, `walking_difficulty`, `stairs_difficulty`, `sleep_difficulty`.
- **Bağlam:** Paylaşılan jenerik head kelimeler (`güçlük`, `sorun`, `zorluk`, `problem`, `difficulty`, `trouble` vb.) tek başına konu belirlemez; modifier+head birlikte ve pencere içinde değerlendirilir. `öğrenme güçlüğü` ile `yutma güçlüğü` birbirine karışmaz.
- **Negation:** Dile özel önce/sonra ipuçları ve karşıtlık bağlaçları (`not ... but`, `değil`, `sino`, `pas ... mais`, `不是...而是...` vb.) ile negatif concept pozitif aileye dahil edilmez; pozitif karşıt concept korunur.
- **Çoklu concept:** Sorgudaki her aile için en iyi kaynak korunur (`öğrenme ve konuşma güçlükleri` iki aileyi de döndürür).
- **Korunan sözleşmeler:** Exact NCT/exon/drug filtreleri, `research_news` kronolojisi, `patient_story` politikası ve doğrulanmış ülke klinik çalışma listelerinde concept modu kapalıdır. Tanımsız konular (`anestezi riski` vb.) normal hibrit yolda kalır. Cevap metni/medical advice üretilmez; excerpt güvenlik filtreleri korunur.
- **Güvenli genişletme:** Kanonik concept vektörleri yalnız ham semantic top `semanticMin + 0.02` altındaysa ve model/lemma tabanlı cache anahtarıyla hesaplanır; cache yalnız kanonik concept metinlerini saklar, ham sorgu/kişisel veri saklamaz, model/dimension değişince temizlenir ve sınırlıdır (512). Lexical fallback güvenlidir.
- **Dokunulmayanlar:** Snapshot yeniden üretilmedi; tokenizer/index değişmedi; cron/SEO/WordPress/production verisi değişmedi; yeni bağımlılık, ücretli servis, Phase 10/11 yok; ek aylık maliyet 0 USD.

### 27.2 Değişen dosyalar

- `src/search/concepts.js` (yeni), `src/search/engine.js`, `src/search/query-focus.js` (Türkçe `g→k` / 3 harfli kök ve Latin `-ies` morfolojisi; kanıt/odak hızlandırma cache'leri).
- `scripts/verify/phase9-concept-matching.mjs` (yeni), `package.json` (`verify:concepts`, `verify:concepts:holdout`).
- `tests/unit/phase9-concepts.test.js` (yeni 8 test), `tests/integration/phase9-concepts.test.js` (yeni 6 test).
- Dondurulmuş setler: `tests/retrieval/phase9-concept-queries.jsonl` (320 = 32 x 10 dil), `tests/retrieval/phase9-concept-holdout.jsonl` (110 = 11 x 10 dil); `docs/phases/artifacts/phase9-concept-freeze.json` (SHA-256: dev `f820d00c...`, holdout `0047fcf6...`). Holdout uygulama öncesi donduruldu ve **hiç düzenlenmedi**; tek final doğrulama koşusu yapıldı.

### 27.3 Before / after (gerçek yerel snapshot + E5, hybrid, cold/warm-up tek sorgu)

| Metrik | Dev önce | Dev sonra | Holdout önce | Holdout sonra |
|---|---:|---:|---:|---:|
| Sorgu | 320 | 320 | 110 | 110 |
| P@1 | 234/320 (%73.1) | **320/320 (%100)** | 78/110 (%70.9) | **108/110 (%98.18)** |
| P@3 / P@5 | 207/320 (%64.7) | **320/320 (%100)** | 68/110 (%61.8) | **108/110 (%98.18)** |
| Pass | 206/320 (%64.4) | **320/320 (%100)** | 68/110 (%61.8) | **108/110 (%98.18)** |
| FP sorgu / adet | 74 / 79 | **0 / 0** | 24 / 33 | **3 / 8** |
| p50 / p95 ms | 59.95 / 95.93 | **40.15 / 68.09** | 60.09 / 105.53 | **41.29 / 78.23** |
| p99 / max ms | 117.88 / 151.82 | **82.34 / 91.43** | 116.67 / 299.84 | **85.78 / 92.42** |
| RSS başlangıç / tepe / son (MB) | 516 / 677 / 663 | **517 / 716 / 714** | 513 / 669 / 659 | **516 / 705 / 682** |
| Bozuk excerpt | 0 | 0 | 0 | 0 |

- **Latency hedefi:** Phase 9 referans p95 **83.47 ms**; concept dev p95 **68.09 ms**, holdout p95 **78.23 ms** (hedefin altında). RAM tepe +39-41 MB (cache'ler; Hostinger 6.144 MB limitinin çok altında), ölçümlerde GC/ortam varyasyonu vardır.
- **Dev per-locale:** 10/10 dilde P@1/P@3/P@5/pass **%100**, no_results %100, FP 0. **Dev per-category:** 11/11 kategori %100 (synonym, plural_inflection, medical_term, lay_language, confusable, multi_concept, negation, typo, undefined_topic, irrelevant, comparison).
- **Holdout per-locale:** `ar, en, es, hi, pt, ru, tr, zh` **%100** (11/11); `de` **%90.9** (10/11), `fr` **%90.9** (10/11). **Holdout per-category:** 9/11 kategori %100; `typo` %90, `lay_language` %90; `undefined_topic` P@1/pass %100 ancak 1 sorguda 4 ilgisiz ek sonuç (FP). Irrelevant/no_results tüm dillerde %100.

### 27.4 Holdout başarısız sorguları (değiştirilmedi/tune edilmedi)

- `cch-fr-08-typo` — `"dislexie chez l'enfant"` (beklenen `article:fr:learning-disabilities-in-duchenne-muscular-dystrophy`): dönüş `how-do-i-know...`, `gowers-sign...`, `guide-to-dmd...`; "dislexie" yazım varyantı lexicon'da yakalanmadı, normal hybrid sonuçları döndü. 3 FP.
- `cch-de-04-lay_language` — `"meine Tochter kann nicht gut lesen"` (beklenen `article:de:learning-disabilities-in-duchenne-muscular-dystrophy`): dönüş `south-korean-trending-news-father-walks-740-km...`; Almanca lay "lesen" kalıbı yakalanmadı. 1 FP.
- `cch-tr-09-undefined_topic` — `"DMD fizyoterapi"` (pass, P@1 doğru `article:tr:physical-therapy...`): ek 4 beklenmeyen ilgili kaynak (hidroterapi, skolyoz, NSAA, Gowers) döndü; 4 FP. Toplam holdout FP: 3 sorgu / 8 adet.
- Holdout çalıştırıldıktan sonra bu sorgulara özel kod/veri değişikliği yapılmadı; sonraki sürüm için genel Almanca/Fransızca lay kalıp kapsamı ve undefined sorgu çoklu-sonuç sıkılaştırması risk olarak kaydedildi.
- **Manuel inceleme (final onay kontrolleri):** Fizyoterapi sorgusundaki 4 ek kaynak gerçekten ilgili bulundu; Fransızca ve Almanca başarısız sorgular tıbbi güvenlik ihlali/yanıltıcı tedavi yönlendirmesi üretmez, ancak off-target sonuçlardır ve doğal dil/yazım kapsam gap'i olarak Phase 10 backlog'una kaydedildi. Ayrıntı ve Arapça kısa-kök regresyon düzeltmesi §27.7'dedir.

### 27.5 Doğrulama sonuçları (yerel, 31 Aralık 2026)

| Kontrol | Sonuç |
|---|---|
| `npm test` | **290/290 PASS** (276 önceki + 14 yeni concept testi + 1 Arapça kısa-kök regresyon testi) |
| `npm run lint` | **0 hata** |
| `npm run build` | **OK** (Node v24.18.0; kalıcı veri değişmedi) |
| `npm run verify:concepts` | Dev **320/320 PASS**, P@1/P@3/P@5 %100, FP 0 |
| `npm run verify:concepts:holdout` | Holdout **108/110 PASS** (%98.18), P@1/P@3/P@5 %98.18, 3 FP sorgu / 8 FP |
| `npm run verify:answer-quality` | **120/120 PASS** |
| `npm run verify:answer-quality:holdout` | **60/60 PASS** |
| `npm run verify:relevance` | **310/310 audit + 80/80 consistency (8/8 grup) PASS** |
| `npm run test:retrieval` | Hybrid **100/100 pozitif, 50/50 exact, 10/10 ilgisiz boş, 10/10 absent NCT, 10/10 medical advice**; lexical/semantic korunuyor |
| `npm run test:retrieval:regressions` | Hybrid/lexical/semantic **25/25 PASS** (3 person + 11 endeavor + 11 constipation lay) |
| `npm run test:retrieval:holdout` | Hybrid/lexical/semantic **20/20 pozitif**, **20/20 ilgisiz boş** |
| `npm run verify:ui` | **125/125 PASS**; LCP 44 ms, CLS 0, INP 24 ms; CSP/runtime hatası 0 |
| `npm run verify:phase8` | **119/119 PASS + 40/40 konu sorgusu** |
| `npm run verify:phase9` | **55/55 PASS** |
| `npm run verify:e2e` | **96/96 PASS + 25/25 regresyon** |
| `npm run security:audit` | **PASS**; npm audit 0, secret 0, third-party tracker 0, runtime outbound 0, yeni bağımlılık yok |
| `npm run verify:deploy-safety` | **allPass true, unchanged true**, seedPackage ok, ignoredOk true |
| `npm run verify:ui-refinement` | UI değişmediği için bu görevde yeniden çalıştırılmadı (önceki 101/101 + 100/100 korunuyor) |

### 27.6 Riskler, sınırlamalar ve sonraki adım

- **Holdout genellemesi:** 2/110 sorgu (Fransızca yazım varyantı, Almanca "nicht gut lesen" lay kalıbı) ve 1 undefined sorguda fazla ilgili sonuç kaldı; dev %100 olsa da per-locale lay/typo kapsamı tam değil. Sonraki onaylı sürümde genel kalıp kapsamı genişletilebilir; bu holdout üzerinde tune yapılmadı.
- **RAM:** Kanıt/odak cache'leri tepe RSS'i ~+36-41 MB artırabiliyor (GC'ye bağlı 628-746 MB aralığı); 6.144 MB limitine göre güvenli, yine de production 24-72 saat izleme önerilir.
- **Kapsam dışı bırakılanlar:** Snapshot rebuild, yeni bağımlılık, cron/SEO/WordPress/production verisi, Phase 10/11 yok; ek maliyet 0 USD.
- **Deployment durumu:** Ürün sahibi onayı sonrası kod commit/push/deploy edildi ve canlı doğrulandı (§27.7 final kontrolleri, §27.8 production deploy ve canlı smoke sonuçları). Gate 9 durumu bu görevden bağımsız olarak koşullu kalmaya devam ediyor.

### 27.7 Final onay kontrolleri (31 Aralık 2026 — deploy öncesi)

Ürün sahibinin production onayı öncesi zorunlu kontroller tamamlandı; holdout seti değiştirilmedi ve başarısız concept sorgularına özel tuning yapılmadı.

- **Holdout 8 yanlış pozitif incelemesi:** Mekanik denetim sonucu 3 sorgu / 8 FP'dir. Manuel incelemede:
  - `cch-tr-09-undefined_topic` (`DMD fizyoterapi`): P@1 doğru `physical-therapy` rehberi; ek 4 kaynak (`hydrotherapy`, `scoliosis`, `NSAA`, `gowers-sign`) başlık/açıklama ve excerpt'lerinde fizyoterapi, fizyoterapist gözetimi, fizyoterapi kararları veya erken fizyoterapi bağlamı taşıdığı için **gerçekten ilgili ek kaynaklardır; gereksiz sonuç olarak değerlendirilmedi**. Dondurulmuş set ve denetim beklentisi değiştirilmediği için mekanik FP sayısı 8'de kalmıştır.
  - `cch-fr-08-typo` (`dislexie chez l'enfant`): 3 sonuç genel DMD semptom/Gowers/okul rehberi sayfalarıdır; hiçbirinde `excerpt` yoktur, `medical_advice` uyarısı veya serbest metin cevap yoktur. Disleksi sorusuna doğrudan yanlış tıbbi tanı/tedavi önerisi sunmaz; ancak hedef `learning-disabilities` rehberine gitmeyen ilgisiz sonuçlardır. Kök neden Fransızca `dislexie` yazım varyantının kelime dağarcığında olmamasıdır; yazım/natural-language kapsam gap'i olarak Phase 10 backlog'una kaydedildi (P10-28).
  - `cch-de-04-lay_language` (`meine Tochter kann nicht gut lesen`): 1 sonuç DMD'li kızı için yürüyen babayla ilgili insan hikâyesi haberidir; `excerpt` tıbbi öneri değil, haber cümlesidir; `medical_advice` veya serbest metin cevap yoktur. Okuma güçlüğü sorusuna tıbbi yönlendirme/tedavi tavsiyesi değil, tamamen ilgisiz bir haber kartı döndürür; Almanca `nicht gut lesen` lay kalıbı kapsamadığı için off-target sonuçtur. Bu da yazım/eş anlamlı/natural-language kapsam gap'i olarak Phase 10 backlog'una kaydedildi (P10-28); holdout üzerinde tune edilmedi.
  - Değerlendirme: Kalan iki başarısız sorgu tıbbi güvenlik ihlali (yanlış tanı/tedavi/doz/acil yönlendirme, güvenli olmayan excerpt veya medical advice ihlali) üretmez; etki 2/110 holdout sorgusunda sınırlı off-target sonuçtur (dev 320/320, holdout 108/110; 8 dil %100). Bu nedenle major arama doğruluğu veya tıbbi güvenlik sorunu yoktur; deployment devam kriteri karşılanmıştır.
- **Fransızca/Almanca tıbbi yönlendirme güvenliği:** Her iki sorgu da normal hybrid yolda kalmıştır (`conceptMode:false`); `notices` boş, `answer` alanı yok, Fransızca sonuçlarda excerpt yok, Almanca sonuçta excerpt yalnızca insan hikâyesi cümlesidir. Güvenli excerpt/medical advice filtreleri çalışmıştır; yanıltıcı tıbbi iddia yoktur.
- **Kritik regresyon düzeltmesi (Arapça kısa-kök false positive):** Final öncesi `test:retrieval:holdout` çalıştırıldığında önceki Phase 9 ilgisiz-sorgu güvencesinin 19/20'ye düştüğü görüldü: Arapça `"من فاز بمباراة كرة القدم أمس؟"` (dünkü futbol maçını kim kazandı?) sorgusunda `أمس` (dün) kısa kökü, `lightStem` sonrası `إمساك` (kabızlık) ile prefix eşleşip yanlış `constipation` concept'i tetikliyor ve alakasız kabızlık makalesini excerpt ile döndürüyordu. `tokensRelated` içinde Arapça kısa (3 harfli) köklerin yalnız prefix ile uzun kelimeye eşleşmesi engellendi (minLen >= 4; clitic/plural ekleri `lightStem` eşitliğiyle korunur). Bu, holdout futbol sorgusuna özel değil, genel Arapça morfoloji güvenlik düzeltmesidir; `tests/unit/query-focus.test.js` ve `tests/unit/phase9-concepts.test.js` regresyon testleri eklendi. Sonrasında holdout 40 **hybrid/lexical/semantic 20/20 pozitif + 20/20 ilgisiz boş** geri geldi; concept dev **320/320**, holdout **108/110** (3 FP sorgu / 8 FP) değişmedi.
- **Canlı doğrulama öncesi chunk-evidence ve walking_difficulty düzeltmesi:** Tek kavramlı `walking_difficulty` gibi ailelerde kavram yalnız gövde chunk'ında geçtiğinde `combineFamilyEvidence` skoru 0.25 < `conceptMinEvidence` 0.3 kaldığı için walking difficulty 9 dilde `no_results`, TR'de yalnız sözlük walk-test sonucu dönüyordu. Tek-kavram sorgularında chunk kanıtı ağırlığı 0.35 yapılarak gövde kanıtı geçerli kılındı; çok-kavramlı sorgularında ikincil aileler için chunk-only kanıt threshold altında bırakıldı (yanlış ek aile sonuçlarını önler). 10 dilde walking difficulty artık ilgili kaynağa gidiyor (EN `signs-of-duchenne-muscular-dystrophy`, TR `six-minute-walk-test`, diğer dillerde signs/how-do-I-know/test sayfaları); concept dev **320/320** (FP 0) ve holdout **108/110** (3 FP sorgu / 8 FP) korunuyor. Integration test eklendi.
- **Dondurulmuş set ve tuning kontrolü:** `phase9-concept-freeze.json` SHA-256'ları güncel dosyalarla birebir aynı (dev `f820d00c...`, holdout `0047fcf6...`); query dosyaları değiştirilmedi. Kod dosyaları (`concepts.js`, `engine.js`, `query-focus.js`) holdout final koşusundan önce son halindeydi; holdout sonrası Fransızca/Almanca/fizyoterapi sorgularına özel kod veya veri değişikliği yapılmadı. Tek kod değişikliği yukarıdaki genel Arapça kısa-kök güvenlik regresyon düzeltmesidir; concept holdout skorları aynı kaldı.
- **Güncel doğrulama (final):**
  - - `npm test`: **291/291 PASS** (+2 final testi: Arapça kısa-kök regresyonu ve single-concept chunk evidence; toplam concept katkısı 16 test)
  - `npm run lint`: 0; `npm run build`: OK
  - - `npm run verify:concepts`: **320/320 PASS**, P@1/P@3/P@5 %100, FP 0, bozuk excerpt 0; p50 **40.86 ms** / p95 **72.53 ms** / p99 84.65 ms; RSS tepe **718 MB**
  - - `npm run verify:concepts:holdout`: **108/110 PASS** (%98.18), 3 FP sorgu / 8 FP; p50 **45.07 ms** / p95 **92.15 ms** / p99 98.85 ms; RSS tepe **683 MB** (RSS/latency GC ve ortam varyasyonu gösterir; Hostinger 6.144 MB limitinin çok altında)
  - `npm run verify:answer-quality`: **120/120** + holdout **60/60**; P@1 %100, beklenmeyen 0, tıbbi güvenlik ihlali 0
  - `npm run verify:relevance`: **310/310** + **80/80** consistency (8/8 grup)
  - `npm run test:retrieval`: hybrid **100/100** pozitif, exact **50/50**, ilgisiz **10/10**, absent **10/10**, advice **10/10**; lexical/semantic geri uyumlu
  - `npm run test:retrieval:holdout`: hybrid/lexical/semantic **20/20 + 20/20**
  - `npm run test:retrieval:regressions`: hybrid/semantic/lexical **25/25**
  - `npm run verify:phase9` **55/55**, `verify:phase8` **119/119**, `verify:e2e` **96/96**, `verify:ui` **125/125**, `security:audit` PASS, `verify:deploy-safety` PASS (tek başına, `unchanged:true`), `index:verify` **23/23**
- **Phase 10 backlog:** P10-28 (Fransızca yazım varyantı ve Almanca lay "nicht gut lesen" gibi doğal dil/eş anlamlı kapsam genişletmesi; holdout sonrası query-specific tuning yapılmadı), P10-29 (tanımsız konu sorgularında ilgili ek kaynak politikası; fizyoterapi ek kaynakları manuel incelemede ilgili bulundu, mekanik FP tanımı netleştirilmedi), P10-30 (concept/evidence cache kaynaklı RSS ve latency varyasyonu için 24-72 saat izleme/optimizasyon) kaydedildi. Phase 10/11 başlatılmadı; ek maliyet 0 USD.

### 27.8 Production deploy ve canlı doğrulama (31 Aralık 2026)

Ürün sahibinin koşullu onayı sonrası final kontroller geçildi; kod commit edilip push edildi ve Hostinger production deploy tamamlandı. **Snapshot rebuild, metadata migration, yeni seed yüklemesi, DATA_DIR/MODEL_DIR değişikliği, Cron Job/otomatik indeksleme değişikliği, WordPress müdahalesi veya yeni bağımlılık yapılmadı; ek maliyet 0 USD.**

- **Commit/push/deploy:** İlk feature commit'i **`ea70600`** (`feat: add multilingual semantic concept understanding`) push edildi; Hostinger deploy geçişinde `503 loading_model` → `200` gözlendi. Canlı doğrulama hazırlığında yürüme güçlüğü sorgusunun `no_results` kaldığı görülünce genel chunk-evidence düzeltmesi **`11810d1`** (`fix: harden Arabic concept matching and walking evidence`) commit edilip push edildi; Hostinger deploy geçişi tekrar `503 loading_model` → `200` ile tamamlandı. Canlı kod **`11810d1`**; docs güncellemesi ayrı commit. Her iki deploy sonrasında `/health` `200`, `index_version:"live-20261231T063806Z"`, `documents:9030`, `chunks:40736`, `mode:"hybrid"`, `modelReady:true` döndü; snapshot değişmedi.
- **Canlı smoke (read-only, düşük hacim; yük testi yok):**
  - `npm run verify:live:relevance` **23/23**, `npm run verify:live:phase9` **27/27**, `npm run verify:live:phase8` **67/67** PASS.
  - Yeni `phase9-concept-live-smoke` **64/64 PASS**:
    - 10 dilde öğrenme güçlüğü vs yutma güçlüğü ayrımı **20/20** (her dilde doğru P@1; öğrenme sorgusu yutma sonucu, yutma sorgusu öğrenme sonucu döndürmüyor).
    - Alternatif öğrenme problemleri/zorlukları/sorunları ifadeleri **6/6**; disleksi/disgrafi/diskalkuli **6/6**.
    - Solunum/konuşma **4/4**, yürüme güçlükleri **4/4** (EN/TR/DE/ES ilgili kaynak), dikkat güçlükleri **2/2**.
    - Tıbbi terim/günlük dil eşleşmeleri (dysphagia/trouble swallowing/disfaji/disfagia/dysphagie) **5/5**.
    - Çoklu kavram sorguları **4/4** (her iki kavram kaynağı da döndü); tanımsız konular **5/5** (normal hibrit; fizyoterapi ek ilgili kaynaklar korunuyor).
    - İlgisiz sorgular **4/4** `no_results` (Arapça futbol sorgusu dahil — kısa-kök regresyon düzeltmesi canlıda doğrulandı).
    - Önceki Phase 9 güvenlik spot kontrolleri **3/3** (sünnet/yüzme P@1 + güvenli excerpt, tıbbi tavsiye uyarısı + serbest metin cevap yok); tüm canlı sonuçlarda public alan/URL allowlist/excerpt ≤240/birebir/tam cümle kuralları doğrulandı.
    - `/health` snapshot/model/health **1/1**.
- **SEO / 10 dil / cold start:** `verify:live:phase8` 10 dil SSR/SEO/redirect/robots/sitemap/CORS/CSP/CSP hash ve `verify:live:phase9` H1/locale/bundle kontrolleri geçti. Deploy sırasında `503 initializing/loading_model` → `200` gözlendi; ayrıca ~345 saniye boşta kalma sonrası `/` ve `/tr` **200 HTML** (ham JSON değil, H1 mevcut), `/health` **200** (`live-20261231T063806Z`, 9030/40736, hybrid, modelReady true), `/api/search` **200** (`DMD'de öğrenme güçlüğü` → ilk sonuç `article:tr:learning-disabilities-in-duchenne-muscular-dystrophy`) döndü; ham JSON/service unavailable gözlenmedi.
- **Korunan durum / rollback:** Canlı snapshot **`live-20261231T063806Z`** (9.030 doc / 40.736 chunk) değişmedi; `DATA_DIR`, `MODEL_DIR`, record store, inventory, checkpoint, pending, LAST_GOOD, Cron Job yapılandırması ve WordPress'e dokunulmadı. Rollback hedefleri: bu değişiklik öncesi canlı kod **`c8e7992`** / docs `d6cdc53` (veya ilk feature commit `ea70600`), snapshot `live-20261230T183009Z` / `live-20261231T063806Z`, mevcut backup'lar; snapshot değişmediği için veri rollback gerekmez.
- **Gate 9 / kapsam:** Gate 9 gerçek zamanlanmış cron çalışması + yeni/güncellenmiş DMDWarrior içeriğinin otomatik keşfi/indekslenmesi + canlı arama + canlı excerpt kanıtı beklediği için **kapatılmadı**. Phase 10/11 başlatılmadı; minör maddeler P10-28 (çok dilli doğal dil/yazım kapsamı), P10-29 (tanımsız konu ek ilgili kaynak politikası), P10-30 (cache RSS/latency izleme) backlog'a kaydedildi.

## 28. Mini Warrior AI — Dynamic Assistant Avatar & Visual Intelligence (31 Aralık 2026 — production deploy tamamlandı; canlıda doğrulandı)

### 28.1 Kapsam ve durum

Bu bölüm, DMDWarrior AI sohbet asistanı için ürün sahibinin sağladığı Mini Warrior AI karakterinin uygulama, test, performans, görsel doğrulama ve production deployment kayıtlarını içerir. **Ürün sahibi görsel tasarımı ve test sonuçlarını 31 Aralık 2026'da onayladı.** Özellik commit'i **`ddea4f5`** (`feat: add Mini Warrior AI dynamic assistant avatar`) push edildi; Hostinger otomatik deploy ile canlıya alındı ve canlıda doğrulandı. Canlı doğrulama aracı güncellemeleri **`36d1670`** ve **`e2ab1f7`** olarak push edildi; runtime davranışı `ddea4f5` ile aynıdır. Canlı snapshot **`live-20261231T063806Z`** (9.030 doc / 40.736 chunk, hybrid, modelReady true), `DATA_DIR`/`MODEL_DIR`, Cron Job/otomatik indeksleme, WordPress ve diğer DMDWarrior uygulamaları değişmedi. Arama motoru, concept matching, reranker, retrieval, cevap/excerpt seçimi, tıbbi güvenlik mekanizmaları, SEO/canonical/hreflang/sitemap ve API sözleşmesi değiştirilmedi; snapshot rebuild/yeni bağımlılık/ücretli servis/Phase 10-11 yok; ek aylık maliyet **0 USD**. Gate 9 otomatik indeksleme kanıtı beklediği için açık.

### 28.2 Karakter asset'i ve optimizasyon

- **Orijinal (korunuyor):** Ürün sahibinin sağladığı `Mini Warrior AI.png` — **1254 × 1254**, 8-bit RGBA PNG, **1.587.746 bayt**, SHA-256 `3a08004a36ff6ad849730a99a31cc6168504fd9c08db487d8d3e587ec55717ae`; `docs/phases/artifacts/mini-warrior-ai-original.png` olarak birebir korundu.
- **Web asset'i:** `web/ui/brand/mini-warrior-ai-512.png` — **512 × 512**, 8-bit RGBA PNG (color type 6, transparan arka plan), **289.969 bayt (~283 KB)**; orijinale göre **%81,7 daha küçük**; SHA-256 `786dc15befb6f8e372c7a6c60b12c84c1453ec5561b6419baea0e993b519379d`.
- **İşleme:** Mevcut çalışma ortamındaki `sharp` (yalnızca `@huggingface/transformers` üzerinden gelen mevcut bağımlılık; `package.json` bağımlılıklarına eklenmedi) ile 1:1 en-boy oranı korunarak `fit: contain` + `lanczos3` küçültme; kırpma/deformasyon/yeni arka plan yok; lossless PNG (`compressionLevel: 9`, `adaptiveFiltering: true`, `palette: false`) ve metadata temizliği. Sonuçta transparent pixel oranı korundu (%41 tamamen transparan; köşe alpha 0, merkez alpha 252); pelerin, zırh, yüz ve gözler orijinal tasarımla aynı. Görsel işleme için yeni production bağımlılığı eklenmedi.
- **Dokunulmayan görseller:** Site favicon'u (`favicon-32/180/512.png`), header logoları (`dmdwarrior-logo-light/dark.png`), kullanıcı mesaj avatarı, SEO/OG/sosyal medya görselleri ve diğer DMDWarrior uygulama logoları değiştirilmedi. Eski `assistant-64.png` dosyası **fallback** olarak korundu.

### 28.3 Değişen / eklenen dosyalar

- **Yeni:** `web/ui/avatar-core.js` (DOM'suz state/class/motion yardımcıları), `web/ui/brand/mini-warrior-ai-512.png` (web karakteri), `docs/phases/artifacts/mini-warrior-ai-original.png` (orijinal yüksek çözünürlüklü kaynak), `scripts/verify/phase9-mini-warrior.mjs` (yeni browser görsel/state denetimi), `tests/ui/avatar-core.test.js` (5 yeni frontend/asset testi), `docs/phases/artifacts/phase9-mini-warrior.json` + `phase9-mini-warrior-*.png` + `phase9-mini-warrior-animation-preview.html`.
- **Canlı doğrulama script'i:** `scripts/verify/phase9-mini-warrior-live.mjs` (düşük hacimli, read-only; `npm run verify:live:mini-warrior`, `verify:live:mini-warrior:cold-start`, `verify:live:mini-warrior:deploy-cold-start`). Deploy-restart modu, sayfayı deploy öncesi hydrate edip `/health` 503 penceresini yakalayarak yeni süreçte gönderilen sorgunun `initializing` avatar durumunu canlıda doğrular; 6 dakikalık boşta bekleme denemesinde Hostinger süreci sıcak tuttuğu için deploy-restart tetikleyicisi kullanıldı. Canlı kanıtlar: `docs/phases/artifacts/phase9-mini-warrior-live.json`, `phase9-mini-warrior-live-*.png`, `phase9-mini-warrior-live-cold-start.json`, `phase9-mini-warrior-live-cold-start.png`, güncel `phase8-live-smoke.json`, `phase9-live-smoke.json`, `phase9-relevance-live-smoke.json`.
- **Değişen:** `web/ui/ui-app.js` (avatar bileşeni, state/lifecycle/fallback entegrasyonu; API/arama kodu yok), `web/ui/app.css` (yalnız `.ddw-*` kapsamlı avatar stilleri/keyframes/reduced-motion/dark tema), `scripts/verify/build-check.mjs` (yeni runtime dosyalarının deploy build kontrolü), `scripts/verify/ui-browser-audit.mjs` (asset ölçüm listesi ve güncel browser görselleri), `tests/ui/server-ui.test.js` (yeni assetlerin 200/cache kontrolü), `package.json` (`verify:mini-warrior`, `verify:live:mini-warrior`, `verify:live:mini-warrior:cold-start`, `verify:live:mini-warrior:deploy-cold-start`), bu rapor ve `PROJECT-STATUS.md`. Doğrulama koşularının yeniden ürettiği mevcut Phase 6/7/8/9 artifact'ları ve `phase8-preview-*.png` görselleri feature commit `ddea4f5` içinde güncellendi.

### 28.4 Yerel avatar state sistemi (gerçek uygulama durumları)

| State | Gerçek tetikleyici | Görsel davranış |
|---|---|---|
| `idle` | Yanıt `ready` animasyonu bittikten sonra güncel asistan avatarı; geçmiş avatarlar `--static` | Yumuşak nefes alma + hafif ışık/glow nabzı; tarihsel avatarlarda animasyon yok |
| `processing` | `POST /api/search` isteği sürerken loading mesajı | Tek gerçek işlem durumu; hafif düşünme hareketi, kırmızı enerji halkası/parçacıkları, mavi-kırmızı ışık |
| `ready` | Başarılı yanıt (`reply.kind === 'ok'`) eklendiğinde | 560 ms tek seferlik yumuşak yükselme/ışık; `animationend` sonrası `idle`'a geçer; cevap gösterimi beklenmez |
| `no-results` | `reply.kind === 'no_results'` | 520 ms tek seferlik hafif baş eğme + ışık azalması; ardından `--static` no-results görünümü |
| `initializing` | API `503 service_initializing` döndürüp mevcut sınırlı retry/preparing akışı çalışırken | Sakin mavi/kırmızı ışık + yavaş halka; mevcut `assistantPreparing` metni ve retry politikası korunur |
| `error` | Ağ/sunucu/zaman aşımı veya retry sonrası gerçek hata | Statik, sakin karakter; mevcut hata mesajı ve Try Again mekanizması korunur |
| `disabled` | API `503 service_disabled` (kill switch) | Statik, sakin karakter; mevcut hata metni korunur, animasyon teknik hatayı gizlemez |

- API tek bir arama isteği sunduğu için **`analyzing` ve `searching` ayrı gösterilmedi; tek dürüst `processing` state'inde birleştirildi.** Yapay `setTimeout`/interval aşamaları eklenmedi; yeni timer/keepalive yoktur (mevcut retry timer'ı dışında).
- Yalnızca güncel aktif asistan avatarı animasyonludur. Yeni mesaj/retry başladığında önceki avatar `--static` olur; tüm eski sohbet avatarları statiktir. `New Conversation` aktif isteği iptal eder, animasyonu sonlandırır, state/log'u temizler; eski/iptal edilmiş isteklerin yanıtları `requestSeq` sayesinde güncel avatarı etkilemez.
- `clarify` yanıtları aktif `idle` avatar ile gösterilir; tıbbi tavsiye/`no-results`/hata akışlarındaki mevcut erişilebilir `role=status/alert`, metinler ve odak davranışı korundu.

### 28.5 Animasyon, erişilebilirlik ve performans uygulaması

- **CSS-only mimari:** Native `@keyframes`, `transform`, `opacity`, kontrollü `filter: drop-shadow()`, pseudo-elementler ve CSS custom properties kullanıldı; GIF/Lottie/WebGL/Three.js/animasyon kütüphanesi eklenmedi. Tüm seçiciler `.ddw-mini-avatar`, `__image`, `__glow`, `__orbit` ve `--idle/--processing/--ready/--no-results/--initializing/--error/--disabled/--static/--active/--fallback/--unavailable` sınıflarıyla **`.ddw-*` kapsamlıdır**.
- **Boyut ve düzen:** Masaüstü **44 × 44**, tablet (≤1024 px) **40 × 40**, mobil (≤680 px) **36 × 36**; sabit `inline-size/block-size` rezervasyonu, `object-fit: contain`, şeffaf arka plan, çerçeve/kart arka planı yok, dairesel kırpma yok; pelerin ve kafa tamamen görünür. `avatar` bileşeni dekoratif olduğundan `aria-hidden="true"` ve `img alt=""`; sistem durumu yalnızca renk/animasyonla değil mevcut lokalize metin/status ile iletilir. Yatay konumlandırma mantıksal özelliklerle yapıldı; Arapça RTL'de avatar inline-start (sağ) tarafta kalır.
- **Tema / RTL:** Light ve dark temada ayrı kontrollü glow/drop-shadow değişkenleri; tema geçişinde PNG yeniden yüklenmez, layout değişmez. RTL ve 10 dil browser testinde doğrulandı.
- **Asset fallback:** `mini-warrior-ai-512.png` yüklenemezse `img` `error` olayı ile mevcut `assistant-64.png` statik avatarına geçer (`--fallback`); o da yüklenemezse kırık görsel gizlenir (`--unavailable`). Fallback browser testinde gerçek ağ engellemesiyle doğrulandı.
- **Reduced motion:** `prefers-reduced-motion: reduce` altında avatar ve tüm alt öğelerinde `animation: none !important`, `transition: none !important`, orbit gizli, statik ışık; metinsel işlem/hata durumları aynen korunur. JS aynı zamanda ready/no-results sonuçlarını doğrudan statik state'e oturtur.
- **Performans:** Sabit boyut rezervasyonu sayesinde avatar CLS üretmez (yerel browser audit CLS **0** / LCP 448 ms; canlı doğrulama CLS **0** / LCP 48 ms); avatar assetleri sayfa başına birer kez yüklenir (`avatar-core.js` + `mini-warrior-ai-512.png`), idle/animasyon sırasında ek HTTP/keepalive/API isteği yoktur; sunucu CPU/RAM/retrieval üzerinde değişiklik yoktur. PNG canlıda `/ui/*` cache politikasıyla (`public, max-age=3600`), `noindex` ve CORS allowlist ile servis edilir. Görsel 289.969 bayt (gzip 289.895 bayt) ve CSP `img-src 'self' data:` ile uyumludur.

### 28.6 Sadeleştirilen / yapılamayan animasyonlar

- **`analyzing` + `searching`:** API tek bir arama isteği sunduğu için ayrı aşamalar uydurulmadı; tek `processing` durumu kullanıldı.
- **Bağımsız göz kırpma ve ayrı kafa hareketi:** Sağlanan PNG tek katmanlı olduğu için gerçek göz kapağı kırpması/bağımsız kafa artikülasyonu yapılmadı; yüzü/oranları bozan squash-stretch kullanılmadı. Bunun yerine güvenli CSS nefes/ışık/glow, hafif dönüş ve kısa ışık yükselmeleri uygulandı. Gerçek göz kırpma istenirse ayrı göz/kafa katmanlı veya kare bazlı yeni bir asset gerekir.
- Browser görselleri yerel `MODEL_ENABLED=false` / lexical modda alındı; kart içerikleri hibrit production içeriğinden farklı olabilir, avatar görünümü ve davranışı aynıdır.

### 28.7 Test ve doğrulama sonuçları

| Kontrol | Sonuç |
|---|---|
| `npm test` | **296/296 PASS** (5 yeni avatar-core/asset testi dahil) |
| `npm run lint` | **0 hata** |
| `npm run build` | **OK** (yeni `avatar-core.js` ve `mini-warrior-ai-512.png` deploy kontrolüne eklendi) |
| Yeni `npm run verify:mini-warrior` | **48/48 PASS** (asset 4/4, states 12/12, a11y 1/1, performance 3/3, lifecycle 5/5, fallback 1/1, reduced-motion 2/2, responsive 5/5, themes 1/1, locale 11/11, runtime 3/3) |
| `npm run verify:ui` | **125/125 PASS** (LCP 64 ms, CLS 0, CSP/runtime hata 0) |
| `npm run verify:phase8` | **119/119 PASS** |
| `npm run verify:phase9` | **55/55 PASS** |
| `npm run verify:e2e` | **96/96 PASS** |
| `npm run verify:concepts` | **320/320 PASS** |
| `npm run verify:answer-quality` | **120/120 PASS** |
| `npm run security:audit` | **PASS** (npm audit 0, secret 0, third-party 0, runtime outbound 0; yeni bağımlılık yok) |
| `npm run verify:deploy-safety` | **PASS** (tek başına, `unchanged:true`) |
| Canlı `npm run verify:live:mini-warrior` | **32/32 PASS** (health/snapshot 1, asset 2, code 3, assets 1, seo 2, locale 10, animation 1, performance 2, theme 1, responsive 5, state 1, fallback 1, runtime 2); CLS 0, LCP 48 ms |
| Canlı `npm run verify:live:phase8` | **67/67 PASS** (health snapshot `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady) |
| Canlı `npm run verify:live:phase9` | **27/27 PASS** |
| Canlı `npm run verify:live:relevance` | **23/23 PASS** |
| Canlı `npm run verify:live:mini-warrior:deploy-cold-start` | **9/9 PASS** (deploy-restart: `/health` 503 `initializing/loading_model` + `Retry-After: 5`, `/api/search` 503 `service_initializing`, `/` 200 HTML `ddw-root`, UI avatar `initializing` + `ddw-avatar-init-glow` + `assistantPreparing`, auto-retry sonrası 200 aynı snapshot) |

Browser audit kapsamı: statik asset 200/cache/PNG 512 RGBA/transparency; ilk yükleme ve `processing → ready → idle` geçişi; loading sırasında tek aktif avatar; cevap sonrası eski avatarların statik kalması; ikinci sorgu, `no-results` bir kez çalışma + statik dönüş; ağ hatası + retry; `service_disabled`; `service_initializing` + bounded retry (2 istek); New Conversation iptal/geç yanıt yoksayma; gerçek ağ engellemesiyle assistant-64 fallback; reduced motion (`animationName: none`, 0 avatar animasyonu); 320/375/768/1280/1920 boyut/overflow/CLS; light/dark geçişi; 10 dil eşzamanlı sohbet; Arapça RTL konumlandırma; zh uzun çoklu takip; CSP/page exception 0; idle sırasında ek istek yok.

Canlı doğrulama kapsamı: canlı `/ui/brand/mini-warrior-ai-512.png` 200 (289.969 bayt, SHA-256 `786dc15b...`, `public, max-age=3600`, `noindex`, CORS allowlist), `avatar-core.js`/`ui-app.js`/`app.css` yeni Mini Warrior kodunu içeriyor; favicon/header logo hash'leri değişmemiş; robots/sitemap değişmemiş; 10 dilde landing + sohbet avatarı (44 px, 512 PNG, `object-fit: contain`, localized role, RTL placement) geçti; `processing` animasyonları `ddw-avatar-think` / `ddw-avatar-pulse` / `ddw-avatar-orbit`, idle `ddw-avatar-idle` / `ddw-avatar-idle-glow` canlıda gözlendi; Light→Dark geçişinde yeniden fetch yok; 320/375/768/1280/1920 boyutları 36/36/40/44/44 ve overflow yok; canlı `no-results` statik; canlı ağ engellemesiyle `assistant-64.png` fallback (naturalWidth 64); CLS 0; CSP/page exception 0.

### 28.8 Görsel teslimatlar (yerel ve canlı)

- **Önceki favicon ile mevcut görünüm:** `docs/phases/artifacts/phase9-mini-warrior-before-favicon.png` (UI değişikliği öncesi mevcut `phase8-preview-conversation-desktop.png` kopyası; eski 32 px DMD favicon avatarı).
- **Yeni masaüstü:** `docs/phases/artifacts/phase9-mini-warrior-desktop.png` (EN, 1280 px, light).
- **Yeni mobil:** `docs/phases/artifacts/phase9-mini-warrior-mobile.png` (EN, 375 px, light; avatar görünür).
- **Light mode:** `docs/phases/artifacts/phase9-mini-warrior-light.png` (TR, 1280 px).
- **Dark mode:** `docs/phases/artifacts/phase9-mini-warrior-dark.png` (EN, 1280 px).
- **Arapça RTL:** `docs/phases/artifacts/phase9-mini-warrior-ar-rtl.png`.
- **Processing:** `docs/phases/artifacts/phase9-mini-warrior-processing.png`.
- **Ready:** `docs/phases/artifacts/phase9-mini-warrior-ready.png`.
- **No-results:** `docs/phases/artifacts/phase9-mini-warrior-no-results.png`.
- **Ek görseller / önizleme:** `phase9-mini-warrior-fallback.png`, `phase9-mini-warrior-zh-mobile.png`, `phase9-mini-warrior-animation-preview.html` (yerel CSS animasyon önizlemesi; production'a yüklenmez), `docs/phases/artifacts/phase9-mini-warrior.json` (tüm yerel ölçüm/kontroller).
- **Canlı görseller:** `phase9-mini-warrior-live-desktop.png` (EN light), `phase9-mini-warrior-live-dark.png`, `phase9-mini-warrior-live-mobile.png` (375 px, dark tema), `phase9-mini-warrior-live-no-results.png`, `phase9-mini-warrior-live-tr-light.png`, `phase9-mini-warrior-live-ar-rtl.png`, `phase9-mini-warrior-live-fallback.png`, `phase9-mini-warrior-live-cold-start.png` (canlı `initializing` durumu); tüm canlı kontroller `docs/phases/artifacts/phase9-mini-warrior-live.json` ve `phase9-mini-warrior-live-cold-start.json` içinde.

Görsel değerlendirme notu: Avatar 44 px masaüstü/36 px mobilde kompakt ve okunaklı görünüyor; karakter/pelerin tamamı görünür, çerçeve veya dairesel kırpma yok. Ürün sahibi 31 Aralık 2026'da görsel tasarımı ve test sonuçlarını onayladı; mevcut karakter ve animasyonlar değiştirilmeden production'a alındı.

### 28.9 Production deploy ve canlı doğrulama (31 Aralık 2026)

- **Commit / push / deploy:** Ürün sahibinin açık onayı sonrası özellik commit'i **`ddea4f5`** (`feat: add Mini Warrior AI dynamic assistant avatar`) `origin/main`'e push edildi; Hostinger otomatik deploy başladı. Deploy sırasında `/health` `503 initializing/loading_model` gözlendi; ardından `/health` `200` (`index_version: live-20261231T063806Z`, `documents: 9030`, `chunks: 40736`, `mode: hybrid`, `modelReady: true`) döndü. Canlı doğrulama aracı güncellemeleri `36d1670` ve `e2ab1f7` olarak push edildi; runtime kodu değişmedi. **Snapshot, `DATA_DIR`/`MODEL_DIR`, Cron Job/otomatik indeksleme, WordPress ve DMDWarrior içerikleri değiştirilmedi; snapshot rebuild/yeni seed yapılmadı.**
- **Canlı smoke (düşük hacimli, read-only; yük testi yapılmadı):**
  - `npm run verify:live:mini-warrior` — **32/32 PASS**: health/snapshot 1, asset 2, code 3, assets 1 (external runtime asset yok), SEO 2, 10 dil sohbeti 10, animasyon 1, performans 2, tema 1, responsive 5, state 1, fallback 1, runtime 2. Asset canlıda 200, 289.969 bayt, SHA-256 `786dc15b...`, `public, max-age=3600`, `noindex`, CORS; favicon/header logo hash'leri ve robots/sitemap korunmuş. 10 dilin tamamında avatar 44 px, 512 PNG, `object-fit: contain`, localized role ve Arapça RTL konumlandırma; canlı `processing` animasyonları `ddw-avatar-think` / `ddw-avatar-pulse` / `ddw-avatar-orbit`, idle `ddw-avatar-idle` / `ddw-avatar-idle-glow`; Light→Dark geçişinde avatar yeniden fetch edilmedi; 320/375/768/1280/1920 → 36/36/40/44/44, overflow yok; canlı `no-results` statik; ağ engellemesiyle `assistant-64.png` fallback (`naturalWidth: 64`); CLS 0, LCP 48 ms; CSP/page exception 0.
  - `npm run verify:live:phase8` — **67/67 PASS**; `npm run verify:live:phase9` — **27/27 PASS**; `npm run verify:live:relevance` — **23/23 PASS** (arama kalitesi, 10 dil SEO/landing/redirect, CORS/CSP ve snapshot korunuyor).
  - `npm run verify:live:mini-warrior:deploy-cold-start` — **9/9 PASS**: deploy restart penceresinde `/health` `503` (`status: initializing`, `phase: loading_model`, `Retry-After: 5`), `/api/search` `503` (`error: service_initializing`, `Retry-After: 5`), `/` `200` HTML (`ddw-root`, ham JSON değil); önceden hydrate edilmiş sayfadan gönderilen sorguda avatar `initializing` (aktif, `ddw-avatar-init-glow`) + mevcut lokalize `assistantPreparing` metni + `data-state="preparing"` yakalandı; auto-retry sonrası yanıt `200`, avatar `idle` 44 px, `/health` aynı snapshot ile `200`, `/api/search` `200` (`ok`), sayfa exception/CSP hatası 0. 6 dakikalık boşta bekleme denemesinde süreç sıcak kaldığı için gerçek deploy restart penceresi kullanıldı; ekran görüntüsü `phase9-mini-warrior-live-cold-start.png`.
- **Korunan durum / rollback:** Canlı snapshot `live-20261231T063806Z` (9.030 doc / 40.736 chunk), `DATA_DIR`/`MODEL_DIR`, record store, inventory, checkpoint, pending, LAST_GOOD, Cron Job ve WordPress'e dokunulmadı. Kod rollback hedefi önceki canlı commit **`11810d1`** (veya `ea70600` / `c8e7992`); snapshot/veri değişmediği için veri rollback gerekmez. Mevcut backup'lar korunuyor.
- **Kapsam / maliyet:** Yeni bağımlılık, ücretli API/servis, hosting yükseltmesi veya Phase 10/11 yok; ek aylık maliyet **0 USD**. Canlıya yük testi yapılmadı.

### 28.10 Kapanış ve Gate 9 durumu

Mini Warrior AI görsel değişikliği ürün sahibi onayıyla production'a alındı ve düşük hacimli canlı doğrulamalarla doğrulandı. **Gate 9, Hostinger Cron Job'un gerçek zamanlanmış çalışmasıyla yeni/güncellenmiş bir DMDWarrior içeriğinin keşfedilip indekslenmesi, canlı aramada bulunması ve canlı excerpt kanıtı alınmasına kadar açık kalmaya devam ediyor.** Phase 10/11 başlatılmadı. Bu görev için ek onay beklenmiyor.

## 29. Mini Warrior AI 2.0 — Living Character Animation (31 Aralık 2026 — production deploy tamamlandı; canlıda doğrulandı)

### 29.1 Kapsam ve durum

Bu bölüm, onaylı Mini Warrior AI karakterinin daha canlı, doğal ve inandırıcı görünmesi için yapılan Mini Warrior AI 2.0 çalışmasını ve production rollout'unu belgeler. **Ürün sahibi görsel tasarımı, göz kırpma mekanizmasını, animasyonları ve test sonuçlarını 31 Aralık 2026'da onayladı.** Özellik commit'i **`b0aa082`** (`feat: add Mini Warrior AI 2.0 living character animation`) push edildi; Hostinger otomatik deploy ile canlıya alındı ve düşük hacimli canlı doğrulamalarla doğrulandı. Canlı runtime `b0aa082`; canlı snapshot **`live-20261231T063806Z`** (9.030 doc / 40.736 chunk, hybrid, modelReady true), `DATA_DIR`/`MODEL_DIR`, Cron Job/otomatik indeksleme, WordPress, arama motoru/reranker/retrieval/excerpt/cevap seçimi, tıbbi güvenlik, SEO/canonical/hreflang/sitemap ve API sözleşmesi değişmedi. Yeni bağımlılık, harici animasyon kütüphanesi, ücretli servis, canlı yük testi, Phase 10/11 yok; ek aylık maliyet **0 USD**. Gate 9 otomatik indeksleme kanıtı beklediği için açık.

### 29.2 Bağımsız göz kırpma değerlendirmesi ve üç kareli çözüm

- **Değerlendirme:** Mevcut `mini-warrior-ai-512.png` tek katmanlı bir PNG'dir; ayrı göz kapağı/pupil katmanı veya göz bölgesi dışında kullanılabilir bir kapak dokusu yoktur. Bu nedenle gözlerin karakterin geri kalanını bozmadan bağımsız katman olarak çizilmesi yerine, **göz soketine sınırlı üç kareli sprite kaplama** yaklaşımı seçildi.
- **Yeni asset:** `web/ui/brand/mini-warrior-ai-eyes-sprite.png` — **1536 × 512**, 8-bit RGBA PNG (üç adet 512 × 512 kare yatay), **19.327 bayt (~18,9 KB)**, SHA-256 `dd735b24856e90e98bc613935f64707b3ca8498e8a75831dfd5b4faa96029260`.
  - **Kare 0 — Eyes open:** tamamen şeffaf; temel PNG görünür, hiçbir piksel değiştirilmez.
  - **Kare 1 — Eyes half-closed:** göz soketi bölgesinde üst göz kapağı iner; alt göz ve parlak halka kısmen görünür kalır.
  - **Kare 2 — Eyes closed:** gözler kapanır; mevcut karakterin parlayan cyan çizgi diliyle uyumlu ince ışıklı yay çizilir.
- **Temel karakter korunuyor:** `mini-warrior-ai-512.png` SHA-256 `786dc15befb6f8e372c7a6c60b12c84c1453ec5561b6419baea0e993b519379d` değişmedi. Sprite karelerinin alfa kanalı yalnızca göz soketi elipsleri içinde sıfırdan farklıdır; göz dışı tüm pikseller şeffaftır (birim test PNG çözümüyle tüm 512×512 kareleri doğrular). Ölçekleme, squash-stretch, kırpma veya karakter tasarımı değişikliği yoktur. Göz soketi arka planı, çevredeki koyu vizör piksellerinden Laplace inpainting ile türetilmiştir; kapak/ışık renkleri mevcut cyan/teal paletinden alınmıştır.
- **Zamanlama (CSS-only):** 15 saniyelik döngüde 3 doğal göz kırpma: ~2,24 sn, 6,94 sn ve 11,24 sn başlangıçlarıyla değişken **4,7 / 4,3 / 6,0 sn** aralıklar. Her kırpma **240 ms** toplam: açık → yarı kapalı (~60 ms) → kapalı (~80 ms) → yarı kapalı (~60 ms) → açık (~40 ms). İki göz aynı sprite karesiyle senkron; kafa veya gövde sıkıştırılmaz. Tarayıcı denetiminde kare geçişleri `0% → 50% → 100% → 50% → 0%` olarak üç kırpmada da doğrulandı.

### 29.3 Homepage entegrasyonu ve doğal hareket

- **Yerleşim:** Ana sayfa (yalnız `mode: 'page'`) “How can I help you today?” başlığının yanına Mini Warrior AI karakteri eklendi; karakter + başlık birlikte ortalanır. `DDW mini warrior` boyutları: **Desktop 96 × 96**, **tablet (≤1024 px) 84 × 84**, **mobil (≤680 px) 72 × 72**. Mobilde karakter başlığın üzerine geçer (≤680 px dikey yığın); 681–1024 px yatay kalır. WordPress widget modunda hero eklenmez (mevcut gömme düzeni korunur).
- **Sürekli hareket:** Havada süzülme **0 → −7 px** (4,6 sn ease-in-out, 6–8 px hedefi), gövde salınımı **±1,3°** + nefes alma ölçeği **1 → 1,025** (6,4 sn), mavi göz ışığı nabzı (3,8 sn), kırmızı/mavi enerji halkası ve dönen parçacıklar (16 sn orbit), yumuşak kırmızı/cyan aura (4,4 sn) ve doğal göz kırpma. Tümü CSS keyframes/transform/opacity/filter ile çalışır; yeni interval/timer yoktur.
- **Duraklatma:** Görünür metinli lokalize “Pause animations / Resume animations” düğmesi (10 dilde `motionPause` / `motionResume`) hero altında; sohbet görünümünde aynı işlevi gören erişilebilir ikon düğmesi toolbar’da (`aria-pressed`, `aria-label`, `title`). Durum yalnızca sayfa JS belleğinde tutulur (localStorage’a yazılmaz).
- **Görünmeyen animasyonları durdurma:** `IntersectionObserver` görünmeyen hero/sohbet avatarlarına `data-motion-offscreen="true"` ekler; `visibilitychange` sekme gizliyken root’a `ddw-motion-document-hidden` ekler; her ikisi de `--ddw-motion-play: paused` ile tüm ilgili animasyonları durdurur. Sohbet açıldığında hero açıkça duraklatılır; geri dönüldüğünde observer durumu günceller.
- **Reduced motion:** `prefers-reduced-motion: reduce` altında tüm Mini Warrior animasyonları (hero, konuşma, göz sprite’ı) `animation: none !important` ile kapanır; sprite açık karede kalır, orbit gizlenir, duraklatma düğmeleri gizlenir; metinsel durum/hatalar korunur.

### 29.4 Sohbet avatarları ve state davranışları

Boyutlar: **Desktop 48 px**, **tablet 44 px**, **mobil 40 px** (`object-fit: contain`, çerçeve/arka plan yok, `aria-hidden="true"` + `alt=""`).

| State | Davranış |
|---|---|
| `idle` | Hafif süzülme (`translateY -2px`, 4,8 sn), glow nabzı, doğal göz kırpma |
| `processing` | Belirgin enerji halkası (`border` + glow), mavi göz ışığı nabzı, dönen kırmızı/mavi parçacıklar (2,6 sn), hafif düşünme salınımı |
| `ready` | **1500 ms** canlanma: büyüme/salınım, parlak glow, halka patlaması; `animationend` sonrası `idle` |
| `no-results` | 900 ms hafif baş eğme (~4°), ardından statik |
| `initializing` | Yavaş ritmik nefes/enerji (3,8 sn glow, 9 sn orbit) |
| `error` / `disabled` | Her zaman statik; orbit gizli, sakin glow |
| Geçmiş avatarlar | `--static`: animasyon tamamen kapalı; göz sprite’ı açık karede sabit |

Yalnızca güncel aktif asistan avatarı hareketlidir. `New Conversation` / iptal / retry davranışları korunur; cevap geciktirilmez, sahte `analyzing`/`searching` aşaması eklenmez. Mevcut fallback (`assistant-64.png`) sırasında göz sprite’ı ve enerji halkası gizlenir.

### 29.5 Değişen / eklenen dosyalar

- **Yeni:** `web/ui/brand/mini-warrior-ai-eyes-sprite.png`; `docs/phases/artifacts/phase9-mini-warrior-v2-preview.html` (çalışan HTML önizleme); `docs/phases/artifacts/phase9-mini-warrior-v2-preview-desktop.png`, `phase9-mini-warrior-v2-preview-mobile.png`, `phase9-mini-warrior-v2-blink-closed.png`, `phase9-mini-warrior-v2-hero-desktop.png`, `phase9-mini-warrior-v2-hero-mobile.png`; canlı kanıtlar `phase9-mini-warrior-live-hero-desktop.png`, `phase9-mini-warrior-live-hero-dark.png`, `phase9-mini-warrior-live-hero-mobile.png`, `phase9-mini-warrior-live-reduced-motion.png` ve güncel `phase9-mini-warrior-live-*.png`.
- **Güncellenen:** `web/ui/app.css` (hero + 48/44/40 boyutlar, eye sprite katmanı, yeni keyframes, pause/offscreen/reduced-motion), `web/ui/ui-app.js` (hero avatar, 3 katmanlı avatar yapısı, göz sprite katmanı, pause/IntersectionObserver/visibilitychange, hero fallback), `web/ui/avatar-core.js` (`AVATAR_EYES_SPRITE_PATH`, `HERO_AVATAR_BASE_CLASS`, `heroAvatarClassString`), 10 locale JSON (`motionPause`, `motionResume`), `scripts/verify/phase9-mini-warrior.mjs` (73 kontrollük güncel browser denetimi), `scripts/verify/phase9-mini-warrior-live.mjs` (v2 canlı smoke: 59 kontrol; ana sayfa hero, blink, pause/resume, light/dark, responsive, reduced-motion, 10 dil/RTL), `scripts/verify/build-check.mjs`, `scripts/verify/ui-browser-audit.mjs`, `tests/ui/avatar-core.test.js`, `tests/ui/locales.test.js`, `tests/ui/server-ui.test.js`, `docs/phases/artifacts/phase9-mini-warrior.json` ve `phase9-mini-warrior-*.png` (güncel görseller), `phase9-mini-warrior-live.json`, güncel `phase8-live-smoke.json` / `phase9-live-smoke.json` / `phase9-relevance-live-smoke.json`, doğrulama koşularının güncellediği mevcut Phase 6/7/8/9 artifact’ları.
- **Dokunulmayan:** arama motoru, concept/reranker/retrieval, excerpt/cevap seçimi, tıbbi güvenlik, API, snapshot/record store/model cache, Cron Job/otomatik indeksleme, WordPress, SEO/canonical/hreflang/sitemap, favicon/header logo, orijinal 1254×1254 PNG ve `mini-warrior-ai-512.png` (SHA değişmedi).

### 29.6 Test, doğrulama ve performans

| Kontrol | Sonuç |
|---|---|
| `npm test` | **297/297 PASS** (göz sprite PNG çözümleme/alfa sınırı, state, CSS zaman çizelgesi, pause/offscreen/reduced-motion ve UI kaynak testleri dahil) |
| `npm run lint` | **0 hata** |
| `npm run build` | **OK** (yeni sprite build-check listesinde) |
| `npm run verify:mini-warrior` | **73/73 PASS** — asset 5, homepage 7, homepage-hero 6, states 12, lifecycle 6, a11y 1, performance 3, fallback 1, reduced-motion 2, responsive 5, themes 1, locale 21, runtime 3 |
| `npm run verify:ui` | **125/125 PASS** (LCP 52 ms, CLS 0, INP 16 ms; CSP/runtime hata 0) |
| `npm run verify:phase8` | **119/119 PASS** |
| `npm run verify:phase9` | **55/55 PASS** |
| `npm run verify:e2e` | **96/96 PASS** |
| `npm run verify:concepts` | **320/320 PASS** |
| `npm run verify:answer-quality` | **120/120 PASS** |
| `npm run security:audit` | **PASS** |
| `npm run verify:deploy-safety` | **PASS** (`unchanged:true`, tek başına) |
| Canlı `npm run verify:live:mini-warrior` | **59/59 PASS** — health 1, asset 3, code 3, assets 1, seo 2, hero 23, locale 10, chat 3, animation 1, performance 2, theme 1, responsive 5, state 1, fallback 1, runtime 2 |
| Canlı `npm run verify:live:phase8` | **67/67 PASS** (health `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady) |
| Canlı `npm run verify:live:phase9` | **27/27 PASS** |
| Canlı `npm run verify:live:relevance` | **23/23 PASS** |

Browser denetimi kapsamı: hero 96/84/72 px ve 320/375/768/1024/1280/1920’de ortalama/taşma yok; hero float/sway/glow/eye-light/orbit/blink animasyonları; göz kırpma kareleri üç kırpmada 0/50/100/50/0; pause düğmeleri hero + toolbar’da animasyonları gerçekten `paused` yapıp `running` durumuna döndürüyor; hero sohbet açılınca `data-motion-offscreen` + paused; hero yalnız `mode=page` (widget’ta yok); 10 dilde lokalize başlık/pause etiketi + Arapça RTL; sohbet avatarları 48/44/40, 10 dil, light/dark, no-results, error/disabled, retry, iptal, fallback, reduced motion, 320–1920 responsive; 73 kontrolün tamamı geçti. HTML önizleme kontrolleri (tema light/dark, pause/resume, blink tetikleme, replay, tüm görseller yüklendi) ayrıca doğrulandı.

**Performans / boyut:** Yeni asset 19.327 bayt (gzip 15.917), toplam görsel yükü ~19 KB; yeni HTTP isteği yalnız bu sprite’tır (sayfa başına 1 kez, tüm avatarlarca paylaşılır). `app.css` 51.131 bayt raw / 9.481 gzip; `ui-app.js` 50.269 raw / 12.264 gzip; `verify:ui` LCP 52 ms, CLS 0, INP 16 ms; ek timer/interval/keepalive/üçüncü taraf isteği yok. Ek aylık maliyet **0 USD**.

### 29.7 Görsel onay teslimatı ve sadeleştirmeler

- **Çalışan HTML önizlemesi:** `docs/phases/artifacts/phase9-mini-warrior-v2-preview.html` — yerel tarayıcıda açılır; tema Light/Dark, “Play blink now”, “Replay ready / no-results”, “Pause animations / Resume animations” düğmeleri, 3 gerçek göz karesi, hero yakınlaştırma önizlemesi, 6 sohbet state’i ve aktif/geçmiş avatar örneği içerir. Harici ağ/kütüphane kullanmaz; üretim CSS’ini ve gerçek asset’leri yükler (göz sprite yolu önizleme için göreli yola çevrilir).
- **Ekran görüntüleri:** `phase9-mini-warrior-v2-preview-desktop.png`, `phase9-mini-warrior-v2-preview-mobile.png`, `phase9-mini-warrior-v2-blink-closed.png` (kapalı göz anı), `phase9-mini-warrior-v2-hero-desktop.png`, `phase9-mini-warrior-v2-hero-mobile.png`; güncel sohbet screenshot’ları `phase9-mini-warrior-*.png`.
- **Sadeleştirilen / bilinçli sınırlar:** (1) Kaynak PNG tek katmanlı olduğu için gerçek göz kapağı dokusu yerine göz soketi sprite’ı kullanıldı; kareler stilize robot diline uygundur, fotogerçekçi insan kapağı değildir. Ürün sahibi daha ileri bir kapak/iris katmanı isterse ayrı katmanlı görsel sağlamalıdır. (2) Göz kırpma deseni deterministik 15 sn CSS döngüsüdür (3 kırpma, değişken aralıklar); ek JS timer/rastgelelik yoktur. (3) `analyzing`/`searching` ayrı gösterilmez (gerçek API tek arama isteği); cevap geciktirilmez. (4) Hero yalnız ana sayfa (`mode=page`) içindir; WordPress widget hero’su değiştirilmedi, sohbet toolbar’ındaki duraklatma düğmesi widget’ta da erişilebilirdir. (5) Yeni asset `sharp` ile yerel üretildi; üretim çalışma zamanında ek işlem/bağımlılık yoktur.
- **Görsel inceleme notu:** Hero 96/84/72 px’te net, karakter tamamen görünür ve çerçevesiz; göz kırpma kareleri açık→yarı→kapalı geçişini doğal biçimde gösterir; 48 px sohbet avatarı processing halkası/parçacıklarıyla belirgindir, 40 px mobilde okunaklıdır; dark/light ve Arapça RTL'de denge korunur.

### 29.8 Görsel onay

Ürün sahibi, çalışan HTML önizlemesini (`phase9-mini-warrior-v2-preview.html`), ekran görüntülerini ve test sonuçlarını inceleyerek Mini Warrior AI 2.0 uygulamasını, mevcut karakteri, üç kareli göz kırpma mekanizmasını ve animasyonları 31 Aralık 2026'da onayladı. Onay sonrası commit, push ve Hostinger production deployment gerçekleştirildi.

### 29.9 Production deploy ve canlı doğrulama (31 Aralık 2026)

- **Commit / push / deploy:** Özellik commit'i **`b0aa082`** (`feat: add Mini Warrior AI 2.0 living character animation`) `origin/main`'e push edildi; Hostinger otomatik deploy başladı. Deploy geçişinde `/health` `503 initializing` gözlendi; yeni asset'lerin (`mini-warrior-ai-eyes-sprite.png`, güncel `ui-app.js`/`app.css`) yayına girdiği doğrulandıktan sonra `/health` `200` (`index_version: live-20261231T063806Z`, `documents: 9030`, `chunks: 40736`, `mode: hybrid`, `modelReady: true`) döndü. **Snapshot, `DATA_DIR`/`MODEL_DIR`, Cron Job/otomatik indeksleme, WordPress, favicon/header logo, SEO/canonical/hreflang/sitemap ve arama/retrieval kodu değiştirilmedi; snapshot rebuild/yeni seed yapılmadı.**
- **Canlı Mini Warrior 2.0 smoke (`npm run verify:live:mini-warrior`) — 59/59 PASS (düşük hacimli, read-only; yük testi yok):**
  - **Asset / kod / SEO (11 kontrol):** `/ui/brand/mini-warrior-ai-eyes-sprite.png` canlıda 200, 19.327 bayt, SHA-256 `dd735b24...`, `public, max-age=3600`, `noindex`, CORS; `avatar-core.js`/`ui-app.js`/`app.css` yeni `AVATAR_EYES_SPRITE_PATH`, `createHeroAvatar`, `createMotionToggle`, `ddw-hero-avatar`, `ddw-avatar-blink`, `mini-warrior-ai-eyes-sprite.png` içeriyor; favicon/header logo, robots ve 10 URL sitemap değişmemiş; harici runtime asset yok; `/health` aynı snapshot.
  - **Ana sayfa hero (23 kontrol):** 10 dilin tamamında hero 96 px, `mini-warrior-ai-512.png` doğal 512, göz sprite’ı yüklü, lokalize başlık ve `motionPause` etiketi; Arapça RTL’de karakter başlığın sağında (inline-start) ve dikey ortalı; EN’de sürekli `ddw-hero-float` 4,6 sn, `ddw-hero-sway`, `ddw-hero-glow`, `ddw-hero-eye-light`, `ddw-avatar-orbit`, `ddw-avatar-blink` 15 sn doğrulandı; canlı göz kırpma kareleri üç kırpmada 0%→50%→100%→50%→0%; hero pause/resume düğmesi metin/aria etiketiyle `ddw-motion-paused` + tüm parçalarda `paused`, sonra `running`; Light→Dark geçişinde hero yeniden fetch edilmedi ve dark görünüm doğrulandı; 320/375/768/1024/1280/1920’de 72/72/84/84/96/96 px, mobilde başlığın üzerinde, overflow yok; reduced-motion’da hero/sprite/glow `animation: none`, orbit gizli, pause düğmesi gizli, görsel yüklenmiş.
  - **Sohbet (10 dil + EN ayrıntı + RTL):** 10 dilde 48 px sohbet avatarı, 512 PNG, lokalize rol, RTL konumlandırma, `idle` süzülme + blink; EN’de `processing` 48 px with `ddw-avatar-think` / `ddw-avatar-eye-pulse` / `ddw-avatar-pulse` / `ddw-avatar-orbit`; toolbar pause/resume aktif avatarın body/eyes/glow animasyonlarını `paused`/`running` yapıyor; reduced-motion’da sohbet avatarı ve toolbar düğmesi statik/gizli; light/dark geçişinde avatar yeniden fetch edilmiyor; 320/375/768/1280/1920 responsive 40/40/44/48/48 px ve overflow yok; canlı `no-results` statik; ağ engellemesiyle `assistant-64.png` fallback (64 px, göz sprite/orbit gizli); CSP/page exception 0.
  - **Performans (canlı):** avatar/asset kaynakları sayfa başına birer kez (`avatar-core.js`, `mini-warrior-ai-512.png`, `mini-warrior-ai-eyes-sprite.png`); CLS **~0.00004** (pratikte 0, eşik ≤0.05), LCP **120 ms**; tüm 10 dil/scroll/animasyon boyunca ek keepalive/timer/HTTP isteği yok.
- **Regresyon canlı smoke’ları:** `verify:live:phase8` **67/67 PASS**, `verify:live:phase9` **27/27 PASS**, `verify:live:relevance` **23/23 PASS** (health her birinde `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady true). Arama kalitesi, 10 dil SEO/landing/redirect, CORS/CSP ve snapshot korunuyor.
- **Canlı görsel kanıtlar:** `phase9-mini-warrior-live-hero-desktop.png`, `phase9-mini-warrior-live-hero-mobile.png`, `phase9-mini-warrior-live-hero-dark.png`, `phase9-mini-warrior-live-reduced-motion.png`, güncel `phase9-mini-warrior-live-desktop.png`, `-dark.png`, `-mobile.png`, `-no-results.png`, `-tr-light.png`, `-ar-rtl.png`, `-fallback.png`; tüm kontroller `phase9-mini-warrior-live.json` içinde.
- **Rollback / korunan durum:** Canlı snapshot `live-20261231T063806Z` (9.030 doc / 40.736 chunk), `DATA_DIR`/`MODEL_DIR`, record store, inventory, checkpoint, pending, LAST_GOOD, Cron Job ve WordPress’e dokunulmadı. Kod rollback hedefi önceki canlı runtime **`ddea4f5`** (veya daha önceki `11810d1` / `ea70600`; docs `a3fea59`); snapshot/veri değişmediği için veri rollback gerekmez. Mevcut backup’lar korunuyor.
- **Kapsam / maliyet:** Yeni bağımlılık, ücretli API/servis, hosting yükseltmesi, canlı yük testi veya Phase 10/11 yok; ek aylık maliyet **0 USD**.

### 29.10 Kapanış ve Gate 9 durumu

Mini Warrior AI 2.0 production'a alındı ve düşük hacimli canlı doğrulamalarla doğrulandı. **Gate 9, Hostinger Cron Job'un gerçek zamanlanmış çalışmasıyla yeni/güncellenmiş bir DMDWarrior içeriğinin keşfedilip indekslenmesi, canlı aramada bulunması ve canlı excerpt kanıtı alınmasına kadar açık kalmaya devam ediyor.** Phase 10/11 başlatılmadı. Bu görev için ek onay beklenmiyor.

## 30. Mini Warrior AI 3.0 — Expressive Character Animation (31 Aralık 2026 — production deploy tamamlandı; canlıda doğrulandı)

### 30.1 Kapsam ve durum

Bu bölüm, onaylı Mini Warrior AI karakterine bağımsız göz/kaş/ağız katmanları, koordineli ifadeler ve sürekli sohbet avatarı hareketi ekleyen **Mini Warrior AI 3.0** çalışmasını ve production rollout'unu belgeler. Özellik commit'i **`3c24a23`** (`feat: add Mini Warrior AI 3.0 expressive character animation`) push edildi; Hostinger otomatik deploy ile canlıya alındı ve düşük hacimli canlı doğrulamalarla doğrulandı. Canlı runtime **`3c24a23`**, canlı snapshot **`live-20261231T063806Z`** (9.030 doc / 40.736 chunk, hybrid, modelReady true) korunuyor. Arama motoru/reranker/retrieval/excerpt/tıbbi güvenlik/API, snapshot/record store/model cache, Cron Job/otomatik indeksleme, WordPress, SEO/canonical/hreflang/sitemap, favicon/header logo değişmedi. Yeni bağımlılık, harici animasyon kütüphanesi, ağ isteği, ücretli servis veya Phase 10/11 yoktur; ek aylık maliyet **0 USD**; Gate 9 açıktır. v2 canlı doğrulama doküman/artifact güncellemeleri de bu çalışma ile commit edildi.

### 30.2 Bağımsız yüz sprite'ları ve korunan temel karakter

- **Göz sprite'ı (genişletildi):** `web/ui/brand/mini-warrior-ai-eyes-sprite.png` — **6 kare** yatay (open, half-closed, closed, gaze-left, gaze-right, squint), **3072×512** RGBA, **71.872 bayt** (gzip 65.252), SHA-256 `25697f7d6f6f80fc0ddaac4ce90588a93a4253c8e333e9f34d84adc8a41fa60e`. Kare 0 açık (şeffaf), kare 1 yarı kapalı, kare 2 kapalı; ek kareler yumuşak bakış ve gülümseme kısılması sağlar.
- **Kaş sprite'ı (yeni):** `web/ui/brand/mini-warrior-ai-eyebrows-sprite.png` — **3 kare** (normal, both raised, one raised), **1536×512** RGBA, **19.266 bayt** (gzip 15.772), SHA-256 `06501ec02437f5770e888865fd155a8f154eed4b3386c009fc0eb6cf74242269`.
- **Ağız sprite'ı (yeni):** `web/ui/brand/mini-warrior-ai-mouth-sprite.png` — **3 kare** (normal slight smile, wider warm smile, calm neutral), **1536×512** RGBA, **14.431 bayt** (gzip 11.459), SHA-256 `76dc1c1aa6fabe0a3a3229c526f1c2bec98c04c60c72bd81c034a286bd725579`.
- **Korunan temel:** `web/ui/brand/mini-warrior-ai-512.png` (512×512 RGBA, **289.969 bayt**, SHA-256 `786dc15befb6f8e372c7a6c60b12c84c1453ec5561b6419baea0e993b519379d`) ve orijinal 1254×1254 kaynak değişmedi. Normal kaş ve ağız kareleri yüz bölgesine sınırlı opak yamalardır; yükselen kaş, geniş gülümseme ve sakin nötr ağız katmanları normal katman üzerinde yumuşak opacity geçişi yapar. Tüm yüz katmanları aynı `.ddw-mini-avatar__body` transform'u içinde konumlandığı için her ölçekte piksel hizalı kalır; göz dışındaki temel karakter pikselleri değiştirilmez. Toplam yeni yüz asset'i ~105,6 KB olup sayfa başına birer kez yüklenir.
- **Görsel dil:** Fotogerçekçi insan kapağı/iris değil, mevcut karakterin stilize robot/cyan ışık diliyle uyumlu kare bazlı sprite ve CSS crossfade kullanıldı; yeni paket veya harici animasyon kütüphanesi eklenmedi.

### 30.3 Homepage, ifade dizisi ve erişilebilir duraklatma

- **Homepage hero:** `mode: 'page'` ana sayfasındaki Mini Warrior AI karakteri 96/84/72 px boyutlarını, ortalanmış yerleşimini ve sürekli hareketini korur: 4,6 sn float (`-7px`), 6,4 sn sway/breath, mavi göz ışığı, kırmızı/mavi orbit enerji ve mavi glow. Ek olarak 15 sn koordineli ifade döngüsü çalışır: normal → sıcak gülümseme → kaşlar yukarı → göz kısma → doğal göz kırpma (~2,24 sn) → normale dönüş; 13 sn yumuşak sol/sağ bakış. Blink 15 sn içinde üç değişken kırpma (~2,24 / 6,94 / 11,24 sn) olarak korunur; toplam 240 ms açık→yarı→kapalı→yarı→açık.
- **Doğrudan karakter kontrollü pause/resume:** Görünür "Pause animations / Resume animations" metni, ikonu, toolbar düğmesi ve kapladığı alan 10 dilde kaldırıldı. Hero artık native `<button class="ddw-hero-avatar">` olarak tıklama, Enter ve Space ile duraklatır/devam ettirir; güncel aktif sohbet avatarı `role="button"` + `tabindex="0"` olup tıklama, Enter ve Space ile aynı işlevi görür. `aria-label` 10 dilde mevcut `motionPause`/`motionResume` metinlerini kullanır, `aria-pressed` durumu yansıtır; ekran okuyucu için erişilebilirlik korunur. Pause durumu yalnız JS belleğindedir (storage/cookie yok).
- **Görünürlük / reduced-motion:** `IntersectionObserver` görünmeyen avatarları, `visibilitychange` gizli sekmeyi `--ddw-motion-play: paused` ile durdurur; hero sohbet açılınca duraklatılır. `prefers-reduced-motion: reduce` tüm avatar ve yüz katmanı animasyonlarını kapatır; açık göz karesi (0%), normal kaş ve ağız görünür, overlay katmanları opacity 0, orbit gizlidir. Fallback `assistant-64.png` sırasında tüm yüz katmanları ve orbit gizlenir.

### 30.4 Sohbet avatarları ve state davranışları

Boyutlar korunur: **Desktop 48 / tablet 44 / mobil 40 px** (`object-fit: contain`, çerçevesiz, şeffaf). Yeni `.ddw-mini-avatar--calm` sınıfı geçmiş yanıtları statik değil sakin ve sürekli hareketli tutar; `.ddw-mini-avatar--static` yalnız hata/disabled ve fallback durumları için korunur.

| State / rol | Davranış |
|---|---|
| Güncel aktif (`idle`) | Belirgin 4,8 sn float/glow/light; 15 sn koordineli ifade (gülümseme, kaş, göz kısma, blink), 13 sn bakış; `role=button`, `tabindex=0`, `aria-label` pause/resume |
| Geçmiş yanıtlar (`--calm`) | 6,8 sn sakin float/glow/light; 17 sn blink, 21 sn sakin ifade, 19 sn bakış; `data-avatar-phase="0".."11"` (0…-14,3 sn faz) ile desenkronize; `aria-hidden="true"`, etkileşimsiz |
| `processing` | Sakin nötr ağız + tek kaş yukarı + yavaş sol/sağ bakış, `ddw-avatar-think` / `ddw-avatar-eye-pulse` / `ddw-avatar-pulse` / `ddw-avatar-orbit` |
| `ready` | 1.500 ms gülümseme + kaş + göz kısma ve enerji halkası; `animationend` sonrası aktif `idle`'a geçer |
| `no-results` | 900 ms hafif baş eğme; ardından güncel yanıt olarak sakin sürekli harekete (`--calm` float/blink/ifade) devam eder, statik olmaz |
| `initializing` | Yavaş ritmik enerji + sakin yüz (blink/ifade/bakış) |
| `error` / `disabled` | Her zaman statik; orbit gizli, sakin yüz; teknik hata süren araştırma izlenimi vermez |

Geçmiş avatarların fazı deterministik CSS değişkeniyle kaydırılır; JS timer/interval veya inline style yoktur. `New Conversation`, iptal, retry ve geç yanıt yoksayma davranışları korunur; cevap geciktirilmez ve sahte `analyzing`/`searching` aşaması eklenmez.

### 30.5 Değişen / eklenen dosyalar

- **Yeni:** `web/ui/brand/mini-warrior-ai-eyebrows-sprite.png`, `web/ui/brand/mini-warrior-ai-mouth-sprite.png`; `docs/phases/artifacts/phase9-mini-warrior-v3-preview.html`; `docs/phases/artifacts/phase9-mini-warrior-v3-preview-desktop.png`, `phase9-mini-warrior-v3-preview-mobile.png`; `phase9-mini-warrior-v3-hero-desktop.png`, `-hero-mobile.png`, `-hero-dark.png`, `-processing.png`, `-ready.png`, `-desktop.png`, `-mobile.png`, `-light.png`, `-dark.png`, `-ar-rtl.png`, `-no-results.png`, `-fallback.png`, `-zh-mobile.png`.
- **Güncellenen:** `web/ui/brand/mini-warrior-ai-eyes-sprite.png` (6 kare), `web/ui/app.css` (yüz katmanları, faz değişkenleri, aktif/calm/processing/ready/no-results/initializing/static animasyonları, doğrudan karakter focus/pointer stilleri, görünür pause düğmesi stillerinin kaldırılması, reduced-motion), `web/ui/ui-app.js` (katman oluşturma, hero native button, aktif avatar klavye/tıklama kontrolü, faz attribute'ları, calm/state erişilebilirliği, no-results sürekli hareket), `web/ui/avatar-core.js` (kaş/ağız sprite yolları, `avatarClassString` calm/static davranışı, `avatarTransitionOnAnimationEnd`, `avatarMotionKind`), `scripts/verify/phase9-mini-warrior.mjs` (81 kontrollük v3 browser denetimi), `scripts/verify/phase9-mini-warrior-live.mjs` (v3 canlı smoke; ilk canlı çalıştırmadaki 480 ms yüz fade örnekleme zamanlaması düzeltildi, runtime değişmedi), `scripts/verify/build-check.mjs`, `scripts/verify/ui-browser-audit.mjs`, `tests/ui/avatar-core.test.js`, `tests/ui/server-ui.test.js`, `docs/phases/artifacts/phase9-mini-warrior.json` ve güncel `phase9-mini-warrior-v3-*.png`.
- **Dokunulmayan:** Temel `mini-warrior-ai-512.png`, orijinal kaynak PNG, favicon/header logo, arama/retrieval/excerpt/tıbbi güvenlik/API, snapshot/record store/model cache, Cron/otomatik indeksleme, WordPress, SEO/canonical/hreflang/sitemap.

### 30.6 Test ve doğrulama sonuçları

| Kontrol | Sonuç |
|---|---|
| `npm test` | **298/298 PASS** (v3 sprite/alfa, state/calm/static, CSS ifade/faz/pause kaldırma ve erişilebilirlik testleri dahil) |
| `npm run lint` | **0 hata** |
| `npm run build` | **OK** (yeni sprite'lar build-check listesinde) |
| `npm run verify:mini-warrior` | **81/81 PASS** — asset 7, homepage 10, homepage-hero 6, states 10, lifecycle 13, performance 3, fallback 1, reduced-motion 1, responsive 5, themes 1, locale 21, runtime 3 |
| `npm run verify:ui` | **125/125 PASS** (LCP 64 ms, CLS 0, INP 40 ms; CSP/page exception 0) |
| `npm run verify:phase8` | **119/119 + 40/40 PASS** |
| `npm run verify:phase9` | **55/55 PASS** |
| `npm run verify:e2e` | **96/96 + 25/25 PASS** |
| `npm run verify:concepts` | **320/320 PASS** |
| `npm run verify:answer-quality` | **120/120 PASS** |
| `npm run security:audit` | **PASS** (npm audit 0, secret 0, third-party 0, runtime outbound 0; yeni bağımlılık yok) |
| `npm run verify:deploy-safety` | **PASS** (tek başına, `unchanged:true`) |

**Browser denetimi kapsamı:** 3 sprite'ın PNG boyutu/RGBA/servis/cache/noindex/CORS ve SHA-256 doğrulaması; hero 96/84/72 px ve 320/375/768/1024/1280/1920'de yerleşim/taşma yok; hero float/sway/light/glow/orbit + 6 kareli göz sprite'ı, 15 sn blink kareleri (0→20→40→20→0), koordineli ifade örnekleri (normal, gülümseme+kaş+göz kısma, blink, normale dönüş); hero/aktif avatarın tıklama ve klavye ile pause/resume'u, görünür pause düğmesi sayısı 0; `processing` düşünen yüz, `ready` 1.500 ms, `initializing`, `error`/`disabled` statik; `no-results` sonrası güncel avatarda sakin sürekli hareket; ikinci sorguda geçmiş avatarın calm sürekli hareketi ve farklı fazı; offscreen/scroll ile duraklama ve geri dönüş; fallback'te tüm yüz katmanları + orbit gizli; reduced-motion'da tüm katmanlar statik normal yüz; 10 dil + Arapça RTL + Light/Dark + zh mobil; CSP/page exception 0; idle sırasında ek HTTP/timer yok; CLS 0, LCP 496 ms; her yüz asset'i sayfa başına 1 kez. Preview CDP kontrolleri: Light/Dark tema, karakter pause/resume, blink tetikleme, replay, tüm görsellerin yüklenmesi ve ayrı pause düğmesi 0.

### 30.7 Görsel onay teslimatı ve sınırlar

- **Çalışan HTML önizlemesi:** `docs/phases/artifacts/phase9-mini-warrior-v3-preview.html` — yerel tarayıcıda açılır; gerçek `web/ui/app.css` ve gerçek sprite/karakter asset'lerini göreli yollarla yükler. Normal, gülümseme, doğal blink, yükseltilmiş kaşlı gülümseme, düşünen, hazır, bakış ve geçmiş/aktif sürekli sohbet avatarları; hero, yakın plan yüz, 96/84/72 ve 48/44/40 px gerçek kullanım boyutları; Light/Dark, pause/resume, blink ve replay kontrolleri içerir. Harici ağ/kütüphane yoktur; production'a yüklenmez.
- **Ekran görüntüleri:** `phase9-mini-warrior-v3-preview-desktop.png`, `phase9-mini-warrior-v3-preview-mobile.png` ve `phase9-mini-warrior-v3-*.png` (hero desktop/mobile/dark, processing, ready, desktop, mobile, light, dark, ar-rtl, no-results, fallback, zh-mobile).
- **Bilinçli sınırlar:** (1) Yüz ifadeleri stilize robot dilinde kare bazlı sprite + CSS opacity geçişidir; fotogerçekçi kapak/iris değildir. (2) Blink ve ifade döngüleri deterministik CSS zamanlamasıdır; ek JS timer/rastgelelik yoktur. (3) `analyzing`/`searching` ayrı gösterilmez; gerçek API tek arama isteği olduğu için cevap geciktirilmez. (4) Hero yalnız `mode:page` içindir; WordPress widget hero'su değiştirilmedi. (5) Yeni asset'ler mevcut `sharp` ile yerel üretildi; runtime'da ek işlem/bağımlılık yoktur. (6) v3 canlı smoke deploy sonrasında çalıştırıldı; ilk ölçümde 480 ms yüz fade animasyonunun başlangıç anı yakalandığı için test beklemesi düzeltildi, runtime değişmedi ve ikinci çalıştırma 62/62 geçti.

### 30.8 Kapanış ve Gate 9 durumu

Mini Warrior AI 3.0 production'a alındı ve düşük hacimli canlı doğrulamalarla doğrulandı; bu görev için ek onay beklenmiyor. **Gate 9, Hostinger Cron Job'un gerçek zamanlanmış çalışmasıyla yeni/güncellenmiş bir DMDWarrior içeriğinin keşfedilip indekslenmesi, canlı aramada bulunması ve canlı excerpt kanıtı alınmasına kadar açık.** Phase 10/11 başlatılmadı; ek maliyet 0 USD. Ayrıntı: §30.9.

### 30.9 Production deploy ve canlı doğrulama (31 Aralık 2026)

- **Commit / push / deploy:** Özellik commit'i **`3c24a23`** `origin/main`'e push edildi; Hostinger otomatik deploy başladı. Deploy geçişinde `/health` `503 loading_model` gözlendi; ardından `200` (`index_version: live-20261231T063806Z`, `documents: 9030`, `chunks: 40736`, `mode: hybrid`, `modelReady: true`) döndü. Canlı asset doğrulamasında `mini-warrior-ai-eyes-sprite.png`, `mini-warrior-ai-eyebrows-sprite.png`, `mini-warrior-ai-mouth-sprite.png` byte-eşleşti ve canlı `app.css` v3 katmanlarını içerdi. **Snapshot, `DATA_DIR`/`MODEL_DIR`, Cron Job/otomatik indeksleme, WordPress, favicon/header logo, SEO/canonical/hreflang/sitemap ve arama/retrieval kodu değiştirilmedi; snapshot rebuild/yeni seed yapılmadı.**
- **Canlı Mini Warrior 3.0 smoke (`npm run verify:live:mini-warrior`) — 62/62 PASS (düşük hacimli, read-only; yük testi yok):** health 1, asset 5 (512 PNG + 3 yüz sprite'ı byte-eşleşme/CORS/cache/noindex + avatar-core), code 3 (`avatar-core.js`/`app.css`/`ui-app.js` v3 katmanları, `ddw-motion-toggle` yok), assets 1 (harici runtime asset yok), seo 2 (robots/sitemap korunuyor), hero 24 (10 dil + EN ayrıntı: native button, 3 katman, 15 sn blink kareleri 0→20→40→20→0, koordineli ifade, doğrudan karakter pause/resume, Light/Dark, 320–1920 responsive, reduced-motion), locale 10 (10 dilde aktif avatar 48 px, `role=button`, lokalize pause etiketi, RTL konumlandırma, sakin/aktif ifade katmanları), chat 3 (aktif karakter tıklama pause/resume, reduced-motion statik normal yüz), animation 1 (`processing` düşünen yüz/animasyonları), performance 2 (CLS **0.000011**, LCP **92 ms**; her avatar/asset sayfa başına birer kez), theme 1 (Light→Dark yeniden fetch yok), responsive 5 (40/40/44/48/48 px, overflow yok), state 1 (`no-results` 900 ms eğilme sonrası sakin sürekli hareket), fallback 1 (`assistant-64.png`, tüm yüz katmanları + orbit gizli), runtime 2 (sayfa exception/CSP 0). İlk canlı çalıştırmada yalnız testin 480 ms fade animasyonu başlangıcını örneklemesinden kaynaklanan 1 başarısızlık (`61/62`) alındı; live smoke bekleme koşulu düzeltildi (runtime değişmedi) ve tekrar çalıştırmada **62/62 PASS** alındı.
- **Regresyon canlı smoke'ları:** `verify:live:phase8` **67/67 PASS**, `verify:live:phase9` **27/27 PASS**, `verify:live:relevance` **23/23 PASS** (health her birinde `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady true). Tarihsel `phase7-live-smoke` 32/35: 3 başarısızlık sonraki onaylı Phase 8/9 kuralları nedeniyle eski Phase 7 beklentilerinden kaynaklanır (`health.index_version === 'phase4-full-v1'`, root `noindex`/eski CSP, robots `Disallow: /`); güncel sözleşmeler phase8/phase9/mini-warrior smoke'ları ile doğrulandı.
- **Canlı görsel kanıtlar:** `phase9-mini-warrior-live-hero-desktop.png`, `phase9-mini-warrior-live-hero-mobile.png`, `phase9-mini-warrior-live-hero-dark.png`, `phase9-mini-warrior-live-reduced-motion.png`, güncel `phase9-mini-warrior-live-desktop.png`, `-dark.png`, `-mobile.png`, `-no-results.png`, `-tr-light.png`, `-ar-rtl.png`, `-fallback.png`; tüm kontroller `phase9-mini-warrior-live.json` içinde.
- **Rollback / korunan durum:** Canlı snapshot `live-20261231T063806Z` (9.030 doc / 40.736 chunk), `DATA_DIR`/`MODEL_DIR`, record store, inventory, checkpoint, pending, LAST_GOOD, Cron Job ve WordPress'e dokunulmadı. Kod rollback hedefi önceki canlı runtime **`b0aa082`** (v2; daha önceki `ddea4f5`/`11810d1`/`ea70600`, docs `a3fea59`); snapshot/veri değişmediği için veri rollback gerekmez. Mevcut backup'lar korunuyor.
- **Kapsam / maliyet:** Yeni bağımlılık, ücretli API/servis, hosting yükseltmesi, canlı yük testi veya Phase 10/11 yok; ek aylık maliyet **0 USD**.

## 31. Mini Warrior AI 3.1 — Facial Animation Correction (31 Aralık 2026 — production deploy tamamlandı; canlıda doğrulandı)

### 31.1 Kapsam ve durum

Bu bölüm, ürün sahibinin Mini Warrior AI 3.0 görsel incelemesinde bildirdiği yüz animasyonu hatalarını düzelten **Mini Warrior AI 3.1** çalışmasını ve production rollout'unu belgeler: göz/kaş katmanlarının yüz dışına taşması, yapıştırılmış katman görünümü, orijinal göz ile animasyon katmanının üst üste binmesi ve mobilde ağız/kaş hareketlerinin fark edilmemesi. Özellik commit'i **`64bab7c`** (`feat: add Mini Warrior AI 3.1 unified facial expression atlas`) push edildi; Hostinger otomatik deploy ile canlıya alındı ve düşük hacimli canlı doğrulamalarla doğrulandı. Canlı runtime **`64bab7c`**, snapshot **`live-20261231T063806Z`** (9.030 doc / 40.736 chunk, hybrid, modelReady true) korunuyor. Temel `mini-warrior-ai-512.png` (512×512, 289.969 bayt, SHA-256 `786dc15befb6f8e372c7a6c60b12c84c1453ec5561b6419baea0e993b519379d`) değişmedi; kask, zırh, pelerin ve karakter görünümü korundu. Arama motoru/SEO/cron/WordPress/snapshot/model/API değişmedi; yeni bağımlılık, ücretli servis veya Phase 10/11 yok; ek maliyet **0 USD**; Gate 9 açık.

### 31.2 Kök neden analizi (kod ve piksel doğrulamalı)

İlk aşamada v3'ün bağımsız katman geometrisi ölçüldü: 6 kareli göz sprite'ında `background-size: 600% 100%` ve `0/20/40/60/80/100%` konumları, 3 kareli kaş/ağız sprite'larında `300% 100%` ve `0/50/100%` konumları matematiksel olarak doğruydu; tüm katmanlar aynı `.ddw-mini-avatar__body` transform'u içindeydi ve `transform-origin` farkı yoktu. Responsive breakpoint'ler (48/44/40 px ve 96/84/72 px), z-index sıralaması ve `prefers-reduced-motion` yanlış tetiklenmiyordu. Gerçek kök nedenler sprite içeriği ve bağımsız katman mimarisiydi:

1. **Göz kareleri:** v3 göz sprite'ının bakış/kısma kareleri, temel görselin göz siluetinden farklı, daha büyük opak koyu soket diskleri çiziyordu; bu diskler temel gözlerin üzerine ikinci bir göz gibi biniyor ve "yapıştırılmış" görünüm oluşturuyordu. Yarı kapalı kare yalnız üst kapağı çizip alt kısmı şeffaf bırakıyor, alttaki orijinal açık göz görünmeye devam ediyordu (çift göz/üst üste binme).
2. **Kaş kareleri:** v3 kaş sprite'ı orijinal kaşı maskelemeden üzerine yeni yay + koyu yama ekliyordu; orijinal kaş altta kaldığı için çift kaş ve koyu yama kenarı oluşuyordu. Kaldırılmış kaş karesinin koyu yaması, yüz bölgesine sonradan eklenmiş ayrı bir görsel gibi görünüyordu.
3. **Ağız kareleri:** v3 ağız sprite'ı yalnız ağız bölgesini kısmi opaklıkla değiştiriyor, alttaki orijinal ağız görünmeye devam ediyordu; geniş gülümseme ve nötr ağız yamaları yapıştırılmış görünüyordu.
4. **Eşzamanlı bağımsız katmanlar:** 10 ayrı DOM katmanı (göz 4, kaş 3, ağız 3) aynı anda opacity/background-position animasyonu çalıştırdığı için geçişlerde eski ve yeni özellikler aynı anda görünebiliyor, orijinal yüz her zaman altta kaldığı için tam maskeleme mümkün olmuyordu.
5. **Mobil algılanabilirlik:** 40 px sohbet avatarında ağız/kaş farkları tek başına ince opaklık veya birkaç piksel düzeyinde kalıyordu; CSS animasyonu teknik olarak aktifti ancak gerçek ekran görüntüsünde ağız/kaş değişimi yeterince okunmuyordu.

Bu nedenle rastgele CSS değerleri değiştirilmedi; bağımsız yamalar tamamen kaldırılıp tek bir koordineli yüz atlasına geçildi.

### 31.3 Birleşik yüz ifadesi atlası

- **Asset:** `web/ui/brand/mini-warrior-ai-face-atlas.png` — **2160×144** 8-bit RGBA, **9 yatay kare** (her kare **240×144**), **128.898 bayt** (gzip 126.288), SHA-256 `ddb9c3393573f0b6a36a96b4d0c5628d5d0fcc2d640ad368b33d9805aa801fa3`. Kaynak 512×512 görselin `(136,132)` noktasından alınan vizör kırpımıdır.
- **Kare sırası ve `background-position-x`:** 0 Normal (`0%`), 1 Gözler yarı kapalı (`12.5%`), 2 Gözler kapalı (`25%`), 3 Gülümseme (`37.5%`), 4 Kaşlar yukarıda + geniş gülümseme (`50%`), 5 Gözler hafif kısılmış + geniş gülümseme (`62.5%`), 6 Düşünme (`75%`), 7 Sola bakış (`87.5%`), 8 Sağa bakış (`100%`).
- **Bütünlük ve güvenlik:** Her kare tamamen opaktır (alfa 255); böylece alttaki orijinal göz/kaş/ağız hiçbir zaman görünemez. Normal kare, orijinal temel PNG'nin aynı kırpımının RGB değerleriyle birebir aynıdır. Orijinal göz/kaş/ağız pikselleri vizör plakasında temizlendikten sonra ifade kareleri aynı sanat diliyle oluşturulmuştur; kapalı göz yayları mevcut cyan çizgi diliyle prosedürel parlaklıkla çizilmiştir. Değişen tüm pikseller vizör içi alanda kalır (kaynak x145–366, y141–270); 256 px yakın planda 8 ifade karesinin tamamında vizör dışına taşan değişen piksel **0**'dır.
- **Mobile belirginleştirme:** Geniş gülümseme orijinal ağızdan 1,55× genişlik / 1,38× yükseklik, nötr düşünme ağzı 0,82× / 0,38×, kaş kaldırma 8 px, bakış ±5 px, hafif kısma 0,78 dikey ölçekle üretildi. Böylece doğal oranlar korunurken 40/44/48 px'te de gerçek piksel değişimi okunur hale geldi.
- **Eski dosyalar:** Bağımsız `mini-warrior-ai-eyes-sprite.png`, `mini-warrior-ai-eyebrows-sprite.png`, `mini-warrior-ai-mouth-sprite.png` kaldırıldı; runtime yalnız `mini-warrior-ai-512.png` + `mini-warrior-ai-face-atlas.png` yükler (sayfa başına birer kez).

### 31.4 Tek katmanlı uygulama, CSS ve erişilebilirlik

- **DOM / CSS:** `ui-app.js` karakter başına tek `.ddw-mini-avatar__face` katmanı oluşturur. CSS katmanı kaynak koordinatına sabitlenir (`left: 26.5625%`, `top: 25.78125%`, `width: 46.875%`, `height: 28.125%`), `background-size: 900% 100%` ve `background-repeat: no-repeat` kullanır. Geçişler `step-end` olduğu için aynı anda yalnız bir tam yüz karesi gösterilir; çift göz/kaş veya üst üste binme yapısal olarak imkânsızdır.
- **Animasyonlar:** Hero ve aktif sohbet 15 sn `ddw-face-active` (normal → gülümseme → kaşlar yukarı + geniş gülümseme → hafif kısık + geniş gülümseme → doğal blink → bakışlar → normal); geçmiş ve `no-results` 21 sn `ddw-face-calm`; `initializing` 24 sn `ddw-face-calm`; `ready` 1,5 sn `ddw-face-ready`; `processing` sabit `75%` düşünme karesi; `error`/`disabled` statik normal kare. Blink üç kırpmada 0→12.5→25→12.5→0 kare geçişini korur. `data-avatar-phase` (−0…−14,3 sn) geçmiş avatarları desenkronize eder.
- **Korunanlar:** Homepage 96/84/72 px, sohbet 48/44/40 px, sürekli float/sway/breath/glow/orbit, doğrudan karakter tıklama + Enter/Space pause/resume, ekran okuyucu `aria-label`/`aria-pressed`, görünür Pause Animations düğmesinin olmaması, `IntersectionObserver` + `visibilitychange` duraklatma, fallback (`assistant-64.png`, atlas + orbit gizli), `prefers-reduced-motion` (statik normal kare), 10 dil + Arapça RTL + Light/Dark. Inline style/JS timer/ek istek yoktur.
- **Not:** `scripts/verify/phase6-security-audit.mjs` üç eski sprite dosyası çalışma ağacında silinmiş (commit öncesi tracked) olduğu için okuma sırasında dosya yoksa güvenli atlama yapacak şekilde güncellendi; mevcut dosyaların taraması değişmedi.

### 31.5 Gerçek piksel değişimi doğrulaması (yalnız CSS kontrolü değil)

Her boyutta gerçek DOM elemanı ekran görüntüsü alındı; animasyon dondurulup aynı avatarın normal karesi ile ifade kareleri karşılaştırıldı. Ölçülen değişen piksel sayıları (eşik: toplam RGB farkı > 16):

| Boyut | Kullanım | Gülümseme → ağız bölgesi | Kaşlar yukarı → kaş bölgesi | Blink → göz bölgesi |
|---|---|---|---|---|
| 96 px | Homepage hero | 75 | 150 | 303 |
| 84 px | Homepage tablet | 46 | 115 | 233 |
| 72 px | Homepage mobil | 43 | 85 | 172 |
| 48 px | Sohbet masaüstü | 12 | 25 | 81 |
| 44 px | Sohbet tablet | 6 | 20 | 46 |
| 40 px | Sohbet mobil | **8** | **23** | **42** |

- 40 px mobilde ağız ve kaş gerçek pikselleri değişmektedir; `reduced-motion` etkin değilken `ddw-face-active`/`ddw-face-calm` animasyon adları ve süreleri (15/21/24 sn) doğrulanmıştır.
- Preview'de 256 px yakın planda her ifade karesi normal kareyle karşılaştırıldı; vizör dışı değişen piksel sayısı 8 karenin tamamında **0**'dır (toplam değişen pikseller sırasıyla 1571, 2177, 941, 1946, 2225, 2586, 1817, 1803).

### 31.6 Değişen / eklenen dosyalar

- **Yeni:** `web/ui/brand/mini-warrior-ai-face-atlas.png`; `docs/phases/artifacts/phase9-mini-warrior-v3.1-preview.html`; `phase9-mini-warrior-v31-*.png` (hero desktop/mobile/dark, processing, ready, desktop, mobile, no-results, fallback, mobile-chat, dark, light, ar-rtl, zh-mobile, preview desktop/mobile); `phase9-mini-warrior-v31-before-after-faces-256.png`, `phase9-mini-warrior-v31-before-after-mobile-40.png`.
- **Silinen (çalışma ağacında):** `web/ui/brand/mini-warrior-ai-eyes-sprite.png`, `mini-warrior-ai-eyebrows-sprite.png`, `mini-warrior-ai-mouth-sprite.png`.
- **Güncellenen:** `web/ui/app.css` (tek atlas katmanı, `ddw-face-active`/`calm`/`ready` keyframe'leri, processing/static/fallback/reduced-motion kuralları, tüm bağımsız katman stilleri kaldırıldı), `web/ui/ui-app.js` (tek `ddw-mini-avatar__face` katmanı), `web/ui/avatar-core.js` (`AVATAR_FACE_ATLAS_PATH`, `AVATAR_FACE_ATLAS`, `AVATAR_FACE_FRAMES`, `AVATAR_FACE_FRAME_COUNT`; eski sprite yolları kaldırıldı), `tests/ui/avatar-core.test.js` (atlas bütünlüğü, opaklık, normal kare = temel RGB, bölgesel piksel farkı, tek katman CSS/kaynak testleri), `tests/ui/server-ui.test.js`, `scripts/verify/phase9-mini-warrior.mjs` (88 kontrollük v3.1 denetimi + gerçek piksel farkı + preview taşma testi), `scripts/verify/phase9-mini-warrior-live.mjs` (v3.1 canlı smoke; canlıda 63/63 geçti), `scripts/verify/build-check.mjs`, `scripts/verify/ui-browser-audit.mjs`, `scripts/verify/phase6-security-audit.mjs`, `docs/phases/artifacts/phase9-mini-warrior.json`, `PROJECT-STATUS.md`, bu rapor §31.
- **Dokunulmayan:** Temel `mini-warrior-ai-512.png`, orijinal kaynak PNG, favicon/header logo, arama/retrieval/excerpt/tıbbi güvenlik/API, snapshot/record store/model cache, Cron/otomatik indeksleme, WordPress, SEO/canonical/hreflang/sitemap, production runtime.

### 31.7 Test ve doğrulama sonuçları

| Kontrol | Sonuç |
|---|---|
| `npm test` | **298/298 PASS** |
| `npm run lint` | **0 hata** |
| `npm run build` | **OK** (`mini-warrior-ai-face-atlas.png` build-check listesinde) |
| `npm run verify:mini-warrior` | **88/88 PASS** — asset 7, homepage 10, homepage-hero 6, pixel 6, states 10, lifecycle 13, performance 3, fallback 1, reduced-motion 1, responsive 5, themes 1, locale 21, preview 2, runtime 2 |
| `npm run verify:ui` | **125/125 PASS** (LCP 48 ms, CLS 0, INP 24 ms) |
| `npm run verify:phase8` | **119/119 + 40/40 PASS** |
| `npm run verify:phase9` | **55/55 PASS** |
| `npm run verify:e2e` | **96/96 + 25/25 PASS** |
| `npm run verify:concepts` | **320/320 PASS** |
| `npm run verify:answer-quality` | **120/120 PASS** |
| `npm run security:audit` | **PASS** (npm audit 0, secret 0, third-party 0, runtime outbound 0) |
| `npm run verify:deploy-safety` | **PASS** (tek başına, `unchanged:true`) |

Browser denetimi kapsamı: tek atlas asset servis/cache/noindex/CORS/SHA; eski 3 sprite 404; tek katman, oransal konum, `900% 100%`, step-end; hero 96/84/72 px ve 320–1920 yerleşim; blink ve koordineli ifade kare sırası; pause/resume tıklama + klavye; Light/Dark; reduced-motion statik normal kare; processing/ready/no-results/error/disabled/initializing; calm geçmiş ve desenkron faz; offscreen/scroll; fallback atlas gizli; 10 dil + Arapça RTL; zh mobil; CLS 0 / LCP 68 ms; sayfa başına base + atlas birer kez; preview 9 ifade × 256/96/84/72/48/44/40 px, Light/Dark, pause/resume, replay, 256 px vizör taşması 0, harici ağ 0.

### 31.8 Önce/sonra, önizleme ve bilinçli sınırlar

- **Önce/sonra 256 px:** `docs/phases/artifacts/phase9-mini-warrior-v31-before-after-faces-256.png` — sol sütun v3.0 bağımsız katmanları (çift özellik/yapıştırılmış yamalar), sağ sütun v3.1 tek atlas kareleri.
- **Önce/sonra mobil 40 px:** `docs/phases/artifacts/phase9-mini-warrior-v31-before-after-mobile-40.png` — 4× nearest zoom ile gülümseme, kaşlar yukarı, blink ve düşünme.
- **Çalışan önizleme:** `docs/phases/artifacts/phase9-mini-warrior-v3.1-preview.html` — 9 ifadeyi tek tek 256 px yakın plan ve 96/84/72/48/44/40 px'te gösteren kartlar, ifade seçici, sürekli animasyon bölümü (homepage hero + aktif/geçmiş/processing/error sohbet), Light/Dark, replay; karaktere tıklayarak pause/resume; ayrı Pause Animations düğmesi yok; harici ağ/kütüphane yok.
- **Bilinçli sınırlar:** Yüz ifadeleri stilize robot dilinde, orijinal temel sanatın kırpılmış/onarılmış yüz bölgesi üzerine kare bazlı atlas olarak üretilmiştir; fotogerçekçi kapak/iris değildir. Geçişler `step-end` olduğu için ifadeler kesintisiz crossfade değil, tek kare gösterimiyle değişir (çift özellik riskini önler). `analyzing`/`searching` ayrı gösterilmez; cevap geciktirilmez. Preview yalnız yerel görsel inceleme içindir, production'a yüklenmez. v3.1 canlı smoke deploy sonrasında çalıştırıldı ve 63/63 geçti.

### 31.9 Kapanış ve Gate 9 durumu

Mini Warrior AI 3.1 production'a alındı ve düşük hacimli canlı doğrulamalarla doğrulandı; bu görev için ek onay beklenmiyor. **Gate 9, Hostinger Cron Job'un gerçek zamanlanmış çalışmasıyla yeni/güncellenmiş bir DMDWarrior içeriğinin keşfedilip indekslenmesi, canlı aramada bulunması ve canlı excerpt kanıtı alınmasına kadar açık.** Phase 10/11 başlatılmadı; ek maliyet 0 USD. Ayrıntı: §31.10.

### 31.10 Production deploy ve canlı doğrulama (31 Aralık 2026)

- **Commit / push / deploy:** Özellik commit'i **`64bab7c`** `origin/main`'e push edildi; Hostinger otomatik deploy başladı. Deploy geçişinde `/health` `503 loading_model` gözlendi; ardından `200` (`index_version: live-20261231T063806Z`, `documents: 9030`, `chunks: 40736`, `mode: hybrid`, `modelReady: true`) döndü. Canlı asset doğrulamasında `mini-warrior-ai-512.png` ve `mini-warrior-ai-face-atlas.png` byte-eşleşti, `app.css` yeni atlas katmanını içerdi ve eski 3 bağımsız sprite (`eyes`, `eyebrows`, `mouth`) 404 döndü. **Snapshot, `DATA_DIR`/`MODEL_DIR`, Cron Job/otomatik indeksleme, WordPress, favicon/header logo, SEO/canonical/hreflang/sitemap ve arama/retrieval kodu değiştirilmedi; snapshot rebuild/yeni seed yapılmadı.**
- **Canlı Mini Warrior 3.1 smoke (`npm run verify:live:mini-warrior`) — 63/63 PASS (düşük hacimli, read-only; yük testi yok):** health 1, asset 6 (512 PNG + atlas byte-eşleşme/CORS/cache/noindex + eski 3 sprite 404), code 3 (`avatar-core.js`/`app.css`/`ui-app.js` tek `.ddw-mini-avatar__face` atlası, 900% konum, `ddw-motion-toggle` yok), assets 1 (harici runtime asset yok), seo 2 (robots/sitemap korunuyor), hero 24 (10 dil + EN ayrıntı: native button, tek atlas katmanı, 15 sn blink kareleri 0→12.5→25→12.5→0, koordineli ifade karesi, doğrudan karakter pause/resume, Light/Dark, 320–1920 responsive, reduced-motion), locale 10 (10 dilde aktif avatar 48 px, `role=button`, lokalize pause etiketi, RTL konumlandırma, tek atlas katmanı), chat 3 (aktif karakter tıklama pause/resume, reduced-motion statik normal kare), animation 1 (`processing` düşünen yüz `75%` karesi ve animasyonları), performance 2 (CLS **0.000010**, LCP **256 ms**; her avatar/asset sayfa başına birer kez — `avatar-core.js`, 512 PNG, atlas), theme 1 (Light→Dark yeniden fetch yok), responsive 5 (40/40/44/48/48 px, overflow yok), state 1 (`no-results` 900 ms eğilme sonrası sakin sürekli atlas hareketi), fallback 1 (`assistant-64.png`, atlas + orbit gizli), runtime 2 (sayfa exception/CSP 0).
- **Regresyon canlı smoke'ları:** `verify:live:phase8` **67/67 PASS**, `verify:live:phase9` **27/27 PASS**, `verify:live:relevance` **23/23 PASS** (health her birinde `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady true). Tarihsel `phase7-live-smoke` 32/35: 3 başarısızlık sonraki onaylı Phase 8/9 kuralları nedeniyle eski Phase 7 beklentilerinden kaynaklanır (`health.index_version === 'phase4-full-v1'`, root `noindex`/eski CSP, robots `Disallow: /`); güncel sözleşmeler phase8/phase9/mini-warrior smoke'ları ile doğrulandı.
- **Canlı görsel kanıtlar:** Güncel `phase9-mini-warrior-live-hero-desktop.png`, `phase9-mini-warrior-live-hero-mobile.png`, `phase9-mini-warrior-live-hero-dark.png`, `phase9-mini-warrior-live-reduced-motion.png`, `phase9-mini-warrior-live-desktop.png`, `-dark.png`, `-mobile.png`, `-no-results.png`, `-tr-light.png`, `-ar-rtl.png`, `-fallback.png`; tüm kontroller `phase9-mini-warrior-live.json` içinde.
- **Rollback / korunan durum:** Canlı snapshot `live-20261231T063806Z` (9.030 doc / 40.736 chunk), `DATA_DIR`/`MODEL_DIR`, record store, inventory, checkpoint, pending, LAST_GOOD, Cron Job ve WordPress'e dokunulmadı. Kod rollback hedefi önceki canlı runtime **`3c24a23`** (v3; daha önceki `b0aa082` / `ddea4f5` / `11810d1` / `ea70600`; docs `a3fea59`); snapshot/veri değişmediği için veri rollback gerekmez. Mevcut backup'lar korunuyor.
- **Kapsam / maliyet:** Yeni bağımlılık, ücretli API/servis, hosting yükseltmesi, canlı yük testi veya Phase 10/11 yok; ek aylık maliyet **0 USD**.

## 32. Phase 9 Google Analytics 4 Entegrasyonu — Final Implementation (31 Aralık 2026 — yerel tamamlandı; commit/push/deploy onayı bekliyor)

### 32.1 Kapsam ve durum

Bu bölüm, `https://ai.dmdwarrior.com/` için ortak DMDWarrior GA4 property'sinin (`G-K8M49QXNXQ`) ürün sahibinin 31 Aralık 2026 final onayına göre tamamlanan entegrasyonunu belgeler. Yalnızca 10 kanonik standalone landing sayfasında, **kullanıcı onayı sonrasında** çalışır; WordPress embed/preview/API/health/static/404 dışındadır. Arama motoru/retrieval/sıralama/excerpt/API, snapshot/record store/model, SEO/canonical/hreflang/sitemap/robots/JSON-LD, Cron Job/otomatik indeksleme, WordPress embed ve referans üç DMDWarrior uygulaması değiştirilmedi. Yeni bağımlılık/ücretli servis/hosting yükseltmesi/Phase 10-11 yoktur; ek aylık maliyet **0 USD**'dır. Gate 9 açık (gerçek zamanlanmış Hostinger cron + yeni/güncellenmiş içerik + canlı excerpt bekliyor).

**Durum (31 Aralık 2026):** Değişiklikler `19436fd` commit'i ile `origin/main`'e push edildi; Hostinger otomatik production deploy tamamlandı ve düşük hacimli read-only kontrollerle doğrulandı (bkz. §32.7). Canlı runtime `19436fd`, snapshot `live-20261231T063806Z` korunuyor. Gerçek Google Analytics koduyla (`gtag.js`, Google'dan çekilen gerçek script byte'larý) kontrollü/sentetik testler yerelde tamamlandı; sonuçlar §32.5'tedir. Tam canlı browser/gerçek GA hit smoke'u ve GA4 Admin ayar kontrolü ayrı onay bekliyor.

### 32.2 Sunucu yapılandırması, uygunluk uç noktası ve CSP

- **Yapılandırma:** `data/google-analytics.json` → `{"enabled": true, "measurementId": "G-K8M49QXNXQ"}`. `src/server/analytics.js` dosyayı okur; `GA_ENABLED`, `GA_MEASUREMENT_ID` (`NEXT_PUBLIC_GA_MEASUREMENT_ID` geriye uyumlu) ve `GA_EXCLUDED_IPS` ile geçersiz kılınabilir. Kimlik tam `G-` + 10 karakter olmalıdır; dosya yoksa, `enabled` açıkça `true` değilse veya kimlik geçersizse GA tamamen kapalıdır. `.env.example` güncellendi.
- **Uygunluk uç noktası:** `GET /api/analytics-consent` yalnızca uygunluk döndürür: `{load:false}` veya `{load:true, measurementId}`; onay değildir. `Cache-Control: no-store`, `Vary: Cookie, Sec-GPC`, `Set-Cookie` yok, IP/diagnostik alan yok, yalnız GET (diğerleri 405 + `Allow: GET`). `Sec-GPC:1`, `dmd_exclude_ga=1`, `GA_EXCLUDED_IPS`, disabled/geçersiz config → fail-closed. Sunucu runtime'ı GA'ya hiçbir outbound istek yapmaz; IP loglanmaz/saklanmaz.
- **CSP:** `src/server/seo.js` `cspWithScriptHash` GA kaynaklarını yalnız GA etkinken ve yalnız 10 landing sayfasında ekler: `script-src 'self' 'sha256-<JSON-LD>' https://www.googletagmanager.com`; `img-src 'self' data: https://www.google-analytics.com https://www.googletagmanager.com`; `connect-src 'self' https://www.google-analytics.com https://analytics.google.com https://region1.google-analytics.com https://www.googletagmanager.com`. `unsafe-inline`, `unsafe-eval`, `*` yok; JSON-LD SHA-256 hash'i korunur. Preview/embed/API/health/static/404 değişmeyen `CSP_HEADER` ile servis edilir (GA kaynağı yok).

### 32.3 Onay, tercih hatırlama, çerezler ve veri minimizasyonu

- **Yalnız standalone landing:** `web/ui/analytics.js` yalnız `web/ui/page.js` tarafından import edilir; embed `web/embed/widget.js` import etmez. Modül yalnız `https://ai.dmdwarrior.com` host'unda, `https:` + port yok, tam 10 kanonik yoldan birinde, query/fragment yokken ve SSR `<link rel="canonical">` eşleşirken çalışır. Localhost/preview/embed/API/health/404/farklı host'ta hiçbir Google isteği, onay kutusu veya ayar kontrolü oluşmaz.
- **Açık onay ve `ddw-analytics-consent`:** Uygunluk `{load:true}` döndükten sonra 10 dilde lokalize, DOM API'li, form içermeyen sabit alt `.ddw-consent` bildirimi gösterilir (yeni anahtarlar: `analyticsConsentTitle`, `analyticsConsentDescription`, `analyticsConsentAllow`, `analyticsConsentDecline`, `analyticsConsentClose`, `analyticsSettings`; tüm 10 locale'de dolu/çevrili, Arapça RTL uyumlu). Kullanıcı seçimi `localStorage` anahtarı **`ddw-analytics-consent`** içinde `granted` veya `denied` olarak saklanır. İzin verilen `localStorage` anahtarları artık yalnız `ddw-theme` (`light|dark|system`) ve `ddw-analytics-consent` (`granted|denied`)'dir; başka tarayıcı deposu/cookie/IndexedDB/sunucu kaydı yoktur. **Allow'a kadar `gtag.js` oluşturulmaz, `dataLayer`/`gtag` tanımlanmaz, Google'a hiçbir istek gitmez.**
- **Tercihi sonradan değiştirme:** Footer'da (yalnız standalone, uygunluk varsa görünür) lokalize **"Analytics settings"** (`analyticsSettings`) düğmesi bulunur. Tıklanınca bildirim `Close` + `Decline` + `Allow` ile yeniden açılır; Close tercihi değiştirmez. `Decline`: `ddw-analytics-consent=denied` yazar, `window["ga-disable-G-K8M49QXNXQ"]=true` yapar, `gtag('consent','update',{analytics_storage:'denied',...})` gönderir ve yalnız bu uygulamanın host-only `_ga`/`_ga_*` çerezlerini siler (`.dmdwarrior.com` domain çerezlerine/başka araçlara dokunmaz). `Allow`: `granted` yazar; daha önce yüklenmişse aynı sayfada yeniden etkinleştirir, ikinci script veya ikinci `page_view` üretmez. Kayıtlı `denied` ile sayfa yenilendiğinde bildirim/GA çıkmaz; `granted` ile yenilendiğinde tek `gtag.js` + tek `page_view` otomatik yüklenir.
- **Temel trafik çerezleri (onay sonrası):** `storage:'none'` kaldırıldı; yalnız temel GA ölçümü için `analytics_storage:'granted'` verilir. Config: `cookie_domain:'none'` (host-only), `cookie_flags:'SameSite=Lax;Secure'`. Gerçek `gtag.js` testinde yalnız `_ga` ve `_ga_K8M49QXNXQ` oluştu: domain `ai.dmdwarrior.com` (host-only), path `/`, `Secure`, `SameSite=Lax`; `_gcl_*`/`_gid` yok. `ad_storage`, `ad_user_data`, `ad_personalization`, `functionality_storage`, `personalization_storage` denied; `allow_google_signals:false`, `allow_ad_personalization_signals:false`; Google Signals/remarketing/reklam kişiselleştirmesi yok.
- **Tek yükleme / tek page_view:** Singleton + `data-ddw-ga4="1"` kontrolü ile `gtag.js` sayfa başına en fazla bir kez eklenir; `send_page_view:false` + tek manuel `page_view`. Whitelist alanları: `page_location` (kanonik `https://ai.dmdwarrior.com` + locale yolu), `page_referrer` (yalnız origin + `/`; path/query/fragment/credential atılır), `page_title` (≤160, kontrol karakterleri temizlenir), `ui_language`, `content_group`. Gerçek payload'da `dl` kanonik URL, `dr` origin-only (sentetik referrer `https://dmdwarrior.com/exon-51-sensitive-article/?q=secret-patient#frag` → `https://dmdwarrior.com/`), `dt` başlık, `ep.ui_language`/`ep.content_group` locale; sentetik sağlık/sorgu/sonuç verisi hiçbir alanda yoktur. Arama/sohbet/sonuç/filtre/takip olayı gönderilmez.
- **Enhanced Measurement engelleri:** Standalone composer `<form>` değil `div role="search"` (SSR textarea'da `name` yok); root/query URL'leri 301 kanonik URL'ye gider ve istemci query/fragment'te GA'yı hiç çalıştırmaz; dış linkler/result kartları `gtag.js` yüklenmeden önce window capture fazında `stopImmediatePropagation` ile GA dinleyicilerinden gizlenir (navigasyon korunur); video/indirilebilir dosya yoktur. Gerçek `gtag.js` ile arama (hassas sentetik sorgu içeren), sonuç kartı tıklaması ve form/query testlerinde `click`, `view_search_results`, `form_start`, `form_submit`, `file_download` oluşmadı; tüm Google ağ payload'ları (GA collect + `/td` + `/a` + `is_td` teşhis istekleri) sentetik işaretler, ekzon/NCT/arama/sonuç içeriği ve sorgu parametreleri açısından tarandı, ihlal **0**. Paylaşılan stream ayarları güvenli ölçümü engellerse ayrı web data stream onayı istenecektir; mevcut gerçek testte engelleyen bir hassas aktarım görülmedi.

### 32.4 Değişen / eklenen dosyalar

- **Yeni:** `data/google-analytics.json`, `src/server/analytics.js`, `web/ui/analytics.js`, `tests/ui/analytics.test.js`, `scripts/verify/phase9-analytics-browser.mjs` (gerçek gtag.js denetimi), `docs/phases/artifacts/phase9-analytics-browser-report.json`.
- **Güncellenen:** `src/server/{app,seo,runtime}.js`, `web/ui/{page.js,ui-app.js,app.css}` (footer "Analytics settings" düğmesi + `.ddw-consent*` stilleri + form'suz standalone composer), 10 locale JSON (6 consent/settings anahtarı), `.env.example`, `package.json` (`verify:analytics`), `tests/ui/analytics.test.js`, `scripts/verify/{ui-browser-audit,phase6-security-audit,phase9-live-smoke,phase9-mini-warrior-live,phase9-mini-warrior}.mjs`, `AGENTS.md`, bu rapor §32 ve `PROJECT-STATUS.md`.
- **Dokunulmayan:** Arama/retrieval/sıralama/answer-quality/excerpt/tıbbi güvenlik/API sözleşmesi, snapshot/record store/model/Cron/otomatik indeksleme, SEO canonical/hreflang/sitemap/robots/JSON-LD, WordPress embed loader/widget (GA import etmez), referans üç DMDWarrior uygulaması, Mini Warrior AI 3.1 atlası ve brand asset'leri.

### 32.5 Test ve doğrulama sonuçları (yerel; canlı deploy yok)

| Kontrol | Sonuç |
|---|---|
| `npm test` | **309/309 PASS** (298 önceki + 11 yeni analitik testi) |
| `npm run lint` | **0 hata** |
| `npm run build` | **OK** |
| `npm run verify:analytics` | **50/50 PASS** (gerçek Google `gtag.js` kodu; CDP Fetch ile gerçek `https://ai.dmdwarrior.com` runtime; collect istekleri yakalanıp yerel 204 ile karşılandı, Google'a sentetik hit gitmedi) |
| `npm run verify:ui` | **126/126 PASS** (LCP 52 ms, CLS 0, INP 24 ms; localhost/preview üçüncü taraf isteği 0; embed analytics.js yüklemez; ayar düğmesi localde gizli) |
| `npm run verify:mini-warrior` | **88/88 PASS** (CLS 0, LCP 88 ms; Mini Warrior AI 3.1 animasyon/piksel doğrulamaları korunuyor) |
| `npm run verify:ui-refinement` | **101/101 kontrol + 100/100 kombinasyon PASS** (footer/disclaimer referansı korunuyor; ayar düğmesi kart dışında ve uygunluk yoksa gizli) |
| `npm run verify:phase8` | **119/119 + 40/40 PASS** |
| `npm run verify:phase9` | **55/55 PASS** |
| `npm run verify:e2e` | **96/96 + 25/25 PASS** |
| `npm run verify:concepts` | **320/320 PASS** (P@1 %100) |
| `npm run verify:answer-quality` | **120/120 PASS** |
| `npm run security:audit` | **PASS** (npm audit 0, secret 0, runtime outbound 0, third-party 0; yalnız onaylı GA öneki) |
| `npm run verify:deploy-safety` | **PASS** (`unchanged:true`, tek başına) |

- **Gerçek GA4 browser denetimi (`docs/phases/artifacts/phase9-analytics-browser-report.json`, 50/50):** `https://www.googletagmanager.com/gtag/js?id=G-K8M49QXNXQ` Google'dan Node ile çekildi (son çalıştırma: HTTP 200, `application/javascript`, **558.376 bayt**, SHA-256 `96b6fe63...`; Google script içeriği zamanla değişebilir) ve CDP Fetch ile **aynı gerçek byte'lar** servis edildi; stub/mock gtag yoktur. Tüm Google ağ istekleri (gerçek `gtag.js`, `/g/collect`, `/td`, `/a`, `is_td` teşhis) yakalandı ve payload'ları incelendi; collect istekleri yerel olarak 204 döndürüldü (gerçek Google'a sentetik hit ulaşmadı).
  - **10 dil:** Her dilde consent bildirimi lokalize (title/description/allow/decline/settings), Arapça RTL, 375 px mobil taşma yok; onay öncesi Google isteği/script/dataLayer/cookie/storage **0**, yalnız aynı-origin `/api/analytics-consent` çağrısı var.
  - **Decline / hatırlama:** Decline → `ddw-analytics-consent=denied`, GA yok; yenilemede bildirim/GA yok, ayar düğmesi görünür; Close tercihi değiştirmez; Allow → `granted`, gerçek `gtag.js` tam 1 kez ve tam 1 `page_view` (`dl=https://ai.dmdwarrior.com/`, `dr=`, `dt=...`, `ep.ui_language=en`, `ep.content_group=en`; `gcs=G101`, `npa=1`, `pscdl=denied`); cookie'ler yalnız host-only `_ga`, `_ga_K8M49QXNXQ` (Secure, SameSite=Lax); CSP/exception 0; sayfada `<form>` 0.
  - **Hassas veri:** Sentetik `my son has exon 44 deletion confidential-family-probe` araması ve sonrasındaki GA istekleri: ek istek yok, yasak event yok, hassas marker/query/sonuç URL'si yok; sonuç kartı tıklaması GA `click` üretmedi ve navigasyon engellenmedi; form/site-search yok. Tüm Google istekleri genelinde 2 `page_view` (iki ayrı sayfa yüklemesi) dışında yalnız güvenli teşhis istekleri; yasak event 0, hassas ihlal 0.
  - **Tercih değiştirme:** Ayarlardan Decline → `denied`, `ga-disable-G-K8M49QXNXQ=true`, consent update denied, `_ga`/`_ga_*` cookie'leri silindi, ek etkileşimlerde yeni GA isteği yok; tekrar Allow → `granted`, aynı sayfada yeni script/page_view yok (toplam `page_view` 1 kaldı).
  - **Kayıtlı granted yenileme:** `/tr` yüklemesinde bildirim yok, tek `gtag.js`, tek `page_view`, `dl=https://ai.dmdwarrior.com/tr`, `ep.ui_language=tr`, `ep.content_group=tr`; sentetik referrer yalnız `https://dmdwarrior.com/` olarak gitti.
  - **Diğer:** Embed preview'de consent/ayar/GA/çerez yok; `?q=exon+44+secret` kanonik `/`'a yönlendi ve onay öncesi GA yok; GPC (`navigator.globalPrivacyControl=true`) eligibility fetch'i dahil hiçbir GA/consent isteği üretmedi; beklenmeyen üçüncü taraf istek 0; sayfa exception 0.

### 32.6 Ölçüm / maliyet / risk etkisi

- **Maliyet:** Mevcut ücretsiz GA4 property kapsamındadır; yeni ücretli servis/API/paket/bağımlılık yoktur, ek aylık maliyet **0 USD**'dır. Sunucu runtime'ı GA'ya outbound istek yapmaz.
- **Gizlilik:** Yalnız kullanıcı onayı sonrası temel sayfa görüntüleme/trafik ölçümü; sorgu/sohbet/yanıt/sağlık/genetik/ekzon/mutasyon/arama sonucu/tıklanan sağlık içeriği/kişisel kimlik verisi GA'ya gönderilmez. Onay tercihi yalnız `ddw-analytics-consent` (`granted|denied`) olarak saklanır; onay sonrası yalnız host-only `_ga`/`_ga_*` çerezleri oluşur; reklam/remarketing/Google Signals yoktur.
- **Riskler / sınırlar:** (1) Paylaşılan GA4 property Admin ayarları depodan okunamaz; gerçek gtag testi mevcut AI sayfasında yalnız güvenli payload'lar ve yasak event 0 gösterdi. Yine de ürün sahibi GA4 Admin'de Enhanced Measurement (form interactions/site search/outbound clicks) ve Google signals/Ads/remarketing ayarlarını kontrol etmelidir; paylaşılan stream güvenli ölçümü engellerse ayrı web data stream için onay istenmelidir. (2) `GA_EXCLUDED_IPS` proxy başlıklarına (`cf-connecting-ip`, `true-client-ip`, `x-real-ip`, `x-forwarded-for`) göre çalışır; IP loglanmaz/saklanmaz. (3) Yerel testlerde collect istekleri Google'a iletilmedi; deploy sonrası gerçek canlı doğrulama düşük hacimli ve onaylı yapılmalıdır.

### 32.7 Production deploy ve canlı doğrulama (31 Aralık 2026)

- **Commit / push / deploy:** Ürün sahibi onayıyla değişiklikler **`19436fd`** (`feat: add consent-gated Google Analytics 4 integration`) commit'i olarak `origin/main`'e push edildi; Hostinger otomatik deploy tamamlandı (~18:46 UTC). Production canlı; önceki runtime `d7082eb`/`64bab7c`, snapshot `live-20261231T063806Z` (9.030 doc / 40.736 chunk, hybrid, modelReady true) korunuyor. Snapshot/record store/model/Cron Job/WordPress değiştirilmedi; ek maliyet 0 USD; Gate 9 açık; Phase 10/11 başlatılmadı.
- **Canlı read-only deploy doğrulaması (düşük hacimli, yük testi yok):** `/health` **200** `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady true; `/` **200** ve landing CSP'sinde tam GA origin'leri var, `unsafe-inline`/`unsafe-eval`/`*` yok; `/ui/analytics.js` **200** ve `ddw-analytics-consent` + `cookie_domain:'none'` içeriyor (`storage:'none'` yok); `GET /api/analytics-consent` **200** `{load:true, measurementId:"G-K8M49QXNXQ"}`, `Cache-Control: no-store`, `Set-Cookie` yok; aynı uç nokta `Sec-GPC: 1` ile `{load:false}` döndürdü.
- **Rollback / korunan durum:** Kod rollback hedefi önceki canlı commit `d7082eb` (`64bab7c` Mini Warrior AI 3.1); snapshot/veri değişmediği için veri rollback gerekmez. Mevcut backup'lar korunuyor.
- **Ayrı onay bekleyen doğrulama:** Tam canlı browser/gerçek GA hit smoke'u (düşük hacimli, read-only; sentetik bir `page_view` üretebilir) ve GA4 Admin Enhanced Measurement/Google signals/Ads/remarketing ayar kontrolü ayrı onay gerektirir. Bu görev için commit/push/production deploy tamamlandı; başka işlem yapılmadı.

## 33. Karşılama Başlığı Metni Güncellemesi (31 Aralık 2026 — production deploy tamamlandı; canlıda doğrulandı)

- **Değişiklik:** Ana sayfa karşılama başlığı (`welcomeTitle`, `<h2 class="ddw-welcome__title">`) 10 dilde "today / bugün / 今天 / आज / hoy / aujourd'hui / heute / hoje / сегодня / اليوم" ifadesi kaldırılarak sadeleştirildi:
  - `en`: `How can I help you?`
  - `tr`: `Size nasıl yardımcı olabilirim?`
  - `zh`: `我能为您提供什么帮助？`
  - `hi`: `मैं आपकी कैसे मदद कर सकता हूँ?`
  - `es`: `¿Cómo puedo ayudarte?`
  - `fr`: `Comment puis-je vous aider ?`
  - `de`: `Wie kann ich Ihnen helfen?`
  - `pt`: `Como posso ajudar você?`
  - `ru`: `Чем я могу помочь вам?`
  - `ar`: `كيف يمكنني مساعدتك؟`
- **Dosyalar:** `web/ui/locales/{en,tr,zh,hi,es,fr,de,pt,ru,ar}.json` (yalnız `welcomeTitle`), `tests/ui/locales.test.js` (EN sabit beklenti güncellendi), `docs/phases/artifacts/phase8-ui-browser-audit.json` / `phase9-mini-warrior.json` (doğrulama artifact'ları), bu rapor §33 ve `PROJECT-STATUS.md`. Başka metin, SEO başlığı/açıklaması, H1, hero/avatar, analytics, arama motoru, snapshot veya altyapı değişmedi.
- **Doğrulama:** `npm test` **309/309 PASS**; `npm run lint` 0; `npm run build` OK; `npm run verify:ui` **126/126 PASS** (LCP 88 ms, CLS 0, INP 24 ms); `npm run verify:mini-warrior` **88/88 PASS** (CLS 0, LCP 112 ms; 10 dil/RTL, responsive, animasyon/piksel korunuyor).
- **Commit / push / production deploy (31 Aralık 2026):** Ürün sahibi onayıyla **`9f6057f`** (`feat: simplify welcome heading across locales`) commit'i `origin/main`'e push edildi; Hostinger otomatik deploy tamamlandı (~19:18 UTC). Canlı doğrulama: `/health` **200** `live-20261231T063806Z` / 9030 / 40736 / hybrid / modelReady true; `/` SSR HTML `<h2 class="ddw-welcome__title">How can I help you?</h2>` içeriyor; `/tr` yeni başlığı içeriyor; 10 dilin tamamı `/ui/locales/*.json` içinde yeni `welcomeTitle` ile **200**; `/ui/analytics.js` **200**. Snapshot/veri/Cron/WordPress değişmedi; ek maliyet 0 USD; Gate 9 açık; Phase 10/11 yok. Rollback hedefi: önceki canlı commit `fba06c8`.

## 34. Gate 9 Final Production Acceptance Verification (2 Ocak 2027 — FAIL; Gate 9 kapatılmadı)

### 34.1 Kapsam ve production durumu

Bu bölüm yalnızca production read-only doğrulamasını belgeler: Hostinger SSH üzerinden dosya/log/job raporu incelemesi ve canlı `https://ai.dmdwarrior.com` HTTP/API testleri yapıldı; **manuel sync, force-rebuild, cron değişikliği, seed, deploy, commit veya push yapılmadı.** Mevcut kanıt dosyaları değiştirilmedi; yalnız yeni canlı arama kanıtı `docs/phases/artifacts/phase9-gate9-live-search.json` oluşturuldu. Google Analytics çalışmasına dokunulmadı; diğer DMDWarrior uygulamaları değiştirilmedi; canlı yük testi yapılmadı; ek maliyet 0 USD; Phase 10/11 başlatılmadı.

- Canlı uygulama commit'i: **`25695ca`** (current symlink `01a2cd8a-4114-77fb-8321-6e9044355cd5`, deploy mtime `2026-12-31T19:19:00Z`; 1–2 Ocak'ta yeni deploy yapılmadı).
- Canlı snapshot: **`live-20270101T081714Z`** (`ACTIVE.json` updated_at `2027-01-01T08:17:30.582Z`); `/health` 200: `documents: 9040`, `chunks: 40785`, `mode: hybrid`, `modelReady: true`.
- Ürün sahibinin bildirdiği Multiple Ascending Dose içeriği 10 dilde record store'a alınmış ve canlı aramada bulunmuştur; ancak aşağıdaki zorunlu kriterler nedeniyle **Gate 9 kapatma önerilmemektedir.**

### 34.2 Zamanlanmış Cron Job kanıtı

- **İçeriği keşfeden job:** `job_id: sync-2027-01-01T08-17-02-022Z-j0sl`; `trigger: "manual"` (aşağıdaki bug nedeniyle); `mode: "incremental"`, `dry_run: false`; başlangıç **2027-01-01T08:17:02.022Z**, bitiş **2027-01-01T08:17:31.078Z** (UTC), süre **29.056 ms**, `status: "success"`, `error_class: null`, lock alındı, deadline aşılmadı.
- **Hata durumu (keşif job'u):** `failures: []`, `warnings: []`, `counters.failed: 0`, `failed_transient: 0`, `failed_blocked: 0`. Plan: `totalInventory 9040`, `totalRecords 9030`, `add: 10` (`add:new`), `skip: 9030` (`skip:lastmod_unchanged`), `verify_removed: 0`; pending before/after 0.
- **Zamanlama kanıtı:** `DATA_DIR/jobs/sync-*.json` dosyalarında 2026-12-30T20:17:02Z'den 2027-01-02T04:17:01Z'ye kadar **15 ardışık çalışma tam olarak her 4 saatte `:17`'de** (00:17, 04:17, 08:17, 12:17, 16:17, 20:17 UTC) çalıştı. `/home/u574320886/dmdwarrior-ai-runtime/phase9-cron.sh` içeriği `sync-live.mjs --max-pages 300 --max-duration-ms 300000 --concurrency 2 --rate-ms 350 --cron-interval-hours 4 --trigger cron` komutunu `cron.log`'a yönlendirir. `cron.log` aynı işlerin JSON çıktılarını içerir. `/home/u574320886/.logs/cronjob_G7WVoyADhB` dosyası `2027-01-02T04:17:01.481Z` zaman damgasıyla cron çalışmasıyla eşleşir (çıktı wrapper tarafından `cron.log`'a yönlendirildiği için 0 bayttır).
- **FAIL — `trigger: cron` doğrulanamadı:** Tüm `sync-*.json` raporları (keşif job'u dahil) `"trigger": "manual"` içeriyor. Kök neden kod hatası: `scripts/index/sync-live.mjs` `--trigger` değerini `runLiveSync({ trigger: arg('trigger', 'cron') })` olarak üst seviye geçiriyor; `src/indexer/sync.js` `runLiveSync` parametrelerinde `trigger` alanını desteklemiyor ve `report.trigger = deps.trigger || 'manual'` kullanıyor. Dolayısıyla wrapper `--trigger cron` geçirse bile rapor `manual` yazıyor. Bu, Gate 9'un zorunlu `trigger: cron` kanıtını **FAIL** yapar; ayrıca kodu düzeltip yeni bir zamanlanmış çalışmada doğrulamak gerekir.
- **NOT VERIFIED — Hostinger hPanel job ID / `17 */4 * * *` tanımı:** SSH üzerinden hPanel Cron Jobs ekranı/API'si okunamadı; `cronjob_G7WVoyADhB` dosyası yalnız son çalışmanın log dosyasıdır, hPanel job ID'si ve cron ifadesi doğrudan hPanel'den teyit edilmelidir. 15 ardışık `:17` çalışması ve wrapper içeriği zamanlamayı güçlü biçimde destekliyor; ancak zorunlu rapordaki `trigger` alanı yanlış olduğu için bu kriter PASS sayılmadı.
- **Sonraki çalışmalar:** Son başarılı: `sync-2027-01-02T00-17-03-477Z-xyoh` (00:17:03–00:17:12 UTC, success, 9040 skip, değişiklik yok). Son başarısız: `sync-2027-01-02T04-17-01-988Z-7ak7` (04:17:01–04:17:03 UTC, `status: failed`, `error_class: "sitemap_fetch_failed"`, 1.703 ms; lock alındı; active snapshot değişmedi, içerik silinmedi; kök neden raporunda yalnız error_class olarak var). Bu başarısızlık ayrıca operasyonel inceleme gerektirir.

### 34.3 Yeni içeriğin otomatik indekslenmesi

**Record store — 10 dil:** `content/records/dictionary/<locale>/multiple-ascending-dose__*.json` altında **10 kayıt** var (her dil için 1). Tümü: `source_type: dictionary`, `status: published`, `http_status: 200`, `canonical_matches_url: true`, `hreflang_count: 11`, `app_contract.ok: true`, `source_lastmod: "2027-01-01"`; `first_seen_at`, `last_fetched_at` ve `last_verified_at` değerleri keşif job'u penceresinde (**2027-01-01T08:17:10.055Z–08:17:12.627Z**). Tüm 10 canlı dictionary URL'si ayrıca HTTP **200** ve kendi kendine canonical döndürdü.

| Dil | Term (`term.name`) | Canonical URL | İlk görülme (UTC) | Chunk |
|---|---|---|---|---:|
| ar | الجرعات المتعددة التصاعدية | `https://dmdwarrior.com/duchenne-dictionary/ar/multiple-ascending-dose` | 08:17:10.055 | 5 |
| de | Mehrfachdosierung mit Dosissteigerung | `https://dmdwarrior.com/duchenne-dictionary/de/multiple-ascending-dose` | 08:17:10.055 | 5 |
| en | Multiple Ascending Dose | `https://dmdwarrior.com/duchenne-dictionary/multiple-ascending-dose` | 08:17:10.131 | 5 |
| es | Dosis múltiples ascendentes | `https://dmdwarrior.com/duchenne-dictionary/es/multiple-ascending-dose` | 08:17:10.500 | 5 |
| fr | Doses multiples croissantes | `https://dmdwarrior.com/duchenne-dictionary/fr/multiple-ascending-dose` | 08:17:10.840 | 5 |
| hi | एकाधिक आरोही खुराक | `https://dmdwarrior.com/duchenne-dictionary/hi/multiple-ascending-dose` | 08:17:11.185 | 5 |
| pt | Doses múltiplas ascendentes | `https://dmdwarrior.com/duchenne-dictionary/pt/multiple-ascending-dose` | 08:17:11.555 | 5 |
| ru | Многократное введение возрастающих доз | `https://dmdwarrior.com/duchenne-dictionary/ru/multiple-ascending-dose` | 08:17:11.909 | 5 |
| tr | Çoklu Artan Doz | `https://dmdwarrior.com/duchenne-dictionary/tr/multiple-ascending-dose` | 08:17:12.249 | 5 |
| zh | 多次递增剂量 | `https://dmdwarrior.com/duchenne-dictionary/zh/multiple-ascending-dose` | 08:17:12.627 | 4 |

**Sitemap keşfi:** Keşif job'u `totalInventory 9040` / `totalRecords 9030` ile 10 yeni URL'yi `add:new` olarak planladı; snapshot manifestindeki `source_inventory.generated_at` `2027-01-01T08:17:09.332Z`; sitemap cache body'lerinde `multiple-ascending-dose` URL'si 10 dil için mevcut. Record `source_lastmod` `2027-01-01`, HTTP 200 ve `first_seen_at` zamanları keşif job'uyla eşleşiyor.

**Snapshot karşılaştırması (`live-20261231T063806Z` → `live-20270101T081714Z`):**

| Metrik | Önceki | Yeni | Fark |
|---|---:|---:|---:|
| Documents | 9030 | 9040 | **+10** |
| Chunks | 40736 | 40785 | **+49** (9 dil × 5 + zh × 4) |
| Dictionary docs | 3940 | 3950 | +10 |
| Locale başına docs | 903 | 904 | +1 her dil |
| Embedded chunks | 0 | 49 | **+49 otomatik embedding** |
| Reused chunks | 40736 | 40736 | 0 yeni dışı |
| Vector satırı (384-dim) | 40736 | 40785 | +49 (`vectors.f32` +75.264 bayt = 49×384×4) |
| Removed docs | — | 0 | 0 |
| Duplicate document_id / URL | — | 0 / 0 | Yok |

- Yeni eklenen 10 document'ın tamamı `dictionary:<locale>:multiple-ascending-dose`; başka document eklenmedi/kaldırılmadı. Manifest yeni snapshot için `embedded_chunks: 49`, `reused_chunks: 40736`, `embedding_ms: 4257`, `model_load_ms: 931`, `total_build_ms: 15039`, `has_excerpts: true` (`excerpts.json`/`.bin` mevcut, 40785 chunk).
- Önceki snapshot `live-20261231T063806Z` (159 MB) ve daha eski `live-20261230T183009Z`, `phase4-full-v1`, `phase3-full-v1` silinmeden korunuyor.

### 34.4 Otomatik snapshot aktivasyonu ve hot reload

- **Build + validation:** Keşif job'u `snapshot.needed:true`, `built:true`, `version: live-20270101T081714Z`, `previous: live-20261231T063806Z`, `validation.ok:true`, **26/26 check geçti** (`added: 10`, `removed: 0`, `drop_limit: 181`, `has_excerpts: true`), `activated: true`. Snapshot manifest `created_at: 2027-01-01T08:17:28.806Z`; `ACTIVE.json` `updated_at: 2027-01-01T08:17:30.582Z`.
- **ACTIVE / LAST_GOOD / health karşılaştırması:** Üçü de `index_version: live-20270101T081714Z` gösteriyor. `LAST_GOOD.json` `verified_at: 2027-01-02T04:46:29.164Z` (son runtime cold-start doğrulaması; aynı aktif snapshot); canlı `/health` 200 `documents 9040 / chunks 40785 / mode hybrid / modelReady true`.
- **Manuel müdahale olmadan runtime devralma:** Uygulama deploy symlink'i `2026-12-31T19:19:00Z` (commit `25695ca`) tarihinde kaldı; 1 Ocak'ta yeni deploy/seed/force-rebuild yok. Runtime log'unda aynı çalışan süreç (08:15:48'de başlamış) **`2027-01-01T08:17:50.418Z`** tarihinde `"[index] reloaded snapshot=live-20270101T081714Z docs=9040 chunks=40785"` kaydını üretti; süreç 08:22:35'te ancak Hostinger idle kapanması sonrasında yeniden başladı. Bu, snapshot'ın restart/deploy olmadan hot reload ile devralındığını kanıtlar. (Hostinger idle davranışı nedeniyle `lsnode: no request in 300 seconds, exit` logları periyodik olarak görülüyor; bu bilinen hosting davranışıdır.)
- **Önceki sağlam snapshot:** `live-20261231T063806Z` dahil tüm önceki snapshot'lar diskte ve retention raporunda `kept` listesinde; rollback için korunuyor.

### 34.5 10 dilde canlı AI arama sonuçları

Canlı production `POST https://ai.dmdwarrior.com/api/search` üzerinde 10 dil × 3 sorgu türü + 10 SAD kontrolü (toplam 40 istek, aralıklı, düşük hacimli) çalıştırıldı. Kanıt: `docs/phases/artifacts/phase9-gate9-live-search.json`.

- **S1:** Lokalize terim adı (ör. en `Multiple Ascending Dose`, tr `Çoklu Artan Doz`, ar `الجرعات المتعددة التصاعدية`).
- **S2:** “What is Multiple Ascending Dose?” / lokalize doğal dil karşılığı.
- **S3:** “What does MAD mean in clinical trials?” / lokalize doğal dil karşılığı.
- **SAD kontrolü:** Lokalize Single Ascending Dose terimi (ör. en `Single Ascending Dose`, tr `Tek Artan Doz`).

| Dil | S1 lokalize terim | S2 “What is ...?” | S3 “What does MAD mean...?” | SAD kontrolü |
|---|---|---|---|---|
| en | **PASS** — doğru Dictionary; excerpt var | **PASS** — doğru Dictionary; **excerpt YOK** | **FAIL** — `dictionary:en:clinical-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| tr | **PASS** — doğru Dictionary; excerpt var | **PASS** — doğru Dictionary; **excerpt YOK** | **FAIL** — `dictionary:tr:confirmatory-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| zh | **PASS** — doğru Dictionary; excerpt var | **PASS** — doğru Dictionary; **excerpt YOK** | **FAIL** — `dictionary:zh:clinical-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| hi | **PASS** — doğru Dictionary; **excerpt YOK** | **PASS** — doğru Dictionary; **excerpt YOK** | **FAIL** — `clinical_trial:hi:jwk007-microdystrophin-gene-therapy-duchenne` döndü; excerpt YOK | PASS — `single-ascending-dose`, MAD yok |
| es | **PASS** — doğru Dictionary; excerpt var | **PASS** — doğru Dictionary; excerpt var | **FAIL** — `dictionary:es:clinical-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| fr | **PASS** — doğru Dictionary; **excerpt YOK** | **PASS** — doğru Dictionary; **excerpt YOK** | **FAIL** — `dictionary:fr:clinical-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| de | **PASS** — doğru Dictionary; **excerpt YOK** | **PASS** — doğru Dictionary; **excerpt YOK** | **FAIL** — `dictionary:de:clinical-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| pt | **PASS** — doğru Dictionary; excerpt var | **PASS** — doğru Dictionary; excerpt var | **FAIL** — `dictionary:pt:clinical-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| ru | **PASS** — doğru Dictionary; excerpt var | **PASS** — doğru Dictionary; excerpt YOK | **FAIL** — `dictionary:ru:clinical-trial` döndü; excerpt var | PASS — `single-ascending-dose`, MAD yok |
| ar | **PASS** — doğru Dictionary; excerpt var | **PASS** — doğru Dictionary; excerpt var | **PASS** — `dictionary:ar:multiple-ascending-dose`; excerpt var | PASS — `single-ascending-dose`, MAD yok |

**Toplamlar:** S1 top-1 doğru **10/10**; S2 top-1 doğru **10/10**; S3 top-1 doğru **1/10** (yalnız ar); tüm sorgularda doğru Dictionary üst sonuç **21/30**; excerpt mevcut **19/30** (doğru üst sonuçlu 21 sorgunun **11'inde** excerpt var, **10'unda yok**); SAD izolasyonu **10/10** (SAD sorguları `single-ascending-dose` döndürdü, MAD içermedi; MAD sorguları SAD kaydı döndürmedi). Sonuç sayısı 1; S1/S2'de ilgisiz padding yok, S3'te 9 dilde yanlış/ilgisiz kaynak döndü. Doğru Dictionary sonuçlarının tamamı doğru lokalize URL'yi kullandı; excerpt'ler mevcut olduğunda kaynak cümle olarak döndü.

**Sonuç:** Zorunlu 10 dil canlı arama kabulü **FAIL**'dir: MAD kısaltma sorgusu 9 dilde başarısız; ayrıca doğru Dictionary kaydı dönen sorgularda excerpt eksikliği vardır (özellikle hi/fr/de S1 ve en/tr/zh/hi/fr/de/ru S2). SAD/MAD kayıtları birbirine karışmamıştır.

### 34.6 Otomatik indeksleme sisteminin genel sağlığı

- **Son başarılı / başarısız Cron Job:** Son başarılı `sync-2027-01-02T00-17-03-477Z-xyoh` (success, 8.823 ms, 9040 skip, snapshot değişmedi); son başarısız `sync-2027-01-02T04-17-01-988Z-7ak7` (**failed, `sitemap_fetch_failed`, 1.703 ms**, active snapshot ve içerik korundu). Bu son başarısızlık **FAIL / operasyonel inceleme gerekli**; keşif job'u kendisi temizdir (0 failure/warning).
- **Pending / checkpoint / reconciliation:** `pending.json` `pending: 0` (`add/update/remove/orphan_active: 0`); `checkpoint.json` `completed: true`, `interrupted: false` (00:17 job); reconciliation `due_total: 0`, `oldest_verified_at: 2026-12-30T09:22:00.513Z`, yaş 62.9 saat (< 168 saat), `fits_window_with_max_pages: true`, haftalık kapasite 12.600 sayfa.
- **Snapshot retention:** 5 snapshot dizini mevcut (`live-20270101T081714Z`, `live-20261231T063806Z`, `live-20261230T183009Z`, `phase4-full-v1`, `phase3-full-v1`); keşif job'u `removed: []`, `kept: [yeni, önceki, Dec30]`; toplam snapshot disk kullanımı ~737 MB. PASS.
- **Log / job retention:** 17 adet `sync-*.json` (toplam jobs klasörü 22 dosya; limit 200 dosya / 30 gün); `cron.log` **37.491 bayt** (< 5 MB), rotasyon tetiklenmedi/`.1` yedeği yok; en eski job 30 Aralık 2026 (30 gün sınırı içinde). PASS.
- **Job süreleri / lock / çakışma:** Çalışmalar 7,5–12,5 sn (normal), keşif 29,1 sn, başarısız 1,7 sn; 4 saatlik aralığa göre çakışma yok; `sync.lock` / `ops.lock` dosyası yok; tüm raporlarda lock `acquired: true`; lock hatası yok. PASS.
- **RAM / CPU / disk (erişilebilen gerçek ölçümler):** Keşif job'u RSS başlangıç 87 MB, **peak 1.211,8 MB**, bitiş 853,7 MB; heap 353,9 MB; CPU user 47.945,3 ms + system 5.193,4 ms (~53 sn), süre 29,1 sn; model yükleme 931 ms, embedding 4.257 ms. Normal no-op job RSS ~305 MB, CPU ~2,5–5 sn. Çalışan `lsnode` süreci (PID 522069, 04:46 başlangıç) **RSS 598.148 KB (~584 MB)**, VSZ 6,64 GB; Node **v24.24.0**. Disk `/dev/sda4` 14T toplam, **9,5T boş**, %32 kullanım (paylaşımlı host); `local-data` **832 MB**, `model-cache` **134 MB**. Hostinger plan-özel RAM/CPU grafikleri SSH'den görünmez; erişilebilen süreç/job ölçümleri limitlerin (6.144 MB RAM, 30 dk cron) altındadır. **Hostinger hPanel plan grafikleri NOT VERIFIED.**
- **Deployment sonrası kalıcı veri güvenliği:** Uygulama deploy'u `2026-12-31T19:19Z` (commit `25695ca`); `DATA_DIR` altında 9.040 record, 5 snapshot, job/checkpoint/pending ve backup dosyaları korunuyor (`backups/pre-rebuild`, `backups/pre-relevance-20261231T062915Z`); 1–2 Ocak snapshot güncellemesi deploy tarafından değil cron job tarafından yapıldı. PASS.
- **Cron Job çakışmaları:** Yok; en uzun job 29,1 sn, aralık 4 saat; lock dosyası kalmamış; son başarısızlık lock veya zaman aşımı değil `sitemap_fetch_failed`. PASS (çakışma yönünden); ayrıca son sitemap fetch hatası araştırılmalı.

### 34.7 Gate 9 kabul kriterleri matrisi

| Zorunlu kriter | Sonuç | Kanıt / not |
|---|---|---|
| Cron Job tarih/saat/job ID | **PASS** | `sync-2027-01-01T08-17-02-022Z-j0sl`, 08:17:02–08:17:31 UTC |
| `trigger: cron` | **FAIL** | Tüm raporlar `trigger: manual`; `runLiveSync` trigger parametresini okumuyor (kod bug'ı) |
| `17 */4 * * *` zamanlaması / manuel müdahale yok | **PASS** (gözlemlenen zamanlama) / hPanel config **NOT VERIFIED** | 15 ardışık `:17` çalışması 30 Ara–2 Oca; wrapper `--trigger cron` içeriyor; hPanel job ID/cron ifadesi SSH'den okunamıyor |
| Job raporu + cron log incelemesi; keşif hataları | **PASS** | 0 failure/warning; cron.log 37.491 B; job raporu tam |
| Sitemap üzerinden keşif | **PASS** | inventory 9040, `add:new 10`; sitemap cache'te URL'ler; `source_inventory.generated_at` 08:17:09 |
| 10 dil record/canonical/ilk tarih | **PASS** | 10/10 published, HTTP 200, canonical_matches_url true, hreflang 11, first_seen 08:17:10–12; canlı URL'ler 200 |
| Snapshot önce/sonra + doc/chunk sayıları | **PASS** | 9030→9040 doc, 40736→40785 chunk; +10/+49; 0 removed; 0 duplicate |
| Yeni embedding otomatik oluşumu | **PASS** | embedded_chunks 49, reused 40736, embedding_ms 4257, vectors +49 satır |
| Otomatik snapshot + validation | **PASS** | built/activated true; validation 26/26; excerpts 40785 |
| ACTIVE / LAST_GOOD / canlı health | **PASS** | Üçü de `live-20270101T081714Z`; health 200 9040/40785 hybrid |
| Manuel deploy/restart/seed/force-rebuild olmadan runtime devralma | **PASS** | Deploy 31 Ara 19:19; `[index] reloaded` 1 Oca 08:17:50 aynı süreçte; force rebuild yok |
| Önceki snapshot retention / rollback | **PASS** | `live-20261231T063806Z` ve öncekiler 159/130 MB korunuyor |
| 10 dil canlı arama: doğru Dictionary ilk sırada, lokal URL, ilgisiz sonuç yok | **FAIL** | S1/S2 top-1 10/10; S3 yalnız 1/10 doğru; 9 dilde yanlış/ilgisiz kaynak |
| Uygun sorgularda güvenli/eksiksiz excerpt | **FAIL** | 19/30 excerpt; doğru top sonuçlu 21 sorgunun 10'unda excerpt yok (S1 hi/fr/de; S2 en/tr/zh/hi/fr/de/ru) |
| SAD / MAD karışmaması | **PASS** | 10/10 SAD sorgusu doğru `single-ascending-dose`; MAD sorgularında SAD kaydı yok |
| Son başarılı/başarısız job, pending, reconciliation, retention, log rotation, lock | **FAIL (son job)** / PASS diğerleri | Son 04:17 job `sitemap_fetch_failed`; pending 0, reconciliation due 0, retention/log rotation/lock temiz |
| RAM/CPU/disk + deployment veri güvenliği + cron çakışması | **PASS** (erişilebilen ölçümler) / hPanel plan grafikleri **NOT VERIFIED** | Job RSS peak 1.211,8 MB; process 584 MB; disk 9,5T boş; deploy verisi korunuyor; çakışma yok |

### 34.8 Gate 9 kararı ve blocker'lar

**Gate 9 kapatılmamalıdır (FAIL).** Otomatik zincirin ana hattı (yeni Dictionary içeriği → sitemap → zamanlanmış çalışma → 10 dil record → 49 embedding → snapshot build/validation → atomik aktivasyon → hot reload → canlı aramada lokalize terim) **çalışıyor**; ancak zorunlu kabul kriterlerinden:

1. **`trigger: cron` raporlama bug'ı (major):** `runLiveSync` trigger parametresini işlemiyor; tüm raporlar `manual`. Kod düzeltilip yeni zamanlanmış çalışmada `trigger: "cron"` doğrulanmalı. Ayrıca hPanel job ID/cron ifadesi (`17 */4 * * *`) hPanel üzerinden teyit edilmeli.
2. **MAD kısaltma sorgusu (major):** 10 dilin 9'unda “What does MAD mean in clinical trials?” doğal dil karşılığı yanlış Dictionary/trial sonucu döndürüyor; MAD → Multiple Ascending Dose eşleşmesi/alias erişimi yok veya clinical trial terimi baskın geliyor. 10/10 doğruluk gerekli.
3. **Excerpt eksikliği (major):** Doğru Dictionary kaydı dönen 21 sorgunun 10'unda `excerpt` alanı boş; S1'de hi/fr/de, S2'de en/tr/zh/hi/fr/de/ru. Güvenli tam cümle excerpt'i bu sorgularda da dönmeli.
4. **Son cron çalışması `sitemap_fetch_failed` (operasyonel blocker):** 04:17 UTC çalışması başarısız; sistem güvenli kaldı (snapshot/içerik korundu) ancak kök neden ve sonraki zamanlanmış çalışmanın başarısı doğrulanmalı.

Bu maddeler major olduğu için Phase 10 backlog'una minör madde olarak kaydedilmedi; Gate 9 kapanışından önce ayrı onaylı düzeltme + production yeniden doğrulama gerekir. Bu görev yalnızca doğrulama/raporlamadır; **commit, push, deploy, cron değişikliği veya manuel sync yapılmadı.** Ürün sahibinin Gate 9 nihai kararı ve düzeltmeler için ayrı onayı bekleniyor.

## 35. Gate 9 Final Corrections — Yerel Uygulama ve Doğrulama (2 Ocak 2027; commit/push/deploy onayı bekliyor)

### 35.1 Kapsam ve değişmezler

Ürün sahibinin onayladığı dört sınırlı düzeltme yerel olarak uygulandı ve test edildi; **production'a yazılmadı, deploy/commit/push yapılmadı.** Manuel sync, force-rebuild, cron değişikliği, seed, DNS, WordPress/GA/Mini Warrior/SEO değişikliği yoktur. Geçmiş production job raporları, snapshot, record store, model cache ve canlı kanıtlar değiştirilmedi. Ek maliyet **0 USD**; yeni ücretli API/servis/LLM/hosting yükseltmesi yok; Phase 10/11 başlatılmadı; canlı yük testi yapılmadı.

### 35.2 Yapılan düzeltmeler

1. **Cron trigger raporlama:** `src/indexer/sync.js` `runLiveSync` artık `trigger` parametresini (`cron|manual`, varsayılan `manual`) doğrular ve rapora yazar; `deps.trigger` okuma bug'ı kaldırıldı. `scripts/index/sync-live.mjs` `--trigger cron|manual` (varsayılan `manual`, geçersiz değer hata) parametresini aktarır ve çıktıya `trigger` ekler. Mevcut production cron wrapper'ı `--trigger cron` taşıdığı için deploy sonrası yeni çalışmalar `trigger:"cron"` üretecektir; geçmiş `manual` raporlar değiştirilmedi.
2. **Kaynak-doğrulanmış çok dilli kısaltma motoru:** Yeni `src/search/abbreviations.js`; yalnız yayımlanmış Dictionary `term.name`, `description` ve chunk metninden çıkarım yapar (hardcoded MAD haritası yoktur): terim adı parantezi, terim adından hemen sonra parantez içindeki alternatif kısaltmalar (yerel/İngilizce çoklu biçimler), açık `Abbreviation/缩写/...` etiketi ve yalnız yayımlanmış içerikte ayrı token olarak geçen terim baş harfleri. 10 dilde çalışır; büyük/küçük harf toleransı, kısaltma→terim ve terim→kısaltma çift yönlü kanıt, klinik bağlamla çok anlamlı kısaltma seçimi, çözülemeyen çok anlamda `no_results` (açıklama isteme) ve kısa token yanlış eşleşme koruması vardır. Klinik bağlamı uzun doğal sorgularda geçen kısaltmalar (ör. FDA/IND) ana terim sanılmaz. Yeni Dictionary içerikleri bir sonraki snapshot'ta otomatik çıkarılır; kaynakta doğrulanmamış açılımlar (ör. mevcut İngilizce içerikte PK/PD karşılığı yoksa) üretilmez.
3. **Güvenli excerpt iyileştirmesi:** `src/search/excerpts.js` Hintçe `।`/`॥` cümle sınırlarını ekler; `detectNonDosingMedicalContextQuery` ile yalnızca doz kelimesinden kaynaklanan terim sorgularında (ör. “Multiple Ascending Dose”) sözlük tanım pasajı seçilebilirken gerçek medikal bağlam (kortikosteroid, anestezi, cerrahi vb.) güvenlik kapısını korur. Sözlük sonuçlarında güvenli tam cümle seçimi, 240 kod noktası sınırı, birebir kaynak metin ve tam cümle kuralları korunur; share/WhatsApp başlık cümleleri reddedilir; güvenli pasaj yoksa description/kaynak kartı fallback'i geçerlidir. SAD/MAD izolasyonu ve yanlış kaynaktan excerpt üretilmemesi korunur.
4. **Sitemap fetch dayanıklılığı:** `src/indexer/sources/sitemaps.js` geçici ağ/timeout/DNS/TLS/HTTP 429-5xx/geçersiz XML hatalarında sınırlı retry + exponential backoff uygular (varsayılan 2 retry/3 deneme, 1 sn taban, 10 sn üst, `Retry-After` desteği); işin `deadlineAt` mutlak süre sınırına saygılıdır. HTTP 404/403 gibi non-retryable hatalarda hızlı başarısız olur; sonsuz retry yoktur. `src/indexer/sync.js` başarısızlıkta `report.sitemap_fetch` (`error_kind`, `http_status`, `attempts`, `retry_limit`) ve not ekler; sitemap hatası hiçbir içeriği silmez, ACTIVE/LAST_GOOD/snapshot'ı korur; deadline aşımı `interrupted` olarak raporlanır. 2 Ocak 04:17 UTC hatası job raporunda yalnız `error_class: sitemap_fetch_failed` ve 1.703 ms süreyle kalmıştır (ayrıntılı hata metni geçmiş raporda yoktur); bu nedenle kök neden kesin sınıflandırılamadı, geçici ağ/HTTP hatasına karşı sınırlı retry/backoff ve raporlama eklendi.

### 35.3 Eklenen/güncellenen dosyalar ve testler

- **Yeni:** `src/search/abbreviations.js`, `tests/unit/abbreviations.test.js`, `tests/integration/phase9-abbreviations.test.js`, `docs/phases/artifacts/phase9-gate9-fix-local-verification.json`.
- **Güncellenen:** `src/search/{engine,excerpts,intents,query-focus}.js`, `src/indexer/sync.js`, `src/indexer/sources/{sitemaps,http}.js`, `scripts/index/sync-live.mjs`, `tests/unit/sitemaps.test.js`, `tests/integration/{phase9-sync,phase9-answer-quality}.test.js`, `PROJECT-STATUS.md`, bu rapor.
- **Yeni test kapsamı:** trigger default/cron/manual + CLI parser; sitemap retry/backoff/http 429-5xx/404 hızlı başarısızlık/invalid XML/deadline + sync hata raporu ve ACTIVE/LAST_GOOD/record korunması; 10 dilde MAD/SAD sentetik arama + case-insensitive + çift yönlü + SAD/MAD izolasyonu + SMAD7 kısa token koruması; çok anlamlı BMD için `no_results` açıklama ve bağlamla çözüm; yeni Dictionary terimi GCP otomatik desteği; doğrulanmamış PK açılımı üretilmeme testi; Hintçe cümle sınırları + sözlük doz-terimi excerpt testi.

### 35.4 Yerel doğrulama sonuçları

- `npm test`: **319/319 PASS** (309 önceki + 10 yeni test); `npm run lint`: **0**; `npm run build`: **OK**.
- Retrieval (`scripts/benchmark/evaluate.mjs`, `--out-prefix` temp; `docs` artifact yazılmadı): main 180 sorgu hybrid **100/100 pozitif**, lexical **100/100**, semantic **100/100**; exact 50/50, wrong exact 0; irrelevant 10/10 (hybrid/semantic; lexical 7/10 mevcut); holdout 40 sorgu **20/20 + 20/20**; regresyon 25 sorgu **25/25** (3 mod).
- Answer quality: dev **120/120 PASS** (excerpt 81/81 güvenli, 0 ihlal; önceki 77/77 excerpt), holdout **60/60 PASS** (53/53 excerpt); concepts dev **320/320**, holdout **108/110** (önceki FR/DE doğal dil kapsam gap'i korunuyor); relevance audit **310/310 PASS**; `verify:phase9` **55/55 PASS**; security audit **PASS** (npm audit 0, secret 0, third-party 0, runtime outbound 0, 0 USD).
- **Production snapshot yerel salt-okunur kopya testi** (`live-20270101T081714Z`, yerel offline E5, hybrid; canlı istek yok): 10 dil × 3 MAD sorusu (S1 lokalize terim, S2 “What is ...?”, S3 MAD anlamı) = **30/30 doğru Dictionary top-1**, **30/30 güvenli/verbatim/tam cümle excerpt** (43-174 kod noktası), **30/30 tek sonuç/ilgisiz yok**, **30/30 SAD kaydı yok**; SAD kontrolü **10/10 doğru `single-ascending-dose`**, **10/10 excerpt**, **10/10 MAD yok**. Kanıt: `docs/phases/artifacts/phase9-gate9-fix-local-verification.json`. Bu, production'da manuel sync/deploy yapılmadan önce mevcut snapshot kopyası üzerinde yapılan yerel doğrulamadır.
- **Ek doğrulama:** mevcut snapshot validation/retention/hot reload/pending/checkpoint/reconciliation testleri `npm test` içinde PASS (`phase9-sync`, `phase9-ops`, `phase9-search`); yeni sitemap retry testleri; yeni abbreviation testleri.

### 35.5 Gate 9 yerel kabul matrisi (production yeniden doğrulama öncesi)

| Kriter | Yerel sonuç | Production durumu |
|---|---|---|
| `trigger: cron` raporlama düzeltmesi | **PASS** (birim/entegrasyon + CLI parser) | Deploy sonrası yeni cron çalışması bekliyor |
| MAD kısaltması 10 dilde doğru ilk sonuç | **PASS** (30/30 yerel prod snapshot kopyası + sentetik 10 dil) | Deploy sonrası canlı 10 dil testi bekliyor |
| SAD/MAD izolasyonu | **PASS** (10/10 + 30/30) | Deploy sonrası canlı doğrulama |
| Kısaltma mekanizması diğer Dictionary terimleri | **PASS** (CK/GCP/BMD/SAE/TEAE vb. çıkarım+rank; BMD bağlam/çok anlam) | Deploy sonrası canlı smoke |
| Güvenli excerpt + fallback | **PASS** (30/30 MAD + 10/10 SAD + answer-quality 120/120 + holdout 60/60; 0 safety ihlali) | Deploy sonrası canlı test |
| Sitemap hata dayanıklılığı | **PASS** (retry/backoff/hata raporu/ACTIVE+LAST_GOOD korunması testleri) | Deploy sonrası en az 2 cron çalışması izlenecek |
| Mevcut arama doğruluğu regresyonu | **PASS** (main 100/100, holdout 20/20, regresyon 25/25, relevance 310/310, concepts 320/320 + 108/110 mevcut) | Deploy sonrası canlı smoke |
| Yeni içerik otomatik keşfi / snapshot / hot reload / pending / retention | **PASS** (mevcut testler + değişmeyen mimari) | Mevcut production MAD kanıtları korunuyor |
| Production deploy + 2 ardışık gerçek cron `trigger:"cron"` | — | **BEKLEYEN / NOT VERIFIED** (ayrı onay) |
| hPanel job ID/`17 */4 * * *` ve kaynak grafikleri | — | **NOT VERIFIED** (ürün sahibi hPanel kontrolü gerekli) |

### 35.6 STOP — onay bekleyen adımlar

Yerel düzeltmeler ve testler tamamlandı; **commit, push ve production deploy için ayrı ürün sahibi onayı bekleniyor.** Onay sonrası: (1) commit/push/deploy, (2) en az iki ardışık gerçek zamanlanmış Cron Job çalışmasının başarılı olması ve raporlarda `trigger:"cron"` görülmesi, (3) mevcut Multiple Ascending Dose otomatik indeksleme kanıtlarının korunması, (4) 10 dilde canlı arama testlerinin tekrarı (30 MAD + 10 SAD; excerpt dahil), (5) hPanel kaynak ve Cron Job (`17 */4 * * *`) doğrulaması için ürün sahibi kontrolü, (6) Gate 9 kabul matrisinin güncellenmesi. Gate 9 şu an **kapatılmadı**; ek maliyet 0 USD; Phase 10/11 başlatılmadı.

## 36. Gate 9 Production Deployment ve Canlı Doğrulama (2 Ocak 2027 — cron kanıtı bekleniyor)

### 36.1 Deploy öncesi kayıt ve onay

- **Onay:** Ürün sahibi 2 Ocak 2027 Final Production Deployment Approval mesajıyla commit, push ve production deploy'u onayladı; kapsam dört sınırlı düzeltme + dokümantasyon/kanıt.
- **Deploy öncesi production:** commit **`25695ca`**; deploy version **`01a2cd8a-4114-77fb-8321-6e9044355cd5`** (31 Aralık 2026 19:19 UTC); aktif snapshot **`live-20270101T081714Z`**; `LAST_GOOD` aynı snapshot; korunan snapshot'lar `live-20261230T183009Z`, `live-20261231T063806Z`, `live-20270101T081714Z`, `phase3-full-v1`, `phase4-full-v1`. Rollback hedefi: kod **`25695ca`**, deploy **`01a2cd8a-4114-77fb-8321-6e9044355cd5`**, snapshot **`live-20270101T081714Z`**.
- **Deploy öncesi son doğrulama:** `npm test` **319/319 PASS**, lint 0, build OK; `verify:deploy-safety` PASS (`unchanged:true`, `seedPackage:ok`); `security:audit` PASS (0 vuln/secret/outbound/third-party, 0 USD); `verify:e2e` **96/96 + 25/25 regresyon**; `verify:ui` **126/126 PASS** (LCP 80 ms, CLS 0, INP 32 ms, CSP/exception 0). Sitemap doğrulaması gerçek `duchenne-dictionary/sitemap.xml` dosyasının `<sitemapindex>` olduğunu tespit edince `[urlset]/[sitemapindex]` kabul edecek şekilde düzeltildi; e2e 96/96 tekrarlandı. `verify:phase9` 55/55, answer-quality dev 120/120 + holdout 60/60, concepts dev 320/320 + holdout 108/110 (mevcut FR/DE gap), relevance audit 310/310.
- **Yerel cold-start/performans:** Production snapshot kopyası (`live-20270101T081714Z`) ile `buildRuntime` cold start **1.590 ms**, ilk sorgu **366 ms**, ikinci sorgu **76 ms**, ikinci dil ilk sorgu **291 ms**, RSS tepe **678 MB**; ilk/ikinci/üçüncü sorgu doğru MAD Dictionary + excerpt döndürdü.

### 36.2 Commit, push ve Hostinger deploy

- **Commit:** `4c99d2a` (`fix: harden cron trigger reporting, abbreviations, excerpts and sitemap retries`), `origin/main`'e push edildi (`25695ca..4c99d2a`).
- **Hostinger deploy:** deploy version **`01a2d4e7-cc4f-76c0-9884-0407a1648d72`**; log `hbuilds/logs/01a2d4e7-cc4f-76c0-9884-0407a1648d72/2027-01-02_05-38-12_deploy.log`; Node v24.24.0; `npm install` 20,2 sn, `npm run build` 0,3 sn, published 28,4 sn, restart 1,2 sn, toplam **58,7 sn**; deploy tamamlandı, current symlink yeni versiyona geçti.
- **Cold start / health:** Deploy sırasında kısa süreli `503 loading_model` görüldü; ardından `/health` **200**: `index_version: live-20270101T081714Z`, `documents: 9040`, `chunks: 40785`, `mode: hybrid`, `modelReady: true`. Console log aynı snapshot ile runtime ready kaydı içeriyor (`05:39:54Z`, sonraki başlangıç `05:41:25Z`).
- **Korunan durum:** `ACTIVE.json` ve `LAST_GOOD.json` aynı snapshot; record store **9040** JSON kayıt; pending **0**; snapshot retention 5; model manifest SHA-256 `c68739a1...`; Cron wrapper SHA-256 `d2414640...` değişmedi; cron.log 37.491 B; manuel sync/force-rebuild/yeni seed yapılmadı. Production `lsnode` süreçleri gözlemde ~568–638 MB RSS (iki süreç; Hostinger'ın çalışma zamanı davranışı; limit 6.144 MB RAM'in altında).

### 36.3 Canlı arama, kısaltma ve UI doğrulaması

- **Kanıt:** `docs/phases/artifacts/phase9-gate9-live-acceptance.json` (deploy sonrası 40 düşük hacimli, 1,25 sn aralıklı canlı istek) ve `docs/phases/artifacts/phase9-gate9-live-ui-ambiguity.json` (canlı Chrome headless, en + tr).
- **MAD 10 dil:** **30/30 doğru `dictionary:<locale>:multiple-ascending-dose` top-1**; **30/30 güvenli/verbatim tam cümle excerpt**, uzunluk **43–174 kod noktası** (JSON minimum 43, maksimum 174); **30/30 tek sonuç / ilgisiz yok**; **30/30 SAD kaydı yok**.
- **SAD 10 dil:** **10/10 doğru `single-ascending-dose` top-1**; **10/10 excerpt**; **10/10 MAD kaydı yok**.
- **Diğer kısaltma smoke (13/13 PASS):** en CK, GCP, SAE, TEAE, FVC, LVEF, AAV, NSAA doğru Dictionary; en `BMD` belirsizliği `no_results`; en `BMD bone density` → `bone-mineral-density`; en `BMD Becker` → `becker-muscular-dystrophy`; es `¿Qué es GCP?` → `good-clinical-practice`; zh `CK 是什么意思？` → `creatine-kinase`.
- **Canlı UI belirsiz kısaltma:** `/` ve `/tr` üzerinde `BMD` sorgusu lokalize `noResults`/yeniden ifade isteme mesajı gösterdi, **0 kaynak kartı**, tek asistan yanıtı; uydurma kaynak/açıklama yok. PASS.
- **Gate 9 durumu:** Deploy, canlı 10 dil arama ve UI kontrolleri tamamlandı; **bekleyen zorunlu kanıt:** deploy sonrası en az iki ardışık gerçek zamanlanmış Cron Job çalışmasının (`08:17` ve `12:17` UTC) başarılı olması ve job raporlarında `trigger: "cron"` görülmesi. Bu kanıt gelmeden Gate 9 kapatılmadı ve nihai ürün sahibi onayı bekleniyor.
- **Deploy kanıtı:** `docs/phases/artifacts/phase9-gate9-deployment.json`. Ek maliyet: **0 USD**; GA4, Mini Warrior AI, SEO, WordPress ve diğer DMDWarrior uygulamaları değiştirilmedi; Phase 10/11 başlatılmadı.
