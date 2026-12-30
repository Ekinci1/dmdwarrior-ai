# Phase 3 — Multilingual AI & Hybrid Search Engine: Uygulama Planı (özet)

- **Tarih:** 30 Aralık 2026
- **Durum:** ONAYLANDI (Gate 2 sonrası ürün sahibi onayı: "Devam") — uygulama tamamlandı; Gate 3 onayı bekleniyor.
- **Kapsam:** Spec Phase 3 + ürün sahibi kararı: WP `page` kayıtları (Home/Contact/Privacy vb.) indeksten çıkarılacak; API hızlı, kararlı ve ilgili sonuçlar verecek; CT/sözlük tarihleri ve DT-DEC01 NCT'si Phase 4'te ele alınacak.
- **Maliyet hedefi:** 0 USD (tek yeni bağımlılık: `express@5.3.0`, MIT).

## İş paketleri

1. **WP sayfalarının çıkarılması** — `inventory.js` sınıflandırması `wp_page_excluded_by_owner`; `records/page` temizliği; incremental job 0 aksiyon; envanter 9.230 → **9.150**.
2. **Vector reuse + snapshot `phase3-full-v1`** — `build-index.mjs --reuse-from`: içerik hash'i aynı chunk'lar için önceki snapshot vektörlerini yeniden kullan; 41.336/41.336 reuse, 0 embedding (~7,9 sn).
3. **Bellek optimizasyonu** — önceden hesaplanmış kompakt BM25 (`lexical.json` + `lexical.bin`, locale başına typed-array postings), `loadRuntimeSnapshot` (chunks.json doğrulanır, parse edilmez), engine'in chunk metni tutmaması, `CompactLexicalIndex` + legacy fallback.
4. **Hibrit sıralama** — ölçümle `weighted` füzyon (semantik cosine + 0,003 × normalize lexical, NCT/ilaç filtresinde clinical_trial +0,03); Çince bigramlar kelime içi; coverage-temelli lexical-only gate; `semanticMinByLocale` tam korpus için yeniden kalibre.
5. **Etiket genişletme + değerlendirme** — ana set 120 → 180, held-out 20 → 40; açık-dünya exact skorlama (snapshot metadata'sından allowed set); model/lexical/hybrid karşılaştırması + dil bazlı ölçüm.
6. **Arama API'si** — `src/server/app.js`, `src/server/index.js`; `POST /api/search`, `GET /health`, validation, hata kodları, rate limit, no-store, sanitize sonuçlar, offline model + lexical fallback, `npm run start`.
7. **Testler + rapor** — birim/entegrasyon/API/eval testleri; `docs/phases/PHASE-3-SEARCH-REPORT.md`, `docs/phases/artifacts/phase3-*.json`, `PROJECT-STATUS.md`.

## Kabul kriterleri (spec §Phase 3)

| Kriter | Doğrulama |
|---|---|
| 10 dilde Phase 1 retrieval eşiği korunur/iyileşir | Hybrid ana set her dilde %100 pozitif; held-out 20/20 |
| Kesin NCT/ekzon/ilaç kodunda farklı tanımlayıcılar karışmaz | Hybrid exact 50/50, yanlış exact 0; semantic/lexical 48/50, yanlış exact 0 |
| Alakasız/uygunsuz sorgularda yanlış yönlendirme yok | Hybrid/semantic ilgisiz 10/10 + holdout 20/20 boş; lexical fallback sınırlı (dokümante) |
| Model hatasında lexical-only fallback + mod bildirimi | Test + API smoke; `mode:"lexical"`, `modelFallback:true`, `/health modelReady:false` |
| API ≤5 gerçek tekil sayfa; unsupported locale/uzun/boş sorgu kontrollü hata | API testleri (400/405/413/429/503) + sanitize + invariant ihlali 0 |
| Teslimatlar | API, motor, testler, dil bazlı ölçüm, rapor, artifact'lar |

## Riskler

- Hostinger RAM/CPU/cron/disk limitleri hâlâ hPanel'den doğrulanmadı (üretim uygunluğu PENDING; ölçülen ~510 MB kararlı / ~584 MB peak).
- Lexical-only fallback kalitesi düşük (81/100 pozitif; 4/10 alakasızda sözcük çakışması) — model erişilebilirken birincil yol hybrid.
- CT/sözlük tarihleri ve DT-DEC01 NCT'si Phase 4'e bırakıldı.
- 8 dilde ana dil hakemliği yok; alias listesi 4 grupla sınırlı.
