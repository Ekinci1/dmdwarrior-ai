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
