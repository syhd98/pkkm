# PKKM SaaS

**Portal Bukti Otentik & Penilaian Kinerja Kepala Madrasah Multi-Madrasah & Multi-Tahun**

PKKM SaaS adalah aplikasi web multi-tenant berbasis **Cloudflare Workers (Paid) + Static Assets + Cloudflare D1** dengan penyimpanan berkas bukti pada **Google Drive milik masing-masing madrasah (Buyer-Owned Google Drive)** melalui OAuth 2.0 (`drive.file`).

Mendukung jenjang **RA, MI, MTs, dan MA**, periode tak terbatas lintas tahun dengan arsip terkunci & snapshot identitas/logo, mode **PKKM Tahunan** (95 indikator / skor maks 380) dan **PKKM 4 Tahunan** (108 indikator / skor maks 432) sesuai **SK Dirjen Pendis No. 1111/2019 (`juknis_1111_2019_v1`)**, penilaian multi-asesor, serta ekspor PDF resmi Unicode/Arab.

---

## Arsitektur

- **Runtime & Static Hosting:** Cloudflare Workers Paid (`src/worker.js`) + Static Assets (`public/`, `html_handling: "none"`, `run_worker_first` pada `/`, `/*.html`, `/api/*`, `/m/*`, `/superadmin`, `/superadmin/`, `/privacy`, `/privacy/`, `/terms`, `/terms/`).
- **Database:** Satu Cloudflare D1 database (`pkkm-saas-db`) dengan isolasi `tenant_id` & `period_id`, composite foreign keys, partial unique index untuk periode aktif, serta backup otomatis Cloudflare D1 Time Travel (hingga 30 hari pada Workers Paid).
- **Penyimpanan Bukti:** Google Drive milik masing-masing madrasah (`PKKM - <Nama Madrasah> / <Periode> / <Kode Indikator>`), ditandai dengan `appProperties` agar bebas duplikasi folder dan terlindungi ref-count sebelum pemindahan ke Drive Trash.
- **Keamanan:**
  - Strict CSP (`script-src 'self'`, zero inline `<script>`, zero `on*=`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`.
  - Password hashing PBKDF2-HMAC-SHA256 100.000 iterasi (`>= 8` karakter untuk tenant users, `>= 12` karakter untuk Super Admin).
  - Cookie sesi `HttpOnly`, `Secure`, `SameSite=Lax` terisolasi per slug (`pkkm_sess_<slug>`) dan terpisah untuk Super Admin (`pkkm_super_session`), dengan revokasi `session_version`.
  - Enkripsi `AES-256-GCM` (`TOKEN_ENCRYPTION_KEY`) untuk `refresh_token` Google Drive di D1.
  - Default workspace `public_preview = 0` (**Wajib Login**); skor, catatan, dan ekspor tidak pernah publik.
  - Cron pembersihan per jam (`0 * * * *`) untuk `upload_sessions`, `oauth_states`, dan `login_rate_limits` kedaluwarsa.

### Peta Rute Utama

| Rute | Keterangan |
|---|---|
| `GET /` (dan `/index.html`) | Halaman publik PKKM SaaS + launcher slug workspace + link `/privacy` & `/terms` |
| `GET /privacy` (dan `/privacy.html`) | Kebijakan Privasi (Google OAuth Limited Use, `drive.file`, enkripsi, penghapusan permanen & D1 Time Travel) |
| `GET /terms` (dan `/terms.html`) | Ketentuan Layanan (termasuk Read-Only / Export Grace Mode) |
| `GET /superadmin` (dan `/superadmin.html`) | Konsol Super Admin (onboarding tenant, masa langganan, ekspor, pulihkan periode, audit log, hapus permanen) |
| `GET /m/:slug` | Portal PKKM madrasah (mengembalikan `404` untuk slug tidak dikenal/tidak valid) |
| `GET /api/oauth/google/callback` | Callback tunggal Google OAuth 2.0 untuk seluruh tenant |

---

## Pengembangan Lokal (Local Development)

### Prasyarat
- Node.js 20+ dan npm
- Wrangler CLI (terpasang di `devDependencies`)

### 1. Instalasi Dependensi & Ekstraksi Template (Opsional jika sudah ada)
```bash
npm install
# Hanya perlu dijalankan jika ingin mengekstrak ulang public/data/pkkm-template.js dari sumber:
# npm run extract:template
```

### 2. Buat `.dev.vars` Lokal (Jangan Pernah Commit File Ini!)
Buat file `.dev.vars` di root proyek:
```ini
SESSION_SECRET=ganti-dengan-64-karakter-hex-acak-untuk-dev-lokal
TOKEN_ENCRYPTION_KEY=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=
GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-google-client-secret
APP_ORIGIN=http://127.0.0.1:8787
```

Generate kunci acak yang aman untuk `SESSION_SECRET` (32 byte hex) dan `TOKEN_ENCRYPTION_KEY` (32 byte Base64 untuk AES-256-GCM):
```bash
node -e "console.log('SESSION_SECRET=' + crypto.randomBytes(32).toString('hex'))"
node -e "console.log('TOKEN_ENCRYPTION_KEY=' + crypto.randomBytes(32).toString('base64'))"
```

### 3. Terapkan Migrasi D1 Lokal
```bash
npx wrangler d1 migrations apply pkkm-saas-db --local
```

### 4. Seed Akun Super Admin Awal (Password Minimal 12 Karakter)
```bash
npm run seed:superadmin -- --username superadmin --name "Super Admin Utama" --password "GantiPasswordKuat123!" > seed-superadmin.sql
npx wrangler d1 execute pkkm-saas-db --local --file=seed-superadmin.sql
```
*(Hapus `seed-superadmin.sql` segera setelah dijalankan agar tidak tertinggal di disk.)*

### 5. Jalankan Dev Server & Pengujian
```bash
# Jalankan server lokal
npm run dev

# Jalankan seluruh suite pengujian (Workers + Node)
npm test
```

---

## Checklist Deployment Produksi (Cloudflare Workers Paid)

> **Mengapa Workers Paid ($5/bulan) Wajib?**
> Verifikasi password menggunakan Web Crypto PBKDF2-HMAC-SHA256 dengan **100.000 iterasi** (batas maksimum Cloudflare Workers), yang memerlukan batas CPU Workers Paid agar login tidak terhenti pada batas 10 ms paket Free. Paket Paid juga menyediakan retensi backup otomatis **Cloudflare D1 Time Travel** hingga **30 hari**.

### 1. Login Wrangler & Buat Database D1 Produksi
```bash
npx wrangler login
npx wrangler d1 create pkkm-saas-db
```
Salin `database_id` yang dihasilkan dan perbarui nilai `"database_id"` pada `wrangler.jsonc`.

### 2. Terapkan Migrasi D1 Remote
```bash
npx wrangler d1 migrations apply pkkm-saas-db --remote
```

### 3. Konfigurasi Worker Secrets
Setel seluruh secret produksi melalui Wrangler (jangan pernah taruh secret di `wrangler.jsonc` atau git):
```bash
npx wrangler secret put SESSION_SECRET
npx wrangler secret put TOKEN_ENCRYPTION_KEY
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put APP_ORIGIN
```
- `SESSION_SECRET`: 32+ byte string acak (hex/base64).
- `TOKEN_ENCRYPTION_KEY`: **tepat 32 byte dalam encoding Base64** (44 karakter dengan `=`) untuk AES-256-GCM.
- `APP_ORIGIN`: URL origin publik produksi tanpa garis miring akhir, misalnya `https://pkkm.domainanda.id`.

### 4. Seed Super Admin Produksi
```bash
npm run seed:superadmin -- --username superadmin --name "Super Admin PKKM" --password "PasswordSuperKuatMinimal12Karakter!" > seed-prod.sql
npx wrangler d1 execute pkkm-saas-db --remote --file=seed-prod.sql
```
Hapus `seed-prod.sql` segera setelah berhasil dieksekusi.

### 5. Binding Custom Domain
Ikatkan custom domain (misalnya `pkkm.domainanda.id`) melalui **Cloudflare Dashboard → Workers & Pages → `pkkm-saas` → Settings → Domains & Routes → Add Custom Domain**, atau tambahkan blok `routes` pada `wrangler.jsonc`:
```jsonc
"routes": [
  { "pattern": "pkkm.domainanda.id", "custom_domain": true }
]
```
Pastikan domain kustom sama persis dengan nilai secret `APP_ORIGIN`.

### 6. Deploy ke Produksi
```bash
npm run deploy
```
Verifikasi pasca-deploy bahwa rute publik berikut mengembalikan HTTP `200` (tanpa redirect `307`) disertai header `Content-Security-Policy` dan `X-Content-Type-Options: nosniff`:
- `<APP_ORIGIN>/`
- `<APP_ORIGIN>/privacy`
- `<APP_ORIGIN>/terms`
- `<APP_ORIGIN>/superadmin`

---

## Checklist Google Cloud Console OAuth 2.0 & Verifikasi Produksi

### 1. Konfigurasi Kredensial OAuth 2.0 Web Application
1. Buka **Google Cloud Console → APIs & Services → Library** dan aktifkan **Google Drive API**.
2. Buka **APIs & Services → Credentials → Create Credentials → OAuth client ID** (tipe **Web application**).
3. Isi **Authorized JavaScript origins**:
   - `<APP_ORIGIN>`
4. Isi **Authorized redirect URIs** (satu callback tetap untuk seluruh madrasah):
   - `<APP_ORIGIN>/api/oauth/google/callback`
5. Simpan `Client ID` dan `Client Secret` ke Cloudflare secrets (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).

### 2. Konfigurasi OAuth Consent Screen (External / Production)
1. **App name:** `PKKM SaaS`
2. **User support email & Developer contact:** email dukungan resmi Anda.
3. **Authorized domains:** domain utama `<APP_DOMAIN>` (misalnya `pkkm.domainanda.id`, verifikasi kepemilikan domain via Google Search Console).
4. **Application home page:** `<APP_ORIGIN>/`
5. **Privacy policy link:** `<APP_ORIGIN>/privacy`
6. **Terms of service link:** `<APP_ORIGIN>/terms`
7. **Scopes (Non-Restricted — hindari scope `drive` penuh!):**
   - `https://www.googleapis.com/auth/drive.file`
   - `openid`
   - `email`

### 3. Checklist Pengajuan Google OAuth Production Verification
- [ ] Halaman `/`, `/privacy`, dan `/terms` dapat diakses publik (`200 OK`, HTTPS valid, tanpa login).
- [ ] Halaman `/privacy` menampilkan pengungkapan kepatuhan **Google API Services User Data Policy & Limited Use** untuk `drive.file`, enkripsi `AES-256-GCM`, ekspor JSON, peringatan izin tautan *"anyone with the link"* pada Google Drive pembeli saat penghapusan tenant, dan retensi backup **Cloudflare D1 Time Travel** (hingga 30 hari).
- [ ] Domain `<APP_DOMAIN>` (misalnya `pkkm.domainanda.id`) terverifikasi di Google Search Console dengan akun Google Cloud yang sama.
- [ ] Siapkan video demo singkat (unlisted YouTube) yang menampilkan: login Admin Madrasah di `/m/<slug>` → klik Hubungkan Google Drive → layar persetujuan OAuth dengan Client ID terlihat di URL → unggah satu berkas bukti ke folder `PKKM - <Nama Madrasah>` → pratinjau berkas → putuskan koneksi.

### 4. Verifikasi Smoke Langsung Upload Drive (Setelah Kredensial OAuth Terpasang)
Setelah kredensial OAuth produksi aktif pada tenant uji:
1. Hubungkan Google Drive dari `/m/<slug>#settings` dan jalankan tombol **Uji Koneksi** (memastikan akun Google mengizinkan izin berbagi *"anyone with the link"*).
2. **Verifikasi Direct Browser `PUT` CORS Upload:** Unggah berkas PDF/gambar (< 50 MB) dan periksa tab Network browser bahwa `init-upload` meneruskan header `Origin` dan browser berhasil melakukan `PUT` langsung ke URL resumable Google Drive lalu menyelesaikan `finalize` (`200 OK`).
3. **Verifikasi 4 MiB Chunk Proxy Fallback:** Uji jalur fallback `POST /api/m/:slug/evidence/upload-chunk` (menggunakan `uploadSessionId` + `Content-Range`, tanpa pernah mengirim `uploadUrl` dari klien) untuk memastikan unggahan multi-chunk tetap berjalan mulus ketika direct CORS `PUT` terblokir jaringan/proxy sekolah.
4. Uji **Update (Ganti Berkas)**, **Salin Bukti dari Periode Lalu**, dan **Hapus** (verifikasi ref-count menjaga berkas tetap aman jika masih dirujuk periode lain).

---

## Operasional & Pemeliharaan

- **Cron Pembersihan Otomatis (`0 * * * *`):** Worker `scheduled()` setiap jam membersihkan `upload_sessions` kedaluwarsa (termasuk pemindahan berkas yatim di Drive jika ref-count = 0), `oauth_states` kedaluwarsa, dan catatan `login_rate_limits` lama.
- **Masa Langganan & Grace Mode:** Mengatur `subscription_until` melalui `/superadmin` otomatis mengalihkan tenant kedaluwarsa ke **Read-Only / Export Grace Mode** (`402 SUBSCRIPTION_EXPIRED` untuk mutasi, tetap bebas ekspor PDF/JSON).
- **Penghapusan Permanen Tenant:** Tersedia melalui konsol `/superadmin` (`DELETE /api/super/tenants/:id`) dengan penghapusan atomik D1 batch tanpa menyentuh berkas di Google Drive milik madrasah.
