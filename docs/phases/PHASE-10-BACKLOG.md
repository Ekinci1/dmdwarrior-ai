# Phase 10 Backlog (fikir/optimizasyon kaydı — Phase 10 başlatılmadı)

> **Durum:** Yalnızca ürün sahibi talebiyle kaydedilmiş majör olmayan iyileştirme/optimizasyon listesidir. **Phase 10 onaylanmadı ve başlatılmadı**; bu dosyadaki hiçbir madde Phase 9 kapsamında uygulanmayacak veya Phase 10 başlamadan ele alınmayacak. Yeni geliştirme kapsamı ancak ayrı ürün sahibi onayıyla açılır.

| ID | Başlık | Kaynak / gerekçe | Öncelik (öneri) | Not |
|---|---|---|---|---|
| P10-01 | Hostinger hPanel RAM/CPU/disk/cron limitlerinin resmi doğrulaması ve izleme | Final pre-deployment §17.5; hPanel/SSH/API erişimi bu ortamda yok | Operasyonel / yüksek | Phase 9 canlı cron/seed onayı öncesi ürün sahibi doğrulaması gerekir; Phase 10 kodu değildir |
| P10-02 | Build RSS tepe noktasını 846 MB'tan daha aşağı indirmek | Full-scale benchmark (9.030 doc / 40.736 chunk) | Orta | Streaming lexical builder, typed-array posting builder, 6 eşzamanlı kayıt okuma ayarı; Hostinger RAM limiti düşükse değerlendirilir |
| P10-03 | Hot reload geçici bellek tepe noktasını (746 MB) azaltmak | Benchmark; eski + yeni snapshot geçici birlikte | Orta | Paylaşılan buffer/offset tabanlı engine geçişi veya düşük trafikte reload |
| P10-04 | Snapshot disk boyutunu küçültmek | Yeni snapshot 158,2 MB; `excerpts.bin` 28,3 MB | Orta | Excerpt sidecar sıkıştırma/opsiyonel sidecar, lexical binary sıkıştırma; retrieval kalitesi değişmeden |
| P10-05 | Lexical/semantic-only fallback kalitesini iyileştirmek | Ana set lexical 81/100 + 6/10; semantic 48/50 exact; ürün modu hybrid | Orta | Model yüklenemezse kaliteyi artıracak ücretsiz yöntemler; hybrid eşikleri korunur |
| P10-06 | Sync job'u ayrı child process ile izole etme / bellek tavanı | Build aynı sync sürecinde; Hostinger limit belirsiz | Orta | `execArgv`, bellek limiti, düşük trafik zamanlayıcı |
| P10-07 | Cron job gözlemini hPanel dışına taşımadan otomatik özet/uyarı | `sync:status` manuel; ücretli APM yok | Düşük | Yalnız dosya tabanlı özet/opsiyonel ücretsiz harici ping; gizlilik kuralları korunur, ham sorgu yok |
| P10-08 | Yeni H1/filtre/follow-up çevirilerinin ana dil konuşuru incelemesi | 10 dil çevirisi editoryal inceleme bekliyor | Orta | Ürün sahibi/çevirmen incelemesi; kod değişikliği gerektirmeyebilir |
| P10-09 | Gerçek WordPress staging embed + CWV ölçümü | Önceki fazlardan devam eden operasyonel iş | Orta | Ayrı staging sayfası ve açık onay gerekir; canlı WordPress'e dokunulmaz |
| P10-10 | Tanımlı staging ortamında yük testi | R-03; canlıya yük testi yasak | Orta | Staging hedefi + ayrı onay; sonuçlar hPanel limitleriyle karşılaştırılır |
| P10-11 | Search Intelligence ince ayarı: intent ağırlıkları ve filtre UX | Phase 9 sonrası gözlem; kalite regresyonu yok | Düşük | Yalnız 180+40+25 re-validation ile; yeni LLM/ücretli API yok |
| P10-12 | Excerpt seçimini çok cümleli güvenli bağlam ve kaynak bölüm başlığı ile zenginleştirme | Kaynak temelli yanıt deneyimi | Düşük | Tam cümle/olumsuzlama/≤240 kuralı korunur; yeni üretim yok |
| P10-13 | Cron log/rapor disk tüketimi için ileri saklama politikası | Log rotasyonu mevcut; uzun vadeli arşiv ihtiyacı | Düşük | Mevcut 200 dosya / 30 gün / 5 MB rotasyon yeterli; ihtiyaç halinde genişletme |
| P10-14 | Seed paketini artımlı/yeniden kullanılabilir hale getirme | Seed tek seferlik 55,8 MB; non-destructive import var | Düşük | İlk kurulumdan sonra normal akış cron; yalnız büyük yeniden kurulumlarda fayda |
| P10-15 | Search Console / 24–72 saat izleme ve operasyonel kapanış | Phase 8/9 operasyonel takip | Operasyonel | Ayrı ürün sahibi takibi; kod kapsamı dışı |
| P10-16 | Hostinger uygulama kökü preflight yardımcısı (`hbuilds/current` vs `hbuilds/current/nodejs`) | Final rollout onayı zorunlu kontrolü; hPanel iki yolu gösterebiliyor | Düşük / operasyonel | `APP_DIR`'ı `package.json`+`scripts/index/sync-live.mjs` üzerinden otomatik bulan, salt-okunur bir `scripts/ops/preflight-hostinger.mjs` veya shell yardımcı; yanlış yolu komutlara kopyalama riskini sıfırlar |
| P10-17 | Cron komutunu repo içi tek satırlık wrapper'a taşıma | hPanel Custom Cron komutu uzun ve `DATA_DIR`/`MODEL_DIR`/`APP_DIR` tekrarı içeriyor | Düşük / operasyonel | Wrapper gerçek `APP_DIR`'ı çözer, env'leri merkezi okur ve `sync-live.mjs`'i çağırır; hPanel komutu tek kısa satır olur. Phase 9 canlı rollout tamamlanmadan uygulanmaz |
| P10-18 | Zamanlanmış cron sağlığını tek komutla özetleyen salt-okunur yardımcı | 24–72 saat izleme ve Gate 9 kanıt toplama manuel birden fazla komut gerektiriyor | Düşük / operasyonel | `sync-status` + `last-success` + `cron.log`/boyut + `ACTIVE`/`LAST_GOOD` + retention özetini kompakt JSON/insan-okur çıktı; ham sorgu yok, canlıya yazma yok |

**Kural:** Bu backlog Phase 9 kabul kriterlerini etkilemez ve Phase 9 tamamlanmadan/ürün sahibi Phase 10'u onaylamadan hiçbir maddesi uygulanmaz. Ek aylık maliyet hedefi 0 USD'dir.
