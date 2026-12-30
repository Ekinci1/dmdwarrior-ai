# Phase 1 — Kaynak Erişim ve Hosting Uygunluk Listesi

- **Tarih:** 30 Aralık 2026 (Phase 3 güncellemesi)
- **Durum:** Kaynak erişimi doğrulandı; aktif indeks envanteri **9.150 içerik** (ürün sahibi kararıyla 80 WP sayfası — Home/Contact/Privacy vb. — `wp_page_excluded_by_owner` ile hariç; Phase 2'deki 9.230 içerikten 80'i çıkarıldı). **Hosting uygunluğu PENDING** (RAM/CPU/cron/disk limitleri hPanel'den bekleniyor; Node 24 desteği kullanıcı tarafından onaylandı).
- **Yöntem:** Yalnızca salt okunur, düşük hacimli HTTPS GET istekleri (`dmdwarrior.com`, 400 ms aralık, allowlist, timeout + boyut sınırı). Canlı sistemlerde değişiklik yapılmadı.
- **İlgili artifact:** `docs/phases/artifacts/phase1-source-inventory.json`

---

## 1. Kaynak erişim matrisi

| Kaynak | Erişim yolu | Lokant sayısı | Gerçek URL deseni (doğrulandı) | Dil eşleme | Kimlik doğrulama | Durum |
|---|---|---|---|---|---|---|
| **WordPress** (post; sayfalar hariç) | Sitemap: `sitemap_index.xml` → `post-sitemap1..3.xml`; REST: `/wp-json/wp/v2/posts`; yayımlanmış HTML | **4.180** (418 post × 10 dil) — 8 sayfa × 10 = 80 URL (`page-sitemap.xml`) ürün sahibi kararıyla indekste yok | EN: `https://dmdwarrior.com/{slug}/` · Çeviri: `https://dmdwarrior.com/{lang}/{slug}/` | URL öneki `tr, zh, hi, es, fr, de, pt, ru, ar`; EN öneksiz. `hreflang`: `en-US, tr-TR, zh-CN, hi-IN, es-ES, fr-FR, de-DE, pt-BR, ru-RU, ar` + `x-default` | Yok (public) | **DOĞRULANDI** (sitemap + REST + 2 örnek sayfa: EN & `/tr/`; çeviri başlığı gerçek Türkçe; canonical kendi URL'si) |
| WordPress `page` (Home/Contact/Privacy/About/Apps/Blog/Support/What Can You Do?) | `page-sitemap.xml` | 80 (8 × 10) | — | — | — | **HARİÇ** — `wp_page_excluded_by_owner` (Phase 3 ürün sahibi kararı) |
| **WordPress REST** | `/wp-json/wp/v2/posts`, `/pages` | EN: 418 post + 8 sayfa | `X-WP-Total: 418`; sayfalar: 8 (`About Us`, `Apps`, `Blog`, `Contact`, `Home`, `Privacy Policy`, `Support`, `What Can You Do?`) | **Yalnızca İngilizce** içerik döndürüyor; TranslatePress REST namespace yok (`/wp-json/` namespaces listesinde `translatepress`/`trp` yok) | Yok | **DOĞRULANDI** — çeviriler REST'ten değil, yayımlanmış HTML/sitemap'ten alınmalı |
| **Clinical Trials Hub** | `https://dmdwarrior.com/clinical-trials/sitemap.xml`; sayfa HTML + JSON-LD `MedicalStudy` | 520 (52 çalışma × 10 dil) + 390 hub sayfası (kategori/ülke listeleri) | EN: `/clinical-trials/{slug}` · Çeviri: `/clinical-trials/{lang}/{slug}` (sonda slash yok) | `lang` segmenti: `tr, zh, hi, es, fr, de, pt, ru, ar`; EN öneksiz | Yok | **DOĞRULANDI** (örnek: WVE-N531 FORWARD-53 → NCT04906460; AOC 1044 SAFARI44 → NCT07587242; ELEVIDYS ENVISION → NCT05881408; JSON-LD'de `identifier`, `status`, `sponsor`) |
| **Duchenne Dictionary** | `https://dmdwarrior.com/duchenne-dictionary/sitemap.xml` → 10 dil sitemap'i: `.../sitemaps/{lang}` | 4.060 (406 terim × 10 dil; her dil sitemap'inde 407 loc = kök + 406) | EN: `/duchenne-dictionary/{term}` · Çeviri: `/duchenne-dictionary/{lang}/{term}` | `en, tr, zh, hi, es, fr, de, pt, ru, ar` — iç kodlarla aynı | Yok | **DOĞRULANDI** (her dilde 407 loc; örnek `exon-skipping`; JSON-LD `DefinedTerm`; terim başlıkları çevrili) |
| **Exon Deletion Tool** | `https://dmdwarrior.com/duchenne-exon-deletion-tool/sitemap.xml` | 390 (39 sayfa × 10 dil) | EN: `/duchenne-exon-deletion-tool/…` · Çeviri: `/duchenne-exon-deletion-tool/{lang}/…` (dil kökü dahil; ör. `/tr/exon-44-deletion`) | `tr, zh, hi, es, fr, de, pt, ru, ar`; EN öneksiz | Yok | **DOĞRULANDI** (JSON-LD `WebApplication`; 39 sayfa/dil: kök + ekzon silinmesi sayfaları, ör. `exon-44-deletion`) |
| Diğer (kategori/arşiv) | `category-sitemap.xml` | 70 URL | `/category/...` | — | — | Envanterde `archive`; içerik indeksine alınmamalı |
| `robots.txt` | `https://dmdwarrior.com/robots.txt` | — | Rank Math; `/wp-admin/` disallow; AI eğitim botları bloklu | — | — | **DOĞRULANDI**; sitemap satırları mevcut; koruma aşma yok |

**Toplam sitemap envanteri:** 9.620 benzersiz URL → **aktif içerik envanteri 9.150** (WP makale 4.180 + CT 520 + Dictionary 4.060 + Tool 390); hariç: 80 WP page (ürün sahibi kararı) + 390 hub/arşiv + 70 arşiv URL'si.

### 1.1 Doğrulanan dil URL kodları

| İç kod | WP / TranslatePress URL öneki | Sitemap `hreflang` örneği | CT / Dictionary / Tool URL segmenti |
|---|---|---|---|
| en | (yok) | `en-US` | (yok) |
| tr | `tr` | `tr-TR` | `tr` |
| zh | `zh` | `zh-CN` | `zh` |
| hi | `hi` | `hi-IN` | `hi` |
| es | `es` | `es-ES` | `es` |
| fr | `fr` | `fr-FR` | `fr` |
| de | `de` | `de-DE` | `de` |
| pt | `pt` | `pt-BR` | `pt` |
| ru | `ru` | `ru-RU` | `ru` |
| ar | `ar` | `ar` | `ar` |

**Notlar:**
- İç kodlar (`en, tr, zh, hi, es, fr, de, pt, ru, ar`) ile gözlenen URL segmentleri birebir aynı görünüyor; yine de üretimde URL'ler yalnızca envanterden alınmalı, kodlardan URL üretilmemeli.
- WordPress `<html lang>` çeviri sayfalarında da `en` kalıyor; güvenilir kaynak URL öneki + `hreflang`/`og:locale`.
- İngilizce sayfalarda `hreflang` 10 dil + `x-default` listeleniyor; çeviri sayfalarında da aynı liste mevcut.

### 1.2 Çıkarım kalitesi ve eksikler

| Konu | Bulgu |
|---|---|
| JSON-LD | WP: `Article`/`NewsArticle` (headline, description, datePublished/dateModified); Dictionary: `DefinedTerm`; CT: `MedicalPage` + `MedicalStudy`; Tool: `WebApplication`. Bazı başlıklar İngilizce kalabiliyor (ör. TR sayfada `Article.headline` İngilizce); görünen başlık için `og:title` tercih edildi. |
| Başlık/açıklama | Örnek 100 doc'ta başlık ve meta açıklama 100/100 dolu. |
| Tarihler | Yalnızca WordPress makalelerinde ISO `datePublished`/`dateModified` var (20/100 doc). CT ve Dictionary sayfalarında güvenilir ISO tarih çıkarılamadı (sözlükte "Updated …" metni var; makine-okur değil). `updatedAt` yalnızca kaynakta varsa gösterilir. |
| NCT kimlikleri | CT sayfalarında JSON-LD `MedicalStudy.identifier` güvenilir (30/30 CT doc). WP makale metninde geçen NCT'ler regex ile eklenir (10/10 Viltolarsen makalesi: NCT04060199, NCT04768062). |
| Klinik araştırma güncellik | CT sitemap'inde `lastmod` var (site geneli tarih); sayfa içi "last updated" alanı Phase 2'de doğrulanmalı. |
| Canonical | 100/100 örnek sayfada canonical kendi URL'siyle eşleşti. |
| Çeviri kapsamı | Örneklenen tüm içerik türleri 10 dilde mevcut (WP sitemap sayımı: post+page 426 × 10 = 4.260; CT 52 × 10; Dictionary 406 × 10; Tool 39 × 10). |
| Yorum / login / draft | Sitemap'te yok; kapsam dışı. REST yalnızca yayımlanmış public içerik döndürüyor. |

### 1.3 Güvenli export gerektirebilecek durumlar

Bu oturumda hiçbir engelleme (403/429/CAPTCHA) görülmedi. Ancak ileride (tam site indeksleme Phase 2'de) aşağıdakilerden biri olursa zorlamadan ürün sahibinden güvenli export istenmeli:
- REST/sitemap/HTML isteklerinin rate limit veya erişim engeline takılması,
- Clinical Trials / Dictionary / Exon Tool için yayımlanmış veri/URL eşlemelerinin HTML'den güvenilir çıkarılamaması,
- TranslatePress çevirilerinin tamamının HTML'den alınamaması,
- Klinik araştırma güncelleme tarihi/status gibi alanların yalnızca iç veritabanında bulunması.

Export içinde özel runtime dosyaları, kimlik bilgileri, hasta verisi veya kullanıcı yorumları olmamalı; yalnızca yayımlanmış sayfa alanları (URL, başlık, açıklama, tarih, NCT, dil) yer almalı.

---

## 2. Hosting uygunluk kontrol listesi

### 2.1 Gözlemlenen durum

| Kontrol | Bulgu | Durum |
|---|---|---|
| `ai.dmdwarrior.com` erişilebilirliği | HTTPS GET → HTTP 200; `Server: LiteSpeed`; `Content-Type: text/html; charset=UTF-8`; ~42,6 KB; `meta robots noindex`; `<html lang="tr">`; başlık "Çok yakında" (placeholder sayfa) | Yayında (placeholder) |
| Node.js uygulaması | Ürün sahibi (30 Aralık 2026): Phase 1 commit/push sonrası `ai.dmdwarrior.com` kendisi tarafından GitHub'a bağlanıp yüklenecek. Bu oturumda deploy yapılmadı; subdomain hâlâ statik/LiteSpeed placeholder sunuyor. | Kullanıcı tarafından yapılacak |
| Hostinger plan adı ve limitleri | Ürün sahibi planı "Cloud Professional" olarak bildirdi (spesifikasyonda); RAM/CPU/process/I/O limitleri hPanel'den henüz paylaşılmadı. | **PENDING** |
| Node.js sürüm desteği | Ürün sahibi onayı (30 Aralık 2026): **Node 24 destekleniyor.** | **DOĞRULANDI (kullanıcı bildirimi)** |
| RAM / CPU / process limitleri | Bilinmiyor; yerel ölçüm: cold peak RSS ~450 MB (model + örnek indeks). | **PENDING** |
| Cron limitleri | Bilinmiyor (min aralık, max süre, env var desteği). | **PENDING** |
| Kalıcı disk / snapshot / rollback | Bilinmiyor; ihtiyaç: model-cache (~134 MB) + index snapshot'ları + log/yedek için yazılabilir kalıcı disk. | **PENDING** |
| Outbound ağ | Kurulum sırasında npm/HF erişimi; runtime'da gerekmez (model lokal). | **PENDING** |
| Mevcut kaynak kullanımı | WordPress/Node.js CPU-RAM baseline ve boş kapasite bilinmiyor. | **PENDING** |
| Trafik tahmini | Son 30 gün eşzamanlı kullanıcı/arama verisi bilinmiyor. | **PENDING** |
| Staging yük testi izni | Henüz verilmedi; canlıya yük testi yapılmadı. | **PENDING** |
| MySQL ihtiyacı | Ürün sahibi kararı (30 Aralık 2026): Phase 1–3 için zorunlu değil; JSONL + binary snapshot + manifest kullanılacak. Gerçek ihtiyaç doğarsa ayrı uygulama DB'si (WordPress DB'si değil). | Karar verildi: gerekmiyor |
| Git / repo görünürlüğü | Phase 1 commit + push onaylandı ve yapıldı (`main`, commit `8a0f590`). Repo ürün sahibi tarafından **public** yapıldı; yerel dosyalarda secret/local-data/model-cache bulunmadığı `.gitignore` ve dosya listesiyle kontrol edildi. | Tamam (public repo) |
| Phase 5 arayüz referansı | Ürün sahibi: `https://dmdwarrior.com/duchenne-exon-deletion-tool/` header'ı benzer alınacak; sonra gerekirse düzenlenecek. | Not edildi (Phase 5) |

### 2.2 Ürün sahibinden istenen hPanel bilgileri

Sohbet içinde gizli bilgi paylaşmayın; hPanel ekranındaki değerleri/kısa notları iletmeniz yeterlidir:

1. Plan adı ve **Node.js uygulama desteği**: seçilebilir Node sürümleri (Node 24 var mı? yoksa 22/20?).
2. Uygulama başına **RAM, CPU, process/entry process, I/O** limitleri; hPanel kaynak kullanım grafiklerinden mevcut WordPress + diğer uygulamaların kullanımı ve boş kapasite.
3. **Cron Jobs**: minimum aralık, maksimum çalışma süresi, environment variable davranışı, eşzamanlı cron limiti.
4. **Disk**: kalıcı yazılabilir alan ve dosya kalıcılığı; `model-cache/` (~140 MB) ve `local-data/` için yer; snapshot/rollback/yedek imkânı.
5. **Outbound ağ**: kurulum sırasında npm/Hugging Face erişimi; runtime'da dış ağ gerekmiyor.
6. **`ai.dmdwarrior.com` yapılandırması**: şu an Node app mi, reverse proxy mi, placeholder mı? Node.js uygulaması oluşturulduysa uygulama kökü/start komutu nedir? (Bu oturumda dokunulmadı.)
7. **Trafik**: son 30 günlük tahmini eşzamanlı kullanıcı ve arama yoğunluğu; indeks güncelleme sıklığı beklentisi.
8. **MySQL**: kullanmak istiyor musunuz, yoksa dosya tabanlı snapshot ile devam mı? (Öneri: zorunlu değil; Phase 1–3 için JSON/binary snapshot yeterli. Gerekirse ayrı uygulama DB'si, WordPress DB'si değil.)
9. **Staging test izni**: ileride (Phase 6) `ai.dmdwarrior.com` üzerinde kısa süreli, sınırlı yük testi için ayrı onay; canlı DMDWarrior sitelerine yük testi kesinlikle yapılmayacak.
10. **Yayın yolu tercihi**: bağımsız subdomain Node app (öneri) mi, ana domain altında yol mu? `/ai/` altında çalışma garantisi verilmemeli.

### 2.3 Üretim uygunluğu kararı

- **Yerel:** GO (bkz. `PHASE-1-FEASIBILITY-REPORT.md`).
- **Üretim:** **PENDING** — yukarıdaki limitler doğrulanmadan GO/No-Go verilemez. Özellikle uygulama başına RAM limiti ~450 MB RSS + Node/OS payını karşılamıyorsa, ücretsiz alternatifler (ör. daha küçük model / lexical-only / thread ve bellek optimizasyonu) ürün sahibine sunulur; ücretli yükseltme otomatik yapılmaz.

---

## 3. Bu fazda uygulanan güvenli erişim kuralları

- Yalnızca `https://dmdwarrior.com` (tam host eşleşmesi), GET, manual redirect doğrulaması (max 3), timeout 20–30 s, yanıt boyutu sınırı 3–4 MB.
- İstek hızı: 400 ms aralık (tek worker, ≤ 2,5 istek/s); toplam ~130 canlı istek (keşif + probe + 96 korpus sayfası).
- Açıklayıcı User-Agent: `DMDWarrior-AI-feasibility/0.1 (+https://dmdwarrior.com; low-volume public content check)`.
- İstekler yalnızca kamuya açık içerik URL'lerine; login, admin, arama, form gönderimi, yorum, kullanıcı verisi yok.
- Ham yanıtlar yalnızca `local-data/raw/` altında (git dışı) önbelleklendi; gizli bilgi veya kullanıcı sorgusu saklanmadı.
