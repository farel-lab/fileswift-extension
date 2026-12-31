# FileSwift — Universal Web File Collector (Chrome / Edge Extension v1.14.0)

> **100% Lokal • Manifest V3 • Tanpa Pelacakan • Tanpa Izin `<all_urls>` Permanen • Open Source (MIT)**

**FileSwift** adalah ekstensi browser **Google Chrome & Microsoft Edge (Manifest V3)** yang cepat, ringan, dan aman untuk mendeteksi, mempratinjau (*preview*), dan mengunduh banyak file sekaligus (**PDF, Excel, PPT, Tautan YouTube/Web, Audio, Video, Dokumen, Arsip, Gambar**) dari halaman web yang sedang Anda buka — lengkap dengan **Auto-ZIP berfolder otomatis (> 5 file)** dan **Mode Panel Samping (Side Panel)**.

> **Tautan Cepat:** [**Unduh Versi Terbaru (Releases)**](https://github.com/farel-lab/fileswift-extension/releases/latest) • [**Tutorial Pasang di Browser**](#tutorial-pasang-install-di-browser-kamu)

---

## TUTORIAL PASANG (INSTALL) DI BROWSER KAMU

Ikuti 5 langkah mudah berikut (~1 menit, tanpa perlu paham coding):

1. **Unduh file ZIP resmi:** Buka [**Halaman Releases Terbaru**](https://github.com/farel-lab/fileswift-extension/releases/latest) → gulir ke bagian **Assets** → klik **`FileSwift-v1.14.0.zip`** *(atau versi terbaru yang tersedia)*.
   > *Catatan: Sebaiknya **jangan** memakai tombol hijau `Code → Download ZIP` agar tidak bingung dengan folder ganda saat mengekstrak.*
2. **Ekstrak file `.zip` ke folder permanen:** Klik kanan file `.zip` → pilih **Extract All...** (*Ekstrak Semua*) → simpan di lokasi yang tidak akan dihapus (contoh: `Documents\FileSwift`). Jangan hapus folder ini setelah ekstensi terpasang.
3. **Buka halaman Ekstensi & aktifkan Developer Mode:** Ketik alamat berikut langsung di **kolom alamat URL paling atas (Address Bar)** — bukan di kotak pencarian Google:
   - **Google Chrome:** ketik `chrome://extensions` lalu tekan **Enter** → aktifkan sakelar **Developer mode** (*Mode pengembang*) di **pojok kanan atas**.
   - **Microsoft Edge:** ketik `edge://extensions` lalu tekan **Enter** → aktifkan sakelar **Developer mode** (*Mode pengembang*) di **panel menu sebelah kiri**.
4. **Muat folder FileSwift (`Load unpacked`):** Klik tombol **Load unpacked** (*Muat yang belum dibuka*) → pilih folder hasil ekstrak yang **di dalamnya langsung terdapat file `manifest.json`** → klik **Select Folder**.
5. **Sematkan (Pin) ikon FileSwift:** Klik ikon **Puzzle** di pojok kanan atas toolbar browser → klik ikon **Pin** di samping **FileSwift** agar bisa dibuka 1 klik kapan saja.

### Cara Update dari Versi Lama

1. Unduh file `.zip` versi terbaru dari [**Halaman Releases Terbaru**](https://github.com/farel-lab/fileswift-extension/releases/latest).
2. Ekstrak dan **timpa (replace)** seluruh isi folder `FileSwift` yang lama.
3. Buka `chrome://extensions` / `edge://extensions`, lalu klik ikon **Reload (`↻`)** di kartu FileSwift *(tidak perlu menghapus ekstensi terlebih dahulu)*.

### Troubleshooting Cepat (Jika Mengalami Kendala)

- **Muncul error `Manifest file is missing or unreadable`:** Pastikan file `.zip` sudah diekstrak terlebih dahulu, lalu buka masuk satu tingkat lagi sampai folder yang dipilih **langsung berisi file `manifest.json`** (bukan file `.zip`-nya dan bukan folder pembungkus di luarnya).
- **Malah membuka pencarian Google saat mengetik `chrome://extensions`:** Pastikan teks `chrome://extensions` (atau `edge://extensions`) diketik/ditempel di **Address Bar paling atas** browser, lalu tekan **Enter**.
- **Apakah aman jika muncul info ekstensi mode pengembang?** Aman. Peringatan tersebut standar browser untuk setiap ekstensi yang dipasang manual di luar Chrome Web Store. FileSwift bekerja **100% lokal**, tanpa analitik/pelacakan, dan seluruh kode sumbernya terbuka untuk diperiksa di repositori ini.

---

## Fitur Utama

| Fitur | Ringkasan |
| :--- | :--- |
| **Mesin Universal 5-Lapis** | Mendeteksi link statis, Shadow DOM, tab PDF langsung, Google Drive/Docs/Slides/Sheets, Microsoft Office Online Viewer, SharePoint, Dropbox, PDF.js, **Moodle/LMS** (`mod/resource`, `mod/folder`, `mod/url`, `mod/page`, `mod/book`), OJS/DSpace/WordPress Download, tautan `/export-excel`, laporan `.xls` HTML-table legacy, dan **SPA / Flutter JSON API** (termasuk path relatif terverifikasi). |
| **Katalog 1-Hop & Dashboard Multi-Mata Kuliah** | Mendeteksi otomatis **Dashboard Moodle/LMS** (hingga 30 mata kuliah) **dan halaman Katalog umum** (perpustakaan e-book, OJS jurnal, repositori kampus, katalog WordPress) → pindai seluruh halaman detail dalam 1 klik secara *read-only* tanpa buka satu per satu. Jika tombol unduh memakai form/CAPTCHA terproteksi, FileSwift menampilkan penjelasan yang jelas. |
| **Batch Excel & Spreadsheet (Dedicated)** | Kategori khusus **Excel** (`.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.xltx`, `.xltm`, `.ods`, `.csv`, `.tsv`), Google Sheets, Office Viewer, SharePoint `?web=1`, tautan `/export-excel` & `?format=xlsx`, atribut `data-excel`/`data-csv`, serta dukungan Auto-ZIP untuk file `.xls` HTML-table legacy dengan header `attachment`/MIME Excel. |
| **Mode Pintar SIMAN Wasdal (`siman.kemenkeu.go.id`)** | Deteksi otomatis seluruh **30 format Excel** di tab **Laporan** (`Dokumen Semester` & `Dokumen Tahunan` × `Excel Periodik`, `Excel Insidentil`, `Excel Penertiban` → `Format A–F, GH`) dengan **Mode Senyap (Stealth) + Single-Seed Turbo Paralel** (1 *seed click* tersembunyi + *parallel XHR replay* hingga 6 paralel + *self-healing UI fallback*, tanpa kedip dropdown/spinner/toast) dan bungkus **1 ZIP berfolder rapi** (tanpa membaca `localStorage`/cookie). |
| **Mode Pintar HSI Edu (`edu.hsi.id`)** | Membaca langsung daftar lengkap **PDF Summary** & **Audio Materi** dalam `< 1 detik` tanpa menggerakkan halaman sama sekali. |
| **Filter Gabungan Mata Kuliah × 10 Kategori** | Chip filter 2 baris rapi (`Semua`, `PDF`, `Excel`, `PPT`, `Tautan`, `Audio`, `Video`, `Dokumen`, `Arsip`, `Gambar`) + dropdown **Mata Kuliah** — tombol unduh & Auto-ZIP otomatis mengikuti filter aktif. |
| **Auto-ZIP Lokal Berfolder (> 5 File)** | Tanpa library eksternal (zero-copy PKZIP STORE + CRC-32). Otomatis memisahkan folder per **Mata Kuliah** & per **Kategori** (`PDF/`, `Excel/`, `PPT/`, `Audio/`, `Tautan/`) dengan *fallback* paralel otomatis jika ada file yang diblokir CORS. |
| **Ekspor Tautan YouTube & Web** | Item pada tab **Tautan** diekspor 100% lokal menjadi **`Daftar_Tautan.html`** (bisa diklik langsung) + **`Daftar_Tautan.txt`** tanpa request ke YouTube. |
| **Hybrid Preview Sebelum Unduh** | Klik ikon **Mata (👁)** untuk pratinjau langsung: Audio/Video/Gambar tampil di modal popup (auto-stop saat ditutup), PDF & Google Docs/Slides terbuka penuh di tab Chrome PDF Viewer (otomatis menghapus `?forcedownload=1` pada Moodle). |
| **Panel Samping (`Side Panel`) + Simpan State** | Sematkan FileSwift di sisi kanan layar agar tetap terbuka saat Anda melihat Preview PDF atau berpindah tab; filter, centangan, pencarian, & posisi scroll terakhir otomatis tersimpan. |
| **Tangkap Live (Opsional)** | Perekam tautan sementara pada tab aktif untuk web dinamis/SPA yang URL filenya baru muncul saat tombol *Play/Unduh* diklik. |

---

## Panduan Singkat Pemakaian

### 1. Dashboard & Mata Kuliah Moodle (mis. `elearning.ut.ac.id`)
- **Dari Dashboard (`/my/`):** Klik ikon **FileSwift** → centang mata kuliah yang diinginkan di panel **Dashboard • N Mata Kuliah** → klik **"Pindai Mata Kuliah Terpilih"** → pilih filter **Mata Kuliah** / tab **PDF / PPT / Tautan / Semua** → klik **Unduh ZIP**.
- **Dari Halaman 1 Mata Kuliah (`course/view.php?id=...`):** Klik ikon **FileSwift** → klik **"Scan Halaman"** → seluruh materi dari semua sesi otomatis terdeteksi.

### 2. HSI Edu (`edu.hsi.id`)
- Login seperti biasa dan buka tab **Materi** pada Silsilah yang diinginkan → klik **FileSwift** → centang **PDF Summary** / **Audio Materi** → klik **"Scan Semua Materi HSI"** (`< 1 dtk`) → klik **Unduh ZIP**.

### 3. SIMAN Kemenkeu — Detail Laporan Wasdal (`siman.kemenkeu.go.id`)
- Login seperti biasa dan buka halaman **Detail Laporan Wasdal** → klik ikon **FileSwift** → centang **Dokumen Semester** / **Dokumen Tahunan** → klik **"Scan Excel SIMAN"** → pilih format yang diinginkan (atau semua 30 format) → klik **Unduh ZIP** (atau matikan centang ZIP untuk unduh satu per satu secara berurutan). Jangan tutup tab SIMAN selama proses berlangsung.

### 4. Website Lain (Universal)
- Buka halaman web apa pun → klik **FileSwift** → klik **"Scan Halaman"**.
- Jika file belum muncul karena link baru dibuat oleh JavaScript saat diklik, nyalakan **Tangkap Live: ON**, klik tombol file/putar media di halaman, lalu klik **Scan Halaman** kembali.

---

## Keamanan & Privasi

- **100% Lokal & Open Source:** Tidak ada analitik, tidak ada iklan, tidak ada pelacakan, tidak ada pengiriman data ke server pengembang/pihak ketiga mana pun.
- **Izin Minimal (Manifest V3):** Hanya menggunakan 6 izin standar (`activeTab`, `scripting`, `downloads`, `storage`, `offscreen`, `sidePanel`) tanpa `host_permissions` permanen (`<all_urls>`). Izin domain opsional hanya diminta saat membungkus ZIP lintas-domain dan dapat dicabut 1 klik di tab **Privasi & Aman**.
- Baca rincian lengkap kebijakan privasi di [PRIVACY.md](./PRIVACY.md).

---

## Struktur Proyek (Untuk Pengembang)

```text
fileswift-extension/
├── manifest.json                 # Manifest V3 (v1.14.0)
├── background.js                 # Service Worker (antrean unduhan, keep-alive, cache sesi, ZIP orchestrator)
├── lib/
│   └── zip_builder.js            # Zero-dependency PKZIP STORE + CRC-32 builder (zero-copy Blob parts)
├── offscreen/
│   ├── zipper.html               # MV3 Offscreen document (reason: BLOBS)
│   └── zipper.js                 # Parallel fetcher (timeout, CORS omit retry, HTML guard)
├── content/
│   ├── resolvers/
│   │   ├── url_utils.js          # Klasifikasi 9 kategori, normalizer Cloud/YouTube, safety filter
│   │   ├── link_resolver.js      # Same-origin Moodle & LMS redirect/wrapper resolver
│   │   ├── api_walker.js         # Universal read-only JSON API replay & recursive walker
│   │   └── course_crawler.js     # Dashboard multi-course crawler + Moodle full-course index
│   ├── scanner.js                # Orkestrator pemindai universal multi-lapis
│   ├── hsi_preset.js             # Preset kilat HSI Edu (API replay + Flutter semantics fallback)
│   ├── siman_preset.js           # Preset SIMAN Wasdal (30 format Excel tab Laporan + Blob/ZIP runner)
│   └── live_capture.js           # Mode Tangkap Live (MAIN world, closure-safe teardown)
├── popup/
│   ├── popup.html / popup.css / popup.js  # UI Popup & Chrome Side Panel + Hybrid Preview
├── icons/                        # Ikon ekstensi (16, 32, 48, 128 px)
├── PRIVACY.md                    # Kebijakan Privasi & kepatuhan Chrome Web Store (ID + EN)
└── LICENSE                       # Lisensi MIT
```

---

## Lisensi

Dirilis di bawah lisensi **MIT** — lihat [LICENSE](./LICENSE) untuk detail lengkap.
