# Saha 3D

Adres yazılınca çevresinin 3B saha modelini resmi harita verisinden üreten web sitesi (Adım 1: arazi, yollar, köprü ve altgeçitler, çatılı mevcut yapılar, proje arsası — hepsi tek adımda üretilir; Adım 2: plan dosyası — vaziyet planı DXF olarak yüklenir, çizgiler sahaya serilir, bina katmanındaki taban izleri blok olur, diğer katmanlardan yol, klinker, teras, çim, çit ve duvar kurulur (katman rolü seçilir, kapalı alanlar tıklanarak boyanabilir); kat sayısı ve çatı elle seçilir. Dosya tarayıcıda kalır; Adım 3: iyileştirme — ağaç, çit, duvar ve lambalar açılır, yapılar dokulu malzeme alır, talepler site içindeki kutuya yazılır (tanınanlar hemen uygulanır, diğerleri kaydedilir)).

- `docs/` — web sitesi. Tamamı tarayıcıda çalışır; sunucu yoktur. GitHub Pages bu klasörden yayınlar.
- `araclar/` — aynı işi yapan Python betikleri (binalar dahil ayrıntılı sürüm için başvuru).

Şimdilik yalnızca Valonya (Belçika) adresleri desteklenir.

## Kaynaklar
Harita verisi: Service public de Wallonie (geoservices.wallonie.be). Dokular ve gökyüzü: Poly Haven (CC0). Ayrıntı: `docs/CREDITS.txt`.

## Güncelleme notu
`docs/` içindeki bir dosya değişince `index.html` ve `app.js` içindeki `?v=` sürüm numarası artırılmalıdır; yoksa tarayıcılar eski dosyayı önbellekten kullanır.
