# Phase 1 — Technical Feasibility & Performance Tests: Uygulama Planı

- **Tarih:** 30 Aralık 2026
- **Durum:** PLAN ONAYLANDI (30 Aralık 2026) — uygulama tamamlandı; sonuçlar için bkz. `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`. Gate 1 onayı bekleniyor.
- **Kapsam:** Yalnızca Phase 1. Sonraki fazlara geçiş yoktur.
- **Maliyet hedefi:** 0 USD ek ücret (ücretli API/servis/GPU/abonelik yok)

> Bu plan, PROJECT-SPECIFICATION.md (v1.0) temel alınarak hazırlanmıştır. Yedi fazın kapsamı aynen korunur.

---

## 1. Geliştirme ortamı incelemesi (salt okunur)

### 1.1 Çalışma dizini ve Git
| Kontrol | Bulgu |
|---|---|
| Çalışma dizini | `C:\Users\ekinc\AI` — boş (0 dosya), ilk incelemede |
| Git deposu | Yok (`fatal: not a git repository`) |
| README / AGENTS.md | Yok (çalışma dizini, `C:\Users\ekinc`, `~/.codex` altında AGENTS.md yok) |
| Proje belgesi | `PROJECT-SPECIFICATION.md` çalışma dizinine kopyalandı (orijinal dosyaya dokunulmadı) |

**Sonuç:** Dizin bu proje için ayrı ve boş bir çalışma alanı olarak uygundur. Git deposu oluşturma, commit, push, merge ve deploy **yapılmadı**; bunlar için açık kullanıcı onayı gerekir.

### 1.2 Geliştirme makinesi (yerel)
| Bileşen | Değer |
|---|---|
| OS | Microsoft Windows 11 Pro, 64-bit (10.0.26300) |
| CPU | 11th Gen Intel Core i7-11800H @ 2.30 GHz, 8 çekirdek / 16 mantıksal işlemci |
| RAM | 16.512.116 KB (~15,75 GB) toplam; inceleme anında ~4,3 GB boş |
| Disk | C: ~301 GB boş |
| Node.js | v24.18.0 (LTS major 24) |
| npm | 12.0.1 |
| Git | 2.56.1 (windows) |

**Not:** 4,3 GB boş RAM, 600 MB hedefli tek süreç prototipi için yeterli görünmekle birlikte model yükleme ve eşzamanlılık testlerinde ölçülmelidir. Makinede başka uygulamalar açıkken yapılan ölçümler (peak RSS, p95) bu durumla birlikte raporlanacak.

### 1.3 Ağ ve paket erişimi
- npm registry erişilebilir.
- Hugging Face API erişilebilir.
- `https://dmdwarrior.com` erişilebilir (aşağıya bakınız).

### 1.4 Aday bağımlılıklar (yalnızca doğrulama; kurulum yapılmadı)
| Paket / model | Sürüm | Lisans | Not |
|---|---|---|---|
| `@huggingface/transformers` | 4.4.0 | Apache-2.0 | `onnxruntime-node` 1.31.1, `onnxruntime-web` 1.31.1, `sharp`, `@huggingface/tokenizers` bağımlılıkları |
| `express` | 5.3.0 | (kurulumda doğrulanacak) | Phase 1'de zorunlu değil; API Phase 3 |
| `intfloat/multilingual-e5-small` | model kartı doğrulanacak | MIT | HF API: `license=mit` |
| `Xenova/multilingual-e5-small` | — | repo kartında lisans alanı boş | intfloat modelinin ONNX dönüşümü; lisans/kaynak doğrulaması Phase 1'de kaydedilecek |

**Xenova ONNX dosyaları (HF API ölçümü):**

