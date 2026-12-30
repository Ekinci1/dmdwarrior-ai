# PROJECT-STATUS.md — DMDWarrior AI

- **Son güncelleme:** 30 Aralık 2026
- **Belge sürümü:** PROJECT-SPECIFICATION.md v1.0
- **Son faz:** Phase 2 — Content Indexing & Data Infrastructure
- **Güncel durum:** **READY FOR REVIEW** (uygulama, tam çekim, snapshot, coverage ve testler tamamlandı; Gate 2 onayı bekleniyor)
- **Onay durumu:** Gate 1 onaylandı (Phase 1). **Gate 2 onayı bekleniyor** (Phase 2 kapsamı ve veri doğruluğu). Phase 2 commit/push onayı bekleniyor. Phase 3 onaylanmadı.
- **Sonraki faz (Phase 3):** BAŞLAMADI — Gate 2 onayı olmadan geçilmez
- **Maliyet:** 0 USD (ücretli servis/API/GPU/abonelik kullanılmadı)
- **Git / deploy:** Phase 1 commit `8a0f590` → `origin/main` push edildi (repo public). **Phase 2 değişiklikleri commit/push EDİLMEDİ.** Deploy/cron/DNS/WordPress/DB değişikliği yok.

---

## Güncel checkpoint

Phase 2 iş paketleri tamamlandı: 9.230 içerik URL'si envanterlendi, tamamı düşük hacimli/checkpoint'li çekimle kayıt altına alındı (9.230 published, 0 hata, 0 eksik), 41.731 chunk'lık `phase2-full-v1` snapshot'ı derlenip doğrulandı (21/21 PASS), coverage 8/8 PASS, artımlı ikinci çalıştırma 0 aksiyon/0 fetch, testler 94/94 PASS. Gate 2 onayı ve Phase 2 commit/push onayı bekleniyor.

## Tamamlanan işler (Phase 2)

- **Envanter:** 9.230 içerik URL'si: article 4.180, page 80, clinical_trial 520, dictionary 4.060, tool 390; 923 translation group (10/10 dil, tam); 390 hub + 70 arşiv gerekçeli hariç; 0 duplicate/conflict. (`phase2-inventory-summary.json`)
- **Kayıtlar:** `local-data/content/records/` 9.230 JSON kayıt (atomik); 9.230 published, 0 unavailable, 0 missing; 41.731 chunk (ort. 4,52/doc, max 5); 0 boş başlık/açıklama/chunk; 0 canonical uyuşmazlığı; 0 duplicate URL; 952 doc'ta NCT; 4.260 dokümanda ISO tarih (WP); 10 CT sayfasında (1 çalışma: DT-DEC01) NCT yok. (`phase2-coverage.json`)
- **Tam çekim:** job-…-8hjz (full) ve job-…-2hnn (resume) tamamlandı; 0 failure/0 blocked/0 transient. Operasyonel not: server restart bildirimi sonrası ilk süreç arka planda devam etti; resume 09:46–10:08 arasında eşzamanlı çalıştı (son ~4.643 sayfa iki kez çekilmiş olabilir; veri idempotent/atomik olduğu için 9.230 tekil kayıt, 0 hata). `job.lock` sonraki çalışmalar için eklendi. (`phase2-job-full.json`, `phase2-job-resume.json`)
- **Snapshot:** aktif `phase2-full-v1` — 9.230 doc / 41.731 chunk; documents 9.228.548 B + chunks 44.099.506 B + vectors 64.098.816 B = 117.426.870 B (~117,43 MB); E5 q8 embedding 22 dk 31 sn (~30,9 chunk/s); `index:verify` **21/21 PASS**; `phase1-sample-v1` ve `.prev-*` rollback için korunuyor. (`phase2-index-build.json`, `phase2-index-verify.json`)
- **Artımlı/idempotency:** Canlı dry-run ve canlı incremental (job-…-p0l8): 0 aksiyon, 9.230 skip (`lastmod_unchanged`), 0 fetch, 12,75 s, 0 hata. Fixture testleri: add/update/unchanged/404-unavailable/redirect/blocked/transient/kept/resume/limit/URL-slash/rollback.
- **Coverage & rollback araçları:** `npm run index:coverage`, `npm run index:rollback -- --list/--to`, `npm run cron:dry-run`; rollback listesi `phase2-rollback-list.json`.
- **Test/lint/audit:** `npm test` **94/94 PASS** (unit 58, integration 27, security 4, retrieval-fixture 5); `npm run lint` 0 hata; `npm audit` 0 açık.
- **Full-site retrieval sanity (resmi değil, Phase 3 hazırlığı):** hybrid pozitif 69/70 (%98,6); ilgisiz 10/10 boş; olmayan NCT 10/10 boş; tıbbi öneri uyarısı 10/10; invariant ihlali 0; p50 12,2 ms / p95 24,4 ms. Eski kapalı-dünya `exact_only_top5` etiketi tam korpusta birden çok meşru eşleşme nedeniyle FAIL görünür; hard-filter sızıntısı **0**, beklenen trial/tool sonuçları döner. (`phase2-full-eval-sanity.json`)
- **Tam snapshot bellek baseline'ı (lexical engine, model yok):** snapshot load 329 ms; RSS 359 MB → BM25 init 8.689 ms → RSS **630,5 MB**; model ile ~1,0–1,1 GB beklentisi. (`phase2-full-engine-baseline.json`)

