# mosz map: catatan untuk Claude

Peta lapangan tim geotek tambang: satu kode web untuk APK Android (Capacitor), HP lain, dan laptop. README.md berisi pemasangan server dan APK. Keputusan pemilik ada di `docs/superpowers/specs/`; baca dulu sebelum mengubah perilaku. Di sini hal yang tidak terlihat dari kodenya.

## Alur data
- `api.js` memilih server asli (`supabase-api.js`) atau tiruan di browser (`memory-api.js`, dengan `?api=memory`). Nama metode keduanya sama. Aturan izin ditegakkan di `supabase/schema.sql` dan ditiru di `memory-api.js`: aturan baru ditulis di keduanya, dengan tes di `tests/db/`.
- Yang diketik orang masuk antrean di HP dulu: titik, garis, dan track lewat `sync.js` (outbox); instrumen, bacaan, dan hujan lewat `readq.js`. Jangan menunggu jaringan sebelum pindah layar, dan jangan membuang yang ditolak server (halaman Status kirim).
- `featcache.js` menyimpan salinan data tim dan hanya mengambil perubahan (`synced_at`), karena server gratis dibatasi 5 GB unduhan per bulan.
- `types.js` harus sama dengan isi `feature_type` di `schema.sql` (dijaga tes `types_sync`).
- Foto disimpan di HP itu (`photos.js`). Yang ke server hanya foto titik bertanda Prioritas (`attrs.prioritas`) dan yang dikirim dengan tangan: antreannya `photoq.js`, terpisah dari `sync()` supaya foto yang lambat tidak menahan titik. Di server tidak ada tabelnya, nama filenya yang memuat titik, waktu, dan ID (spec 28 Des).
- Ortho ECW dan TIFF (`ortho.js`, `orthoworker.js`) hanya dari dan untuk perangkat itu. ECW disimpan utuh dan dibaca sebagian; TIFF dipotong sekali saat dibuka. `ecw.js` harus tetap sama sampai bitnya dengan `synth_multi.txt`.
- `app.js` memegang rute `#/...`; `views/*.js` mengembalikan teks HTML, tombol memakai `data-act`, isian memakai `data-change`. Teks dari data selalu lewat `esc()`.

- Live (`#/live`, `views/live.js`, hitungannya di `livefeed.js`) memakai peta dan salinan data yang sama dengan layar Peta, hanya untuk dilihat. `mountMap({ keep })` membuat yang di peta sama dengan yang di daftar. Tiap menit hanya perubahan titik yang diminta; bacaan 14 hari terakhir tiap 5 menit (`pullInst(ctx, true)`), karena halaman ini terbuka seharian di laptop.
- Versi web tanpa sinyal (untuk iPhone): `sw.js` menyimpan berkas aplikasi, hanya untuk yang menekan tombol di halaman Pembaruan (`views/siap.js`, `offline.js`). Daftar berkasnya, `files.json`, dibuat oleh `scripts/app-files.mjs` saat web dipasang (`pages.yml`), jadi tidak ada di repo dan tidak ada di APK. Versi baru dipakai sejak halaman dimuat berikutnya, tidak pernah di tengah pemakaian.
- Posisi orang di Live = tempat terakhir ia mencatat, bukan GPS. Yang dikerjakan di kantor tidak dihitung (`lastPlaces`).

