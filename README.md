# Swinder

Kaydır, eşleş, paylaş. Ana sayfası Tinder gibi, geri kalanı Instagram gibi çalışan sosyal medya uygulaması.

| Sekme | Ne yapar |
|---|---|
| 🔥 Ana sayfa | Hikayeler (emoji tepkisi, "kim gördü" listesi) + Tinder tarzı kart destesi (sürükle / butonlar / klavye okları, süper beğeni, geri al, fotoğraflar arası dokunarak geçiş). Karşılıklı beğenide "Eşleştiniz!" ekranı ve sohbet açılır. |
| 🧭 Keşfet | Kullanıcı, gönderi, konum ve müzik arama, `#konu` ile arama, takip önerileri, kaydırdıkça yüklenen gönderi ızgarası |
| 🎬 Reels | Dikey kaydırmalı video akışı, çift dokun beğen, ses aç/kapat, yorum, DM ile gönder |
| ✉️ Mesajlar | Notlar, yeni eşleşmeler, seni beğenenler, sohbetler (yazıyor..., görüldü, fotoğraf/video, gönderi paylaşımı, sesli mesaj). Mesaja basılı tut: emoji tepkisi, kopyala, geri al; çift dokun: ❤️ |
| 👤 Profil | Gönderi / Reels / arşiv / kaydedilenler (ve beğendiklerim) sekmeleri, takip, yakın arkadaşlar, profil düzenleme, keşif tercihleri, hesap silme |

## Çalıştırma

Statik bir sitedir; derleme gerekmez. Herhangi bir statik sunucuyla açın (ör. `python3 -m http.server`) veya GitHub Pages'e koyun.

- **Gerçek mod:** Firebase (Auth + Firestore) ve Cloudinary kullanır; mevcut koleksiyonlar (`kullanicilar`, `gonderiler`, `kaydirmalar`, `eslesmeler`, `hikayeler`, `bildirimler`, `notlar`) aynen korunur.
  Kullanıcı adları `kullaniciadlari` koleksiyonunda tutulur; bir ad yalnızca bir hesaba ait olabilir. Beğeni, yorum ve bildirimler ada değil hesaba bağlıdır.
- **Demo modu:** `index.html?demo=1` — örnek kullanıcılar ve verilerle, hesap açmadan; veriler tarayıcıda (localStorage) tutulur. Ayarlar menüsünden gerçek hesaba geçilebilir.

## Dosyalar

- `index.html` – uygulama iskeleti
- `css/app.css` – stiller
- `js/app.js` – arayüz ve yönlendirme (`#/home`, `#/explore`, `#/reels`, `#/messages`, `#/profile/<uid>`)
- `js/backend-firebase.js` – Firebase veri katmanı
- `js/backend-demo.js` – demo veri katmanı (aynı arayüz)
- `js/text.js` – `#konu`, `@kişi`, kullanıcı adı ve arama yardımcıları
- `js/audio.js` – ses kaydı, sesli mesaj ve gönderi müziği çalma
- `sw.js` – çevrimdışı önbellek ve bildirimleri gösterme
- `functions/` – telefona bildirim gönderen sunucu parçası (Firebase Cloud Functions)
- `profil.html` – eski bağlantılar için `#/profile`'a yönlendirme

## Telefona bildirim

Kullanıcı bildirimleri **Ayarlar > Telefon bildirimleri** bölümünden açar.

- Uygulama arka planda açıkken bildirimler kurulum gerektirmeden gelir.
- Uygulama **tamamen kapalıyken** de gelmesi için `functions/` bir kez yüklenmelidir. Bunun için Firebase projesi **Blaze** (kullandıkça öde) planında olmalıdır:
  1. Firebase Console > Upgrade > Blaze. Bir bütçe uyarısı da ekleyin.
  2. `npm install`, `npx firebase login`, ardından `npm run deploy:push`. Bilgisayara bir şey kurmamak için [Google Cloud Shell](https://shell.cloud.google.com) kullanılabilir.
  3. İlk yükleme "Eventarc" izin hatası verirse birkaç dakika bekleyip komutu tekrarlayın.
- iPhone'da iOS 16.4 veya üstü gerekir ve site önce ana ekrana eklenmelidir (Safari > Paylaş > Ana Ekrana Ekle).
- Test: `npm install --prefix functions && npm run test:push`

## Güvenlik kuralları

`firestore.rules` ve `storage.rules` her koleksiyonu yalnızca uygulamanın yaptığı işlemlere açar: sahte beğeni, başkası adına gönderi/mesaj, engelleyen kişiye mesaj, kendini VIP yapma gibi şeyler reddedilir. Kullanıcı adları benzersizdir ve kimse başkasının bildirimlerini okuyamaz. Şikayetleri yalnızca yönetici, hikayeyi görenleri yalnızca hikaye sahibi, kaydedilenleri yalnızca kişinin kendisi okuyabilir.

- Test: `npm install && npm run test:rules` (Firestore emülatörü; Java gerekir)
- Yükleme: `npx firebase login` ardından `npm run deploy:rules`, ya da dosyaların içeriğini Firebase Console > Firestore > Rules (ve Storage > Rules) bölümüne yapıştırın.

`npm run deploy:rules` kurallarla birlikte `firestore.indexes.json` dosyasını da yükler. Bu dizinler, silinen bir hesabın **başkalarının** gönderilerindeki yorumlarını bulmak için gerekir. Kuralları konsola yapıştırırsanız dizinler yüklenmez; o yorumlar silinmez, "Silinmiş kullanıcı" adıyla görünür.

⚠️ Kullanıcı adı güvenliği, "kim gördü", kaydedilenler, mesaj tepkisi, geri alma ve hesap silme **güncel kuralları** gerektirir; daha önce yüklediyseniz yeniden yükleyin.

⚠️ Kuralları, bu sürüm yayına alındıktan **sonra** yükleyin: eski sayfalar gönderilere `uid` yazmadığı için yeni kurallarla gönderi paylaşamaz.

## Eski kayıtları güncelleme (bir kez)

Eski sürüm gönderi, yorum ve beğenileri kullanıcı adıyla kaydediyordu. Kurallar yüklendikten sonra yönetici hesabıyla girip **Ayarlar > Eski kayıtları güncelle** düğmesine bir kez basın: herkesin adı kendisine ayrılır, eski kayıtlar hesaplara bağlanır ve aranabilir olur. Aynı adı kullanan hesaplardan yeni olanın adının sonuna sayı eklenir. Yapılmazsa her kullanıcının kayıtları ilk girişinde güncellenir, ama o zamana kadar adı korunmaz.

## Hesap silme

Ayarlar > Hesabımı sil, kullanıcının oluşturduğu her şeyi siler. Cloudinary'ye yüklenmiş dosyalar tarayıcıdan silinemediği için orada kalır; gerekirse Cloudinary panelinden silin.
