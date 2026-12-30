# Rollback Runbook — DMDWarrior AI (Phase 6)

> Phase 6 kodu canlıda ve `KILL_SWITCH`/`MODEL_ENABLED` mekanizmaları aktiftir; canlı rollback tatbikatı henüz yapılmadı. Bu belge Phase 7 final runbook'u + Phase 8 yayın/geri dönüş notları + Phase 9 otomatik indeksleme geri dönüşünü kapsar; komutlar yalnızca ürün sahibi onayıyla çalıştırılır. **Canlı (30 Aralık 2026): son commit `f733a0f` (snapshot `phase4-full-v1`); geri dönüş hedefi Phase 7 `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60`. Phase 9 kodu yereldir; deploy edildikten sonra geri dönüş `f733a0f` commit'ine/deploy'una yapılır.**

## 1. Hızlı karar matrisi

| Sorun | İlk aksiyon | Süre etkisi |
|---|---|---|
| Arama servisi hatalı/yanıt vermiyor | `KILL_SWITCH=true` + restart (Phase 6 kodu canlıysa) | Anında API kapalı (`503 service_disabled`, `/health` `status:"disabled"`), ana site/tools etkilenmez |
| Model/GPU bellek kaynaklı sorun | `MODEL_ENABLED=false` + restart | Lexical-only fallback (`mode:"lexical"`, `modelFallback:true`), kalite düşer (bilinen 81/100) |
| Yeni snapshot kalite/hata sorunu | `ACTIVE.json`'u önceki snapshot'a çevir + restart | `phase3-full-v1` (9.150 doc) veya `phase2-full-v1` (9.230 doc) |
| Yeni app sürümü hatalı (Phase 8 UI/SEO dahil) | Önceki commit'e `git revert` (yeni commit) veya Hostinger panelinden önceki deploy'a dön; Phase 8 için geri dönüş hedefi Phase 7 `27d5b79` / deploy `01a2c72a-4837-75ca-98b1-65512e192c60` | Deploy ~20–35 sn + restart |
| Phase 8 landing SEO/redirect sorunu | Phase 7 koduna dön (eski statik shell + `robots.txt Disallow: /` + global noindex geri gelir); Search Console'dan Phase 8 sitemap'ini kaldır; `phase7-live-smoke.mjs` ile doğrula | Deploy + restart; snapshot/model değişmez |
| New snapshot kalite/hata sorunu (Phase 9) | Cron'u durdur; `ops.lock` yoksa `node scripts/index/rollback.mjs --data-dir "$DATA_DIR" --to phase4-full-v1` ile `ACTIVE.json`'u geri al; hot reload restart'sız devralır ve başarılı yükleme sonrası `LAST_GOOD` güncellenir, emin değilsen restart | Eski snapshot çalışmaya devam eder; in-flight istekler etkilenmez |
| Phase 9 aday snapshot yüklemesi başarısız | `ACTIVE.json` değişmez, eski engine kullanılmaya devam eder; başarısız stage silinir, record store pending kalır; sonraki cron yeniden dener | Arama kesintisi yok; job raporunda `snapshot.validation.ok=false` |
| Phase 9 seed/import sorunlu | Import non-destructive; `conflicts_preserved` dosyalara dokunulmaz. Gerekirse seed kaynaklı eklenen kayıtlar için `ACTIVE`/record store yedeğinden dönülür; cron'u durdur | Cron durdurulana kadar yeni snapshot üretmez |
| Phase 9 H1/filtre/UI sorunu | Önceki commit'e `git revert`/deploy; snapshot/model etkilenmez; yeni H1/filtreler geri alınır | Deploy + restart ~20–35 sn |
| WordPress widget sorunlu | WordPress Custom HTML bloğunu kaldır | Tema/plugin dosyası değişmediği için ek işlem yok |
| UI asset cache eski kaldı | Deploy sonrası Hostinger cache purge / query-string cache-busting (Phase 7) | Asset'ler 1 saat (Express) / platform cache'te 7 gün olabilir |

## 2. Kill switch (canlıda aktif, Phase 6)

1. Hostinger Node.js ortam değişkenlerine `KILL_SWITCH=true` ekle (secret değildir).
2. Uygulamayı yeniden başlat (Hostinger panel restart veya yeni deploy).
3. Doğrula:
   - `GET /health` → `200`, `{"status":"disabled",...,"mode":"disabled","modelReady":false}`
   - `POST /api/search` → `503`, `Retry-After: 60`, `{"status":"error","error":"service_disabled"}`
   - `GET /` ve statik UI yüklenmeye devam eder; arama denemeleri UI'da yerelleştirilmiş "hizmet geçici olarak kullanılamıyor" hatası gösterir.
