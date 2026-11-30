# Kebijakan Privasi & Keamanan — FileSwift (Universal Web File Collector)

**Berlaku sejak:** 26 November 2026  
**Versi Ekstensi:** 1.9.0 (Manifest V3)

---

## Ringkasan Singkat untuk Pengguna
- **0% Pengumpulan Data:** FileSwift **tidak meminta, membaca, menyimpan, atau mengirimkan data pribadi apa pun** (tidak ada login ekstensi, tidak ada email, tidak ada password, tidak ada riwayat browsing).
- **100% Berjalan Lokal:** Seluruh pemindaian tautan file, pengemasan arsip `.zip`, dan proses unduhan terjadi sepenuhnya di browser perangkat Anda sendiri.
- **Tanpa Server Eksternal:** Ekstensi tidak menghubungi server milik pengembang atau pihak ketiga mana pun.
- **Aman untuk Semua Akun:** Siapa pun dapat menggunakan ekstensi ini pada browser-nya sendiri; ekstensi hanya memanfaatkan sesi browser aktif pengguna untuk mengunduh file yang memang dapat diakses secara sah oleh akun tersebut.

---

## 1. Data yang Dikumpulkan
**Tidak ada.** FileSwift tidak mengumpulkan:
- Informasi identitas pribadi (nama, email, nomor HP, NIP, alamat).
- Kredensial autentikasi (password atau cookie akun). *(Catatan transparan Mode Pintar HSI Edu: saat Anda secara eksplisit menekan tombol **Scan Semua Materi HSI** di `edu.hsi.id`, ekstensi membaca token sesi sementara di RAM tab aktif semata-mata untuk memanggil endpoint resmi `edu-api.hsi.id` milik sesi Anda sendiri. Token tersebut **tidak pernah dikirim** ke server pengembang/pihak ketiga dan **tidak disimpan** ke `chrome.storage`.)*
- Riwayat penjelajahan (browsing history) atau aktivitas lintas tab.
- Analitik penggunaan, telemetri, atau laporan crash ke server eksternal.

Satu-satunya data yang disimpan hanyalah **preferensi antarmuka lokal** (jumlah unduhan paralel, ambang batas Auto-ZIP, format penamaan file, filter gambar ikon kecil, dan nama folder default) menggunakan `chrome.storage.local` di perangkat Anda sendiri. Data ini tidak pernah meninggalkan perangkat Anda.

*(Catatan bawaan browser: URL file yang diunduh oleh Anda tercatat di riwayat unduhan lokal Chrome milik Anda sendiri sebagaimana unduhan browser biasa.)*

---

## 2. Penjelasan Izin Browser (Minimum Permissions)
Sesuai prinsip *Least Privilege* dari **Google Chrome Web Store Developer Program Policies**, FileSwift hanya meminta izin minimal yang benar-benar diperlukan:

| Izin | Sifat | Tujuan Penggunaan | Batasan Keamanan |
| :--- | :--- | :--- | :--- |
| `activeTab` | Dasar | Membaca tautan file pada **tab yang sedang aktif saja** saat Anda mengklik ikon FileSwift. | Tidak memiliki akses latar belakang ke tab lain atau semua situs. |
| `scripting` | Dasar | Menjalankan skrip pemindai lokal pada tab aktif secara *on-demand* saat tombol **Scan** ditekan. | Tidak berjalan otomatis pada situs yang tidak Anda pindai. |
| `downloads` | Dasar | Menyimpan file atau arsip `.zip` yang Anda pilih ke folder *Downloads* browser Anda. | Hanya mengunduh file yang Anda pilih dan konfirmasi. |
| `storage` | Dasar | Menyimpan pengaturan lokal di `chrome.storage.local`. | Tidak disinkronkan atau dikirim ke server eksternal mana pun. |
| `offscreen` | Dasar (MV3) | Membuka dokumen lokal sementara (reason: `BLOBS`) untuk membungkus file menjadi 1 arsip `.zip` di memori lokal lalu segera menutupnya. | Tidak memunculkan UI, tidak mengakses jaringan eksternal selain file unduhan Anda, dan langsung membersihkan RAM setelah selesai. |
| `sidePanel` | Dasar (UI) | Memungkinkan pengguna menyematkan tampilan FileSwift di **Panel Samping Chrome** agar tetap terbuka saat melihat pratinjau file atau berpindah tab. | Murni izin antarmuka lokal Chrome; tidak memberi akses data situs web baru apa pun. |
| `optional_host_permissions` | **Opsional (Per-Domain)** | Meminta izin **khusus untuk domain file yang sedang Anda unduh** (mis. `edu-api.hsi.id` & `kbm.ap-south-1.linodeobjects.com`) *hanya saat pertama kali Anda memilih mode Bungkus ZIP* agar browser mengizinkan pembacaan byte file lintas-domain ke dalam `.zip`. | **Tidak diminta saat instalasi.** Anda bebas menolak (otomatis *fallback* ke unduh terpisah) dan dapat mencabut izin kapan saja lewat tombol 1 klik di tab **Privasi & Aman**. |

