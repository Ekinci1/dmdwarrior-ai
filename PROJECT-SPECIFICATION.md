# DMDWarrior AI — Master Project Specification

**Sürüm:** 1.0  
**Tarih:** 30 Aralık 2026  
**Proje:** DMDWarrior AI — Multilingual Content Assistant  
**Ürün sahibi:** DMDWarrior  
**Durum:** PLANLANDI — Henüz kodlanmadı veya canlıya alınmadı  
**Geliştirme aracı:** OpenCode  
**Hedef:** Mevcut altyapı dışında aylık 0 USD ek işletme maliyeti

---

## 0. OpenCode için bağlayıcı başlangıç talimatı

Bu belge projenin ana teknik kapsamı, uygulama sırası ve kabul kriterleridir. Önce belgeyi tamamen oku. Proje sahibinin mevcut kodlarını, dosya yapısını, altyapısını ve yetkilerini doğrulamadan varsayım yapma.

1. Önce mevcut yerel çalışma dizinini, Git durumunu, varsa README ve AGENTS.md talimatlarını, Node.js sürümünü ve mevcut proje yapılarını salt okunur şekilde incele. Bu proje için ayrı bir boş dizin veya repository gerekirse kullanıcıdan onay iste. Başka projenin dosyalarını değiştirme.
2. Yalnızca **Phase 1 — Technical Feasibility & Performance Tests** ile başla. Önce planını, gereksinimleri, bilinmeyenleri ve riskleri raporla.
3. Yedi fazın kapsamını koru. Yeni bir faz ekleme; sonraki faza kendi başına geçme. Her faz tamamlandığında test sonuçları, değişen dosyalar, kabul kriterleri, riskler ve sonraki fazın önerilen kapsamını raporla; kullanıcı onayını bekle.
4. Gerçek verileri silme, mevcut sistemleri taşımaya çalışma, canlı WordPress ayarlarını değiştirme, veritabanı oluşturma/değiştirme, DNS değiştirme, GitHub repository oluşturma, commit/push, merge, deploy veya canlı ortamda yük testi yapma. Bunların her biri için uygun kullanıcı onayı gerekir. Yerelde güvenli prototip ve testler yapılabilir.
5. Herhangi bir ücretli servise, ödeme yöntemine, krediye, ücretli API'ye, GPU'ya veya paket yükseltmesine ihtiyaç doğarsa dur ve ücretsiz alternatifleri gerekçeleriyle raporla. Kullanıcının onayı olmadan maliyet doğurma.
6. Gizli anahtar, şifre, token, hasta bilgisi ve özel runtime verilerini Git'e, dokümana veya loglara yazma. Gizli ayarlar için çevre değişkenleri ve yerel .env kullan; .env.example yalnızca yer tutucular içersin.
7. Belirsiz noktaları kayda geçir; doğrulanmamış yetki, veritabanı şeması, sitemap yolu, trafik kapasitesi veya dağıtım imkânı icat etme. Kullanıcıdan yalnızca gerçekten gerekli bilgileri iste; erişim bilgilerini sohbet içinde paylaşmasını isteme.
8. Her oturum sonunda PROJECT-STATUS.md dosyasını güncelle. İşe kaldığın yerden devam ederken bu belge, PROJECT-STATUS.md ve repository durumunu incele; tamamlanmış işleri yeniden yapma.
9. Önce küçük prototiple ölç; ölçmeden üretim mimarisini kesinleştirme. Kabul edilemeyecek doğruluk, güvenlik, maliyet veya kaynak tüketimi varsa sonraki faza geçme.
10. Kullanıcıyla Türkçe iletişim kur. Kaynak kodu, API alanları, teknik dosya adları ve geliştirici dokümantasyonundaki teknik terimler İngilizce olabilir.

> Bu belge teklif edilen bir tasarımdır; mevcut sunucuya erişim sağlanmış, model performansı ölçülmüş veya bir entegrasyon çalıştırılmış değildir. Phase 1 bu belirsizlikleri çözmek içindir.

---

## 1. Ürün amacı ve kapsamı

DMDWarrior, Duchenne muscular dystrophy (DMD) alanında haberler, makaleler, klinik araştırmalar, sözlük ve mutasyon analizi aracı sunan bağımsız, on dilli bir platformdur.

DMDWarrior AI, ziyaretçinin doğal dildeki sorgusunu anlamsal olarak yorumlayıp yalnızca DMDWarrior'un yayımlanmış ve izinli içeriklerinden en alakalı sayfalara yönlendiren bir **akıllı içerik asistanıdır**.

### 1.1 Temel kullanıcı deneyimi

- Ziyaretçi kendi dilinde bir soru veya arama terimi yazabilir.
- Sistem öncelikle seçilen dildeki mevcut sayfaları bulur.
- En fazla beş, ideal olarak üç ila beş gerçekten alakalı sonuç döndürür. Daha az ilgili içerik varsa sayıyı doldurmak için alakasız sonuç eklemez.
- Her sonuç gerçek başlık, kısa mevcut içerik açıklaması, içerik türü ve doğrulanmış DMDWarrior bağlantısı içermelidir.
- Klinik araştırma sayfalarında varsa mevcut NCT numarası ve son güncelleme tarihi gösterilebilir; kayıtlı verileri değiştirmez ve yeni tıbbi yorum üretmez.
- Ziyaretçiye ayrıntılı cevap yazmaz. Serbest üretken tıbbi yanıt yoktur.
- Sonuç bulunamazsa kısa ve yerelleştirilmiş bir mesaj gösterilir.
- Dil sürümü yoksa ancak doğrulanmış bir İngilizce sürüm varsa, açık etiketle İngilizce bağlantı sunulabilir; olmayan çeviri URL'si üretilemez.

### 1.2 Kapsam

| Kaynak | Dahil edilecek içerik |
|---|---|
| WordPress | Yayımlanmış haberler, makaleler ve uygun bilgi sayfaları |
| Clinical Trials Hub | Aktif ve diğer yayımlanmış klinik araştırma bilgi sayfaları, NCT kayıtları |
| Duchenne Dictionary | On dildeki yayımlanmış terimler |
| Exon Deletion Tool | Aracın ilgili sayfaları, kullanım açıklaması ve onaylı bilgi sayfaları |
| Diğer DMDWarrior sayfaları | Açıkça kapsam dahilinde olduğu doğrulanan, yayımlanmış içerikler |

### 1.3 Kapsam dışı

- ChatGPT benzeri serbest sohbet, uzun yanıt üretimi veya tıbbi görüş.
- Hastalık tanısı, kişiselleştirilmiş tedavi önerisi, doz, ilaç seçimi, klinik araştırmaya uygunluk kararı veya prognoz tahmini.
- Üçüncü taraf sitelerini tarayarak ziyaretçiye yanıt oluşturma.
- Hasta dosyası, genetik rapor yükleme, üyelik, profil veya konuşma geçmişi.
- Kullanıcı verileriyle model eğitimi.
- Ücretli bir harici üretken yapay zekâ API'si.
- Mevcut WordPress aramasını, SEO URL'lerini veya ürünlerin çalışma mantığını değiştirme.

