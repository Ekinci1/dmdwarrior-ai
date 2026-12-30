# WordPress Embed — DMDWarrior AI Widget (Phase 5)

> **Durum:** Phase 5 Gate 5 onayıyla canlıya alındı (`https://ai.dmdwarrior.com/`, `/embed/loader.js`, `/preview/wordpress`). Bu kılavuz **staging / prototip** yerleşimi içindir; canlı WordPress tema, plugin veya sayfalarına izinsiz dokunulmaz. Gerçek WordPress sayfasına ekleme için Phase 6 güvenlik/CORS allowlist (`https://dmdwarrior.com`) ve Phase 7 kontrollü yayın gerekir.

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
- Yüklenen script `defer` ile gelir ve **sayfa yüklenirken yalnızca küçük loader'ı** (`/embed/loader.js`, ~9,0 KB raw / ~3,1 KB gzip) indirir.
- Görünen başlangıç düğmesi (launcher) loader içinde oluşturulur; tam widget CSS'i, JS modülleri ve seçili dil dosyası **ancak ziyaretçi düğmeye tıklayınca** yüklenir (veya `data-lazy="visible"` seçilirse widget görünür alana yaklaşınca).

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
- Bağımsız arama sayfası (tüm diller + dil seçici): `http://127.0.0.1:3000/?locale=tr`

Yerel preview sayfasında mevcut sayfa yapısını taklit eden `<link rel="canonical">` ve `hreflang` etiketleri bilinçli olarak konur; widget yüklendikten sonra bu etiketlerin değişmediği tarayıcı testiyle doğrulanır (`scripts/verify/ui-browser-audit.mjs`).

## 4. Gerçek WordPress'te canlıya geçiş için ön koşullar

1. **Gate 5 onayı** (tasarım + yerleşim, onaylandı) ve **Gate 6** güvenlik/CORS onayı + **Phase 6 kodunun deploy edilmesi** (henüz deploy edilmedi; canlı Phase 5 kodu CORS içermez).
2. **CORS allowlist (Phase 6 kodunda hazır):** WordPress sayfası `https://dmdwarrior.com` üzerindeyken widget `https://ai.dmdwarrior.com/api/search` (JSON POST, `Content-Type: application/json`) ve `/ui/locales/*.json` / modül JS isteklerini **cross-origin** yapacaktır. Phase 6 kodu `ALLOWED_ORIGINS=https://dmdwarrior.com` için tam eşleşmeli CORS + `OPTIONS` preflight + gerekli `Access-Control-Allow-*` başlıklarını içerir; wildcard/path/http origin kabul edilmez. Canlı ortamda env'in bu değerde olduğu deploy sonrası doğrulanmalıdır (`curl -H "Origin: https://dmdwarrior.com" -I https://ai.dmdwarrior.com/api/search` preflight: 204 + ACAO).
3. **Staging WordPress sayfası:** Canlı sayfalara dokunmadan ayrı bir staging sayfasında Custom HTML bloğu ile 10 dil, mobil/desktop, performans ve erişilebilirlik kontrolü.
4. **Performans ölçümü:** Gerçek staging sayfasında widget öncesi/sonrası Core Web Vitals ve sayfa yükü karşılaştırması; lazy loader'ın FCP/LCP'yi bozmaması.

Yukarıdaki maddeler tamamlanmadan canlı WordPress'e embed eklenmemelidir. Phase 6 kodu deploy edildiğinde statik dosyalar `web/` altından Express ile ve uygulama güvenlik başlıklarıyla sunulur (Passenger `public/` doğrudan sunumu devre dışı kalır).

## 5. SEO ve gizlilik notları

- `ai.dmdwarrior.com` alt alanı tamamen `noindex` çalışır: tüm yanıtlar `X-Robots-Tag: noindex, nofollow, noarchive`, `/` sayfasında `<meta name="robots">`, `/robots.txt` → `Disallow: /`.
- Arama `POST /api/search` ile yapılır; sonuç URL'si, arama sayfası URL'si veya query parametresi oluşturulmaz; tarayıcı geçmişi değiştirilmez.
- Widget mevcut sayfanın canonical/hreflang etiketlerine, URL'sine veya `<head>` içindeki diğer etiketlere dokunmaz; yalnızca kendi `<style>/<link>/<script>` düğümlerini ekler.
- Sonuç kartları yalnızca API'den gelen yayımlanmış DMDWarrior sayfalarını gösterir; bağlantılar `https://dmdwarrior.com/` dışına çıkamaz (istemci tarafında da doğrulanır).
- Widget hiçbir çerez, `localStorage` veya analitik kullanmaz; sorgu metni loglanmaz. Tüm metinler `textContent` ile yazılır (HTML enjeksiyonu yok).
- Arama sonuçları sayfa yüklendiğinde DOM'da yoktur; yalnızca kullanıcı etkileşiminden sonra istemci tarafında oluşur.

## 6. Erişilebilirlik ve tema

- Klavye: `Tab` ile skip link'e (bağımsız sayfa), dil seçiciye, arama alanına, butona ve örnek aramalara ulaşılır; `Enter` aramayı başlatır; sonuç başlığına odaklanılır.
- `aria-live` durum alanı yükleniyor/sonuç sayısı duyuruları; hata ve tıbbi uyarılar `role="alert"` / `role="note"`.
- Tema: açık/koyu sistem teması + `data-theme` override; odak halkaları, 44–48px dokunma hedefleri, `prefers-reduced-motion` ve `prefers-contrast` desteği.
- Tüm renkler DMDWarrior marka kırmızısı (`#a30000`) ve erişilebilir kontrastlı yüzeylerle tanımlanır; CSS tamamen `.ddw-*` kapsamlıdır, WordPress stilini etkilemez.

## 7. Geri alma

Custom HTML bloğunu kaldırmak yeterlidir. Tema/plugin dosyalarında değişiklik olmadığı için ek geri alma işlemi gerekmez. Acil durumda Phase 6 `KILL_SWITCH=true` API'yi kapatır (widget lokalize hata gösterir); ayrıntı: `docs/deployment/ROLLBACK.md`.