4. Geri açmak için `KILL_SWITCH=false` + restart; `/health` `status:"ok"`, `/api/search` normale döner.

Not: Canlıda kill switch canlı tatbikatı henüz yapılmadı; davranış yerel testlerle doğrulandı (`tests/security/security.test.js`). Model fallback için alternatif `MODEL_ENABLED=false` + restart (<1 sn lexical fallback, ~253 MB RSS).

## 3. Snapshot rollback (veri)

Sunucuda runtime klasörü: `/home/u574320886/dmdwarrior-ai-runtime/local-data/index`

- Mevcut snapshot'lar: `phase4-full-v1` (aktif, 9.030 doc / 40.736 chunk), `phase3-full-v1` (9.150 / 41.336), `phase2-full-v1` (9.230 / 41.731), `phase1-sample-v1` (100 / 468).
- Yerelde doğrulama/planlama:

```bash
npm run index:rollback -- --list
npm run index:rollback -- --to phase3-full-v1   # yalnız yerel ACTIVE.json'u değiştirir; önce onay
node scripts/index/verify-index.mjs
```

- Sunucuda güvenli geri dönüş:
  1. Yeni snapshot'ı silmeden `ACTIVE.json`'u geçici dosyaya yaz (`{"active":"snapshots/phase3-full-v1","index_version":"phase3-full-v1",...}`) ve atomik `mv` ile değiştir.
  2. Uygulamayı yeniden başlat (yeni deploy veya panel restart).
  3. `/health` yanıtında `index_version:"phase3-full-v1"`, `documents:9150`, `chunks:41336` doğrula; `POST /api/search` ile NCT04906460 ve bir Türkçe sorgu dene.
  4. Sorun çözülünce `ACTIVE.json`'u tekrar `phase4-full-v1`'e çevir; snapshot dosyaları checksum doğrulamasından geçmiş olmalı (`phase4-index-verify.json` 23/23).
- Rollback sırasında `phase4-full-v1` klasörünü silmeyin; yeni snapshot'lar `--reuse-from` ile vektörleri yeniden kullanabildiği için korunmaları gerekir.
- **Phase 9 rollback (öneri):**
  1. Önce Hostinger cron job'u durdurun (onaylı müdahale).
  2. `DATA_DIR` ayarlıyken `node scripts/index/rollback.mjs --to phase4-full-v1` (veya `--list` ile seçilecek son sağlam `live-*`/`phase3-full-v1`) çalıştırın. Script `ops.lock` alır, checksum doğrular ve `ACTIVE.json`'u atomik değiştirir; hot reload yeni snapshot'ı restart'sız devralır ve başarılı yükleme sonrası `LAST_GOOD.json` runtime tarafından güncellenir. Runtime kapalıysa `LAST_GOOD` önceki kalır; sonraki başlangıç geçerli ACTIVE'i yükleyip günceller. Manuel alternatif: `ACTIVE.json`'u atomik değiştirip gerekirse restart etmek.
  3. `ACTIVE.json`/hedef snapshot bozuksa `LAST_GOOD.json`'daki son doğrulanmış snapshot otomatik yüklenir ve `ACTIVE.json` onarılır; o da bozuksa manuel olarak `phase4-full-v1` vb. checksum'lı snapshot'a `cp` + atomik `mv` yapın.
  4. `/health` `index_version` ve `documents/chunks` doğrulanır; `POST /api/search` ile NCT04906460 ve Türkçe sorgu denenir; `npm run sync:status -- --data-dir "$DATA_DIR"` ile `last_known_good` ve pending kontrol edilir.
  5. Record store'daki değişiklikler kalıcıdır; cron yeniden açıldığında pending kayıtlar yeni snapshot olarak işlenir. İstenmiyorsa cron kapalı tutulur ve gerekirse record store/checkpoint yedekten geri alınır (seed non-destructive; mevcut canlı kayıtlar korunur).
  6. Hot reload adayı bozuksa eski engine çalışmaya devam eder; hot reload hatası yalnızca generic sınıf loglanır. Rollback/retention/activation aynı `ops.lock` ile serileşir.
- Model dosyaları snapshot'tan bağımsızdır; `model-cache/model-manifest.json` SHA-256'ları `npm run verify:model` ile doğrulanır.

## 4. Model fallback (lexical-only)

