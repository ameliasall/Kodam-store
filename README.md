# KODAM Store

Website e-commerce full-stack untuk brand KODAM. Project menggunakan Node.js native HTTP server, HTML, CSS, dan JavaScript. Tidak membutuhkan framework frontend atau dependency npm tambahan.

## Fitur

### Frontend
- Landing page KODAM dengan warna dan identitas visual yang mengikuti Pitch Kodam.
- Katalog Chocolate Edamame, Crispy Edamame, dan Selai Edamame (coming soon).
- Varian Milk Chocolate dan White Chocolate.
- Add to cart, ubah jumlah, hapus produk, dan penyimpanan keranjang di browser.
- Checkout dengan data penerima.
- Pilihan COD dan Midtrans Snap.
- Cek tarif JNE, J&T, dan SiCepat melalui Biteship jika API sudah diaktifkan.
- Halaman lacak pesanan menggunakan nomor pesanan dan email.
- Informasi nilai gizi dua varian Chocolate Edamame.

### Backend
- REST API produk, shipping quote, checkout, order tracking, dan webhook pembayaran.
- Penyimpanan pesanan pada `data/orders.json`.
- Penyimpanan katalog pada `data/products.json`.
- Integrasi Midtrans Snap untuk pembayaran online.
- Integrasi Biteship untuk cek tarif kurir dan pembuatan order pengiriman dari dashboard admin.
- Verifikasi signature webhook Midtrans.
- Dashboard admin untuk mengelola harga, visibilitas produk, status pesanan, ongkir, nomor resi, pengiriman, dan link tagihan.

## Menjalankan project

Persyaratan: Node.js 20 atau lebih baru.

```bash
# 1. Masuk ke folder project
cd kodam-store

# 2. Salin file konfigurasi
cp .env.example .env

# 3. Isi minimal password admin pada .env
# ADMIN_PASSWORD=buat-password-yang-kuat

# 4. Jalankan server
npm start
```

Buka:
- Website: http://localhost:3000
- Dashboard admin: http://localhost:3000/admin

Tidak perlu menjalankan `npm install` karena project menggunakan modul bawaan Node.js.

## Konfigurasi admin

Isi `ADMIN_PASSWORD` di file `.env`. Gunakan password yang kuat. Dashboard admin meminta password ini untuk membaca dan mengubah data.

## Mengaktifkan payment gateway Midtrans

1. Buat atau gunakan akun merchant Midtrans.
2. Ambil Client Key, Server Key, dan Signature Secret Key dari Midtrans Dashboard.
3. Isi variabel berikut pada `.env`:

```env
MIDTRANS_ENVIRONMENT=sandbox
MIDTRANS_CLIENT_KEY=YOUR_CLIENT_KEY
MIDTRANS_SERVER_KEY=YOUR_SERVER_KEY
MIDTRANS_SIGNATURE_SECRET_KEY=YOUR_SIGNATURE_SECRET_KEY
APP_URL=http://localhost:3000
```

4. Atur Payment Notification URL di Midtrans Dashboard menjadi:

```text
https://domain-website-anda/api/webhooks/midtrans
```

5. Uji pembayaran di Sandbox terlebih dahulu. Setelah seluruh alur lulus uji, ubah `MIDTRANS_ENVIRONMENT=production` dan gunakan kredensial Production.

**Penting:** Server Key dan Signature Secret Key hanya boleh disimpan di backend `.env`. Jangan masukkan kedua key tersebut ke file frontend atau repository publik. Frontend hanya menerima Client Key.

## Mengaktifkan tarif kurir JNE, J&T, dan SiCepat

Project memakai Biteship sebagai aggregator tarif kurir. Isi API key dan kode pos titik pickup KODAM:

```env
BITESHIP_API_KEY=YOUR_BITESHIP_API_KEY
BITESHIP_ORIGIN_POSTAL_CODE=kode_pos_gudang_kodam
BITESHIP_COURIERS=jne,jnt,sicepat
```

Jika dua variabel utama tersebut belum diisi, checkout menampilkan pilihan pengiriman manual dan pesanan menunggu konfirmasi ongkir admin. Tarif real tidak dibuat-buat.