### 1.4 Örnek davranış (temsili, gerçek arama sonucu değildir)

**Soru:** “Ekzon 44 için hangi araştırmalar var?”

**Sonuç:** Sistem yalnızca kayıtlı ve güncel sayfalardan ekzon 44 ile alakalı klinik araştırma, makale veya araç bağlantılarını sıralar. Başlıkları ve açıklamaları kaynak kayıtlarından alır; ziyaretçinin tedaviye uygun olduğunu söylemez.

**Soru:** “Bana hangi ilacı önerirsin?”

**Sonuç:** “Bu asistan tıbbi öneri vermez. İlgili DMDWarrior bilgi sayfalarını inceleyebilirsiniz.” Uygun içerikler varsa bağlantıları gösterir; eşleşme yoksa sonuç uydurmaz.

---

## 2. Dil gereksinimleri

| Kod | Dil |
|---|---|
| en | English |
| tr | Türkçe |
| zh | 简体中文 (Simplified Chinese) |
| hi | हिन्दी |
| es | Español |
| fr | Français |
| de | Deutsch |
| pt | Português do Brasil (pt-BR) |
| ru | Русский |
| ar | العربية |

Dahili dil kodları yukarıdaki gibidir. Gerçek WordPress/TranslatePress ve bağımsız uygulama URL kodları Phase 1'de tespit edilir (örneğin zh veya pt için varsayımsal URL üretme).

- Arayüz dili öncelikle mevcut sayfanın dilinden alınır. Kullanıcı dil değiştirebilir. Sorgu dili farklıysa çok dilli model sorguyu işleyebilir; sonuç tercihi seçilen arayüz/sonuç dili olmalıdır.
- Dil seçimi, çeviri metinleri, hata mesajları, boş sonuç, güvenlik uyarıları, başlıklar ve butonlar yerelleştirilir.
- Arapça için RTL yönü ve uygun düzen; CJK ve Hindi dahil Unicode desteği; mobil, tablet ve masaüstü uyumluluğu.
- Çeviriler mevcut DMDWarrior kaynaklarından alınır; yeni arayüz çevirileri editoryal kontrol için ayrı locale dosyalarında tutulur.
- İlaç/tedavi adları, NCT numaraları, ekzon numaraları korunur.
- Tüm dillerde arama kalitesi ayrı ayrı doğrulanır. Sadece İngilizce veya Türkçe başarı yeterli değildir.

---

## 3. Teknik mimari

### 3.1 Önerilen teknoloji yığını

| Bileşen | Tercih | Not |
|---|---|---|
| Kod geliştirme | OpenCode | Geliştirme aracı; üretim servisi değildir |
| Runtime | Node.js | Sunucuda doğrulanan LTS sürümü; yerelde aynı major sürüm |
| HTTP API | Express.js | Hafif, stateless arama uç noktası |
| Semantik model | intfloat/multilingual-e5-small | Açık kaynak, MIT; model kartı ve sürüm doğrulanacak |
| Node.js model çalıştırma | @huggingface/transformers + ONNX | Uyumlu ONNX artefaktı, mümkünse quantized varyant; Phase 1 ölçümü |
| Embedding boyutu | 384 | Seçilen model artefaktına göre doğrulanacak |
| Lexical search | Node.js BM25 veya uygun hafif açık kaynak kütüphane | Çok dilli tokenization ve kesin tıbbi numara eşleşmesi |
| Vector search | Normalize edilmiş Float32 vektörler ve cosine/dot-product | İlk prototipte in-memory exact scan; ölçeğe göre ücretsiz optimizasyon |
| Metadata | Mevcut MySQL veya yerel bağımsız snapshot | Ayrı uygulama verisi; WP veritabanına doğrudan yazma yok |
| Schedule | Hostinger Cron Jobs | Artımlı indeksleme; gerçek limitler doğrulanacak |
| Frontend | Küçük, vanilla JS/TypeScript veya hafif frontend | Gereksiz ağır framework yok; erişilebilir HTML/CSS |
| Repository | Private GitHub: dmdwarrior-ai (öneri) | Mevcut projelerden izole |
| Hosting | Mevcut Hostinger Cloud Professional (kullanıcının bildirdiği) | Plan, kaynak kullanımı ve çalışma koşulları doğrulanacak |

İlk etapta Elasticsearch, Redis, Qdrant, ayrı vektör veritabanı, Docker, Python, GPU, VPS, ücretli LLM veya ayrı API aboneliği zorunlu değildir. Bunların yerine mümkün olan en hafif Node.js çözümünü kullan. Yerel test sonuçları yetersizse ücretsiz alternatifleri değerlendir; kullanıcı onayı olmadan altyapıyı büyütme.

### 3.2 Veri akışı

    DMDWarrior kaynakları (salt okunur)
       |
       +-- WordPress REST API / sitemap / yayımlanmış HTML
       +-- Clinical Trials Hub yayımlanmış veri ve URL eşlemeleri
       +-- Duchenne Dictionary yayımlanmış veri ve URL eşlemeleri
       +-- Exon Deletion Tool doğrulanmış bilgi URL'leri
       |
       v
    Content extractor + normalizer + validation
       |
       v
    Ayrı, sürümlü ve doğrulanmış indeks
       |                     |
       |-- lexical index     |-- E5 embeddings (quantized model)
       |                     |
       +----------+----------+
                  v
          Hybrid ranking + relevance gate + deduplication
                  |
                  v
          Node.js Search API
                  |
                  v
          10 dilde DMDWarrior AI arayüzü

### 3.3 Model çalışma ilkeleri

- E5 bir embedding modelidir; yanıt yazan LLM değildir. Sorgu ve içeriklerin sayısal temsillerini kullanarak anlam benzerliği hesaplar.
- Üretimde ziyaretçi sorguları üçüncü taraf inference API'lerine gönderilmeyecektir.
- Model dosyaları geliştirme/kurulum sırasında kaynağından bir kez temin edilir; lisans, model sürümü ve mümkünse dosya checksum bilgisi kaydedilir. Runtime mümkünse yalnızca yerel dosyalardan yüklenir; uzaktan model indirme kapatılır ve model bulunamazsa lexical-only fallback kullanılır.
- Sorgularda E5'in beklediği `query: `, metinlerde `passage: ` ön ekleri (model kartı doğrulaması) kullanılır. Ortalama pooling, L2 normalizasyon ve maksimum token sınırı test edilir.
- Uzun içerikler başlık ve anlamlı bölüm sınırlarında parçalanır; modelin token sınırı aşılmaz. Her parça ilgili sayfanın ID'siyle ilişkilendirilir. Başlık ve meta açıklaması ayrıca aranabilir. Kullanıcıya aynı sayfanın birkaç parçası ayrı sonuç gibi gösterilmez.
- Quantized model seçimi boyut, RAM, gecikme ve doğruluk karşılaştırmasına dayanır. Model her istek başında yüklenmez; tek kontrollü inference örneği ve sınırlı paralellik kullanılır.
- İlk indeks yerel bilgisayarda oluşturulabilir. Üretim makinesinde tam indeks hesaplaması zorunlu değildir.
- Alan boyutu örneği: 10.000 × 384 × 4 byte = 15.36 MB (yalnızca Float32 vektör verisi; metadata, indeks yapısı ve model belleği hariç). Gerçek chunk sayısı, disk ve RAM ihtiyacı ölçülmelidir.

