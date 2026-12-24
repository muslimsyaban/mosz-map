# Lapangan dulu, dan tampilan baru (24 Des 2026)

Permintaan pemilik: hal kecil yang menahan orang lapangan tidak boleh lolos; orang yang diberi izin bisa menambah
instrumen sendiri; tampilan naik kelas, tidak seperti template AI, tetap sederhana dan jarang error.

## Temuan (dibuktikan dengan server uji `tests/server.mjs`: SQL asli, sinyal bisa dibuat mati/lemah)

| # | Yang dialami orang lapangan | Perbaikan |
|---|---|---|
| 1 | Aplikasi dibuka tanpa sinyal: terlempar ke halaman masuk | akun dan izin disimpan di HP, langsung masuk |
| 2 | Sinyal lemah: Simpan diam, ditekan lagi jadi titik dobel | simpan di HP dulu, kirim di belakang layar |
| 3 | Sinyal lemah: titik tim dan instrumen tidak muncul | salinan di HP digambar dulu |
| 4 | Izin baru dari admin tidak terlihat sampai aplikasi dimatikan | dicek ulang saat aplikasi dibuka lagi |
| 5 | Bacaan yang ditolak server hilang | disimpan, bisa dikirim lagi |
| 6 | Titik ditolak: tidak bisa dibuka, dikirim lagi, atau dihapus | halaman Status kirim |
| 7 | Salah jenis, pit, koordinat, isian: tidak bisa dibetulkan | satu formulir untuk baru dan ubah |
| 8 | Titik salah yang belum terkirim tidak bisa dihapus | bisa |
| 9 | Nama titik dan garis selalu otomatis; line crack tidak menanyakan bukaan | nama dan isian ada di formulir |
| 10 | Pit dan jenis selalu kembali ke pilihan pertama | ingat pilihan terakhir |
| 11 | "Ambil lokasi" bisa memakai posisi lama yang tersimpan di Android | hanya posisi baru, terus diperbaiki |
| 12 | Track selesai tapi belum disimpan bisa hilang saat Back ditekan | ditawarkan lagi |
| 13 | Track "di HP saja" tidak bisa dikirim belakangan | bisa |
| 14 | Lokasi HP mati lalu dinyalakan: peta tetap bilang GPS tidak ada | dicoba lagi sendiri |
| 15 | Orang lapangan tidak punya jalan ke Data, tidak bisa keluar akun; admin tidak punya jalan ke Peta | menu untuk semua |
| 16 | Bacaan instrumen: salah tanggal tidak bisa dihapus, hujan hanya hari ini, tidak ada navigasi | riwayat bacaan, tanggal, navigasi |
| 17 | Crack meter tanpa batas tampil "Normal" | "Batas belum diisi" |
| 18 | GWL tanpa elevasi: muka air dihitung dari nol | bilang elevasi belum diisi |
| 19 | Instrumen, bacaan, hujan tidak ikut cadangan | ikut |
| 20 | Sinyal lemah: data sudah sampai ke server tapi hilang dari peta sampai daftar tim berhasil diunduh | yang diterima server langsung masuk ke salinan di HP |
| 21 | Navigasi berhenti kalau di tengah jalan mencatat titik | navigasi tetap jalan sampai ditutup |
| 22 | Track sedang direkam tidak terlihat dari peta | ada tandanya di peta, sekali ketuk kembali ke rekaman |
| 23 | Jenis "Foto saja" ada, tapi tidak bisa memotret (foto lokal sudah disepakati di spec awal) | tombol Foto di formulir, foto ada di titiknya, disimpan di HP dan galeri |

## Instrumen dari lapangan

- Izin mengikuti centang per jenis. `add_instrument`: ID yang sudah dipakai ditolak (huruf besar/kecil dianggap sama),
  kiriman ulang yang sama diterima. `fix_instrument`: pembuat, supervisor, admin mengubah koordinat/elevasi/lokasi;
  orang lain yang punya izin hanya mengisi yang masih kosong. Hapus: admin, atau pembuatnya selama belum ada bacaan orang lain.
- Antrean: instrumen baru dikirim sebelum bacaannya. Kalau ditolak, bacaannya ditahan di HP sampai ID diganti,
  supaya tidak masuk ke instrumen orang lain.
- Crack meter baru memakai batas crack meter terakhir di pit yang sama, dan itu ditulis di layar.

## Arah tampilan: lembar gambar yang hidup

Dasarnya lembar "Monthly Plan" milik tim: bingkai, angka grid di tepi, kop gambar di bawah.

- Peta: angka E di tepi atas dan N di tepi kiri mengikuti geseran; batang skala; kop di bawah berisi koordinat tanda +,
  crest, toe, Z desain, EOM, selisih. Tidak ada chip melayang yang saling menutup.
- Warna: tinta #10263A, kertas #FFFFFF, film #E9EEF0, garis #B9C6CD, kuning hi-vis #FFCB05 hanya untuk satu tindakan utama
  per layar, biru GPS #0B62D6. Hijau/merah/magenta milik garis desain; normal/waspada/siaga/awas milik crack meter.
- Huruf: Fira Sans Condensed (dibawa aplikasi, tanpa internet), angka tabular.
- Bentuk: garis tipis dan sudut tegas; tidak ada kartu berbayang.
- Tiap jenis titik punya simbol sendiri, dipakai sama di peta, daftar, dan formulir.
- Tablet dan PC: panel menempel di kanan, peta tetap terlihat.
- WebView lama (Chrome 91): tanpa `:has()`, `color-mix`, `accent-color`, container query; `vh` sebelum `dvh`.
