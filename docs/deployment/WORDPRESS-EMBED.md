# WordPress Embed — DMDWarrior AI Widget (Phase 5/8)

> **Durum:** Phase 5 widget'ı Gate 5 onayıyla canlıya alındı; Phase 8 konuşma odaklı asistan UI'ı ve Header & Brand Consistency Refinement Gate 8 koşullu onayı sonrası canlıya deploy edildi (son commit `f733a0f`, Hostinger otomatik deploy, 30 Aralık 2026; canlı smoke 67/67 PASS, canlı header 10/10 PASS). Bu kılavuz **staging / prototip** yerleşimi içindir; canlı WordPress tema, plugin veya sayfalarına izinsiz dokunulmaz. Gerçek WordPress sayfasına ekleme için ayrı staging sayfası + CWV/erişilebilirlik testi ve açık onay gerekir.

## 1. Yöntem: tek Custom HTML bloğu (tema/plugin değişikliği yok)

WordPress editöründe bir **Custom HTML** bloğu eklenir:

```html
<div
  data-dmdwarrior-ai
  data-locale="tr"
  data-lazy="interaction"
  data-theme="auto"
></div>
<script src="https://ai.dmdwarrior.com/embed/loader.js" defer></script>
```

- Tema/plugin dosyası, `functions.php`, `.htaccess` veya mevcut sayfa içeriği değiştirilmez; yalnızca sayfaya bir HTML bloğu eklenir.
- Yüklenen script `defer` ile gelir ve **sayfa yüklenirken yalnızca küçük loader'ı** (`/embed/loader.js` ~7,4 KB raw + `/embed/launcher.css` ~2,2 KB raw + küçük orijinal favicon launcher simgesi) indirir.
- Görünen başlangıç düğmesi (launcher) loader içinde oluşturulur; tam asistan CSS'i, JS modülleri (`ui-app.js`, `ui-core.js`, `conversation-core.js`) ve seçili dil dosyası **ancak ziyaretçi düğmeye tıklayınca** yüklenir (veya `data-lazy="visible"` seçilirse widget görünür alana yaklaşınca). Tıklama sonrası deneyim karşılama ekranı + konuşma balonları + kaynak kartları + takip composer'ı + New Conversation içerir.

## 2. Nitelikler (attributes)

| Nitelik | Değerler | Varsayılan | Açıklama |
|---|---|---|---|
| `data-dmdwarrior-ai` | boş / herhangi bir değer | — | Widget yerleşim noktasını işaretler (zorunlu). |
| `data-locale` | `en`, `tr`, `zh`, `hi`, `es`, `fr`, `de`, `pt`, `ru`, `ar` (veya `tr-TR` gibi bölgesel kod) | Sayfa `lang` → tarayıcı dili → `en` | Widget arayüz dili. `ar` otomatik RTL. |
| `data-lazy` | `interaction` (varsayılan) veya `visible` | `interaction` | `interaction`: tıklama/Enter ile yükle. `visible`: görünür alana 200px yaklaşınca önceden yükle. |
| `data-theme` | `auto`, `light`, `dark` | `auto` | `auto` sistem temasını izler; `light`/`dark` sabitler. |
| `data-label` | serbest metin | dile göre launcher metni | Loader düğmesinde özel etiket (isteğe bağlı). |

Aynı sayfada birden fazla widget olabilir; her biri kendi diliyle bağımsız başlatılır, ortak CSS/JS en fazla bir kez yüklenir.

## 3. Staging preview (yerel / aynı origin)

`npm run start` (veya testteki gibi `buildRuntime`) ile yerel sunucu çalıştırın:

- Mock WordPress sayfası: `http://127.0.0.1:3000/preview/wordpress`
- Türkçe widget: `http://127.0.0.1:3000/preview/wordpress?locale=tr`
- Arapça RTL widget: `http://127.0.0.1:3000/preview/wordpress?locale=ar`
- Bağımsız landing sayfası (tüm diller + dil seçici): `http://127.0.0.1:3000/` (English), `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar` (RTL). Eski `?locale=tr` istekleri 301 ile `/tr` adresine yönlendirilir.

Yerel preview sayfasında mevcut sayfa yapısını taklit eden `<link rel="canonical">` ve `hreflang` etiketleri bilinçli olarak konur; widget yüklendikten sonra bu etiketlerin değişmediği tarayıcı testiyle doğrulanır (`scripts/verify/ui-browser-audit.mjs`).

## 4. Gerçek WordPress'te canlıya geçiş için ön koşullar

1. **Gate 5 onayı** (tasarım + yerleşim, onaylandı) ve **Gate 6** güvenlik/CORS onayı + **Phase 6 kodu deploy edildi** (canlı smoke 43/43 PASS; CORS preflight 204/403, ACAO, strict CSP doğrulandı).
2. **CORS allowlist (canlıda aktif):** WordPress sayfası `https://dmdwarrior.com` üzerindeyken widget `https://ai.dmdwarrior.com/api/search` (JSON POST, `Content-Type: application/json`) ve `/ui/locales/*.json` / modül JS isteklerini **cross-origin** yapacaktır. Canlı `ALLOWED_ORIGINS=https://dmdwarrior.com` için tam eşleşmeli CORS + `OPTIONS` preflight + gerekli `Access-Control-Allow-*` başlıkları doğrulandı; wildcard/path/http origin kabul edilmez.
3. **Staging WordPress sayfası:** Canlı sayfalara dokunmadan ayrı bir staging sayfasında Custom HTML bloğu ile 10 dil, mobil/desktop, performans ve erişilebilirlik kontrolü (henüz yapılmadı).
4. **Performans ölçümü:** Gerçek staging sayfasında widget öncesi/sonrası Core Web Vitals ve sayfa yükü karşılaştırması; lazy loader'ın FCP/LCP'yi bozmaması (Phase 7).

