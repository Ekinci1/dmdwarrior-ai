# Phase 2 — Content Indexing & Data Infrastructure: Uygulama Planı

- **Tarih:** 30 Aralık 2026
- **Durum:** ONAYLANDI (Gate 1 sonrası ürün sahibi onayı) — uygulama sürüyor
- **Kapsam:** Yalnızca Phase 2. Phase 3'e geçiş Gate 2 onayına bağlıdır.
- **Maliyet hedefi:** 0 USD ek ücret (ücretli API/servis/GPU yok)
- **Kaynak:** PROJECT-SPECIFICATION.md §8 Phase 2 + ürün sahibinin onayladığı kapsam (30 Aralık 2026)

> **Ürün sahibi kararları (30 Aralık 2026):** Gate 1 onaylandı. Phase 1 commit + push onaylandı (repo public yapıldı; `.gitignore` ile secrets/local-data/model-cache dışarıda tutuldu). Hostinger: Node 24 destekleniyor; `ai.dmdwarrior.com` commit/push sonrası kullanıcı tarafından bağlanıp yüklenecek. MySQL Phase 2–3 için zorunlu değil. Phase 2 kapsamı onaylandı. Phase 5 arayüzü için Exon Deletion Tool header'ı referans alınacak (sonra düzenlenebilir).

---

## 1. Hedef

Güvenli, güncel, çok dilli ve tam kapsamlı DMDWarrior içerik indeks altyapısını kurmak:

- Yayımlanmış tüm izinli içerik sayfalarını (9.230 içerik sayfası: 4.180 makale + 80 WP sayfası + 520 klinik araştırma + 4.060 sözlük terimi + 390 araç sayfası) yapılandırılmış kayıtlara dönüştürmek,
- Kaynak adapter'ları, normalizasyon, dil eşlemesi, translation group, canonical doğrulaması ve güvenli HTML temizliği sağlamak,
- Metadata şeması + chunking + versioned + checksum'lu vector snapshot üretmek,
- Full ve incremental index, checkpoint/resume, dry-run, idempotency, rollback ve geçici hata korumasını çalışır ve test edilmiş hale getirmek,
- Dil/tür bazlı coverage, başarısız/atlanan kayıt ve güncelleme raporunu üretmek.

## 2. Kapsam dışı