---

## 3. Kepatuhan Kebijakan Google Chrome Web Store
FileSwift dibangun untuk mematuhi penuh ketentuan Google Chrome Web Store:
1. **Manifest V3:** Menggunakan *Service Worker* modern, *Offscreen Document* (`BLOBS`), dan `content_security_policy` ketat (`script-src 'self'`).
2. **Single Purpose Policy:** Memiliki satu fungsi yang jelas dan sempit, yaitu membantu pengguna mendeteksi dan mengunduh file (satuan maupun `.zip`) dari halaman web yang sedang dibuka.
3. **No Remote Code:** Seluruh kode JavaScript (termasuk ZIP builder murni), HTML, CSS, dan aset ikon dibundel 100% di dalam paket ekstensi tanpa memuat skrip eksternal atau menggunakan `eval()`.
4. **Limited Use & Zero Data Transfer:** Tidak menjual, membagikan, atau mentransfer data pengguna ke pihak ketiga dalam bentuk apa pun.
5. **Respects Access Controls & Same-Origin Boundaries:** Ekstensi tidak melewati autentikasi, CAPTCHA, DRM, atau pembatasan akses server. Fitur *Smart Deep Resolve* (untuk Moodle/LMS) hanya berjalan saat pengguna menekan tombol **Scan Halaman** secara eksplisit (tidak pernah saat popup sekadar dibuka), hanya memeriksa tautan yang sudah tampil di halaman aktif pada domain yang sama (*same-origin*, maks 4 paralel, hanya *read-only*, otomatis memblokir URL aksi seperti `logout`/`delete`/`submit`/`action=`). Catatan: pada platform Moodle, membuka header/halaman `mod/resource/view.php` dapat tercatat oleh sistem kampus sebagai aktivitas melihat materi tersebut. Pengunduhan paralel dibatasi maksimal 6 file bersamaan (default 4) agar tetap ramah terhadap server website.

---

## Privacy Policy Summary (English — For Chrome Web Store Review)
**FileSwift — Universal Web File Collector** operates 100% locally inside the user's browser:
- **Data Collection:** None. FileSwift does not collect, store, transmit, sell, or share any personal data, credentials, cookies, browsing history, or telemetry.
- **Permissions Justification:**
  - `activeTab` & `scripting`: Used strictly on-demand when the user clicks the extension icon and triggers a scan on the currently active tab. No permanent broad host permissions (`<all_urls>`) are requested.
  - `downloads`: Used strictly to download user-selected files or locally packaged `.zip` archives into the browser's Downloads folder.
  - `storage`: Used strictly to store local UI preferences (concurrency limit, Auto-ZIP threshold, filename mode, default subfolder) in `chrome.storage.local`.
  - `offscreen` (`BLOBS`): Used strictly to assemble large local `.zip` Blobs and generate temporary object URLs in MV3, closed immediately after download completion.
  - `optional_host_permissions`: Requested strictly on-demand and scoped only to the exact file origin(s) being bundled when the user initiates a ZIP download, with graceful individual-download fallback if declined and 1-click revocation in the Privacy tab.
- **Remote Code:** None. All code (including our zero-dependency PKZIP builder) is self-contained inside the extension package under strict Manifest V3 CSP.
- **Compliance:** Fully complies with the Google Chrome Web Store Developer Program Policies, including Single Purpose, Minimum Permissions, and User Data Privacy / Limited Use requirements.
