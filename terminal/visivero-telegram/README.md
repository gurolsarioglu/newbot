# İzole Telegram Sinyal Botları (`visivero-telegram`)

Yerel canlı sinyal akışından (`http://127.0.0.1:3200/api/messages`, **salt-okunur**) verileri okuyup **Hammer ailesi hariç 8 botun** her birini **kendi tamamen izole ayrı Node.js sürecinde** Telegram'a ileten bağımsız sistem.

- **`botlar-v1` projesinde hiçbir değişiklik yapmaz**, yeniden başlatmaz, veritabanına veya Binance API limitine dokunmaz (yalnızca tarayıcı gibi yerel `127.0.0.1:3200/api/messages` GET okuması yapar).
- **Tam süreç izolasyonu:** Her bot kendi Node sürecinde, kendi `ayarlar\<bot>.json`, `data\<bot>\state.json`, `status.json`, `bot.lock` ve `bot.log` dosyalarıyla çalışır. Bir botun hata alması, durdurulması veya Telegram 429 yemesi diğer botları hiç etkilemez.

## Dahil Olan 8 Bot (Hammer Ailesi Hariç)

| Bot | Giriş Dosyası | Ayar Dosyası | Başlatıcı |
|---|---|---|---|
| **M1-A** | `bots\m1.cjs` | `ayarlar\m1.json` | `baslat-m1.bat` |
| **M1-A Premium** | `bots\m1-premium.cjs` | `ayarlar\m1-premium.json` | `baslat-m1-premium.bat` |
| **4S** | `bots\4s.cjs` | `ayarlar\4s.json` | `baslat-4s.bat` |
| **4S Sniper** | `bots\4sniper.cjs` | `ayarlar\4sniper.json` | `baslat-4sniper.bat` |
| **1DWS** | `bots\1dws.cjs` | `ayarlar\1dws.json` | `baslat-1dws.bat` |
| **DIV** | `bots\div.cjs` | `ayarlar\div.json` | `baslat-div.bat` |
| **FR** | `bots\fr.cjs` | `ayarlar\fr.json` | `baslat-fr.bat` |
| **V3** | `bots\v3.cjs` | `ayarlar\v3.json` | `baslat-v3.bat` |

## Kurulum ve Çalıştırma

1. Kullanmak istediğiniz botların `ayarlar\<bot>.json` dosyasına BotFather'dan aldığınız `token` değerini yapıştırın (`chatId` boş kalabilir).
2. Başlatın:
   - Tek tek: ilgili `baslat-<bot>.bat` dosyasını çalıştırın.
   - Toplu: `baslat-hepsi.bat` çalıştırın — **yalnızca tokenı girilmiş** ve henüz çalışmayan botları kendi ayrı pencerelerinde başlatır, tokenı boş olanları atlar.
3. `chatId` boşsa Telegram'da ilgili bota `/start` yazın (veya gruba ekleyip `/start` gönderin) — sohbet kimliği otomatik kaydedilir.

## Komutlar (Her Bot İçin Telegram İçinden Bağımsız)
- `/durum` — O botun anlık durumu, kaynak, son tarama, gönderilen/elenen sayıları
- `/durdur` — Sinyal iletimini geçici duraklat (süreç açık kalır)
- `/baslat` — Sinyal iletimini devam ettir
- `/test` — Bağlantı testi

## Yararlı Araçlar ve Seçenekler
- `node lib\kaynak-kontrol.cjs` — Yerel `127.0.0.1:3200` canlı sinyal akışını 8 bot için salt-okunur doğrular
- `durum.bat` (`node lib\durum.cjs`) — Tüm 8 botun PID, token ve gönderim özeti
- `durdur.bat` (`node lib\durdur.cjs [bot]`) — Yalnızca bu klasördeki `bot.lock` PID'lerini durdurur; **`botlar-v1`'e asla dokunmaz**
- `node bots\m1.cjs --dry-run` — Token olmadan yerel akışı okuyup konsola yazar
- `node bots\m1.cjs --gonder-son` — İlk açılışta test amaçlı son 1 sinyali gönderir

## İsteğe Bağlı Filtreler (`ayarlar\<bot>.json`)
- `dedupSec`: Aynı coin+yön+strateji tekrar engeli (sn; `0` = engel yok)
- `onlyStarred`: `true` yapılırsa yalnız `⭐` içeren sinyaller gider (kart sonradan yıldıza yükselirse yakalanır)
- `minBoostPct`: Örn. `1.5` yazılırsa yalnız mutlak boost ≥ %1,5 sinyaller gider
- `onlyStrategies` / `ignoreStrategies`: Örn. FR botunda 10 dk'lık taramayı susturmak için `"ignoreStrategies": ["FR scan"]`
- `onlySymbols` / `ignoreSymbols`: Sembol beyaz/kara liste