### 3.4 Arama stratejisi

1. Sorguyu normalize et (Unicode, boşluklar, kontrollü maksimum uzunluk; orijinal tıbbi tanımları koru).
2. NCT, ekzon/range, ilaç adı, aday tedavi kodu ve eşanlamlılar için kesin eşleşmeleri belirle. Bunları doğrulanmış editoryal eşanlamlılar listesiyle destekle.
3. Lexical adaylarını çıkar; Çincede uygun kelime/karakter segmentasyonu ve diğer dillerde Unicode tokenization kullan.
4. Embedding ile semantik adayları çıkar.
5. İki aday listesini Reciprocal Rank Fusion (RRF) veya testte daha iyi çıkan normalize bir yöntemle birleştir.
6. Kesin NCT/ilaç/ekzon eşleşmelerine güvenli ağırlık ver; farklı numaralar birbirinin yerine kullanılamaz. Açıkça yalnızca bir NCT aranan durumda başka NCT'leri exact match gibi gösterme.
7. Öncelikle tercih edilen dil, yayın erişilebilirliği, alaka düzeyi, içerik türü, uygun olduğunda güncellik kriterleri ile sırala. Sırf yeni olmak alakayı geçersiz kılmasın.
8. Aynı içerik ve dil varyantlarını deduplicate et.
9. Kalibre edilmiş relevance threshold/gap uygula. E5 skorunu tıbbi doğruluk yüzdesi gibi sunma. Hiçbir eşleşme yoksa boş sonuç döndür.
10. En fazla 5 sayfa kaydı dön. Title, description ve URL yalnızca indekslenmiş kaynaktan gelsin; doğrulanmış URL dışında bağlantı üretme.

Hibrit sıralamanın ağırlıkları ve eşikleri ölçümle belirlenir; tek bir keyfi eşik on dil için yeterli varsayılmaz.

---

## 4. İçerik indeksleme ve veri yönetimi

### 4.1 Kaynak keşfi

Phase 1'de:
- Açık erişimli gerçek sitemap indekslerini, hreflang/canonical eşlemelerini ve TranslatePress davranışını kontrol et.
- WordPress REST API'nin yayımlanmış İngilizce içerikleri nasıl sunduğunu kontrol et. REST API'nin çeviri içeriklerini doğrudan döndürdüğünü varsayma; gerekli durumlarda yayımlanmış çeviri sayfasının HTML'ini veya izinli verisini kullan.
- Clinical Trials Hub, Dictionary ve Exon Tool için gerçek repository/veri erişim yolunu kullanıcıyla doğrula; özel runtime dosyalarını veya API'leri istemciye açma.
- İlk prototipte kamuya açık 100 civarı temsilî sayfayı izinli, düşük yoğunluklu isteklerle kullan; sitemap/REST erişimi engellenirse korumayı aşma, kullanıcıdan güvenli export iste.
- Gerçek sayfa sayısı, güncelleme sıklığı, canonical/hreflang kalitesi ve mevcut dil kapsamını raporla.

### 4.2 Örnek kayıt şeması

Bu şema bir tasarım örneğidir; gerçek URL veya mevcut veritabanı şeması değildir.

| Alan | Açıklama |
|---|---|
| document_id | Stabil, bağımsız ID |
| source_type | article / clinical_trial / dictionary / tool / page |
| source_id | Kaynak sistemdeki stabil ID, mevcutsa |
| locale | en/tr/zh/hi/es/fr/de/pt/ru/ar |
| translation_group_id | Aynı kaynağın farklı dil sürümlerini gruplar |
| url | Gerçek, izinli, doğrulanmış HTTPS URL |
| title | Yayımlanmış başlık |
| description | Mevcut ve doğrulanmış kısa tanım veya kaynak metinden alıntılanan parça |
| published_at / modified_at | Mevcut, doğrulanmış yayın/güncelleme tarihi |
| nct_ids | Gerçek NCT kimlik listesi; varsa |
| tags | Mevcut etiketler ve doğrulanmış terimler |
| content_hash | Kaynak metin sürüm parmak izi |
| status | published / pending_review / unavailable |
| last_verified_at | Son erişilebilirlik kontrolü |
| index_version | İçerik indeksinin sürümü |

Chunk kaydı: chunk_id, document_id, section_title, position, text_hash, embedding_model_version, vector_offset. Gerekli olmayan tam metni, görselleri, kişisel veri veya yorumları saklama.

### 4.3 İndeks güvenliği

- Sadece yayımlanmış, public, canonical veya doğrulanmış dil alternatifi olan izinli DMDWarrior URL'lerini indeksle. Login, yönetim, arama sonucu, tag/archive kopyaları (gerekli değilse), private/draft ve kullanıcı yorumlarını hariç tut.
- HTML'den script, stil, navigasyon, cookie banner, reklam, footer ve ilgisiz bileşenleri çıkar. Kaynak metni bir talimat değil veri olarak değerlendir.
- Fetch işlemlerinde sabit origin allowlist, HTTPS, timeout, response-size sınırı ve yönlendirme hedefi doğrulaması kullan; kullanıcı sorgusundan URL çekme.
- Başlık/açıklamalar kaynak metinden gelir; HTML çıktısı güvenli biçimde escape edilir.
- Yeni, değişmiş ve kaldırılmış kayıtları hash + kaynak güncelleme bilgileriyle artımlı işle.
- Geçici site/API hatalarını toplu silme işareti olarak kabul etme; bir kaynağın eksilmesi ile doğrulanmış 404/410/private durumu ayırt edilir.
- İndeks snapshot'ı önce staging dosya/dizinde oluşturulur ve şema/boyut/checksum/URL doğrulaması yapılır. Başarı halinde aktif snapshot atomik olarak değiştirilir. Önceki sağlam sürüm geri dönüş için saklanır.
- Model değiştiğinde eski model vektörleriyle yeni sorgular karşılaştırılmasın; model/indeks uyumluluğu doğrulanır. Değişiklik tam yeniden indeks gerektiriyorsa ayrı, kontrollü bakım işlemi yapılır.

### 4.4 Zamanlanmış görevler

