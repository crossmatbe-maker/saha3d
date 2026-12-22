# Saha 3D

Adres yazılınca çevresinin 3B saha modelini resmi harita verisinden üreten web sitesi (Adım 1: arazi, yollar, köprü ve altgeçitler, çatılı mevcut yapılar, proje arsası — hepsi tek adımda üretilir; Adım 2: temsili proje kütlesi — taban izi arsaya çizilir, kat sayısı ve çatı tipi seçilir; Adım 3: temsili cephe ayrıntıları — pencere, kapı, saçak, subasman, kat kuşağı). Ağaç, çit, lamba ve cephe ayrıntıları son aşamalara bırakılmıştır.

- `docs/` — web sitesi. Tamamı tarayıcıda çalışır; sunucu yoktur. GitHub Pages bu klasörden yayınlar.
- `araclar/` — aynı işi yapan Python betikleri (binalar dahil ayrıntılı sürüm için başvuru).

Şimdilik yalnızca Valonya (Belçika) adresleri desteklenir.

## Kaynaklar
Harita verisi: Service public de Wallonie (geoservices.wallonie.be). Dokular ve gökyüzü: Poly Haven (CC0). Ayrıntı: `docs/CREDITS.txt`.

## Güncelleme notu
`docs/` içindeki bir dosya değişince `index.html` ve `app.js` içindeki `?v=` sürüm numarası artırılmalıdır; yoksa tarayıcılar eski dosyayı önbellekten kullanır.