Yukarıdaki maddeler tamamlanmadan canlı WordPress'e embed eklenmemelidir. Phase 6 kodu canlıda; statik dosyalar `web/` altından Express ile güvenlik başlıklarıyla sunuluyor; launcher stilleri strict CSP uyumlu harici `launcher.css` dosyasından gelir (inline stil yok).

## 5. SEO ve gizlilik notları

- **Phase 8 indeks politikası:** Yalnızca 10 dildeki landing sayfaları (`/` + `/tr`, `/zh`, `/hi`, `/es`, `/fr`, `/de`, `/pt`, `/ru`, `/ar`) indekslenebilir (`X-Robots-Tag: index, follow`, meta `index, follow`); `/api/*`, `/health`, `/preview/wordpress`, `/embed/*`, `/ui/*`, `/robots.txt`, `/sitemap.xml` ve 404 noindex kalır. `/robots.txt` yalnız `Allow: /` + `Sitemap:\u00a0https://ai.dmdwarrior.com/sitemap.xml` içerir; public noindex URL'lerini `Disallow` ile engellemez, böylece crawler `X-Robots-Tag: noindex` başlığını okuyabilir. `sitemap.xml` tam 10 canonical URL içerir. Widget'ın eklendiği WordPress sayfası kendi SEO ayarlarını korur.
- Arama **POST /api/search** ile yapılır; sonuç URL'si, sohbet URL'si veya query parametresi oluşturulmaz; `history.pushState` kullanılmaz.
- Widget mevcut sayfanın canonical/hreflang etiketlerine, URL'sine veya `<head>` içindeki diğer etiketlere dokunmaz; yalnızca kendi harici `<link>/<script>` düğümlerini ekler.
- Sonuç kartları yalnızca API'den gelen yayımlanmış DMDWarrior sayfalarını gösterir; bağlantılar `https://dmdwarrior.com/` dışına çıkamaz (istemci tarafında da doğrulanır).
- **Gizlilik:** Widget sohbet/sorgu/kişisel veriyi hiçbir yerde saklamaz; widget modunda `localStorage` dahi kullanılmaz. Bağımsız sayfada yalnızca onaylı `ddw-theme` (`light|dark|system`) anahtarı `localStorage`'a yazılabilir; sohbet geçmişi/bağlam yalnızca sayfa belleğindedir, New Conversation / sayfa yenileme / dil değişimi ile silinir. Çerez/analytics/sessionStorage/IndexedDB yoktur; ham sorgu loglanmaz. Tüm metinler `textContent`/DOM API ile yazılır (HTML enjeksiyonu yok).
- Asistan yanıtları yeni üretken model kullanmaz: yalnızca API sonucundaki yayımlanmış açıklamadan kısa alıntı + en fazla 5 kaynak kartı; kaynak yetersizse açıklama ister. Tıbbi öneri/teşhis/uygunluk kararı vermez; `medical_advice` uyarısı korunur.

## 6. Erişilebilirlik ve tema

- Klavye: `Tab` ile skip link, tema seçici, 10 dil linki, merkezi textarea, gönder oku ve 4 konu kartına ulaşılır; `Enter` gönderir, `Shift+Enter` satır sonu ekler (IME desteği); New Conversation karşılama ekranına dönüp odağı yazma alanına verir.
- `role="log"` + `aria-live="polite"` konuşma bölgesi; yükleme `role="status"` + spinner; hata/tıbbi uyarı `role="alert"`; kalıcı kompakt tıbbi uyarı `role="note"`; görünür odak halkaları, 44–48px hedefler, `prefers-reduced-motion` ve `prefers-contrast` desteği; mobilde composer ekranın altında sabit.
- Tema: Light/Dark/System seçici; bağımsız sayfada `ddw-theme` ile hatırlanır (izinli tek depolama), widget'ta `data-theme` / seçici bellek içinde çalışır. Orijinal DMDWarrior açık/koyu logoları tema ile değişir; favicon/asistan simgesi orijinal ekten yalnızca boyutlandırıldı. Marka ana rengi `#c10000`; CSS tamamen `.ddw-*` kapsamlıdır, WordPress stilini etkilemez.

## 7. Geri alma

Custom HTML bloğunu kaldırmak yeterlidir. Tema/plugin dosyalarında değişiklik olmadığı için ek geri alma işlemi gerekmez. Acil durumda `KILL_SWITCH=true` API'yi kapatır (widget lokalize hata gösterir); ayrıntı: `docs/deployment/ROLLBACK.md`. Phase 8'de `localStorage` yalnızca bağımsız sayfada `ddw-theme` için kullanılır; widget'ın kaldırılması/geri alınması ek veri temizliği gerektirmez.
