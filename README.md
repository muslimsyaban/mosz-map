# Peta Geotek, Tahap 1

Server, kode akses tim, panel admin, sinkron titik, halaman Data, dan cadangan mingguan.
Rancangan: `docs/superpowers/specs/2026-12-18-aplikasi-peta-geotek-design.md`.

Tanpa kunci server, web berjalan dalam **mode demo**: data hanya tersimpan di browser itu.
Akun demo: admin `admin@demo` / `demo`; kode anggota `GAM-7K3P-Q9XD`, kantor `GAM-KNTR-2222`, tamu `GAM-TAMU-2345`.

## Pengaturan server (sekali saja, sekitar 10 menit)

1. Buka project Supabase `hilmtnpbgstmowkueqnh` di https://supabase.com/dashboard.
2. **SQL Editor** → New query → tempel seluruh isi `supabase/schema.sql` → **Run**. Harus selesai tanpa error. Aman dijalankan ulang.
3. **Authentication → Sign In / Providers** → nyalakan **Allow anonymous sign-ins**. Anggota masuk dengan kode lewat jalur ini.
4. **Authentication → Users → Add user → Create new user**: email dan password admin, centang **Auto Confirm User**.
   Di **Authentication → Sign In / Providers**, biarkan **Allow new users to sign up** tetap **menyala**. Login anonim anggota butuh ini; kalau dimatikan, HP anggota gagal masuk dengan pesan "signup not allowed". Orang asing yang mendaftar tidak bisa melihat data apa pun, dan setelah workspace pertama dibuat, tidak ada yang bisa membuat workspace lain.
5. **Project Settings → API Keys**: salin kunci **anon / publishable**. Kunci ini memang boleh ada di web, karena semua akses dijaga di server. Isi ke `web/js/config.js` (`SUPABASE_ANON_KEY`) atau kirim ke Claude.
6. Kunci **service_role / secret jangan pernah dibagikan**, termasuk ke chat. Kunci ini hanya dimasukkan sendiri di GitHub: repositori → **Settings → Secrets and variables → Actions** → buat `SUPABASE_URL` (`https://hilmtnpbgstmowkueqnh.supabase.co`) dan `SUPABASE_SERVICE_KEY`.
7. GitHub repositori → **Settings → Pages → Source: GitHub Actions**. Setiap push ke `main` memasang web.
8. Buka web → **Masuk sebagai admin** → buat workspace (nama, prefix 3 huruf misalnya `GAM`) → tambah anggota → **Buat kode** → berikan kode ke anggota.

## Peran

Admin (satu, kunci utama), Supervisor (lihat dan edit semua di pit yang diizinkan), Anggota (isi dan edit miliknya), Tamu (hanya lihat), Kantor (lihat dan ekspor).
Jenis khusus (Rock mass, Material good/bad, GWL piezometer, Debit drainhole, Crack meter) hanya muncul untuk anggota yang dicentang admin di **Jenis dan izin**. Yang dicentang untuk instrumen juga menambah instrumen baru sendiri dari lapangan, tanpa menunggu admin.

## Link tanpa login

**Admin → Anggota**, tambah anggota dengan peran Tamu, **Buat kode** dan kosongkan supaya acak, lalu **Salin link**. Yang membuka link itu langsung sampai di Live dan hanya bisa melihat. Siapa pun yang mendapat link bisa melihat, jadi kalau tersebar: **Ganti kode**, link lama langsung mati.

## Ortho ECW atau TIFF

**Lapisan → Ortho ECW/TIFF**, di Peta maupun di Live, juga untuk yang masuk lewat link. Pilih satu file atau lebih; `.tfw` atau `.prj` dipilih bersamaan kalau ada. Filenya disimpan di browser perangkat itu dan tidak diunggah.

## Prioritas dan foto di server

Centang **Prioritas** di formulir titik atau garis: tandanya merah di peta, paling atas di Live, dan fotonya terkirim sendiri dalam ukuran paling besar 400 KB. Foto titik lain tetap di HP kecuali ditekan **Kirim ke server**. **Sudah ditangani** di jendela titik menghapus tandanya. Foto di server ikut dalam **Unduh cadangan**, dan sesudahnya yang lebih dari 7 hari ditawarkan untuk dihapus. Butuh `schema.sql` terbaru.

## Alat aktif dan tidak aktif, dan mengubah tanpa mencari di peta

**Admin → Instrumen**: isi tabelnya langsung bisa diubah (status, pit, koordinat, elevasi, lokasi, batas crack meter) dan tersimpan begitu pindah kolom. Di halaman **Data**, tombol pensil membuka formulir titik, garis, atau alat di atas tabel. Alat yang tidak aktif hilang dari peta dan Live, bacaannya tetap ada. Di peta semua jenis alat baru tampil sesudah dicentang di **Lapisan → Instrumen**. Supervisor dan pembuat alat bisa mengubah statusnya dari HP setelah `schema.sql` terbaru dijalankan.

