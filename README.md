# Zahra's Bakehouse — Toko Online + QRIS

Folder **`situs/`** = yang di-upload ke Cloudflare Pages.
Folder `supabase/`, `apps-script/`, `tests/` **jangan** di-upload.

Mode awal: **QRIS statis** (gambar + kode unik), dikonfirmasi penjual lewat `admin.html`.

## Urutan live hari ini

### 1. Supabase
1. Buat project, buka **SQL Editor**, jalankan seluruh `supabase/schema.sql`
   (aman dijalankan ulang bila versi lama sudah pernah dipasang).
2. Buat token acak minimal 32 karakter, lalu jalankan perintah "LANGKAH TERAKHIR"
   di bagian bawah file itu dengan token tersebut.
3. **Settings > API Keys**: salin Project URL dan *publishable key* (`sb_publishable_...`).
4. **Realtime > Settings**: pastikan akses kanal publik diizinkan.

### 2. Google Apps Script
1. Di script.google.com, tempel `apps-script/Code.gs`.
2. **Project Settings > Script Properties**:

| Nama | Nilai |
|---|---|
| SUPABASE_URL | Project URL |
| SUPABASE_PUBLISHABLE_KEY | publishable key |
| BACKEND_TOKEN | token dari langkah 1 |
| QRIS_MODE | STATIC |
| ADMIN_PIN | 6–12 angka (jangan tanggal lahir atau 123456) |

3. Jalankan fungsi `testSetup` dan beri izin.
4. **Deploy > New deployment > Web app**: Execute as *Me*, Who has access *Anyone*.
   Salin URL `/exec`.
   Bila kode diubah kelak: **Manage deployments > Edit > New version**.

### 3. Isi konfigurasi
Isi `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `APPS_SCRIPT_URL` di `situs/assets/js/config.js`.
Jangan menaruh PIN, token, atau Server Key di folder `situs/`.

### 4. Foto
Lihat `situs/img/BACA-SAYA.txt`. Foto makanan belum ada di paket.

### 5. Cloudflare Pages (Direct Upload)
1. Dashboard Cloudflare > **Workers & Pages**.
2. **Create application > Get started > Drag and drop your files**.
3. Isi nama project, seret folder **`situs`**, lalu **Deploy site**.
4. Memperbarui: buka project > **Create a new deployment** (Production), seret folder `situs` lagi.

Batas unggah lewat dashboard: 1.000 file, 25 MiB per file.

### 6. Uji sebelum disebar (wajib)
1. Buka `https://<nama>.pages.dev/admin.html` di HP penjual, masukkan PIN, bookmark,
   tekan **Aktifkan suara**.
2. Dari HP lain, buat pesanan. Admin harus berbunyi dan menampilkan nominal unik.
3. Pindai QRIS dengan aplikasi pembayaran: nama merchant harus **Zahra's Bakehouse**.
   Bayar sesuai nominal dan pastikan dana masuk di aplikasi merchant.
4. Tekan **Tandai Lunas**; layar pembeli dan tautan struk harus berubah menjadi lunas.

## Aturan untuk penjual
- **Cek mutasi di aplikasi/rekening merchant** dan cocokkan nominal sampai rupiah terakhir
  sebelum menekan Tandai Lunas. Tangkapan layar dari pembeli bisa dipalsukan.
- Tandai Lunas tidak punya tombol urung.
- Bunyi hanya terdengar selama halaman admin terbuka dan layar menyala.
- Pesanan tidak dibayar tidak hilang sendiri; tekan **Batalkan**.
- HP hilang: ganti `ADMIN_PIN`; semua perangkat otomatis keluar.
- 8 kali PIN salah mengunci login baru 15 menit (perangkat yang sudah masuk tetap jalan).

## Harga dan menu
Harga yang ditagih berasal dari tabel `menu_items` di Supabase. Set `active` = false bila habis.
Menu baru harus ada di tabel itu dan di `assets/js/menu-data.js` dengan `sku` yang sama.

## Pindah ke QRIS dinamis (kelak)
1. Daftar Midtrans, aktifkan QRIS. Uji dulu dengan Sandbox.
2. Script Properties: `QRIS_MODE` = `DYNAMIC`, tambah `MIDTRANS_SERVER_KEY` dan
   `MIDTRANS_IS_PRODUCTION` (`false` untuk Sandbox, `true` untuk Production).
3. Jalankan `installTrigger` sekali.
4. Ubah `QRIS_MODE: 'DYNAMIC'` di `config.js`, lalu upload ulang.

Uji Sandbox: salin URL "SANDBOX" di layar QRIS ke simulator.sandbox.midtrans.com.

## Batasan
- Ongkir tidak termasuk; ditagih lewat WhatsApp.
- Kode unik (Rp101–499) ditambahkan ke tagihan pembeli.
- Tautan struk bisa dibuka siapa pun yang memegangnya (tanpa nomor HP dan alamat).
- Pembatas spam sederhana: 3 pesanan menunggu per nomor per 15 menit, 60 pesanan per 10 menit.
- Apps Script punya kuota harian; Tailwind CDN cukup untuk toko kecil.