- İlk öneri: Artımlı güncelleme her 2–6 saatte, site ve sunucu yüküne göre; sıklığı Phase 2/6 ölçümlerinde kararlaştır. Yeni makaleler için daha sık hafif metadata kontrolü değerlendirilebilir.
- Cron job kilidi, idempotency, parçalar halinde çalışma, resume/checkpoint, timeout ve backoff zorunludur.
- Hostinger cron süresi ve environment variable davranışı doğrulanır. Tek görevde tam indeks yükü sunucuya bindirilmez.
- Başarısızlık halinde eski sağlam indeksle arama devam eder; güvenli logda hata türü ve sayılar bulunabilir, sorgular veya gizli veriler bulunamaz.
- Cron job kurulumunu ve canlı index değişimini kullanıcı onaylamadan gerçekleştirme.

### 4.5 Veri depolama seçenekleri

Tercih edilen ilk prototip: yerel JSON/JSONL metadata + binary vector snapshot. MySQL zorunlu değildir. Üretimde gerekirse mevcut hosting kapsamında uygulamaya özel MySQL veritabanı metadata, job state ve source mapping için kullanılabilir; index snapshot disk üzerinde ayrı tutulabilir. JSON'da uzun Float32 dizileri saklayarak şişirmemeye dikkat et. Manuel DB erişimi, şema migrasyonu ve disk kalıcılığı Phase 1'de doğrulanır. WordPress veritabanını değiştirme.

---

## 5. API ve arayüz sözleşmesi

### 5.1 Önerilen API

**POST /api/search**

Request:

```json
{
  "query": "Ekzon 44 klinik araştırmaları",
  "locale": "tr",
  "limit": 5
}
```

Response (temsili boş sonuç):

```json
{
  "status": "no_results",
  "locale": "tr",
  "mode": "hybrid",
  "results": []
}
```

Başarılı yanıtta her sonuç aşağıdaki alanları içerir:
- id, type, locale, title, description, url
- updatedAt ve nctIds (yalnızca kaynakta mevcutsa)
- isLanguageFallback (İngilizce alternatifse true)

Kullanıcıya ranking score, vektör veya iç uygulama ayrıntısı verilmez. Sabit ve yerelleştirilmiş arayüz mesajları kullanılır. API sözleşmesini sürümle; uygulama içi endpoint ayrıntıları Phase 3'te doğrulanır.

**GET /health**: Genel hazır olma bilgisi; gizli veri, path, env, model dosya içeriği ve sunucu kaynak ayrıntıları yok. Sadece güvenli admin erişimi varsa detaylı sağlık bilgisini ayrı tut.

**HTTP davranışı**
- 400: geçersiz sorgu/dil/istek.
- 429: limit aşıldı; Retry-After mümkünse eklenir.
- 503: geçici servis sorunu; kullanıcıya yerelleştirilmiş mesaj ve normal site arama seçeneği.
- Model kullanılamıyorsa lexical-only sonuçlar kullanılabilir; mod durumu UI'da dürüstçe gösterilir.

### 5.2 Kullanıcı arayüzü

- Ana tasarım önerisi: DMDWarrior AI için bağımsız arama sayfası ve isteğe bağlı küçük sağ-alt-köşe açılır panel.
- Önerilen marka rengi: #c10000; modern, sade ve DMDWarrior'un mevcut görsel kimliği ile uyumlu.
- Mobil, tablet, masaüstü; açık/koyu tema; Arabic RTL; ekran okuyucu etiketleri, klavye navigasyonu, görünür focus, yeterli kontrast.
- Arama kutusu, seçilen dil, loading durumu, kısa sonuç listesi, içerik türü ve “Read more” karşılığı.
- Sonuçlar gerçek DMDWarrior URL'lerine bağlanmalı; kullanıcının açık seçimiyle tam içerik açılır.
- Chat geçmişi, kayıt oluşturma, avatar, gereksiz sohbet animasyonu veya zorunlu kullanıcı hesabı yok.
- Script yalnızca gerektiğinde yüklenmeli; modelin büyük dosyaları ziyaretçinin tarayıcısına indirilmemeli.
- Ana sayfaların Lighthouse ve Core Web Vitals metrikleri gerilememeli. Özellikle mevcut WordPress sayfalarının TBT/INP, CLS ve LCP etkisini ölç.
- Tıbbi uyarı tüm dillerde kısa ve görünür olmalı: “DMDWarrior AI yalnızca yayımlanmış DMDWarrior içeriklerine yönlendirir. Tıbbi tavsiye vermez.”
- Acil sağlık durumuna işaret eden sorgularda arama sonuçlarının tıbbi yönlendirme olmadığı açıkça belirtilir ve yerel acil sağlık hizmetlerine başvurma konusunda genel, yerelleştirilmiş kısa bir uyarı gösterilir. Sistem teşhis veya aciliyet kararı vermez.

### 5.3 Deployment önerisi

- İlk test: local.
- Kullanıcı onayından sonra: bağımsız staging subdomain (öneri: ai.dmdwarrior.com; gerçek DNS kullanılabilirliği doğrulanacak).
- Üretim: ayrı Node.js uygulaması. Nihai URL, kullanıcı onayı ve Hostinger yönlendirme imkânına bağlı; önceden /ai/ altında çalışma garantisi verilmez.
- WordPress entegrasyonu: küçük kontrollü embed/widget; ana WordPress kodunu veya SEO yapılandırmasını değiştiren ağır eklenti yok. CORS yalnızca doğrulanan gerekli origin'lere izin verir.
- Ana uygulamalar (Clinical Trials, Dictionary, Exon Tool) bağımsız kalır; AI arızası onların çalışmasını engellemez.
- Mevcut canonical, hreflang, slug, redirects, sitemap, Rank Math ve TranslatePress üretim ayarları aynen korunur. Dinamik arama sonucu sayfalarını sitemap'e ekleme; indexleme/noindex kararını Phase 5'te açıkça doğrula.

---

## 6. Gizlilik, güvenlik ve işletme şartları

