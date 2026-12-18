# Aplikasi Peta Geotek: rancangan

Tanggal: 18 Desember 2026. Pemilik: Muhammad Muslim Syaban (admin dan pengguna utama).
Mockup layar: https://claude.ai/artifact/HEhTx85JfHvaDCBKZ3Z8DU (14 artboard, acuan tampilan untuk semua bagian di bawah).

## 1. Maksud dan alasan

Tim geotek tambang terbuka bekerja di lapangan dengan peta PDF (Avenza), catatan HP atau kertas, dan Excel. Masalahnya:

- Z di Avenza mengacu terrain sebelum tambang, padahal tambang berubah tiap bulan.
- Titik dan garis temuan (line crack, failure, rembesan, culvert) dicatat manual lalu diekspor dulu sebelum kantor bisa melihatnya.
- Bacaan instrumen (GWL piezometer, debit drainhole, crack meter) diketik ke Excel masing-masing dan rawan salah rumus atau baris kosong.

Aplikasi ini adalah **pembaca peta lapangan** yang membaca Z dari EOM terbaru dan desain dari server, dengan titik, garis, dan bacaan instrumen yang tersinkron ke server tim. Orang kantor melihat dan mengekspor data seperti spreadsheet tanpa menunggu kiriman dari lapangan. Pemilik membawa sistem ini ke tempat kerja berikutnya, jadi sistemnya tidak boleh terikat ke satu perusahaan.

## 2. Pengguna dan peran

- **Admin** (pemilik, satu orang): kunci utama. Membuat kode akses, mengatur peran, mengatur izin per jenis titik/garis/instrumen per anggota, mengunggah EOM dan desain, mengelola instrumen, menghapus apa pun.
- **Supervisor**: melihat semua data di pit yang diizinkan, mengedit data anggota lain, mengekspor.
- **Anggota**: melihat data tim di pit yang diizinkan, membuat dan mengedit data sendiri, mengisi jenis yang diizinkan admin.
- **Tamu**: hanya melihat.
- **Kantor**: membuka halaman Data di laptop untuk melihat dan mengekspor. Ini peran dengan izin lihat dan ekspor, tanpa input lapangan.

Izin peran adalah bawaan; admin bisa mengubah centang per peran dan per anggota (mockup "Panel admin" dan "Admin: peta dan jenis titik").

## 3. Sasaran, bukan sasaran, anti-sasaran

**Sasaran**
- Peta terbuka cepat di HP Android dan tablet, offline, dengan PDF peta besar.
- Posisi GPS dalam UTM, Z dari EOM aktif, cek desain vs aktual di titik itu.
- Tambah titik, garis, dan rekam track dari satu tombol +.
- Data titik, garis, dan bacaan instrumen tersinkron otomatis saat ada sinyal.
- Kantor mengekspor ke Excel dengan kolom yang sama dengan format Excel lama pemilik.

**Bukan sasaran**
- Menggantikan tim survey. Akurasi HP (±3 sampai 5 m) hanya untuk gambaran awal crest, toe, dan bidang bermasalah.
- Sinkron foto ke server. Foto tetap di HP; pengguna mengirim manual (WhatsApp dan lain-lain).
- Aplikasi native iPhone. Pengguna iPhone memakai versi web.
- Analisis rock mass baru. Modul rock mass yang sudah ada dipakai apa adanya.

**Anti-sasaran (gagal walau secara teknis jalan)**
- Layar utama penuh tombol. Layar utama hanya peta, info posisi, satu tombol +, dan alat ukur.
- Data hilang karena HP mati sinyal atau aplikasi ditutup.
- Anggota melihat jenis data yang tidak diizinkan admin.
- Ekspor yang memaksa kantor menyusun ulang pivot lamanya.
- Tampilan terlihat seperti template AI (krem, hijau tua, oranye). Ikuti gaya mockup: netral, aksen biru kobalt.

## 4. Batasan

