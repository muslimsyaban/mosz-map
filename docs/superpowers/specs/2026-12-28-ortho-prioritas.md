# Ortho dari komputer, foto prioritas, instrumen tersembunyi (28 Des 2026)

Sesudah link Live dipakai orang yang sebenarnya, pemilik minta tiga hal: membuka ortho ECW atau TIFF dari komputer sendiri, foto dari
lapangan langsung ke server untuk keadaan mendesak dengan tanda prioritas, dan instrumen tidak tampil di awal.

## Ortho ECW dan TIFF

- Tempatnya di Lapisan, satu daftar dengan peta PDF: centang, transparansi, urutan, ganti nama, hapus. Di Peta dan di Live, juga untuk
  yang masuk lewat link.
- Filenya tidak pernah diunggah. Disimpan di browser perangkat itu, jadi masih ada sesudah halaman ditutup.
- ECW disimpan utuh dan dibaca sebagian-sebagian saat dilihat. Versi 2 dan 3, karena versi file pemilik belum diketahui. Pembacanya
  ditulis sendiri dari keterangan formatnya (`ecw.js`): pustaka yang ada hanya membaca versi 2 atau butuh build.
- TIFF dibaca sekali dari atas ke bawah lalu dipotong jadi gambar kecil, karena banyak TIFF tidak bisa dibaca sebagian. Tanpa
  kompresi, LZW, Deflate, PackBits, JPEG, WebP; 8 atau 16 bit. Elevasi (DEM) ditolak dengan alasannya.
- Koordinat: UTM semua zona di WGS 84, DGN95, dan SRGI2013; lintang bujur; web mercator; atau `.tfw`, `.eww`, `.prj` yang dipilih
  bersamaan. Kalau file tidak menyebut zonanya, dianggap UTM 50N dan dikatakan begitu. Datum lama (ID74) ditolak.
- Pinggiran hitam atau putih di luar foto dibuat tembus, supaya ortho Utara dan Selatan tidak saling menutupi.

## Prioritas dan foto di server

Sebelumnya foto tidak pernah ke server. Sekarang hanya ini yang dikirim:

- Titik atau garis yang dicentang **Prioritas** (`attrs.prioritas`): bertanda merah di peta, paling atas di Live, dan fotonya terkirim
  sendiri. Tandanya dihapus lewat "Sudah ditangani" oleh yang boleh mengubah titik itu.
- Foto titik lain yang dikirim dengan tangan ("Kirim ke server" di jendela titiknya).

Aturannya:

- Ukuran yang dikirim paling besar 400 KB, sisi panjang 1600 px. Mutunya diturunkan sedikit sampai muat; foto di HP tidak berubah.
- Antre tanpa sinyal, dikirim sesudah titiknya, satu per satu, terpisah dari titik dan bacaan supaya tidak menahannya.
- Yang boleh melihat titiknya boleh melihat fotonya. Yang menghapus dari server: HP pengirim, supervisor, admin.
- Tidak ada tabel baru: bucket `photos`, nama filenya memuat titik, waktu, dan ID foto.
- Sesuai kesepakatan 25 Des (sekitar seminggu di server, lalu diarsip): **Unduh cadangan** membawa semua foto, lalu menawarkan
  menghapus yang lebih dari 7 hari dan titiknya bukan prioritas lagi. Tidak pernah terhapus sendiri.
- Butuh SQL sekali jalan. Tanpa itu foto tetap antre di HP dan Status kirim mengatakannya.

## Instrumen tersembunyi

- Peta dan Live mulai dengan titik dan garis saja. Jenis instrumen tampil sesudah dicentang di Lapisan > Instrumen; pilihan yang sudah
  tersimpan di HP tetap berlaku. Yang sedang dibuka, dan jenis yang baru ditambah, langsung tampil.
- Di Live, bacaan alat ada di tab Bacaan alat atau lewat pilihan "Semua, dengan bacaan alat". Peringatan crack meter tetap di atas.