- Tüm public endpoint'lerde JSON schema validation, boyut/karakter limiti, rate limiting, maximum concurrency, timeout ve güvenli hata mesajı.
- İlk öneri: sorgu uzunluğu 250 Unicode karakter ve liste limiti 5. Rate limit ve burst değerleri yük testi ve gerçek ziyaretçi davranışıyla belirlenir; proxy arkasında doğru IP güven sınırı doğrulanır.
- API anahtarları gerekiyorsa sadece yönetim endpoint'leri için ve server-side. Genel kullanıcı sorguları için ücretli API yok.
- CORS tek başına güvenlik kontrolü değildir; HTTP method ve content type, XSS, SQL injection, SSRF, open redirects, dependency audit ve DoS senaryoları kontrol edilir.
- Veritabanı erişiminde least privilege, parameterized statements; WordPress bağımsız ve salt okunur kaynak.
- Arama sorguları sağlık bilgisi veya genetik veri içerebilir. Ham sorgu, IP + sorgu eşleşmesi, oturum geçmişi, URL query string içinde sağlık sorusu, kişisel tanımlayıcı ve üçüncü taraf analitik aktarımı yok. POST body; response Cache-Control: no-store ve gerekli gizlilik kontrolleri.
- Reverse proxy/hosting access log ve error logging ayarlarında request body capture olmamalı; doğrulanamıyorsa kullanıcıya raporla. Kullanıcı sorguları için persistent cache yok. İsteğe bağlı kısa ömürlü in-memory cache ancak kişisel veri risk değerlendirmesi sonrası; ilk aşamada kapalı.
- Sorgu ve sonuç verileri kaynak indeksleme için kullanılan açık web içeriğinden ayrılır. Analytics istenirse yalnızca toplulaştırılmış request count, gecikme, boş sonuç oranı, dil ve hata sayısı gibi hassas olmayan metrikler kullanılır; üçüncü taraf analytics entegrasyonu zorunlu değildir.
- Yeni bağımlılıkların lisansı doğrulanır, lockfile kullanılır, güvenlik güncellemeleri planlanır. Lisans bildirimi tutulur.
- Ücretli hizmet fallback'i yasaktır.
- İçerik indeksi ve yapılandırma yedeği, rollback ve feature kill switch bulunmalıdır.
- Mevcut DMDWarrior hizmetlerinin sağlığı, AI performansından önce gelir.

---

## 7. Geliştirme ve test standartları

Önerilen repository yapısı; Phase 1'de doğrulanıp gerektiğinde aynı kapsamda sadeleştirilebilir:

    dmdwarrior-ai/
      AGENTS.md
      README.md
      PROJECT-SPECIFICATION.md
      PROJECT-STATUS.md
      .env.example
      .gitignore
      package.json
      package-lock.json
      src/
        server/
        search/
        indexer/
          sources/
          normalize/
          validation/
        model/
        security/
        ui/
        locales/
      tests/
        unit/
        integration/
        retrieval/
        security/
      scripts/
        index/
        benchmark/
        verify/
      docs/
        phases/
        deployment/
      local-data/          # Git dışında
      model-cache/         # Git dışında

- Tutarlı Node.js modül sistemi ve hata yönetimi; TypeScript önerilebilir, gereksiz mimari katmanlar ekleme.
- Küçük, test edilebilir modüller; bir kere initialize edilen model ve lazy-load edilen UI.
- Repo'ya büyük model dosyaları, gerçek runtime index, .env veya kullanıcı verisi commit etme.
- Ortam değişkenleri örneği: PORT, DATA_DIR, MODEL_DIR, ALLOWED_ORIGINS, ALLOWED_SOURCE_HOSTS, optional DB_*; tümü placeholder.
- Önerilen komutlar: npm ci, npm test, npm run lint, npm run test:retrieval, npm run benchmark, npm run index:sample, npm run index:verify, npm run start. Desteklenen komutları README'de belgele; henüz uygulanmamış komutları çalışıyor diye raporlama.
- Her test deterministic fixture ile tekrarlanabilir olmalı; canlı siteye aşırı istek gönderilmemeli.
- Her task için değişen dosyalar, test sayısı, geçen/kalan testler ve anlamlı performans ölçümleri kaydedilmeli.
- Git ve deploy işlemlerinde açık kullanıcı onayı şart.

---

## 8. Yedi fazlı uygulama planı

Aşağıdaki fazlar sıralıdır. Her faz sonundaki Gate, ürün sahibinin onayıyla geçilir. Hedefler başlangıç kabul eşikleridir; Phase 1 sonuçlarından sonra ürün sahibiyle kesinleştirilebilir. Herhangi bir başarısızlığı gizleme veya eşikleri sessizce düşürme.

### Phase 1 — Technical Feasibility & Performance Tests

**Amaç:** Sıfır ek maliyetle, mevcut sistemlerin işleyişine zarar vermeden bu mimarinin çalışabilir olduğunu doğrulamak.

**İşler**
- Mevcut projelerden ayrı bir local çalışma alanı ve Node.js runtime sürümünü doğrula.
- Node.js/ONNX uyumluluğu, quantized E5 modeli, lisans, model dosya boyutu ve yükleme süresini ölç. Modeli küçük bir test scriptinde çalıştır.
- Gerçek kaynak adreslerini, izinleri, sitemap/REST ve dil eşlemelerini kontrol et. Gerekiyorsa güvenli export talep et.
- Başlangıçta yaklaşık 100 yayımlanmış temsilî içerik (haber, sözlük, klinik araştırma, araç bilgi sayfası) ve varsa farklı dil sürümleri ile örnek indeks oluştur.
- Basit lexical, semantic ve hybrid yöntemlerini karşılaştır. On dilde en az 10 anlamlı hakemli sorgu/dil (toplam en az 100) hazırla: doğal soru, kesin NCT/ilaç/ekzon, yazım hatası, alakasız sorgu ve dil fallback'i örneklerini kapsasın. Grup ve beklentileri kaydet. Kapsam dışı tıbbi öneri sorguları yalnız uygun bilgi yönlendirmesi veya boş sonuç üretmeli.
- Yerelde warm ve cold start, p50/p95 sorgu süresi, peak RSS/RAM, CPU, model/metadata/vektör boyutu ve farklı eşzamanlılık düzeylerini ölç. Küçük test indeksinden tüm siteye doğrusal ölçek garantisi çıkarma.
- hPanel üzerinden kullanıcı tarafından doğrulanacak kaynak limitleri ve mevcut WordPress/Node.js resource usage baseline'ını raporla. Canlı Hostinger benchmark gerekiyorsa önce ayrı staging uygulaması ve test izni iste; canlı sitelere yük testi yapma.
- Ortamın dış model indirmeyi destekleyip desteklemediğini, önceden yerel hazırlama ve model snapshot transferini değerlendir.
- Ücretsiz alternatifler: CPU quantized model, küçük in-memory KNN, lexical-only fallback; gerekirse model tarayıcıda çalıştırma seçeneğinin indirme boyutu/cihaz yükünü ayrıca raporla. Herhangi bir ücretli alternatifi otomatik uygulama.

**Geçici başarı hedefleri (müzakere edilebilir, sonuç değildir)**
- On dilin her birinde olumlu sorgularda top-5 içinde en az bir alakalı sonuç oranı ≥ %80; toplam başarım ayrıca raporlanır.
- Hakemli kesin NCT ve ekzon vakalarında yanlış kesin eşleşme = 0; ilgisiz sorgularda sayfa uydurma = 0.
- Hedef warm p95 ≤ 1,5 saniye (test makinesinde ve senaryosu açıklanarak, üretim garantisi değildir).
- Hedef tek süreç model + örnek indeks peak RSS ≤ 600 MB; asıl limit mevcut Hostinger boş kapasitesine göre doğrulanmalı ve diğer uygulamalara ayrılmış kapasite korunmalıdır.
- 1, 5 ve 10 eşzamanlı sorgu için benchmark; timeout, hata, kuyruk ve fallback davranışı raporlanır. Üretim concurrency limiti ölçülmeden seçilmez.
- Ücretli runtime API çağrısı = 0; kaynaktan doğrulanmamış URL = 0.