1. Hostinger env: `MODEL_ENABLED=false`.
2. Restart sonrası `/health` → `{"status":"ok",...,"mode":"lexical","modelReady":false}`.
3. Kullanıcı yanıtlarında `modelFallback:true` ve `mode:"lexical"` görünür; UI küçük bir bilgi notu gösterir.
4. Kalite beklentisi: hybrid %100 pozitif / %100 exact iken lexical-only ~%81 pozitif, %6/10 ilgisiz boş (Phase 3 ölçümü). Sorun giderilince `MODEL_ENABLED=true` + restart.

## 5. App code rollback

- Commit geçmişi (canlı): Phase 7 `27d5b79`; Phase 6 `1b39006` + `c0c17e8` + docs `75f4d89`; önceki: Phase 5 `4668e16` + `2469197`; Phase 4 `df7ff27` + `c57b503`; Phase 3 `3dc8862`. Phase 7 yayını Hostinger deploy `01a2c72a-4837-75ca-98b1-65512e192c60` ile yapıldı; Phase 8 deploy edilirse geri dönüş hedefi bu Phase 7 commit/deploy'udur.
- Tercih edilen yöntem: yeni bir `git revert <commit>` commit'i oluşturup `origin/main`'e push etmek (geçmişi bozmaz, Hostinger otomatik deploy eder).
- Acil durumda Hostinger panelindeki önceki başarılı deployment/version'a dönülebilir; her deploy `current -> versions/<id>` symlink'i ile izlenir.
- Kod rollback sonrası runtime verisi (`phase4-full-v1`) uyumludur; Phase 4 API'si Phase 5 UI olmadan da çalışır. UI/embed kapatmak için Phase 5 routes kaldırılmış önceki commit'e dönmek yeterlidir.

## 6. WordPress embed rollback

- Custom HTML bloğunu kaldırın; tema/plugin/DB değişikliği yapılmadığı için başka adım gerekmez.
- Canlı WordPress'te widget eklenmeden önce Phase 6 CORS allowlist'inin doğru origin ile sınırlı olduğunu doğrulayın (`ALLOWED_ORIGINS=https://dmdwarrior.com`; wildcard yok).

## 7. Rollback doğrulama kontrol listesi

- [ ] `/health` beklenen `status`, `index_version`, `documents`, `chunks`, `mode` değerlerini döndürüyor.
- [ ] `POST /api/search` en az 3 dilde (tr/en/ar) doğru sonuç/uyarı veriyor; boş sorgu 400, bilinmeyen locale 400.
- [ ] Phase 7 rollback ise: `/` UI 200 noindex, `/robots.txt` `Disallow: /`, `/preview/wordpress` 200; Phase 8 deploy ise: 10 landing URL 200 `index, follow`, `/robots.txt` yeni politika, `/sitemap.xml` 10 canonical URL, `/en` 301 `/`, `/jp` 404.
- [ ] Model fallback modunda `modelFallback:true` görünüyor; kill switch modunda `service_disabled` 503 dönüyor.
- [ ] Ana DMDWarrior sitesi ve üç araç etkilenmedi (sadece AI alt alanı değişti).
- [ ] Loglarda sorgu metni/secret yok; süreç RSS normal aralıkta (~460–630 MB).

## 8. Bilinen sınırlamalar

- Canlıda Phase 8 kodu (son commit `f733a0f`, Header & Brand Consistency Refinement; Hostinger otomatik deploy, 30 Aralık 2026) aktiftir; `phase8-live-smoke.json` **67/67 PASS**, `phase8-live-seo-report.json` allOk=true ve `phase8-live-header-report.json` **10/10 PASS** ile doğrulanmıştır. Phase 7 (`27d5b79`; CORS/CSP/kill switch/backpressure/`web/` statik sunumu + Phase 7 arama düzeltmeleri) rollback hedefidir.
- Phase 8'den geri dönüşte `/robots.txt` tekrar `Disallow: /`, landing sayfaları tekrar `noindex` olur; Search Console'daki sitemap kaydı kaldırılmalıdır. Snapshot/model aynı kaldığı için veri geri dönüşü gerekmez.
- Hostinger restart/cold start sırasında 10 dil SSR landing ve statik asset'ler erişilebilir kalır; `/api/search` kısa süre `503 service_initializing` + `Retry-After: 5` dönebilir (UI yerelleştirilmiş hazırlanıyor durumu gösterir; availability fix deploy edildikten sonra). Gerçek startup failure `503 service_unavailable` + `Retry-After: 30` döner ve `/health` `phase:"failed"` bildirir.
- Hostinger platform cache nedeniyle eski statik asset'ler kısa süre önbellekten gelebilir; Phase 7'de deploy sonrası başlık/asset doğrulaması yapılır (statikler artık Express'ten `max-age=3600/600` ile sunulur).