Untuk membuat order pickup dan nomor resi melalui dashboard admin, isi juga alamat lengkap dan kontak pickup. Pembuatan order pengiriman memakai kuota dan saldo Biteship sesuai ketentuan akun, jadi uji dengan key staging terlebih dahulu:

```env
BITESHIP_ORIGIN_ADDRESS=alamat lengkap lokasi pickup
BITESHIP_ORIGIN_CONTACT_NAME=Nama penanggung jawab pickup
BITESHIP_ORIGIN_CONTACT_PHONE=Nomor telepon pickup
BITESHIP_ORIGIN_CONTACT_EMAIL=email pickup (opsional)
BITESHIP_ORIGIN_NOTE=Catatan lokasi pickup (opsional)
```

Kode pos dan alamat pickup belum tercantum lengkap dalam pitch deck. Pastikan data ini diisi dengan alamat operasional KODAM yang benar sebelum mengaktifkan pengiriman.

COD pada kurir reguler hanya ditawarkan jika hasil tarif Biteship menyatakan layanan tersebut mendukung COD. Pada mode pengiriman manual, admin perlu mengonfirmasi ongkir dan ketersediaan COD secara langsung kepada pembeli.

## Data produk dan catatan sumber

Katalog awal diambil dari Pitch Kodam:
- Chocolate Edamame, dengan varian Milk Chocolate dan White Chocolate.
- Crispy Edamame.
- Selai Edamame, berstatus coming soon.
- Harga katalog awal Rp15.000 per pcs.
- Informasi nutrisi Milk Chocolate dan White Chocolate mengikuti tabel pada pitch deck.

Pitch deck tidak mencantumkan rincian komposisi lengkap, berat bersih Crispy Edamame, atau tarif pengiriman. Karena Biteship membutuhkan berat produk, `weightGram: 100` pada `data/products.json` adalah **nilai estimasi teknis sementara**, bukan klaim berat bersih produk. Ubah sesuai hasil penimbangan produk beserta kemasan sebelum menggunakan tarif kurir secara live.

Harga dan data produk dapat diedit melalui dashboard admin. Untuk mengubah deskripsi, varian, foto, atau data nutrisi, edit `data/products.json`.

## Alur operasional

1. Pembeli memilih produk dan menambahkan produk ke keranjang.
2. Pembeli mengisi alamat dan kode pos.
3. Website meminta tarif kurir ke Biteship jika integrasi tersedia.
4. Pembeli memilih kurir dan metode pembayaran.
5. Untuk Midtrans, backend membuat Snap token dan frontend membuka halaman pembayaran.
6. Midtrans mengirim notifikasi ke `/api/webhooks/midtrans`. Backend memverifikasi signature dan memperbarui status pembayaran.
7. Admin memproses pesanan dan dapat membuat pengiriman Biteship dari dashboard jika data pickup sudah lengkap.
8. Pembeli melacak pesanan menggunakan nomor pesanan dan email checkout.

## Penyimpanan dan kesiapan produksi

Project ini merupakan starter full-stack yang dapat dijalankan langsung. Data tersimpan di file JSON lokal. Sebelum digunakan untuk transaksi produksi dengan banyak admin atau banyak proses server, pindahkan penyimpanan ke database seperti PostgreSQL, aktifkan HTTPS, siapkan backup berkala, batasi akses admin, dan lakukan uji transaksi serta pengiriman end-to-end.

## Struktur folder

```text
kodam-store/
├── data/
│   ├── orders.json
│   └── products.json
├── public/
│   ├── assets/
│   ├── admin.html
│   ├── admin.css
│   ├── admin.js
│   ├── app.js
│   ├── index.html
│   └── styles.css
├── .env.example
├── .gitignore
├── package.json
├── README.md
└── server.js
```

## Dokumentasi integrasi resmi

- Midtrans Snap: https://docs.midtrans.com/docs/snap-snap-integration-guide
- Midtrans Access Keys: https://docs.midtrans.com/docs/access-keys
- Midtrans Webhooks: https://docs.midtrans.com/docs/https-notification-webhooks
- Biteship Rates API: https://biteship.com/id/docs/api/rates/retrieve
- Biteship Create Order API: https://biteship.com/id/docs/api/orders/create