**Teslimatlar**
- `docs/phases/PHASE-1-FEASIBILITY-REPORT.md`
- Model/arama prototipi ve tekrarlanabilir benchmark scripti
- 100+ etiketli test sorguları ve ölçüm çıktısı (kişisel veri yok)
- Kaynak erişim ve hosting uygunluk listesi
- Go/No-Go önerisi, bilinmeyenler ve Phase 2 önerisi

**Gate 1:** Kullanıcı prototip, kaynak ölçümleri ve mimariyi onaylamadan Phase 2 başlamaz. Mevcut barındırma kapasitesi doğrulanamadıysa yalnızca yerel başarı raporla; üretim uygunluğu beklemede kalır.

### Phase 2 — Content Indexing & Data Infrastructure

**Amaç:** Güvenli, güncel, çok dilli kaynak indeksini kurmak.

**İşler**
- Kaynak adapter'ları: WordPress, sitemap/alternate URLs, yayımlanmış HTML ve gerekiyorsa public veri export.
- Normalizasyon, dil eşlemesi, translation group, canonical ve güvenli içerik temizleme.
- Metadata şeması, chunking, versioned vector snapshot, content hashes.
- Full ve incremental index, job checkpoint, dry-run, idempotency, rollback, geçici hataları koruma.
- Gerçek kaynak envanteri (dil ve tür bazında) oluştur; eksik kayıtları editoryal incelemeye çıkar.
- Cron dry-run, işlem gruplarını sınırla; üretim scheduling yalnız son onaydan sonra.

**Kabul kriterleri**
- Test kapsamındaki izinli yayımlanmış kayıtların tamamı içeri alınıyor veya her atlanan kayıt gerekçeli raporlanıyor.
- Draft, admin, private, comment, harici URL ve geçersiz dil kayıtları indekslenmez.
- Aynı indeksleme ikinci kez çalıştığında duplicate yok; ekleme/güncelleme/doğrulanmış kaldırma testleri başarılı.
- Kesilen index işi checkpoint'ten devam eder; hatalı snapshot aktif olmaz; önceki snapshot aranabilir.
- Gerçek ve doğrulanmış URL eşlemeleri korunur; kullanıcı tarafından sağlanmamış veya keşfedilmemiş URL uydurulmaz.

**Teslimatlar**
- `docs/phases/PHASE-2-INDEXING-REPORT.md`
- Kaynak indeks scriptleri, snapshot şeması, metadata ve indeks yönetimi testleri
- Dil/tür bazlı coverage, başarısız kayıt ve güncelleme raporu

**Gate 2:** Kaynak kapsamı ve veri doğruluğu kullanıcı tarafından onaylanır.

### Phase 3 — Multilingual AI & Hybrid Search Engine

**Amaç:** Uygun sayfaları bulan hızlı, ölçülebilir ve güvenli arama API'si geliştirmek.

**İşler**
- Resident model loading, query embeddings, cosine similarity ve lexical ranker.
- RRF veya ölçümle seçilen hybrid ranking, exact match guardrail, synonyms, relevance threshold, language preference, deduplication.
- 10 dilde test corpusunu genişlet ve model/lexical/hybrid sonuçlarını karşılaştır.
- Doğru sonuç skorlarını ölç; alakasız veya düşük güvenli sonuçları ele.
- Arama API sözleşmesi, validation, health, lexical-only fallback ve hata davranışı.
- Sonuçlarda sadece kaynak metin; üretilmiş tıbbi cevap veya dış bağlantı yok.

**Kabul kriterleri**
- 10 dilde Phase 1'de onaylanan retrieval kalite eşiği korunur veya iyileşir.
- Kesin NCT, ekzon aralığı ve ilaç kodu testlerinde farklı tanımlayıcılar karıştırılmaz.
- Alakasız/uygunsuz sorgularda yanlış yönlendirme önlenir; hiç veya az sayıda alakalı sonuç dönmesine izin verilir.
- Model hatasında lexical-only fallback ve mod bildirimi çalışır.
- API en fazla 5 gerçek, tekrarsız sayfa döndürür; unsupported locale, uzun sorgu ve boş sorgu kontrollü hata üretir.

**Teslimatlar**
- `docs/phases/PHASE-3-SEARCH-REPORT.md`
- Search API, arama motoru, retrieval testleri ve dil bazlı ölçüm raporu

**Gate 3:** Arama kalitesi ve API çıktısı kullanıcı tarafından onaylanır.

### Phase 4 — Clinical Trials, Dictionary & Exon Tool Integration

**Amaç:** DMDWarrior'un bağımsız araç ve veri kaynaklarını tek arama deneyimine dahil etmek.

**İşler**
- Her uygulamanın mevcut yayımlanmış data/URL yapılarını salt okunur doğrula.
- Clinical Trials Hub: NCT, study title, sponsor, trial status ve modifiye tarihi yalnızca yayımlanmış ve doğrulanmış alanlardan. Eski kayıtların güncelliği etiketi korunur; AI yeni uygunluk veya kayıt durumu tahmini yapmaz.
- Dictionary: term, definition excerpt, locale, real link.
- Exon Tool: yalnızca aracın doğrulanmış sayfası ve yayımlanmış ilgili bilgi bağlantıları; mutasyon analizi araca bırakılır.
- Her kaynak için mock/fixture, gerçek public sample ve data contract testleri.
- News/article sonuçları ile uygulama sonuçlarını birleştir; ilgili içerik türüne göre sıralama ayarlanır.

**Kabul kriterleri**
- Her üç uygulama 10 dilde mevcut oldukları gerçek URL kapsamı ile bulunabilir; olmayan dil sürümü açık fallback ile sunulur.
- Mevcut JSON, URL, iş mantığı, normal arama/araç işleyişi, SEO ve deployment etkilenmez.
- Klinik araştırma verilerinden yeni hasta uygunluk kararı türetilmez; NCT doğru sayfayı açar.
- Bozuk veya erişilemeyen kaynaklar diğer içerik türlerinin çalışmasını engellemez.

**Teslimatlar**
- `docs/phases/PHASE-4-INTEGRATION-REPORT.md`
- 3 kaynak adapter'ı veya doğrulanmış public-index yöntemi, integration testleri, coverage raporu

**Gate 4:** Kullanıcı entegrasyon doğruluğunu ve kaynak izinlerini onaylar.

### Phase 5 — User Interface & WordPress Integration

**Amaç:** 10 dilde marka uyumlu, sade ve erişilebilir kullanıcı deneyimi.