| Dosya | Boyut |
|---|---|
| `onnx/model_quantized.onnx` | 118.308.185 B (~112,8 MB) |
| `onnx/model_int8.onnx` | 118.054.593 B (~112,6 MB) |
| `onnx/model_q4f16.onnx` | 204.777.691 B (~195,3 MB) |
| `onnx/model_fp16.onnx` | 235.336.732 B (~224,4 MB) |
| `onnx/model_q4.onnx` | 398.649.233 B (~380,2 MB) |
| `onnx/model.onnx` (fp32) | 470.268.533 B (~448,5 MB) |
| `tokenizer.json` + `sentencepiece.bpe.model` + config | ~22,5 MB |

İlk denenecek aday: `model_quantized.onnx` (~113 MB). Alternatifler (q4f16, fp16) ancak doğruluk/gecikme ölçümüne göre değerlendirilir.

### 1.5 DMDWarrior kamuya açık kaynak keşfi (düşük hacimli, salt okunur)
Yalnızca birkaç tekil GET isteği yapıldı (toplam ~15 istek); hiçbir veri değiştirilmedi, form/login/istek gönderilmedi.

| Kaynak | Bulgu |
|---|---|
| `robots.txt` | Rank Math; `*` için `/wp-admin/` disallow; AI eğitim botları disallow. Sitemap listesi açık. |
| `sitemap_index.xml` | `post-sitemap1..3.xml`, `page-sitemap.xml`, `category-sitemap.xml`, `news-sitemap.xml` |
| `post-sitemap1..3` | 2000 + 2000 + 180 = **4.180** URL |
| `page-sitemap.xml` | **80** URL |
| `category-sitemap.xml` | **70** URL (Phase 1 kapsamında olasılıkla hariç) |
| WordPress REST API | `/wp-json/` (200), `/wp/v2/posts?per_page=1` (200, yayımlanmış İngilizce içerik dönüyor) |
| Clinical Trials Hub | `clinical-trials/sitemap.xml` = **900** URL; desen: `/clinical-trials/{slug}` (en) ve `/clinical-trials/{lang}/{slug}`; dil başına ~90 |
| Duchenne Dictionary | `duchenne-dictionary/sitemap.xml` = 10 dil sitemap'i (`en, tr, zh, hi, es, fr, de, pt, ru, ar`); `.../sitemaps/en` = **407** terim; diğer dillerin sayısı Phase 1'de ölçülecek |
| Exon Deletion Tool | `duchenne-exon-deletion-tool/sitemap.xml` = **390** URL; `root` (en) + 9 dil yolu × 39 = 10 × 39; desen: `/duchenne-exon-deletion-tool/{lang}` |

**Dil kodu gözlemi:** Dictionary ve Exon Tool URL'lerinde `zh`, `pt` gibi kodlar belgedeki iç kodlarla (`zh`, `pt`) aynı görünüyor. WordPress/TranslatePress URL kodları ise henüz doğrulanmadı — Phase 1'de hreflang/canonical üzerinden çıkarılacak.

**Önemli sınır:** Bu sayımlar yalnızca keşif niteliğindedir; yayımlanmış sayfa kalitesi, gerçek dil kapsamı, canonical/hreflang doğruluğu ve içerik türü dağılımı Phase 1'de ölçülecek.

---

## 2. Phase 1 kapsamı

### 2.1 Yapılacaklar
1. Mevcut projelerden izole yerel çalışma alanı ve Node 24 + ONNX uyumluluğunu doğrulama.
2. Quantized E5 modelini indirme, lisans/checksum kaydı, yükleme süresi ve boyut ölçümü.
3. Gerçek kaynak erişimi, sitemap/REST, dil eşlemeleri ve hreflang/canonical davranışını doğrulama.
4. ~100 temsilî yayımlanmış içerik (haber/makale, klinik araştırma, sözlük, araç bilgi sayfası) + mevcut çevirileriyle örnek indeks/veri kümesi.
5. 10 dilde en az 10'ar hakemli sorgu (toplam ≥100) ve beklentileri.
6. Lexical, semantic ve hybrid aramanın karşılaştırılması.
7. Yerel benchmark: cold/warm start, p50/p95, peak RSS, CPU, boyutlar, eşzamanlılık 1/5/10, timeout/hata/kuyruk/fallback davranışı.
8. Hostinger/hPanel limitleri ve mevcut kaynak kullanımı için ürün sahibinden bilgi toplama.
9. `PHASE-1-FEASIBILITY-REPORT.md` ve `PROJECT-STATUS.md` ve Go/No-Go önerisi.

