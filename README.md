# Radar Saham

Screener teknikal semua saham IHSG: EMA200, RSI(10) divergence, MACD, harmonic pattern dan PRZ, serta daftar Trade idea dan PRZ Area.

Data diperbarui otomatis oleh GitHub Actions setiap hari bursa pukul 16.40 WIB (`.github/workflows/update.yml`) lalu diterbitkan ke GitHub Pages.

- `scripts/update.mjs`: ambil harga Yahoo Finance dan profil sektor BEI, lalu bangun situs ke `site/`
- `scripts/build_all.js`, `scripts/engine.js`: hitung sinyal dan susun berkas data
- `state/`: salinan profil sektor emiten dan catatan pembaruan terakhir (diperbarui otomatis)
- `index.html`: aplikasi Radar Saham

Jalankan manual: tab **Actions** → **Perbarui data Radar Saham** → **Run workflow**.

Alat bantu analisis teknikal, bukan rekomendasi investasi.