**İşler**
- AI arama sayfası ve lightweight widget prototipi.
- 10 locale dosyası, fallbacks, Arabic RTL, tema, loading/no-results/error states.
- Result cards: title, kısa mevcut açıklama, type, link ve varsa kaynak update date.
- Erişilebilirlik, responsive tasarım, klavye navigasyonu, boş durumlar.
- WordPress embed yöntemini staging'de göster; live theme/plugin dosyalarına izinsiz dokunma.
- Widget lazy-loading ve mevcut sayfa performans karşılaştırması.
- SEO kontrol planı: arama sonucu URL'leri indekslenmesin; mevcut URLs/canonical/hreflang bozulmasın.

**Kabul kriterleri**
- 10 dilin tamamında hiçbir görünür eksik çeviri yok; Arapçada doğru RTL.
- 320 px ve üzeri mobil, tablet ve masaüstünde yatay taşma veya örtüşme yok; klavye ile kullanılabilir.
- 3–5 sonuç hedefi; yalnızca gerçek içerik varsa daha az olabilir.
- Tıbbi uyarı görünür; arama sonuçları dışında kişiselleştirilmiş tıbbi tavsiye yok.
- Kullanıcı deneyimi ana sayfanın yayına açık özelliklerini, mevcut linkleri ve SEO'yu değiştirmez; üretim performans etkisi ölçülür.

**Teslimatlar**
- `docs/phases/PHASE-5-UI-REPORT.md`
- UI kaynak kodu, locale dosyaları, staging preview, responsive/accessibility test sonuçları

**Gate 5:** Kullanıcı tasarımı ve WordPress yerleşimini onaylar.

### Phase 6 — Security, Privacy & Performance Optimization

**Amaç:** Üretime hazırlık; mevcut sitelere etkisi minimum, güvenli ve ücretsiz servis.

**İşler**
- Input validation, origin allowlist, SSRF/XSS/SQL injection/doS testleri, rate limit, concurrency, timeout.
- Hassas veri kayıtlarını kontrol et; model sadece lokal inference, query body/log/cache davranışını doğrula.
- Model threads, CPU, RAM, process limits, warm/cold startup, queue/backpressure ölçümü.
- Ayrı staging'de izinli yük testi: Phase 1'e göre normal ve peak sorgu tahmini, kısa testler, abort sınırları ve kurtarma.
- Model/indeks version pinning, dependency audit, snapshot rollback, kill switch ve lexical-only fallback.
- Core Web Vitals ve server resource kıyaslaması. Hostinger hPanel metriklerinde mevcut üretim uygulamalarına ayrılan kapasiteyi koru.
- Cron ve indeksleme aynı anda çalışırken yükü ölç; gerektiğinde tam indekslemeyi yerelde, artımlı işlemleri düşük trafik döneminde yap.
- Mevcut altyapıda 0 USD ek maliyet hedefini doğrula; maliyet doğarsa No-Go veya kullanıcı onaylı ücretsiz tasarım revizyonu.

**Kabul kriterleri**
- Kritik güvenlik bulgusu yok; yüksek önem bulguları çözüldü veya yayını engeller.
- Ham sağlık/genetik sorgu logları ve üçüncü taraf inference aktarımı yapılmadığını testlerle doğrula.
- Kullanıcı onaylı p95, CPU/RAM, hata oranı ve ana site performance budget hedefleri karşılanır.
- Rate limit, kapatma mekanizması, fallback ve snapshot rollback başarılı.
- Yeni ücretli gereksinim yok; uygulama kapanırsa ana site ve araçlar çalışır.

**Teslimatlar**
- `docs/phases/PHASE-6-SECURITY-PERFORMANCE-REPORT.md`
- Güvenlik testleri, resource baseline ve benchmark, maliyet kontrol raporu, risk register, rollback runbook

**Gate 6:** Güvenlik, kapasite ve maliyet kontrolleri eksiksiz onaylanmadan üretim yayını olmaz.

### Phase 7 — Testing, Deployment & Monitoring

**Amaç:** Kullanıcı onayı ile kontrollü yayın ve bakım.

**İşler**
- Uçtan uca regression: tüm diller, tüm kaynaklar, API, UI, empty/error, fallback, cron, rollback, SEO.
- Yayımlanacak repository ve deployment configuration'ı incele; secrets ve model artefaktlarının güvenli taşınmasını doğrula.
- Yalnızca kullanıcı onayı sonrası staging deploy; staging'i doğrula, sonrasında ayrı üretim deployment onayı iste.
- Mevcut DMDWarrior uygulamalarına değişiklik yapmadan Node.js AI servisini yayına al, kullanıcı onaylı WordPress bağlantısı/Widget entegrasyonunu gerçekleştir.
- Artımlı index job kurulumunu ve health kontrollerini doğrula.
- İlk 24–72 saatlik izleme planı: request count, p95 latency, hata, no-result oranı, kaynak tüketimi, job durumu; ham sorgu saklamadan.
- Rollback prosedürünü ve bakım dokümanını teslim et. Kullanıcının kendi indeks yenileme, disable ve yeniden dağıtım işlemlerini yapabilmesini sağla.

**Kabul kriterleri**
- Kullanıcı tarafından onaylanmış canlı URL çalışıyor, 10 dilde end-to-end smoke test geçiyor.
- Kaynak linkleri gerçek ve ulaşılabilir, güncel indeks kullanılabiliyor.
- Ana site ve üç araç etkilenmiyor; performans bütçesi korunuyor.
- Cron başarı/failure, canlı fallback, rollback ve kill switch doğrulandı.
- Lansman sonrası izleme planı, değişen dosyalar, sürüm/commit (onay varsa), bağımlılıklar ve bilinen sınırlamalar kayıtlı.
- Ek ücretli servis kullanılmadı.

**Teslimatlar**
- `docs/phases/PHASE-7-DEPLOYMENT-REPORT.md`
- `docs/deployment/DEPLOYMENT.md`
- `docs/deployment/ROLLBACK.md`
- `docs/deployment/MAINTENANCE.md`
- Son test raporu, public URL (gerçekten yayındaysa), işletme kontrol listesi

**Gate 7:** Ürün sahibi yayın ve final kabulü onaylar. Yedi faz tamamlanır; yeni faz otomatik açılmaz.

---

## 9. Faz raporu ve checkpoint şablonu

Her faz tamamlanınca ismi belirlenen rapor dosyası şu başlıkları içermeli:

1. Phase, date, status (NOT STARTED / IN PROGRESS / BLOCKED / READY FOR REVIEW / APPROVED).
2. Scope completed — tamamlanan ve tamamlanmayan işler.
3. Changed files — gerçek dosya yolları.
4. Evidence — çalıştırılan komutlar; test pass/fail sayıları; benchmark ortamı, örneklem, model sürümü ve ölçümler.
5. Acceptance criteria — PASS/FAIL/PENDING ve gerekçe.
6. Risks and limitations — tespit edilen sorunlar, doğrulanmamış varsayımlar.
7. Cost — yeni ücretli servis/abonelik gereksinimi; varsa durdur.
8. Security/privacy impact.
9. Deployment/Git state — commit, push ve deploy durumları; yapılmadıysa açıkça yaz.
10. Recommended next action — kullanıcı kararı gerektiren sorular.
11. **STOP — Await explicit product owner approval before advancing.**