### 2.2 Yapılmayanlar (bu oturumda ve onaysız)
- Phase 2 veya sonrasına geçiş.
- Git deposu oluşturma, commit, push, merge, GitHub repo açma.
- Deploy, DNS, subdomain, cron kurulumu, canlı WordPress ayarı değişikliği.
- Veritabanı oluşturma/değiştirme; WordPress veritabanına yazma.
- Canlı siteye yük testi veya yüksek hacimli tarama.
- Ücretli API/servis/GPU/kredi kullanımı.
- Gerçek kullanıcı verisi, hasta bilgisi, gizli anahtar toplama/saklama.

---

## 3. Çalışma alanı ve hedef dizin yapısı

Çalışma alanı: `C:\Users\ekinc\AI` (ayrı, boş, bu proje için).

```
C:\Users\ekinc\AI\
  AGENTS.md                  # çalışma kuralları özeti (sonraki oturumlar için)
  README.md                  # kurulum, komutlar, desteklenen/desteklenmeyen komutlar
  PROJECT-SPECIFICATION.md   # bu belge (kopya)
  PROJECT-STATUS.md          # oturum sonu durum/checkpoint
  docs/phases/PHASE-1-PLAN.md
  docs/phases/PHASE-1-FEASIBILITY-REPORT.md   # Phase 1 sonunda
  .env.example               # yalnızca yer tutucular
  .gitignore                 # .env, local-data/, model-cache/, node_modules/
  package.json / package-lock.json
  src/
    search/                  # normalize, lexical, semantic, hybrid, guardrails
    model/                   # E5 embedding wrapper (lazy/singleton)
    indexer/                 # normalize/, validation/ (Phase 1: sample)
    locales/                 # Phase 1: yalnızca gerekli sabitler; 10 dil UI metinleri Phase 5
  tests/
    unit/ integration/ retrieval/ security/
  scripts/
    index/ benchmark/ verify/
  local-data/                # git dışı: raw cache, örnek fixture, benchmark çıktıları
  model-cache/               # git dışı: indirilen model dosyaları
```

**Modül sistemi kararı (öneri):** ESM (`"type": "module"`), Node 24 yerleşik `node:test` ve `node:assert`; fazladan test/lint çatısı eklememek için minimum bağımlılık. TypeScript gerekiyorsa Node 24'ün yerleşik type-stripping'iyle derlemesiz kullanılabilir; ancak Phase 1'de sade JS + JSDoc tip notları önerilir. Kesin karar onayınızla netleşir.

