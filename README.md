# Swinder

Kaydır, eşleş, paylaş. Ana sayfası Tinder gibi, geri kalanı Instagram gibi çalışan sosyal medya uygulaması.

| Sekme | Ne yapar |
|---|---|
| 🔥 Ana sayfa | Hikayeler + Tinder tarzı kart destesi (sürükle / butonlar / klavye okları, süper beğeni, geri al, fotoğraflar arası dokunarak geçiş). Karşılıklı beğenide "Eşleştiniz!" ekranı ve sohbet açılır. |
| 🧭 Keşfet | Kullanıcı ve gönderi arama, takip önerileri, gönderi ızgarası |
| 🎬 Reels | Dikey kaydırmalı video akışı, çift dokun beğen, ses aç/kapat, yorum, DM ile gönder |
| ✉️ Mesajlar | Notlar, yeni eşleşmeler, seni beğenenler, sohbetler (yazıyor..., görüldü, fotoğraf/video, gönderi paylaşımı) |
| 👤 Profil | Gönderi / Reels / arşiv sekmeleri, takip, yakın arkadaşlar, profil düzenleme, keşif tercihleri |

## Çalıştırma

Statik bir sitedir; derleme gerekmez. Herhangi bir statik sunucuyla açın (ör. `python3 -m http.server`) veya GitHub Pages'e koyun.

- **Gerçek mod:** Firebase (Auth + Firestore) ve Cloudinary kullanır; mevcut koleksiyonlar (`kullanicilar`, `gonderiler`, `kaydirmalar`, `eslesmeler`, `hikayeler`, `bildirimler`, `notlar`) aynen korunur.
- **Demo modu:** `index.html?demo=1` — örnek kullanıcılar ve verilerle, hesap açmadan; veriler tarayıcıda (localStorage) tutulur. Ayarlar menüsünden gerçek hesaba geçilebilir.

## Dosyalar

- `index.html` – uygulama iskeleti
- `css/app.css` – stiller
- `js/app.js` – arayüz ve yönlendirme (`#/home`, `#/explore`, `#/reels`, `#/messages`, `#/profile/<uid>`)
- `js/backend-firebase.js` – Firebase veri katmanı
- `js/backend-demo.js` – demo veri katmanı (aynı arayüz)
- `profil.html` – eski bağlantılar için `#/profile`'a yönlendirme