## Instrumen dari Excel

**Admin → Instrumen → Ambil dari Excel**, pilih berkas GWL, drainhole, atau crack meter (boleh sekaligus). Sebelum masuk, halaman menunjukkan alat baru, bacaan baru, dan nilai yang berubah. Boleh diulang kapan saja dengan berkas yang sama setelah diisi lagi. Unduhan Excel dari halaman **Data** berbentuk sama dengan berkas itu.

## Batas pit

**Admin → EOM, desain, peta → Batas pit**: gambar satu batas untuk Utara dan satu untuk Selatan sebelum mengunggah EOM dan desain. Yang di luar batas dibuang supaya ringan di HP. Yang sudah terbuang hanya bisa kembali dengan mengunggah lagi berkas aslinya.

## Live

Menu **Live** menampilkan peta yang sama dengan daftar di sampingnya: catatan terbaru, bacaan crack meter, piezometer, dan drainhole dengan grafiknya, dan tempat terakhir tiap orang mencatat. Halaman ini memperbarui diri tiap menit dan hanya untuk dilihat.
Untuk tim operasi: buat username dengan peran Tamu, centang lihat crack meter, GWL, dan drainhole di **Jenis dan izin** kalau mereka perlu bacaannya, lalu kirim alamat https://muslimsyaban.github.io/mosz-map/#/live . Setelah masuk, Live langsung terbuka.

## Cadangan

Paket gratis Supabase tidak punya backup dan dijeda setelah seminggu tidak dipakai. Workflow `Cadangan dan keep-alive` mengakses server tiap 3 hari dan membuat cadangan setiap Minggu (Actions → run terakhir → Artifacts, disimpan 90 hari). Admin juga bisa menekan **Unduh cadangan** kapan saja. Kode akses di dalam cadangan disamarkan.

## Tes

`npm test` (database lewat PGlite, modul web), lalu `python3 tests/e2e_*.py` satu per satu (Playwright, mode demo; `e2e_sinyal.py`, `e2e_live.py`, dan `e2e_siap.py` memakai SQL asli dengan sinyal mati dan lemah). Setiap push ke `tahap2a` juga dijalankan di emulator Android dan simulator iPhone.

## Pasang aplikasi Android (APK)

1. Di HP, buka https://github.com/muslimsyaban/mosz-map/releases/latest lalu unduh **mosz-map.apk**.
2. Buka file itu. Kalau HP bertanya, izinkan **pasang dari sumber ini** (browser atau Files).
3. Buka **mosz map**, masukkan kode akses dari admin.
4. Saat pertama **Rekam track**, ikuti petunjuk baterai supaya rekaman tidak terputus saat layar mati:
   - Huawei: Pengaturan → Aplikasi → Peluncuran aplikasi → mosz map → Kelola manual, aktifkan semua.
   - HP lain: izinkan mosz map berjalan tanpa batasan baterai.
5. Versi baru: aplikasi menampilkan "Versi baru tersedia" di layar peta. Ketuk, unduh, dan pasang di atas versi lama (data di HP tidak hilang).

Laptop memakai versi web: https://muslimsyaban.github.io/mosz-map/ (di browser, rekam track hanya jalan selama layar menyala).

## Pasang di iPhone

iPhone tidak bisa memasang APK, jadi memakai versi web yang diletakkan di Layar Utama.

1. Buka https://muslimsyaban.github.io/mosz-map/ di **Safari**.
2. Ketuk **Bagikan** (kotak dengan panah ke atas; di iPhone baru ada di dalam **⋯**), gulir ke bawah, pilih **Tambah ke Layar Utama**, lalu **Tambah**. Kalau ada pilihan **Buka sebagai App Web**, biarkan menyala.
3. Buka **mosz map** dari ikonnya, lalu masuk dengan username dari admin.
4. Selagi ada sinyal, buka menu **Pembaruan** dan ketuk **Unduh semua data**. Aplikasi, titik tim, bacaan alat, EOM, dan desain tersimpan di iPhone itu. Setelah semuanya bertanda *Tersimpan*, mosz map bisa dibuka tanpa sinyal.

Isi Safari dan isi aplikasi di Layar Utama terpisah: foto dan data yang belum terkirim di Safari tidak ikut pindah.

APK dibuat otomatis oleh GitHub Actions (workflow **APK**) dan ditandatangani dengan kunci di secret `ANDROID_KEYSTORE_B64` / `ANDROID_KEYSTORE_PASSWORD`. Jangan ganti kunci itu: APK dengan kunci lain tidak bisa dipasang di atas versi lama.