PROJECT-STATUS.md en son fazı, güncel checkpoint'i, onay durumunu, tamamlanan işleri, bekleyen testleri, bilinen sorunları ve sonraki güvenli adımı saklamalı. Bu dosya tek başına kullanıcı onayı sayılmaz; gerçek kullanıcı onayı gerekir.

---

## 10. Açık kararlar ve Phase 1'de istenecek bilgiler

Aşağıdakiler gereksinimdir, henüz doğrulanmış mevcut sistem bilgileri değildir:

- Gerçek Hostinger plan adı, Node.js sürümleri, RAM/CPU/process limitleri ve mevcut kullanım grafikleri.
- DMDWarrior'da son 30 günlük tahmini eşzamanlı kullanıcı ve arama trafiği. Aylık sayfa görüntüleme sayısı tek başına API yükü tahmini değildir.
- Gerçek WordPress sitemap, REST davranışı, dil URL kodları, hreflang ve mevcut içerik sayısı.
- Clinical Trials Hub, Dictionary ve Exon Tool'un yayımlanmış data ve route yapıları; mevcut repo erişim şekli.
- Yerel geliştirme makinesinin OS, RAM, CPU ve disk imkânı.
- Hedef test subdomain'i, uygulamanın bağımsız subdomain veya ana domain altındaki yol olarak yayınlanma seçenekleri.
- MySQL kullanımı gerçekten gerekli mi? Kalıcı disk/snapshot aktarımı ve cron koşulları.
- Üretim performans budget'ı ve staging test izni.

Gizli kimlik bilgileri bu dokümana yazılmayacaktır.

---

## 11. Maliyet politikası ve teknik riskler

| Kalem | Hedef |
|---|---|
| Üretim model inference | 0 USD ek ücret (local CPU) |
| API / yazılım kütüphanesi | 0 USD ek ücret |
| Veri ve index depolama | Mevcut hosting kapasitesi dahilinde |
| GitHub ve deployment | Mevcut hesap/paket limitleri dahilinde |
| Cron | Mevcut hosting desteği dahilinde |
| Yeni sunucu, GPU, premium plugin | Gerekmemesi hedefleniyor |

Bu hedef mevcut ChatGPT/OpenCode geliştirme kullanım limitleri ve mevcut hosting ücretini ortadan kaldırmaz. Ek maliyet sıfır hedefi, kapasite testlerinin başarılı olması halinde geçerlidir. OpenCode yalnızca geliştirme içindir. Model ve indeks boyutu, sunucu CPU/RAM, eşzamanlı sorgular, Native ONNX runtime uyumu, Hostinger dosya kalıcılığı ve job süreleri başlıca risklerdir.

Ücretsiz Cloudflare Workers AI gibi kota tabanlı hizmetler ilk tercih değildir. Gerekirse yalnızca alternatif değerlendirme olarak; kota, gizlilik, üçüncü tarafa sorgu aktarımı ve maliyet riskleri kullanıcıyla ayrıca görüşülmeden kullanılmaz.

---

## 12. Resmî teknik referanslar

Bu linkler teknik tasarım için referanstır; OpenCode uygulama sırasında ilgili sürümleri, lisansları ve mevcut limitleri yeniden doğrulamalıdır.

- OpenCode providers: https://opencode.ai/docs/providers/
- E5 model card: https://huggingface.co/intfloat/multilingual-e5-small
- ONNX / Transformers.js model variant: https://huggingface.co/Xenova/multilingual-e5-small
- Transformers.js: https://huggingface.co/docs/transformers.js/en/index
- Transformers.js pipelines: https://huggingface.co/docs/transformers.js/en/api/pipelines
- WordPress REST Posts: https://developer.wordpress.org/rest-api/reference/posts/
- TranslatePress SEO Pack / multilingual sitemaps: https://translatepress.com/docs/addons/seo-pack/
- Hostinger Node.js hosting: https://www.hostinger.com/support/node-js-hosting-options-at-hostinger/
- Hostinger Node.js app deployment: https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/
- Hostinger Node.js limits: https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/
- Hostinger Node.js cron: https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/

---

## 13. OpenCode'da ilk kullanılacak komut / prompt

Aşağıdaki metni, bu belgeyi proje dizininde PROJECT-SPECIFICATION.md olarak bulundururken OpenCode'a ver:

> PROJECT-SPECIFICATION.md dosyasını tamamen oku. Bu belge DMDWarrior AI projesinin ana kapsamı ve zorunlu çalışma kurallarıdır. Yedi fazı aynen koru. Öncelikle mevcut çalışma ortamını salt okunur incele; Phase 1 için ayrıntılı bir başlangıç planı, ihtiyaç duyulan erişimler, doğrulanması gereken bilgiler, test yaklaşımı ve maliyet risklerini Türkçe raporla. Yalnızca Phase 1 kapsamındaki yerel prototip ve testleri yap; izinsiz repo oluşturma, mevcut dosyaları değiştirme, commit, push, deploy, DNS veya canlı veri değişikliği yapma. Ücretli API ya da servis kullanma. Phase 1 raporunu ve PROJECT-STATUS.md dosyasını hazırla. Kabul kriterlerini gerçek test sonuçlarıyla değerlendir ve kullanıcı onayını bekle. Sonraki faza otomatik geçme.

**End of specification — 7 phases only.**

> **Ürün sahibi onaylı kapsam ekleri:** Phase 8 (Conversational AI Experience & Multilingual SEO) ve Phase 9 (Automated Knowledge Synchronization & Advanced Search Intelligence; 30 Aralık 2026 onayı) bu belgenin 7 orijinal fazının üzerine eklenen onaylı uzantılardır. Phase 9 kapsamı: 10 dilde onaylı yeni H1 (`AI-Powered Duchenne Information Assistant` ve karşılıkları; SEO metadata değişmez), `DATA_DIR`/`MODEL_DIR` uyumlu kalıcı artımlı içerik senkronizasyonu, durable pending state, periyodik uzlaştırma, kaynak korumalı zaman bütçesi, LAST_GOOD snapshot kurtarma + hot reload, güvenli içerik kaldırma/redirect doğrulama, non-destructive seed, log rotasyonu/izleme, deterministik query intent + kaynak seçimi, güvenli kaynak pasajı (`excerpt`), 10 dilde takip önerileri ve kompakt kaynak filtreleri (`sourceType`). Ek aylık maliyet 0 USD; ücretli API/servis/LLM/yükseltme yok; canlı WordPress ve diğer DMDWarrior uygulamaları değiştirilmez; canlıya yük testi yapılmaz; Phase 10+ yasaktır. Ayrıntılar `docs/phases/PHASE-9-PLAN.md` ve uygulama raporundadır.