**Bağımlılık policy:** Yalnızca gerçekten gerekli paketler (`@huggingface/transformers`, gerekirse `express` Phase 3'te). Her yeni pakette lisans, sürüm ve `npm audit` kontrolü; lockfile zorunlu.

---

## 4. İş paketleri (WBS)

### WP1 — Çalışma alanı ve bağımlılık tabanı
- `package.json`, `.gitignore`, `.env.example` (yalnızca `PORT`, `DATA_DIR`, `MODEL_DIR`, `ALLOWED_ORIGINS`, `ALLOWED_SOURCE_HOSTS` gibi yer tutucular).
- `npm install @huggingface/transformers` (lockfile ile) ve Node 24 / Windows x64 üzerinde `onnxruntime-node` native yüklemesinin çalıştığının doğrulanması.
- `npm audit`, lisans listesi ve sürüm kaydı (`docs/` veya rapor içinde).
- **Çıktı:** kurulabilir iskelet; `npm test` ile boş/başlangıç testinin geçmesi.
- **Risk:** Node 24 + onnxruntime-node 1.31.1 ikili uyumsuzluğu -> fallback: `@huggingface/transformers` önceki kararlı sürümü veya saf JS/WASM değerlendirmesi; ücretsiz.

### WP2 — Model edinme ve doğrulama
- `intfloat/multilingual-e5-small` model kartının okunması: lisans (MIT), `query: ` / `passage: ` önekleri, ortalama pooling, L2 normalizasyon, maksimum 512 token.
- Xenova ONNX varyantında `tokenizer.json`, `sentencepiece.bpe.model`, config dosyaları ve `model_quantized.onnx` indirilmesi; SHA-256 checksum kaydı; `model-cache/` içinde tutulması.
- Runtime'da `env.allowRemoteModels = false`, `env.localModelPath = model-cache`; model bulunamazsa lexical-only fallback.
- Küçük doğrulama scripti: "query: ..." ve "passage: ..." embedding üretimi, vektör boyutu (384 doğrulaması), normalize kontrolü, tek cümle gecikmesi.
- **Çıktı:** `scripts/verify/verify-model.mjs`, checksum/lisans kaydı, model yükleme süresi ve RSS ölçümü.
- **Not:** İndirme yalnızca geliştirme zamanlıdır; üretimde zorunlu değildir, model snapshot'ı taşınabilecek şekilde tek klasörde tutulur.

### WP3 — Kaynak erişim ve dil eşlemesi doğrulaması
- WordPress: REST `/wp/v2/posts` ve `/wp/v2/pages` yanıtları; sitemap + hreflang/canonical; TranslatePress dil URL deseni (önek/alt dizin/query); çeviri içeriklerinin REST'te gelip gelmediği.
- Clinical Trials, Dictionary, Exon Tool: yayımlanmış sayfa yapısı, URL desenleri, dil bazlı url eşlemeleri, NCT numarası ve güncelleme tarihi alanlarının varlığı.
- Erişim kuralları: sabit origin allowlist (`dmdwarrior.com`), HTTPS, timeout, boyut sınırı, redirect hedef doğrulaması, açıklayıcı User-Agent, düşük istek hızı (öneri: ≤1 istek/sn, eşzamanlılık 1), yanıtların `local-data/raw/` altında önbelleklenmesi.
- Engelleme (403/429/CAPTCHA) halinde zorlama yok; kullanıcıdan güvenli export istenir.
- **Çıktı:** kaynak erişim ve URL/dil eşleme matrisi, dil/tür sayımları, erişilemeyen kaynak listesi.

### WP4 — Örnek korpus ve fixture
- Tür ve dil çeşitliliğini yansıtan ~100 temsilî yayımlanmış sayfa seçimi (haber/makale, klinik araştırma, sözlük terimi, araç bilgi sayfası; mümkün olduğunca farklı dil sürümleriyle).
- HTML temizliği (script, stil, nav, cookie banner, footer, yorum çıkarılır); başlık, kısa açıklama, tarih, NCT, etiket, canonical URL çıkarımı.
- Şema: `document_id, source_type, source_id, locale, translation_group_id, url, title, description, published_at, modified_at, nct_ids, tags, content_hash, status, last_verified_at, index_version` + chunk kayıtları.
- Yalnızca yayımlanmış/public/canonical URL'ler; login, admin, draft, private, yorum, arama sonuçları hariç.
- **Çıktı:** `local-data/sample-corpus.jsonl` (git dışı) + tekrarlanabilir küçük fixture; URL doğrulama raporu.

### WP5 — Etiketli sorgu seti (≥100)
- 10 dil × en az 10 sorgu. Her dil için dağılım önerisi:
  - 3 doğal soru (olumlu, en az bir alakalı sayfa beklenir)
  - 2 kesin tanımlayıcı (NCT numarası; ekzon/aralık; ilaç/aday kodu) — yanlış kesin eşleşme = 0
  - 1 yazım hatası
  - 1 alakasız/gürültü (uydurma sayfa = 0)
  - 1 dil fallback'i (o dilde içerik yoksa İngilizce etiketli öneri veya boş)
  - 1 kapsam dışı tıbbi öneri sorusu ("bana ilaç öner" -> tıbbi uyarı + yönlendirme veya boş)
  - 1 ek kenar durum (kısa/uzun sorgu, RTL Arapça, Çince segmentasyon, çoklu niyet)
- Her kayıt: `id, locale, query, group, expected_doc_ids/urls, expected_behavior, notes`.
- **Dil hakemliği:** Türkçe ve İngilizce için beklentiler doğrudan yazılabilir; diğer 8 dilde sorgu ve beklentiler tarafımızdan hazırlanır, ana dili konuşan editoryal onay gerektirenler açıkça işaretlenir (rapor limitasyonu olarak yazılır).

### WP6 — Arama prototipi (yerel, API'siz)
- Normalizasyon: Unicode NFC, boşluk, kontrol karakterleri, maksimum uzunluk (250 Unicode karakter), tıbbi tanımların korunması.
- Exact-match guardrail: NCT (`NCT\d{8}`), ekzon/aralık (`ekson 44`, `exon 51`, `44-51`), ilaç/aday kodu ve doğrulanmış eşanlamlı listesi.
- Lexical: Node içi BM25 uygulaması; Unicode tokenization (`Intl.Segmenter` ile `zh` için kelime/karakter segmentasyonu, Hintçe dahil Unicode desteği).
- Semantic: E5 embedding + cosine/dot (vektörler L2 normalize).
- Hybrid: RRF (veya ölçümle seçilen normalizasyon), exact-match ağırlığı, dil tercihi, tür ağırlığı, dedupe, relevance threshold/gap, maksimum 5 sayfa, İngilizce fallback etiketi.
- Çıktı yalnızca indeksten gelen `title/description/url/type/nctIds/updatedAt/isLanguageFallback`; skor/vektör dışarı verilmez.
- Model hatasında lexical-only fallback.
- **Çıktı:** `src/search/*`, `src/model/*`, CLI değerlendirme scripti (`scripts/benchmark/evaluate.mjs`).

### WP7 — Benchmark ve kaynak ölçümleri
Ölçülecekler (her ölçüm en az 3 tekrar; ortam bilgisi kayıtlı):
| Metrik | Yöntem |
|---|---|
| Cold start (model yükleme) | yeni process, `performance.now()` |
| Warm sorgu p50/p95 | 100+ sorgu seti, ısınma sonrası |
| Cold sorgu p50/p95 | yeni process ilk sorgu |
| Peak RSS | `process.memoryUsage().rss` + `process.resourceUsage().maxRSS` |
| CPU | `process.cpuUsage()` (user/system) |
| Model/metadata/vektör boyutu | disk + bellek; 10k chunk için 10.000×384×4 = 15,36 MB projeksiyon (ölçüm değil, etiketli tahmin) |
| Eşzamanlılık 1/5/10 | küçük yerel yük scripti; timeout/kuyruk/hata/fallback sayıları |
| Index build süresi | örnek korpus chunk embedding süresi |
| Lexical-only mod | model devre dışıyken latency ve bellek |

Benchmark **yalnızca yerel makinede** yapılır; canlı DMDWarrior'a yük testi yapılmaz.

### WP8 — Kalite değerlendirmesi
- Her yöntem (lexical / semantic / hybrid) için dil bazlı ve toplam:
  - Olumlu sorgularda top-5 içinde ≥1 alakalı sonuç oranı (hedef ≥ %80, her dil için ayrı raporlanır)
  - Hakemli kesin NCT/ekzon vakalarında yanlış kesin eşleşme = 0
  - Alakasız sorgularda uydurma sayfa = 0
  - Dil fallback doğruluğu (olmayan çeviri URL'si üretilmemesi)
  - Kapsam dışı tıbbi öneri sorgularında uygun davranış
  - Ek metrik: MRR / ortalama sıra (bilgilendirici)
- Sonuçlar `local-data/benchmark/` altında ham JSON + rapor tabloları.

### WP9 — Hostinger / üretim uygunluk bilgi formu
Kullanıcıdan (sohbet içinde gizli bilgi paylaşmadan; hPanel değerleri veya kendi doldurduğu form):
- Plan adı ve Node.js sürüm seçenekleri, RAM/CPU/process/işlem süresi limitleri
- Cron süresi, sıklığı ve environment variable davranışı
- Kalıcı disk alanı, snapshot/rollback imkânı, outbound network (model indirme) izni
- MySQL kullanılabilirliği (kişisel tercih; zorunlu değil)
- Mevcut kaynak kullanımı (CPU/RAM grafikleri) ve WordPress/Node.js baseline
- Son 30 gün eşzamanlı kullanıcı/arama trafiği tahmini
- Staging subdomain ve test izni (yalnızca bilgi/planlama; bu oturumda deploy yok)

Üretim uygunluğu bu bilgiler gelene kadar **PENDING** raporlanır; yalnızca yerel başarı raporlanır.

### WP10 — Raporlama ve Gate 1
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md` (şablon §9'daki 11 başlıkla)
- `PROJECT-STATUS.md` güncellemesi
- Go / No-Go önerisi, bilinmeyenler, Phase 2 önerisi
- **STOP — ürün sahibi onayı beklenir.**

---

## 5. Önerilen çalışma sırası

1. WP1 (iskelet + bağımlılık doğrulama)
2. WP2 (model doğrulama)
3. WP3 (kaynak keşfi ve dil eşlemesi — düşük hacimli)
4. WP4 (örnek korpus)
5. WP5 (etiketli sorgu seti)
6. WP6 (prototip arama)
7. WP7 + WP8 (benchmark + kalite)
8. WP9 (Hostinger bilgi formu — paralel yürütülebilir)
9. WP10 (rapor + Gate 1)

---

## 6. Riskler, bilinmeyenler ve önlemler

| Risk / bilinmeyen | Etki | Önlem / sonraki adım |
|---|---|---|
| Node 24 + `onnxruntime-node` 1.31.1 Windows uyumsuzluğu | Yüksek | WP1'de en erken doğrulanır; uyumlu sürüm veya WASM/JS fallback (ücretsiz) |
| Quantized model doğruluk kaybı | Orta | quantized / q4f16 / fp16 karşılaştırması; boyut-gecikme-doğruluk dengesi |
| RAM'in sınırlı olması (inceleme anında ~4,3 GB boş) | Orta | Ölçümler boş RAM ile birlikte raporlanır; tek süreç, sınırlı eşzamanlılık |
| TranslatePress çevirilerinin REST'te olmaması | Orta | Yayımlanmış HTML'den çıkarım veya kullanıcıdan güvenli export |
| Sitemap/REST'in engellenmesi / rate limit | Düşük-Orta | Düşük hız, açıklayıcı UA; engellenirse zorlamadan export talebi |
| 8 dil için ana dili hakemliği yok | Orta | Etiketli seti hazırla, hakem gerektirenleri işaretle; rapor limitasyonu |
| Gerçek Hostinger limitleri bilinmiyor | Yüksek (üretim) | WP9 bilgi formu; doğrulanana kadar üretim uygunluğu PENDING |
| Dil URL kodları (WP/TranslatePress) belirsiz | Orta | WP3'te hreflang/canonical ile doğrulanır; varsayımsal URL üretilmez |
| `Xenova` dönüşümünün lisans alanının boş olması | Düşük | `intfloat` MIT lisansı + dönüşüm kaynağı rapora yazılır; resmi `onnx-community` repo erişimi 401 döndü (doğrulanamadı) |
| Model/vektör ölçeği 100 sayfadan tüm siteye genellenemez | Orta | Doğrusal ölçek iddiası yok; 10k chunk için yalnızca etiketli projeksiyon |
| Cron/indeksleme davranışı doğrulanamıyorsa | Orta | Phase 2/6'ya bırakılır; Phase 1'de yalnızca bilgi formu |

---

## 7. Ücretsiz araç politikası ve maliyet

- Tüm bağımlılıklar açık kaynak ve ücretsiz lisanslı (MIT / Apache-2.0). Lockfile ve lisans kaydı tutulur.
- Model geliştirme sırasında bir kez indirilir, `model-cache/` içinde tutulur; üretimde uzaktan model indirme kapalıdır.
- Ücretli API, LLM, GPU, kredi, paket yükseltme, GitHub paid plan, ücretli plugin **kullanılmayacak**.
- Gereksinim doğarsa derhal durulur ve ücretsiz alternatifler gerekçeleriyle sunulur.
- Ek disk maliyeti (yerel): model ~140 MB + tokenizer ~22 MB + `node_modules` tahmini birkaç yüz MB. Sunucu tarafında ek maliyet hedefi 0 USD.

---

## 8. Güvenlik ve gizlilik (Phase 1)

- Gizli bilgi, şifre, token, hasta verisi yok/toplanmaz/yazılmaz.
- `.env` yalnızca yerel; `.env.example` yalnızca yer tutucular.
- Fetch'lerde sabit origin allowlist, HTTPS, yöntem GET/HEAD, timeout, boyut sınırı, yönlendirme doğrulaması.
- Kullanıcı sorgusu bu fazda toplanmaz/loglanmaz (yalnızca kamuya açık kaynak içeriği çekilir).
- Kaynak HTML talimat değil veri olarak işlenir; başlık/açıklama çıktıya güvenli escape ile girer.
- `local-data/` ve `model-cache/` Git dışı tutulur.

---

## 9. Karar bekleyen sorular (ürün sahibi)

1. Bu planı ve önerilen çalışma alanı yapısını (`C:\Users\ekinc\AI`) onaylıyor musunuz?
2. Phase 1 kodu için modül tercihi: düz ESM JavaScript + `node:test` (öneri) mi, TypeScript mi?
3. Git deposunu ne zaman oluşturalım? (Öneri: Phase 1 kodu başlamadan yerelde `git init`; commit/push için ayrı onay. Onaylamıyorsanız tüm Phase 1 çalışması Git'siz sürebilir.)
4. Hostinger/hPanel bilgileri (WP9) için hangi yolu tercih edersiniz: kısa yazılı bilgi mi, saat aralığı mı, yoksa bilgi formunu siz mi dolduracaksınız?
5. Türkçe/İngilizce dışındaki 8 dilin sorgu beklentileri için editoryal/ana dil hakemi sağlayabilir misiniz, yoksa "hakem bekliyor" etiketiyle mi raporlayalım?
6. 100 sayfalık örnek korpusun dil dağılımı için tercihiniz var mı (ör. ağırlıklı İngilizce + her dilden en az birkaç sayfa) yoksa dengeli dağılım mı önerelim?

---

## 10. Bu oturumun durumu

- Yapılan: belge okundu, ortam incelendi, aday bağımlılık/model ve kamuya açık kaynak erişimi doğrulandı, plan yazıldı, `PROJECT-STATUS.md` oluşturuldu.
- Yapılmayan: kurulum, kod, test, benchmark, Git init, commit, push, deploy.
- **Sonraki adım:** Onay sonrası WP1 ile Phase 1 uygulamasına başlanması.