## Phase 1 özeti (tamamlandı, Gate 1 onaylı)

Model `Xenova/multilingual-e5-small` q8 (134 MB); 100 doc'luk örnek korpus; 120 + 20 etiketli sorgu; hybrid 70/70 pozitif, exact 20/20 (0 yanlış), ilgisiz 10/10 boş; warm p50 ~4,1 ms / p95 ~6,5 ms; cold peak RSS ~450 MB; lexical fallback çalışıyor. Ayrıntı: `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`; artifact'lar `docs/phases/artifacts/phase1-*.json`.

## Bekleyen işler / açık noktalar

- **Gate 2 onayı (PENDING):** Phase 2 kapsamı ve veri doğruluğu.
- **Phase 2 commit + push onayı (PENDING):** 53+ yeni/değişik dosya commit edilmedi. (Repo public.)
- **Phase 3 (başlamadı):** API (`POST /api/search`, `GET /health`), validation, lexical fallback, resident model; tam korpus için açık-dünya etiket seti + eşik yeniden kalibrasyonu + held-out; **bellek optimizasyonu** (tam snapshot BM25/engine ayak izi Hostinger için kritik); rapor `PHASE-3-SEARCH-REPORT.md`.
- **Hostinger (üretim uygunluğu PENDING):** Node 24 destekleniyor (kullanıcı onayı). RAM/CPU/process/I/O limitleri, cron limitleri, kalıcı disk, mevcut kaynak kullanımı hâlâ bekleniyor. Kullanıcı commit/push sonrası `ai.dmdwarrior.com`'u kendisi bağlayıp yükleyecek. Üretim cron'u kurulmadı.
- **Editoryal (opsiyonel):** WP `page` kayıtlarının (Home/Contact/Privacy vb.) indekste kalması; CT/sözlük tarihleri; DT-DEC01 NCT'si.
- **Phase 5 notu:** Arayüz header referansı `https://dmdwarrior.com/duchenne-exon-deletion-tool/`; metinler biz hazırlayıp onaya sunacağız.

## Bilinen limitasyonlar / riskler

- Tam snapshot runtime belleği (~630 MB lexical-only; modelle ~1,0–1,1 GB beklentisi) Hostinger RAM limitine karşı **yüksek risk** → Phase 3/6 optimizasyonu gerekli.
- Snapshot disk 117,43 MB + model 134 MB; Hostinger disk kalıcılığı doğrulanmadı.
- Phase 1 etiket seti kapalı-dünya (100 doc) — tam korpusta exact etiketler güncellenmeli, eşikler yeniden kalibre edilmeli.
- CT/dictionary/tool için güvenilir ISO güncelleme tarihi yok (4.970 doc).
- Chunk sınırı 5; dokümanların %78'i sınırda (uzun kuyruklar indeks dışı).
- 10 CT sayfasında (1 çalışma) NCT yok.
- 8 dilde ana dil hakemliği yok.
- Eşzamanlı çekim olayı: veri etkilenmedi (0 hata/duplicate); `job.lock` sonraki çalışmalar için aktif.
- HTML çıkarım gürültüsü (footer/CTA) bazı Next.js sayfalarında olabilir; sistematik örnekleme Phase 3/4'te.

## Sonraki güvenli adım

Ürün sahibi Gate 2 onayını ve Phase 2 commit/push onayını verir; ardından Phase 3 planı/onayı ile arama API'si, tam korpus kalibrasyonu ve bellek optimizasyonu başlar. Onay olmadan commit/push/deploy/Phase 3 yok.

## Önemli dosyalar

- `PROJECT-SPECIFICATION.md`, `PROJECT-STATUS.md`, `README.md`, `AGENTS.md`
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`, `docs/phases/PHASE-2-PLAN.md`, **`docs/phases/PHASE-2-INDEXING-REPORT.md`**
- `docs/phases/source-access-and-hosting-checklist.md`
- `docs/phases/artifacts/phase1-*.json`, `phase2-*.json`
- `tests/retrieval/queries.jsonl`, `holdout-queries.jsonl`
- Git dışı: `model-cache/`, `local-data/` (records 9.230, inventory, jobs, snapshots `phase2-full-v1` + `phase1-sample-v1`, coverage, raw cache)