## Yang mudah salah
- `schema.sql` dijalankan pemilik dengan tangan di Supabase; push tidak mengubah server. Isinya harus aman dijalankan ulang di atas data yang ada, dan HP versi lama harus tetap bisa mengirim. Kalau berkas ini berubah, bilang ke pemilik bahwa harus dijalankan lagi.
- Koordinat selalu disimpan sebagai meter UTM 50N, juga di luar zona itu. Zona lain hanya untuk ditampilkan dan diketik (`utm.js`).
- WebView HP lama (Chrome 91 sampai 110): tanpa `:has()`, `color-mix`, container query, `Promise.withResolvers`, `toSorted`. Lihat `compat.js` dan `tests/oldwebview.js`.
- Tanpa layanan Google, karena Huawei tidak punya. Workflow APK gagal kalau ada gms atau firebase; GPS memakai `GpsPlugin.java`.
- `sw.js` memakai IndexedDB, bukan Cache API, karena rock mass di alamat yang sama menghapus semua cache selain miliknya. Isi `sw.js` yang salah menetap di HP orang: setiap perubahan harus lulus `e2e_siap.py`.
- Halaman tidak boleh bisa diperbesar dengan dua jari (`maximum-scale`, `touch-action` di `html`, `gesturestart`): peta menangkap semua cubitan, jadi halaman yang terlanjur besar tidak bisa dikecilkan lagi. Yang membesar hanya peta, penampang, dan foto. Isian minimal 16 px, supaya iPhone tidak memperbesar sendiri.
- Safari menyebut koneksi putus "Load failed", Chrome "Failed to fetch". Dua-duanya dikenali di satu tempat (`LOST` di `supabase-api.js`): data yang gagal karena sinyal harus menunggu, bukan dianggap ditolak server.
- Tombol Back Android mengikuti `trail` dan `__onBack` di `app.js`, bukan riwayat browser.
- Rock mass adalah repo `rockmass` apa adanya, diambil dari `main` saat dirakit ke `web/rockmass/`. Jangan menyalin atau mengubahnya dari sini.
- Ekspor GWL, drainhole, dan crack meter harus sama dengan Excel pemilik (`instrumentxl.js`, spec 18 Des bagian 9). Yang dibaca saat impor adalah lembar tiap alat; `Query1` dan `RAW` hanya salinan yang bisa tertinggal. Berkasnya ditulis `xlsxwrite.js`, karena SheetJS tidak bisa menulis gaya, tabel, dan grafik.
- Jendela di atas peta (`sheet`, `rest`, `bindSheetDrag` di `mapview.js`) dipakai Peta dan Live. Yang sedang diisi di dalamnya tidak boleh hilang karena ketukan di peta, dan selama formulir terbuka peta tidak boleh digeser oleh program: tanda + dipakai untuk posisi baru. Batas 520 px di JS dan CSS harus sama.
- EOM satu per pit (`meta.pit`, dipilih saat unggah di Admin), dari XYZ atau DXF berisi titik dan garis 3D (`eomdxf.js`). Z 0 adalah elevasi sah, jangan dibuang. Di Penampang dipakai EOM yang memang ada di bawah garisnya, bukan sekadar yang terbaru.
- Batas pit = garis jenis Batas area dengan `attrs.batas_pit`, boleh lebih dari satu (`limitRings`). EOM dan desain dipotong saat diunggah, jadi bagian yang terbuang hanya kembali dari berkas aslinya.
- Semua jenis instrumen tersembunyi di peta sampai dicentang di Lapisan (`groupOff`); yang tidak aktif (`instrument.active`) kelompok tersendiri (`groupOf`, awalan `x`) dan tidak dihitung di Live. Bacaannya tidak pernah ikut hilang. Di Live yang menentukan adalah daftarnya (`keep`), ditambah jenis yang dicentang.
- Tabel di Admin > Instrumen menyimpan per sel lewat `patchInst`, satu per satu: dua perubahan cepat pada alat yang sama akan saling menimpa kalau dikirim bersamaan. Di halaman Data, formulir yang sama dengan di peta (`formSheet`) dibuka di atas tabel; selama terbuka, tabel tidak boleh digambar ulang.
- Menu: laci di HP, bilah kiri mulai 900 px. Halaman di dalam Admin dan Data ada di bilah itu, jadi tab di halamannya hanya untuk layar kecil. Di samping peta bilahnya menyempit di bawah 1180 px.
- Laporan harian ke PPT adalah proyek terpisah atas permintaan pemilik, sampai alurnya terbukti: artifact claude.ai "mosz report". Live sudah pindah ke sini (spec 25 Des). Proyek itu membaca `data.json` dari Unduh cadangan (`backup.js`): `workspace`, `members`, dan `features` beserta `attrs`-nya. Mengganti nama atau bentuknya, atau menambah jenis di `types.js`, berarti menyesuaikan `bacaCadangan` di sana juga.

## Uji
- `npm ci && npm test`, sekitar 4 menit. Tes yang dilewati butuh berkas asli pemilik atau `web/rockmass/`.
- `python3 tests/e2e_NAMA.py` satu per satu (Playwright, menyalakan servernya sendiri). `e2e_siap.py`, `e2e_ortho.py`, dan `e2e_prioritas.py` juga jalan dengan `BROWSER=webkit` (di GitHub Actions). `e2e_rockmass.py` butuh repo rockmass di `web/rockmass/`.
- `node tests/server.mjs 8900`: SQL asli di laptop, sinyal bisa dibuat mati atau lemah. Dipakai `e2e_sinyal.py`, `e2e_live.py`, dan `e2e_siap.py` (tambang karangan di `live_seed.py`).
- Emulator Android dan simulator iPhone (`scripts/iphone-e2e.mjs`) hanya di GitHub Actions, sekitar 10 menit, untuk push ke `tahap2a`. Pemilik minta fitur baru dicoba di sana seperti orang memakainya: ketukan di layar, bukan panggilan fungsi.

## Cabang dan rilis
- Kerjakan di `tahap2a`, tunggu Android E2E dan job `webkit` di iPhone E2E (mesin Safari) hijau, baru gabungkan ke `main`. Job `simulator` memakai Mac gratis GitHub yang antreannya bisa berjam-jam: baca hasilnya kalau sudah ada, tetapi rilis tidak menunggunya.
- Push ke `main` langsung memasang web dan menawarkan APK baru ke semua HP tim.
- Repo ini publik: jangan menyimpan data tambang, nama orang, foto, atau kunci. Berkas di `tests/fixtures/` karangan, dan ortho besar dibuat saat tes jalan (`ecwwrite.mjs`).
- Kunci `service_role` tidak pernah masuk kode atau chat. Kunci tanda tangan APK tidak boleh diganti: APK dengan kunci lain tidak bisa dipasang di atas yang lama.

## Gaya
- Kode, komentar, dan pesan commit berbahasa Inggris; komentar hanya untuk alasannya. Teks di layar dan dokumen berbahasa Indonesia yang dipahami orang lapangan.
- Tanpa kerangka kerja dan tanpa langkah build untuk web. Pustaka ada di `web/vendor/`.
- Tampilan mengikuti spec 24 Des ("lembar gambar yang hidup"): garis tipis, tanpa kartu berbayang, kuning hanya untuk satu tindakan utama per layar.