- **Koordinat**: UTM zona 50N WGS84 (EPSG:32650) untuk semua data, EOM, desain, dan instrumen. Tampil sebagai Easting/Northing; GPS HP (lat/lon WGS84) diubah ke UTM 50N.
- **Perangkat**: Android semua (termasuk tablet Huawei MatePad Pro 12.2). Aplikasi tidak boleh bergantung pada layanan Google (Play Services, FCM, Google Maps), karena Huawei tidak punya.
- **Server**: paket gratis Supabase atas nama pemilik. Batas: database 500 MB, file storage 1 GB, egress 5 GB per bulan, proyek dijeda setelah 1 minggu tidak aktif (data tetap), tanpa backup harian.
- **Tim kecil**, beberapa orang.
- **Offline dulu**: semua input tersimpan lokal lebih dulu, lalu terkirim saat ada sinyal.
- **Rock mass**: kode aplikasi web rock mass yang ada (https://muslimsyaban.github.io/rockmass/) tidak diubah perilakunya. Aplikasi peta memakai kode yang sama, bukan salinan.

## 5. Pendekatan

**Aplikasi lapangan**
- A. Native Android (Kotlin): paling cepat untuk peta besar, tapi kode rock mass harus ditulis ulang dan tidak ada versi web.
- **B. Kode web + pembungkus Android (Capacitor), dipilih.** Satu kode untuk APK, versi web (iPhone dan laptop), dan modul rock mass. Bagian berat diserahkan ke plugin native: GPS latar belakang, akses folder HP, dan pemotongan PDF menjadi tile.
- C. Aplikasi web saja: ditolak karena tidak bisa merekam GPS saat layar mati, berat untuk PDF ratusan MB, dan file tersimpan di dalam browser.

**Server**
- **Supabase (dipilih)**: Postgres, kontrol akses per baris, file storage, fungsi server; gratis untuk skala ini.
- Firebase: ditolak karena bergantung pada layanan Google.
- Server sendiri (VPS): ditolak karena biaya dan perawatan.

## 6. Yang sudah diputuskan pemilik

- Peta adalah fitur utama; titik, garis, instrumen, dan rock mass menyesuaikan.
- Jenis titik dasar: Pengamatan, Lokasi failure, Tension crack, Rembesan air, Sumbatan culvert, Foto saja, Jenis lain (didefinisikan admin). Jenis khusus (perlu izin admin): Rock mass, Material good/bad.
- Garis adalah fitur umum: Line crack, Track jalan (hauling dan lain-lain), Batas area, Lainnya. Garis tidak dibuat sebagai titik.
- Instrumen adalah fitur khusus yang diberikan admin per anggota: GWL piezometer, Debit drainhole, Crack meter.
- EOM dan desain diunggah admin sekali ke server lalu dikirim ke semua HP. Anggota tidak mengunggah EOM. Anggota boleh memuat PDF peta sendiri (lokal). Sumber elevasi bisa dipilih: EOM server atau file sendiri (lokal).
- EOM yang diterima: DXF mesh dari Minescape, atau DEM GeoTIFF dari drone. Server mengubahnya menjadi grid ringan.
- Desain: mesh DXF, atau polyline 3D (string crest/toe ber-Z), atau polyline 2D dengan satu elevasi tetap per garis.
- Foto tidak disinkron. Foto asli tetap di HP dan tidak pernah dihapus otomatis.
- Data rock mass yang disinkron hanya data stasiun dan kekar; foto singkapan tetap lokal.
- Akun server atas nama pemilik. Data dipisah per workspace supaya bisa dipakai di perusahaan lain dengan data baru.
- Penamaan otomatis titik (misalnya F-03, C-07, P-12), bisa diubah manual; ID instrumen mengikuti ID dari Excel pemilik.
- Riwayat: setiap ubah dan hapus dicatat (siapa, kapan, isi sebelumnya).
- Ekspor mengikuti format Excel pemilik (bagian 9).
- Pengguna iPhone memakai versi web.
- Penampang EOM vs desain ada di alat ukur.
- Rekam track juga untuk pemakaian di luar site (naik gunung dan lain-lain), dengan mode pribadi.

## 7. Tahapan

Setiap tahap bisa dipakai sendiri sebelum tahap berikutnya dimulai.

### Tahap 1: server, akun kode, admin, sinkron, halaman Data

- **Workspace**: satu workspace per tempat kerja. Semua data membawa `workspace_id`.
- **Kode akses**: format `XXX-XXXX-XXXX` (prefix workspace + 8 karakter acak tanpa huruf mirip seperti O/0, I/1). Kode dimasukkan sekali per perangkat; perangkat menyimpan token sesi. Admin bisa menonaktifkan kode; perangkat itu berhenti sinkron, data lokalnya tidak dihapus. Satu kode boleh dipakai di beberapa perangkat milik orang yang sama (misalnya HP dan tablet); admin melihat daftar perangkat per kode.
- **Login admin**: email + password (Supabase Auth) karena admin memegang kunci utama; anggota cukup kode.
- **Izin**: tabel peran bawaan + pengecualian per anggota per jenis + akses pit. Ditegakkan di server (Row Level Security), bukan hanya disembunyikan di layar.
- **Sinkron titik dan garis**: setiap rekaman punya `id` (UUID dibuat di HP), `updated_at`, `updated_by`, `deleted` (hapus lunak). Konflik: edit terakhir yang menang per rekaman. Antrean lokal dikirim ulang sampai berhasil.
- **Riwayat**: tabel `history` (rekaman, aksi, isi sebelum, oleh, waktu). Dihapus = hapus lunak; admin bisa memulihkan.
- **Web (laptop dan iPhone)**: kode yang sama dengan APK, dihosting di GitHub Pages pada repositori terpisah dari rock mass. Kunci publik Supabase boleh ada di kode karena akses ditegakkan di server. Di web tersedia peta, titik, garis, bacaan instrumen, halaman Data, dan admin; tanpa rekam track saat layar mati dan tanpa PDF peta ratusan MB.
- **Halaman Data (web, laptop)**: tab Titik, Garis, GWL, Drainhole, Crack meter; filter pit, ID, rentang tanggal; grafik tren per ID; tombol Unduh Excel dan Unduh CSV.
- **Admin (web)**: Anggota dan kode; Peta dan jenis titik; Instrumen; Data lapangan (mockup "Panel admin" dan "Admin: peta dan jenis titik").
- **Cadangan**: ekspor otomatis mingguan semua data workspace ke file ZIP (Excel + JSON) yang bisa diunduh admin, karena paket gratis tidak punya backup.
- **Supaya tidak dijeda**: pemakaian normal tim sudah cukup; selain itu ada pemanggilan ringan terjadwal setiap 3 hari.

### Tahap 2: APK peta

- **Layar peta** (mockup "Peta (HP)" dan "Peta lapangan (tablet)"): peta, titik dan garis dengan ikon per jenis, posisi GPS dan lingkaran akurasi, panel info (Z dari EOM, E/N, selisih terhadap desain, crest desain terdekat), tombol Lapisan, tombol ikuti GPS, ikon alat ukur, satu tombol +.
- **Tombol +**: pilih Titik / Garis / Rekam track (mockup "Tambah titik").
- **Lapisan** (mockup "Panel lapisan"): titik lapangan, desain aktif, EOM aktif (sumber Z), EOM bulan lalu, PDF peta lokal dengan transparansi, KML/KMZ, SHP, DXF lokal; tombol impor dari folder HP. File lokal tidak dikirim ke server.
- **PDF peta**: saat diimpor, PDF (GeoPDF) dipotong sekali menjadi tile dan disimpan di folder aplikasi; setelah itu tampilan hanya memuat tile yang terlihat. PDF tanpa georeferensi: pengguna menandai 2 sampai 4 titik kontrol dengan koordinat UTM.
- **Z**: dibaca dari grid EOM (interpolasi bilinear) pada E/N GPS. Z GPS HP hanya ditampilkan kecil sebagai pembanding.
- **Cek desain vs aktual**: elevasi permukaan desain di E/N itu dibanding Z EOM; jarak ke crest dan toe desain terdekat dengan arahnya.
- **Titik**: lokasi otomatis (bisa digeser), form per jenis (bagian 8), foto lokal, catatan.
- **Garis**: tap titik di peta atau rekam jalan dengan GPS; panjang, arah umum, jumlah titik; urungkan titik (mockup "Gambar garis").
- **Rekam track** (mockup "Rekam track"): tetap merekam saat layar mati (layanan latar depan Android); jarak, waktu bergerak (jeda otomatis saat berhenti), naik/turun, elevasi, profil elevasi, perkiraan baterai, tandai titik tanpa berhenti, tombol selesai yang harus ditahan. Track di site tersinkron sebagai garis jenis Track.
- **Rock mass**: titik jenis Rock mass membuka modul rock mass yang sudah ada dengan stasiun yang terhubung ke titik itu (koordinat terisi otomatis). Data stasiun dan kekar ikut tersinkron; foto singkapan tidak. Perhitungan, tampilan, dan ekspor rock mass tidak berubah; yang ditambah hanya lapisan simpan-sinkron di bawahnya.
- **Pit**: admin mengunggah batas pit (KML/DXF poligon). Titik otomatis masuk pit sesuai lokasinya; di luar batas memakai pit yang sedang dipilih di bilah atas.
- **Peta dasar di site** tanpa PDF: bayangan relief dan kontur dari EOM aktif.
- **Huawei dan HP lain yang agresif menghemat baterai**: saat pertama merekam track, aplikasi menuntun pengguna mengizinkan aplikasi berjalan di latar belakang, karena tanpa itu rekaman bisa dihentikan sistem.

### Tahap 2 dipecah (disetujui pemilik, 18 Des 2026)

- **2a: APK dasar.** Layar peta (grid UTM, titik dan garis server, GPS), tombol + (Titik, Garis, Rekam track), gambar garis, rekam track yang tetap jalan saat layar mati, APK dibangun GitHub Actions dan dipasang langsung (tanpa Play Store).
- **2b: PDF peta dan lapisan lokal.** GeoPDF dipotong jadi tile saat impor; panel lapisan dan transparansi.
- **2c: EOM dan desain.** Grid Z, desain vs aktual, jarak crest/toe, relief, batas pit.
- **2d: Rock mass di titik.** Titik Rock mass membuka modul rock mass; stasiun dan kekar tersinkron.

**Temuan dari file contoh pemilik (18 Des 2026):**
- GPS latar belakang: plugin umum `@capacitor-community/background-geolocation` memakai `play-services-location`, jadi tidak jalan di Huawei. Dipakai plugin sendiri berbasis `LocationManager` Android + layanan latar depan.
- PDF peta bulanan: GeoPDF dari QGIS, A1, 45 MB, georeferensi EPSG 32650 di dalam file (`/Measure /GEO`, `/GPTS`). Tidak perlu titik kontrol.
- EOM: ekspor MineScape XYZ `xyzfree` (DAT teks `E N Z`), 108 MB, sekitar 4 juta titik (kontur 1 m + titik survei), cakupan sekitar 10 x 18,5 km. Grid disimpan per kotak (tile) dan hanya di area berdata; HP memuat kotak di sekitar posisi.
- Desain: DXF satu layer; crest dan toe dibedakan warna. Bulan biasa hijau = crest, merah = toe; tetapi floor batubara bisa merah/hitam dan boundary hijau/ungu atau biru/merah. Jadi saat unggah, admin memetakan tiap warna (crest, toe, floor batubara, boundary, abaikan); pemetaan bulan lalu jadi bawaan.

### Tahap 3: instrumen dan penampang

- **Daftar instrumen** dikelola admin: ID, jenis, pit, E/N/Z, status aktif. Impor awal (beserta riwayat bacaan) dari Excel pemilik (bagian 9).
- **Tambah bacaan** di HP (mockup "Tambah bacaan instrumen"): tanggal otomatis, input angka, hitungan otomatis, peringatan bila melewati batas waspada yang diatur admin, grafik tren.
- **Peringatan** batas waspada muncul di HP saat bacaan diisi, di peta (ikon instrumen berubah status), dan di halaman Data. Tidak ada notifikasi push karena HP Huawei tidak punya layanan notifikasi Google.
- Hitungan:
  - GWL: Elevation of Water Level = Elevation − Water Depth; Deviasi Yesterday = depth bacaan sebelumnya − depth sekarang.
  - Crack meter: ΔH = H − H sebelumnya; ΔV = V − V sebelumnya; laju per hari = √(ΔH² + ΔV²) / jumlah hari sejak bacaan sebelumnya; total = √(H² + V²). (Rumus file lama sudah dibetulkan 18 Des 2026.)
  - Drainhole: debit liter/detik apa adanya; jam hujan dan curah hujan.
- **Curah hujan** dicatat sebagai bacaan harian per site, bukan per lubang, lalu ikut tampil di ekspor GWL dan drainhole sesuai format lama.
- **Penampang EOM vs desain** (mockup "Penampang EOM vs desain"): tarik garis A–A' di peta; sampel Z EOM dan desain setiap 1 m; grafik aktual vs desain vs EOM bulan lalu; arsir belum tergali dan over-dig; baca nilai di titik yang di-tap; ringkasan sudut overall, selisih terbesar, luas; simpan gambar dan ekspor CSV.

### Tahap 4: luar site

- **Mode pribadi**: track dan titik tidak dikirim ke server; ekspor GPX.
- **Peta dasar offline** diunduh per area sebelum berangkat. Penyedia belum dipilih: server tile OpenStreetMap resmi tidak mengizinkan unduhan massal untuk offline, jadi perlu penyedia yang mengizinkan atau file peta yang dibuat sendiri dari data OSM.
- **Elevasi** dari GPS dikoreksi DEM 30 m yang diunduh per area.

## 8. Form per jenis (draf, dikoreksi pemilik)

Semua titik: ID otomatis, jenis, pit, E/N/Z, tanggal-jam, pembuat, catatan, foto lokal.

- Pengamatan: kondisi (teks), kategori lereng (highwall, lowwall, sidewall, disposal, jalan).
- Lokasi failure: jenis (bidang, baji, toppling, busur, rockfall), status (aktif, bergerak lambat, berhenti), lebar dan tinggi (m), perkiraan volume (m³, opsional).
- Tension crack (titik) dan Line crack (garis): bukaan (cm), panjang (otomatis untuk garis), arah umum, beda tinggi (cm, opsional).
- Rembesan air: debit perkiraan (kecil, sedang, besar), keruh atau jernih, posisi di lereng (crest, face, toe).
- Sumbatan culvert: ID culvert (opsional), persen tersumbat, material penyumbat, perlu dibersihkan (ya/tidak).
- Material good/bad: kelas (good/bad), jenis material, keterangan.
- Garis lain: jenis, keterangan.

## 9. Format ekspor (wajib sama dengan Excel pemilik)

- **GWL**, satu tabel panjang seperti sheet `Query1`, kolom: `Tanggal, Hole ID, Easting, Northing, Elevation, Water Depth Measurement (m), Elevation of Water Level, Deviasi Yesterday, Curah Hujan (mm), Name`. Plus satu sheet per Hole ID (header di baris 16 seperti sheet `NGP_25_07`) dan sheet `RESUME` (awal, update, koordinat, depth awal, depth update, deviasi).
- **Drainhole**, tabel seperti sheet `RAW`: `Tanggal, ID Hole, Debit Air (liter/detik), Jam Hujan (hours), Curah Hujan (mm), Name`. Plus sheet per ID Hole dengan x, y, z di baris 2 sampai 4 dan tabel mulai baris 5 seperti sheet `NGD_26_10`.
- **Crack meter**, satu sheet per ID seperti file `Crack_Meter_Utara_P6`: judul, ID, lokasi, x, y, z, lalu tabel `No, Tanggal, Horizontal, Vertikal, Δ H, Δ V, laju per hari, Total Displacement (cm)` dengan rumus yang sudah dibetulkan.
- **Titik dan garis**: Excel satu sheet per jenis, kolom sesuai form; garis dengan kolom panjang, arah, dan daftar koordinat; juga KML dan DXF untuk dibuka di AutoCAD atau Google Earth. Pemilik akan mengirim format laporan yang sudah ada bila ada; kalau tidak, draf ini dipakai.
- Excel yang diekspor berisi angka dan rumus yang dihitung ulang saat dibuka, bukan gambar.

## 10. Model data (inti)

`workspace`, `member` (nama, peran, akses pit, status), `access_code` (kode, member, aktif), `device` (kode, nama, terakhir sinkron), `permission` (member, jenis, lihat, isi), `feature_type` (titik/garis/instrumen, dasar/khusus, skema form), `feature` (id, jenis, geometri UTM, Z, atribut JSON, pembuat, waktu, deleted), `instrument` (ID, jenis, E/N/Z, pit, batas waspada), `reading` (instrumen, tanggal, nilai JSON, pembuat), `rainfall` (tanggal, pit, mm, jam hujan), `surface` (EOM/desain, versi, tanggal, file grid, aktif), `history`.

## 11. File yang dibaca

- EOM: DXF (3DFACE/mesh), GeoTIFF DEM, CSV titik XYZ. Diubah server menjadi grid 1 m terkompresi (perkiraan 1 sampai 5 MB per pit).
- Desain: DXF (mesh, polyline 3D, polyline 2D dengan elevasi tetap).
- Lokal di HP: PDF/GeoPDF, GeoTIFF, DXF, KML/KMZ, SHP, CSV XYZ.

## 12. Keputusan yang diambil Claude (cek saat membaca)

- Capacitor untuk APK, MapLibre untuk tampilan peta, proj4 untuk UTM.
- Admin login dengan email dan password, anggota dengan kode.
- Konflik sinkron: edit terakhir menang per rekaman; hapus selalu lunak.
- Grid EOM 1 m, interpolasi bilinear.
- Cadangan mingguan otomatis dan pemanggilan ringan tiap 3 hari supaya server gratis tidak dijeda.
- Form per jenis di bagian 8 adalah draf.
- PDF tanpa georeferensi didukung lewat titik kontrol manual.
- Web dihosting di GitHub Pages, repositori terpisah.
- Batas pit dari poligon yang diunggah admin.
- Peringatan instrumen hanya di dalam aplikasi dan halaman Data, tanpa notifikasi push.
- Antarmuka berbahasa Indonesia.

## 13. Yang ditinggal ke pembangun

- Struktur tabel dan nama kolom database selain yang disebut di atas.
- Cara memotong PDF menjadi tile di HP (pustaka dan ukuran tile), selama tampilan tetap ringan di HP kelas menengah.
- Detail tampilan yang tidak ada di mockup, mengikuti gaya mockup.
- Penyedia peta offline untuk Tahap 4 (dipilih saat tahap itu dimulai, dengan izin pemakaian offline).