- Phase 3 arama API'si / HTTP sunucusu / eşik yeniden kalibrasyonu.
- Phase 4 uygulama entegrasyonları (CT/Dictionary/Exon Tool'un kendi uygulama kodlarına dokunma — bu fazda yalnızca yayımlanmış HTML/sitemap içeriği okunur).
- Phase 5 UI/WordPress yerleşimi, Phase 6 güvenlik/yük, Phase 7 deploy.
- Üretim cron kurulumu (yalnızca cron komutunun dry-run'ı; gerçek zamanlama onayı sonra).
- Canlı sistemlerde herhangi bir yazma, DB/DNS/WordPress ayarı değişikliği, commit/push (onay olmadan) veya ücretli servis.

## 3. Mimari

```
Public sitemaps (read-only, allowlist, düşük hacim)
  -> src/indexer/sources/sitemaps.js     sitemap_index + post/page/category + CT + dictionary(10 dil) + tool
  -> src/indexer/sources/inventory.js    URL -> {source_type, locale, source_id, translation_group_id, document_id}
                                         (hub/arşiv/admin/dış URL/query URL'ler gerekçeli hariç)
  -> scripts/index/inventory.mjs         local-data/inventory/{inventory.json,entries.jsonl,inventory-summary.json}
  -> scripts/index/run-job.mjs           plan + fetch + normalize + record store + checkpoint
       fetch: src/indexer/sources/fetch-page.js  retry/backoff + outcome sınıflandırma
              (ok | removed 404/410 | redirected | blocked 401/403/4xx | transient 429/5xx/network)
       normalize: src/indexer/page-processor.js   html.js + chunk.js -> record
       store: src/indexer/records.js              local-data/content/records/{type}/{locale}/{slug}__{hash}.json (atomic)
       job: src/indexer/job.js                    planIndexJob / runIndexJob (full | incremental | dry-run | limit | resume)
  -> scripts/index/build-index.mjs       src/indexer/build.js + E5 q8 -> src/indexer/snapshot-writer.js
                                         snapshots/<version> (documents.json, chunks.json, vectors.f32, manifest.json)
                                         atomic ACTIVE.json swap; previous snapshot saklanır
  -> scripts/index/coverage.mjs          coverage + kalite kontrolleri + artifact
```

### 3.1 Kayıt şeması (record, `local-data/content/records`)

`record_schema, document_id, source_type (article|page|clinical_trial|dictionary|tool), source_id, translation_group_id, locale, url, status (published|unavailable), unavailable_reason, source_lastmod, first_seen_at, last_fetched_at, last_verified_at, http_status, final_url, title, description, published_at, modified_at, nct_ids, tags, content_hash, canonical, canonical_matches_url, hreflang_count, main_text_chars, chunks[]`

Chunk: `chunk_id (document#n), document_id, section_title, position, text, text_hash` (doc başına en fazla 5 chunk; zh 420, diğer diller 700 karakter sınırı — Phase 1 ile aynı).

### 3.2 Snapshot şeması

Phase 1 ile aynı `snapshot_schema: 1`: `documents.json` (meta + `exon_numbers`, `alias_groups`, `chunk_count`), `chunks.json`, `vectors.f32` (L2-normalize Float32, offset = index × 384), `manifest.json` (checksum'lar, model/dtype/dim, doc/chunk sayıları, dil/tür dağılımı, build metrikleri, inventory/model manifest sha256). Aktiflik `local-data/index/ACTIVE.json` ile; eski snapshot dizinleri `*.prev-<ts>` olarak korunur.

## 4. Güvenlik ve veri ilkeleri

- Yalnızca `https://dmdwarrior.com` tam host eşleşmesi; query-string URL'ler, dış host, http, admin/login/feed/REST/arama, arşiv ve hub sayfaları envanterde gerekçeli reddedilir.
- İstek hızı global limiter ile sınırlı (canlı tam çekim: 3 worker, 250 ms başlangıç aralığı → en fazla ~4 istek/s); timeout 25 s; yanıt boyutu 4 MB; 2 retry, exponential backoff.
- **Silme güvenliği:** Sitemap'ten düşen kayıt hemen silinmez; sayfa yeniden çekilir:
  - 404/410 veya farklı sayfaya yönlendirme → `unavailable` (tarihçe korunur, aktif snapshot dışı),
  - 200 → yayında kalır ("sitemap'te yok ama erişilebilir" raporlanır),
  - 401/403 veya 429/5xx/ağ hatası → kayıt korunur, hata raporlanır (toplu silme yok).
- Artımlı güncellemede lastmod aynıysa sayfa çekilmez; lastmod değiştiyse çekilir ve `content_hash` ile gerçek değişim ayrıştırılır (aynı içerik → `unchanged`, kayıt yenilenir ama duplicate üretilmez).
- Kayıt ve checkpoint yazımları atomic (tmp + rename); yarı yazılmış kayıt checkpoint sayılmaz.
- Snapshot staging'de doğrulanır (checksum, boyut, sayılar, URL allowlist); doğrulama geçmeden `ACTIVE.json` değişmez. Hatalı staging silinir, önceki snapshot aranabilir kalır.
- Ham HTML yalnızca `local-data/raw/` altında (git dışı) önbelleklenir; kullanıcı sorgusu, gizli bilgi, kişisel veri yok.

## 5. İş paketleri

1. **WP2.1 Envanter + adapter'lar:** sitemap okuyucu, URL sınıflandırıcı, envanter CLI'ı, translation group bütünlüğü.
2. **WP2.2 Kayıt deposu + sayfa işleme:** RecordStore, HTML→record dönüşümü, atomik yazım.
3. **WP2.3 Fetch + job motoru:** retry/backoff, outcome sınıflandırma, planner (full/incremental/dry-run/limit), checkpoint/resume, concurrency + limiter.
4. **WP2.4 Tam çekim:** 9.230 sayfanın düşük hacimli çekimi (checkpoint'li, kesilebilir); hata/atlama raporu.
5. **WP2.5 Snapshot:** kayıtlardan E5 q8 embedding + versioned snapshot + doğrulama + ACTIVE swap (önceki sample snapshot korunur).
6. **WP2.6 Artımlı iş + testler:** fixture tabanlı ekleme/güncelleme/değişmeyen/kaldırma/transient/blocked/redirect/resume/limit/rollback testleri.
7. **WP2.7 Coverage + rapor:** `npm run index:coverage`, `docs/phases/artifacts/phase2-*.json`, `docs/phases/PHASE-2-INDEXING-REPORT.md`, `PROJECT-STATUS.md`, Gate 2.

## 6. Kabul kriterleri (spec §Phase 2) ve doğrulama yöntemi

| Kriter | Doğrulama |
|---|---|
| Test kapsamındaki izinli yayımlanmış kayıtların tamamı içeri alınıyor veya her atlanan kayıt gerekçeli raporlanıyor | Envanter 9.230 = kayıt (published + unavailable) sayısı; `missing = 0`; unavailable/başarısız kayıtlar gerekçeli listelenir |
| Draft, admin, private, comment, harici URL ve geçersiz dil kayıtları indekslenmez | Sınıflandırma birim testleri + envanter excluded raporu + coverage kontrolleri |
| Aynı indeksleme ikinci kez çalıştığında duplicate yok; ekleme/güncelleme/doğrulanmış kaldırma testleri başarılı | `tests/integration/job.test.js` + canlı artımlı ikinci çalıştırma (0 fetch, 0 duplicate) |
| Kesilen index işi checkpoint'ten devam eder; hatalı snapshot aktif olmaz; önceki snapshot aranabilir | Resume testi; snapshot-writer doğrulama/rollback testleri; `index:verify` |
| Gerçek ve doğrulanmış URL eşlemeleri korunur; keşfedilmemiş URL uydurulmaz | Tüm kayıt/URL'ler sitemap envanterinden; allowlist + canonical + public-result doğrulaması |
| Cron dry-run, işlem grupları sınırlı; üretim scheduling yalnız son onaydan sonra | `--dry-run` + `--limit` testleri; cron komutu dokümante edilir, kurulmaz |

## 7. Teslimatlar

- `docs/phases/PHASE-2-INDEXING-REPORT.md`
- Kaynak adapter'ları, job/snapshot/coverage script'leri, testler
- `docs/phases/artifacts/phase2-coverage.json`, `phase2-index-build.json`, `phase2-job-*.json`, güncel `phase1-*` artifact'ları (dokunulmaz; yeni snapshot artifact'ları)
- Dil/tür bazlı coverage, başarısız kayıt ve güncelleme raporu

## 8. Riskler / kontroller

- **Canlı site yükü:** düşük istek hızı (≤~4/s), tek geçiş, retry sınırlı; engellenirse (403/429 artışı) job durdurulur, kayıtlar silinmez, kullanıcıdan güvenli export istenir.
- **Süre:** ~9.230 sayfa çekimi + ~46k chunk embedding (ön tahmin 40–60 dk + 15–25 dk); checkpoint sayesinde kesilse bile kaldığı yerden devam eder.
- **Bellek:** tam snapshot build'i tek süreçte ~1–1,5 GB tutabilir (yerel 15,75 GB RAM); üretim RAM limiti Hostinger'da doğrulanmadan üretimde build yapılmaz (snapshot yerelde üretilip taşınabilir).
- **İçerik kalitesi:** next.js tabanlı sözlük/CT/tool sayfalarında `<main>` çıkarımı footer CTA metinleri içerebilir; Phase 3 kalite ölçümünde izlenecek. Klinik araştırma/sözlük güncelleme tarihi hâlâ güvenilir ISO alanı yoksa boş kalır.
- **Hostinger kapasitesi:** Node 24 desteklendiği bildirildi; RAM/CPU/cron/disk limitleri hâlâ bekleniyor (üretim uygunluğu PENDING).
