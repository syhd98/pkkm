# Design Document: PKKM SaaS (Portal Bukti Otentik & Penilaian Kinerja Kepala Madrasah Multi-Madrasah & Multi-Tahun)

**Date:** 2026-12-24  
**Target Workspace:** `F:\pkkm-saas` (new standalone repository, derived from `H:\Other computers\Comp Madrasah\@PKKM 2026`)  
**Status:** Approved

---

## 1. Intent & Why

The existing PKKM 2026 web app (`@PKKM 2026`) is a single-year, single-madrasah portal built specifically for MTs Wathoniyah Islamiyah Kebarongan (2026 annual PKKM).

The goal is to build **PKKM SaaS** — a commercial, hosted multi-tenant platform that **is not limited to a single madrasah and not limited to a single year**, usable by any madrasah level (RA, MI, MTs, MA) across any assessment year and across both annual (**PKKM Tahunan**) and 4-year (**PKKM 4 Tahunan**) cycles, while keeping MTs Wathoniyah Islamiyah Kebarongan's existing `@PKKM 2026` deployment completely untouched.

Selling this as a SaaS requires four core capabilities:
1. **Multi-madrasah, multi-year architecture on one codebase:** Onboard paying madrasahs from a Super Admin panel without per-buyer git branches or manual deployments, and let each madrasah maintain unlimited, historically immutable yearly/4-yearly assessment periods.
2. **Buyer-owned Google Drive storage:** Each buyer connects their own Google Drive via 1-click OAuth so heavy evidence PDFs/images stay owned and stored by each madrasah, organized per period and indicator.
3. **Self-service manual bukti management:** Replace hardcoded static file links with a database-backed evidence manager where Buyer Admins manually **Upload** multiple files per bukti slot (with clean auto-formatted display names), **Pratinjau** (preview), **Update** (rename or replace), **Hapus** (ref-count-safe Drive Trash), and **Salin Bukti dari Periode Lalu** when starting a new year.
4. **Full per-madrasah branding & official PDF generation:** Zero hardcoded school names or years (`2026`), Buyer Admin controls to upload/replace both **Logo Sekolah/Madrasah** and **Logo PKKM**, and Unicode/Arabic-safe dynamic PDF export for both Tahunan (95/380) and 4 Tahunan (108/432).

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Single-codebase Hosted SaaS:** One Cloudflare Worker + Static Assets + one Cloudflare D1 database serving unlimited madrasahs via `/m/<slug>` on a custom Cloudflare domain (`APP_ORIGIN`).
- **Verified Official Indicator Coverage & Versioning:** Confirmed directly against `Instrumen PKKM.pdf` (SK Dirjen Pendis No. 1111/2019, Pages 1–15):
  - **PKKM Tahunan:** 4 Komponen (A=25, B=41, C=18, D=11) = **95 indikator**, **Skor Maksimal = 380**.
  - **PKKM 4 Tahunan:** 5 Komponen (A–D + **E: Hasil Kinerja Kepala Madrasah** = 13 indikator, `5.1.1`–`5.4.7`, maks 52) = **108 indikator**, **Skor Maksimal = 432** (matches `SKOR MAKSIMAL TOTAL = 432` printed on Page 15).
  - Every period records `template_version` (`juknis_1111_2019_v1`) so future Kemenag revisions never break archived years.
- **Multi-Period (Unlimited Years) & Immutable Archives:** Each madrasah creates unlimited **Periode PKKM** with independent `pkkm_mode` (`tahunan` / `4_tahunan`), identity snapshots (madrasah & Kepala Madrasah at that time), per-period assessor metadata (`period_assessors`), soft-delete (`deleted_at`), optional archive lock, and **"Salin Bukti dari Periode Lalu"**.
- **Privacy & Security by Default:** New workspaces default to `public_preview = 0` (**Wajib Login**) because bukti contain SK, ijazah, and student data. Scores and assessor notes are **never public**. Tenant-isolated session cookies, `session_version` revocation, OAuth CSRF nonce cookies + single-use state, SSRF-safe `upload_sessions`, CSP headers, `IP + username` login rate limiting (plus aggregate per-IP throttling), and `audit_logs`.
- **1-click Google Drive OAuth per buyer:** Uses the non-restricted `drive.file` scope; organizes files into `PKKM - <Nama Madrasah> / <Periode> / <Kode Indikator>`; sets *"anyone with the link can view"* for fast preview; and checks cross-period reference counts before moving replaced/deleted files to Drive Trash.
- **Manual multi-file bukti management:** Viewers see **Pratinjau** and open/download links; logged-in Buyer Admins additionally see **`+ Upload`** on every slot and **`Update`** + **`Hapus`** on every existing file, with auto-cleaned editable `display_name`.
- **Complete per-madrasah profile, dual editable logos & multi-assessor PDF:** Buyer Admins edit **Logo Sekolah/Madrasah** and **Logo PKKM** (served same-origin from D1 for fast rendering and `pdf-lib` embedding), full madrasah identity, and periods. Supports **Per-Asesor** signed `Hasil PKKM.pdf` plus **Rekap Rata-Rata Gabungan** for Buyer Admin when >1 assessor scores a period, with Unicode/Arabic font support.
- **Subscription lifecycle & Super Admin console (`/superadmin`):** Manage tenants, `subscription_until` (expired tenants automatically enter **Read-Only / Export Grace Mode** so buyers never lose access to export their own data), manual `suspended` override, password resets, audit logs, and full JSON data export.
- **Google OAuth Production verification ready:** Hosted `/privacy` (including retention/deletion policy), `/terms`, and product overview on `/` under `APP_ORIGIN`.
- **Phased v1 Delivery:** Built and verified across **3 milestones** (see Section 6).

### Non-Goals (Out of Scope for v1)
- Automated payment gateways (Midtrans/Xendit/Mayar) or public self-service tenant registration.
- Subdomain or custom-domain-per-buyer routing (`<slug>.domain.com`) in v1 (tenant resolution stays modular so subdomains can be added later without schema changes).
- Automated migration of MTs Wathoniyah Islamiyah Kebarongan's live `@PKKM 2026` portal into the SaaS.
- Multi-operator RBAC inside a single buyer workspace (v1 supports `admin` and `assessor` roles per tenant).
- Private Drive file streaming/proxying for restricted Google Workspace domains that block *"anyone with the link"* sharing.
- Editing documents inside Google Drive or browsing arbitrary pre-existing Drive folders outside the app's created folder.

### Anti-Goals (Failure Conditions)
- **Cross-tenant or cross-period data leakage:** Any session, cookie, offline queue, or SQL query crossing tenant or period boundaries.
- **Historical archive corruption:** Changing Kepala Madrasah in 2027 rewriting the 2026 PDF, or deactivating/removing an assessor wiping out past scores.
- **Hardcoded year or madrasah identity:** Leaving `"2026"`, `"2026/2027"`, `"MTs Wathoniyah Islamiyah Kebarongan"`, its NPSN, its Rapor Pendidikan card, or its PDF headers/footers anywhere in SaaS defaults.
- **Restricted Google OAuth scope or OAuth CSRF:** Requesting full `drive` scope, accepting unsigned/reusable OAuth state without browser cookie binding, or revoking a shared Google account token across tenants on disconnect.
- **SSRF or unverified finalize:** Allowing clients to pass arbitrary `uploadUrl` to a Worker chunk proxy or trusting client-claimed `driveFileId` without verifying folder/size/MIME against an active `upload_sessions` record.
- **Destroying shared Drive files:** Moving a Drive file to Trash when another period's `evidence_files` still references it.
- **PDF crashes on Arabic/Unicode notes:** Using `pdf-lib` WinAnsi standard fonts on Arabic text or emojis in assessor notes.

---

## 3. Constraints & Infrastructure Budget

- **Cloudflare Runtime & Plan:** Cloudflare Workers **Paid (\$5/month)** + Static Assets + Cloudflare D1 (`wrangler.jsonc`). Workers Paid is required because Cloudflare's Web Crypto PBKDF2 ceiling is **100,000 iterations** and the Free tier's 10 ms CPU limit per request can trip PBKDF2 login verification under load.
- **Workspace:** New standalone repository at `F:\pkkm-saas`. The 95-indicator Bagian 1–4 template and verified-generic 15-page `Instrumen PKKM.pdf` are extracted/copied cleanly from `H:\Other computers\Comp Madrasah\@PKKM 2026`, extended with the 13 official Bagian 5/E indicators (`5.1.1`–`5.4.7`) from pages 14–15 of `Instrumen PKKM.pdf`.
- **Google OAuth:**
  - Single Google Cloud OAuth 2.0 Web Application client shared across all tenants, with one fixed callback URL: `https://<APP_ORIGIN>/api/oauth/google/callback`.
  - Scopes strictly `https://www.googleapis.com/auth/drive.file`, `openid`, and `email`.
  - Buyer `refresh_token` encrypted at rest in D1 using AES-256-GCM (`TOKEN_ENCRYPTION_KEY` Worker secret).
  - Buyers must connect a Google account permitted to share files via *"anyone with the link"* (restricted Workspace accounts returning `403` on link-sharing permission are detected immediately with a clear error message).
- **CORS Resumable Upload Verification:** Worker forwards the browser `Origin` header when initiating Google Drive resumable upload sessions (`uploadType=resumable`); direct browser `PUT` CORS behavior on Drive must be verified early in Stage 2, with SSRF-safe 4 MiB chunked Worker proxy fallback via `uploadSessionId`.
- **Same-Origin Web Security:** Because all tenants share `APP_ORIGIN`, all HTML responses enforce a strict `Content-Security-Policy` header, all user-supplied text (`display_name`, madrasah names, notes) is strictly HTML-escaped, and all `reference_links_json` URLs are validated strictly to `http://` or `https://`.

---

## 4. Approaches Considered

*(A **git branch per buyer** was dropped immediately: maintaining N branches conflicts directly with Hosted SaaS because every fix or PDF update would require N merges and N deployments.)*

| Approach | How It Works | Trade-offs | Decision |
|---|---|---|---|
| **Approach 1: Shared Multi-Tenant Cloudflare D1** | 1 Worker + 1 D1 database. Every table carries `tenant_id` (and `period_id` for period-scoped data) with composite foreign keys and strict tenant-scoped repository enforcement. | Logical isolation (mitigated by composite FKs, tenant-keyed cookies, tenant-scoped repository, and automated isolation tests), while delivering 1-click Super Admin onboarding, single schema migrations, multi-year periods, and near-zero DB storage cost since heavy files live in each buyer's Google Drive. | **Selected** |
| **Approach 2: Separate Cloudflare D1 + Wrangler deploy per buyer** | 1 codebase on `main`, separate D1 + Worker deploy per buyer. | Hard physical DB isolation, but Cloudflare D1 bindings are static in `wrangler.jsonc` — impossible to onboard buyers from a web Super Admin UI without CLI/CI redeploys and N migrations. | Rejected |
| **Approach 3: Separate Turso (libSQL) DB per buyer** | Cloudflare Worker + Turso REST API provisioning a physical SQLite DB per buyer dynamically. | Physical DB isolation + dynamic Super Admin creation, but adds a second cloud vendor, extra billing/secrets, higher Worker→DB latency, and N-database migration orchestration. | Rejected |

**Why Approach 1 fits best:** Heavy PDFs and photos stay in each buyer's Google Drive, so D1 stores only lightweight metadata (~100 KB per period per madrasah). Approach 1 keeps operations fast, cheap, and maintainable on one Cloudflare stack.

---

## 5. System Architecture & Design

### 5.1 URL & Surface Map
- `GET /` — Public **PKKM SaaS** landing page (generic multi-madrasah overview, workspace slug launcher, Google OAuth verification-ready brand/support info, links to `/privacy` and `/terms`).
- `GET /privacy` — Public Privacy Policy page (Google `drive.file` limited-use disclosure, encryption, data export, and tenant data deletion/retention policy).
- `GET /terms` — Public Terms of Service page.
- `GET /superadmin` — Super Admin console (separate session cookie `pkkm_super_session`).
- `GET /m/:slug` — Buyer Madrasah PKKM Portal SPA (period selector, evidence portal, assessment scoring/notes, Buyer Admin settings, PDF export).
- `GET /api/m/:slug/assets/:assetId` (plus `/api/m/:slug/assets/school-logo` & `pkkm-logo` current-logo aliases) — Same-origin binary logo endpoints serving immutable versioned Logo Sekolah & Logo PKKM rows from `tenant_assets` (`Cache-Control: public, max-age=31536000, immutable` for `:assetId`).
- `GET /api/oauth/google/callback` — Shared Google OAuth callback (verifies `HttpOnly` nonce cookie + single-use `oauth_states` row, stores encrypted refresh token, ensures root folder, redirects to `/m/:slug#settings`).
- `/api/super/*` — Super Admin API (requires valid `pkkm_super_session`).
- `/api/m/:slug/*` — Tenant-scoped API (resolves tenant from `:slug`; returns `404` for unknown slugs and `403 TENANT_SUSPENDED` for manually suspended tenants).

### 5.2 Database Schema (Cloudflare D1)

*(SQLite foreign keys enabled; composite parent `UNIQUE (tenant_id, id)` constraints enforce that child rows can never mismatch `tenant_id` across periods or users.)*

#### `super_admins`
- `id TEXT PRIMARY KEY`
- `username TEXT NOT NULL UNIQUE`
- `display_name TEXT NOT NULL`
- `password_salt TEXT NOT NULL`
- `password_hash TEXT NOT NULL`
- `session_version INTEGER NOT NULL DEFAULT 1`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
*(Note: No account-wide `failed_attempts`/`locked_until` columns — login throttling is enforced strictly per `IP + username` in `login_rate_limits` so an attacker cannot DoS-lock an admin account from another IP.)*

#### `tenants` (Current Madrasah Profile — Year-Agnostic)
- `id TEXT PRIMARY KEY` (UUID)
- `slug TEXT NOT NULL UNIQUE` (lowercase `[a-z0-9-]`, 3–48 chars; reserved words like `api`, `superadmin`, `privacy`, `terms`, `assets`, `m` disallowed)
- `name TEXT NOT NULL` (Nama Madrasah)
- `level TEXT NOT NULL DEFAULT ''` (`RA`, `MI`, `MTs`, `MA`, `Lainnya`)
- `npsn TEXT NOT NULL DEFAULT ''`
- `nsm TEXT NOT NULL DEFAULT ''`
- `headmaster_name TEXT NOT NULL DEFAULT ''` (current Kepala Madrasah — copied into new periods as snapshot)
- `headmaster_nip TEXT NOT NULL DEFAULT ''` (current NIP Kepala Madrasah — copied into new periods as snapshot)
- `accreditation_badge TEXT NOT NULL DEFAULT ''` (copied into new periods as snapshot)
- `address_footer TEXT NOT NULL DEFAULT ''` (copied into new periods as snapshot)
- `current_school_logo_asset_id TEXT` (nullable UUID pointer to `tenant_assets.id` — intentionally not a foreign key to avoid circular `tenants`↔`tenant_assets` FK dependency; protected explicitly by `tenant_assets` cleanup rules; copied into new periods as frozen snapshot)
- `current_pkkm_logo_asset_id TEXT` (nullable UUID pointer to `tenant_assets.id` — intentionally not a foreign key; protected explicitly by `tenant_assets` cleanup rules; copied into new periods as frozen snapshot)
- `public_preview INTEGER NOT NULL DEFAULT 0` (**default `0` = Wajib Login**; Buyer Admin may explicitly opt in to `1` for open bukti browsing; scores & notes are NEVER public)
- `reference_links_json TEXT NOT NULL DEFAULT '[]'` (validated strictly to `http://` or `https://` URLs)
- `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended'))`
- `subscription_until TEXT` (nullable ISO timestamp; when non-null and in the past, tenant enters **Read-Only / Export Grace Mode** — browsing & PDF/JSON export remain available while mutations are blocked with `402 SUBSCRIPTION_EXPIRED`)
- `gdrive_status TEXT NOT NULL DEFAULT 'disconnected' CHECK (gdrive_status IN ('disconnected', 'connected', 'error'))`
- `gdrive_email TEXT NOT NULL DEFAULT ''`
- `gdrive_refresh_token_enc TEXT NOT NULL DEFAULT ''` (AES-256-GCM `iv:ciphertext`)
- `gdrive_root_folder_id TEXT NOT NULL DEFAULT ''`
- `gdrive_connected_at TEXT NOT NULL DEFAULT ''`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

#### `tenant_assets` (Versioned Immutable Branding Logos — Same-Origin)
- `id TEXT PRIMARY KEY` (UUID)
- `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`
- `asset_key TEXT NOT NULL CHECK (asset_key IN ('school_logo', 'pkkm_logo'))`
- `mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp'))`
- `data BLOB NOT NULL` *(max 512 KB per logo; uploading a new logo inserts a new immutable row, updates `tenants.current_*_logo_asset_id`, and updates the active period when it is unlocked and the Admin keeps the **"Terapkan ke periode aktif"** checkbox ticked (on by default), leaving all locked and historical periods untouched)*
- `created_at TEXT NOT NULL`
- `UNIQUE (tenant_id, id)`
- **Cleanup rule:** Any garbage-collection routine deleting unused `tenant_assets` rows MUST exclude BOTH rows referenced by any `assessment_periods` (`school_logo_asset_id` / `pkkm_logo_asset_id`) AND rows referenced by `tenants.current_school_logo_asset_id` / `tenants.current_pkkm_logo_asset_id` (since no FK guards those current-logo pointers on `tenants`).

#### `assessment_periods` (Multi-Year / Multi-Period with Complete Immutable Snapshots)
- `id TEXT PRIMARY KEY` (UUID)
- `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`
- `template_version TEXT NOT NULL DEFAULT 'juknis_1111_2019_v1'`
- `label TEXT NOT NULL` (e.g. `PKKM 2026`, `PKKM 4 Tahunan 2029`)
- `year_label TEXT NOT NULL` (free-form year string, no hardcoded default)
- `academic_year TEXT NOT NULL DEFAULT ''`
- `pkkm_mode TEXT NOT NULL DEFAULT 'tahunan' CHECK (pkkm_mode IN ('tahunan', '4_tahunan'))`
- `city_date_default TEXT NOT NULL DEFAULT ''`
- `madrasah_name_snapshot TEXT NOT NULL`
- `level_snapshot TEXT NOT NULL DEFAULT ''`
- `npsn_snapshot TEXT NOT NULL DEFAULT ''`
- `nsm_snapshot TEXT NOT NULL DEFAULT ''`
- `headmaster_name_snapshot TEXT NOT NULL DEFAULT ''`
- `headmaster_nip_snapshot TEXT NOT NULL DEFAULT ''`
- `accreditation_badge_snapshot TEXT NOT NULL DEFAULT ''`
- `address_footer_snapshot TEXT NOT NULL DEFAULT ''`
- `school_logo_asset_id TEXT` (`FOREIGN KEY (tenant_id, school_logo_asset_id) REFERENCES tenant_assets(tenant_id, id)` — **NO `ON DELETE SET NULL`** because SQLite would also attempt to null `tenant_id` and fail `NOT NULL`; default `RESTRICT` prevents deleting any logo still referenced by a period)
- `pkkm_logo_asset_id TEXT` (`FOREIGN KEY (tenant_id, pkkm_logo_asset_id) REFERENCES tenant_assets(tenant_id, id)` — **NO `ON DELETE SET NULL`**)
- `is_active INTEGER NOT NULL DEFAULT 0`
- `is_locked INTEGER NOT NULL DEFAULT 0` (**Strict archive lock:** when `is_locked = 1`, ALL mutations to this period are blocked — including `pkkm_mode`, identity/logo snapshots, bukti upload/update/delete/copy, and score/note/assessor-meta edits — until explicitly unlocked by Buyer Admin)
- `deleted_at TEXT` (nullable soft-delete timestamp; soft-deleted periods hidden from normal UI & recoverable by Super Admin)
- `gdrive_folder_id TEXT NOT NULL DEFAULT ''`
- `sort_order INTEGER NOT NULL DEFAULT 0`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
- `UNIQUE (tenant_id, id)`
- Partial unique index: `CREATE UNIQUE INDEX idx_one_active_period ON assessment_periods(tenant_id) WHERE is_active = 1 AND deleted_at IS NULL;`

#### `users` (Tenant-Scoped Admin & Asesor — Never Hard-Deleted)
- `id TEXT PRIMARY KEY` (UUID)
- `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`
- `username TEXT NOT NULL`
- `display_name TEXT NOT NULL`
- `role TEXT NOT NULL CHECK (role IN ('admin', 'assessor'))`
- `default_nama_penilai TEXT NOT NULL DEFAULT ''`
- `default_nip TEXT NOT NULL DEFAULT ''`
- `password_salt TEXT NOT NULL`
- `password_hash TEXT NOT NULL`
- `session_version INTEGER NOT NULL DEFAULT 1` (incremented on password reset or deactivation to revoke active cookies immediately)
- `is_active INTEGER NOT NULL DEFAULT 1` (deactivating hides user from login while preserving all historical scores, notes, and PDF attribution; no account-wide lockout column)
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
- `UNIQUE (tenant_id, username)`
- `UNIQUE (tenant_id, id)`

#### `period_assessors` (Per-Period Frozen Assessor Identity & Attribution)
- `tenant_id TEXT NOT NULL`
- `period_id TEXT NOT NULL`
- `user_id TEXT NOT NULL`
- `nama_penilai TEXT NOT NULL DEFAULT ''`
- `nip TEXT NOT NULL DEFAULT ''`
- `tempat_tanggal TEXT NOT NULL DEFAULT ''`
- `updated_at TEXT NOT NULL`
- `PRIMARY KEY (tenant_id, period_id, user_id)`
- `FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT`
- `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT`
- **Auto-creation rule:** The `period_assessors` row is automatically created (`INSERT ... ON CONFLICT DO NOTHING`) on a user's **first score, note, import, or assessor-meta write** in that period, seeding `nama_penilai` and `nip` from `users.default_*` and `tempat_tanggal` from `assessment_periods.city_date_default`. Once created, updates to `users.default_*` do not mutate past periods.

#### `indicator_scores` (Scoped by Tenant + Period + User)
- `tenant_id TEXT NOT NULL`
- `period_id TEXT NOT NULL`
- `user_id TEXT NOT NULL`
- `code TEXT NOT NULL` (validated against active period's allowed indicator codes: 95 for `tahunan`, 108 for `4_tahunan`)
- `score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 4)`
- `updated_at TEXT NOT NULL`
- `PRIMARY KEY (tenant_id, period_id, user_id, code)`
- `FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT`
- `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT`

#### `indicator_notes` (Scoped by Tenant + Period + User)
- `tenant_id TEXT NOT NULL`
- `period_id TEXT NOT NULL`
- `user_id TEXT NOT NULL`
- `code TEXT NOT NULL`
- `note TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
- `PRIMARY KEY (tenant_id, period_id, user_id, code)`
- `FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT`
- `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT`

#### `evidence_files` (Scoped by Tenant + Period + Indicator + Slot)
- `id TEXT PRIMARY KEY` (UUID)
- `tenant_id TEXT NOT NULL`
- `period_id TEXT NOT NULL`
- `indicator_code TEXT NOT NULL`
- `slot_key TEXT NOT NULL`
- `display_name TEXT NOT NULL`
- `original_filename TEXT NOT NULL`
- `mime_type TEXT NOT NULL`
- `ext TEXT NOT NULL` (`PDF`, `IMG`, `DOCX`, `XLSX`, `PPTX`, `OTHER`)
- `file_size_bytes INTEGER NOT NULL DEFAULT 0`
- `drive_file_id TEXT NOT NULL`
- `drive_folder_id TEXT NOT NULL DEFAULT ''`
- `owner_gdrive_email TEXT NOT NULL DEFAULT ''`
- `copied_from_evidence_id TEXT` (optional lineage reference when copied from a prior period)
- `sort_order INTEGER NOT NULL DEFAULT 0`
- `uploaded_by_user_id TEXT`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
- `FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT`
- Indexes:
  - `CREATE INDEX idx_evidence_tenant_period_ind ON evidence_files(tenant_id, period_id, indicator_code, slot_key, sort_order);`
  - `CREATE INDEX idx_evidence_tenant_drive_id ON evidence_files(tenant_id, drive_file_id);` *(supports fast ref-count check before Drive Trash)*

#### `upload_sessions` (Server-Controlled Upload & Replace State — Prevents SSRF & Collisions)
- `id TEXT PRIMARY KEY` (UUID)
- `tenant_id TEXT NOT NULL`
- `period_id TEXT NOT NULL`
- `user_id TEXT NOT NULL`
- `purpose TEXT NOT NULL CHECK (purpose IN ('create', 'replace'))`
- `target_evidence_id TEXT` (non-null when `purpose = 'replace'`, verified to belong to `(tenant_id, period_id)`)
- `expected_old_drive_file_id TEXT` (captured from `target_evidence_id.drive_file_id` at **`init-upload`** when `purpose = 'replace'` so concurrent replacements cannot silently overwrite each other)
- `result_evidence_id TEXT` (populated when `status` flips to `'completed'` so idempotent `finalize` retries can fetch and return the created/updated `evidence_files` row)
- `indicator_code TEXT NOT NULL`
- `slot_key TEXT NOT NULL`
- `display_name TEXT NOT NULL`
- `original_filename TEXT NOT NULL`
- `mime_type TEXT NOT NULL`
- `expected_size_bytes INTEGER NOT NULL`
- `drive_folder_id TEXT NOT NULL`
- `drive_upload_url TEXT NOT NULL` (stored server-side ONLY for chunk proxy; never accepted back from client)
- `status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'expired', 'failed'))`
- `expires_at TEXT NOT NULL` (e.g. `now + 1 hour`)
- `created_at TEXT NOT NULL`
- `FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE CASCADE`

#### `oauth_states` (Single-Use CSRF-Bound OAuth Handshake)
- `nonce TEXT PRIMARY KEY`
- `tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`
- `slug TEXT NOT NULL`
- `user_id TEXT NOT NULL`
- `expires_at TEXT NOT NULL` (`now + 10 minutes`)
- `created_at TEXT NOT NULL`

#### `tenant_drive_folders` (Subfolder ID Cache per Tenant + Period)
- `tenant_id TEXT NOT NULL`
- `period_id TEXT NOT NULL`
- `folder_key TEXT NOT NULL` (indicator code, e.g. `1.1.1`)
- `drive_folder_id TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
- `PRIMARY KEY (tenant_id, period_id, folder_key)`
- `FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE CASCADE`

#### `login_rate_limits` (Per `IP + Username`, Aggregate IP, & Distributed-Guessing Backoff)
- `rate_key TEXT PRIMARY KEY` (three buckets checked on login: `ip_user:<ip_hash>:<scope>:<username>` for per-IP+account lockout, `ip:<ip_hash>:<scope>` for single-IP credential-stuffing protection, and `acct:<scope>:<username>` for distributed multi-IP guessing — which adds a short progressive delay without hard-locking out legitimate admins)
- `attempts INTEGER NOT NULL DEFAULT 0`
- `window_started_at INTEGER NOT NULL`
- `locked_until INTEGER NOT NULL DEFAULT 0`

#### Scheduled Maintenance (`triggers.crons`: hourly `0 * * * *`)
- Worker `scheduled()` handler runs hourly cleanup:
  1. Finds expired `pending` `upload_sessions` (`expires_at < now`); for each, searches Drive by `appProperties.uploadSessionId` (`findFileByUploadSessionId`) and best-effort trashes any orphaned file when `evidence_files` ref-count = `0`; **only after cleanup succeeds** (or no file exists / Drive is disconnected) flips `upload_sessions.status = 'expired'` (leaving transient Drive errors `pending` for automatic retry on the next tick), and purges finished/expired `upload_sessions` older than 7 days.
  2. Deletes expired `oauth_states` (`expires_at < now`) and expired `login_rate_limits` rows.

#### `audit_logs` (Accountability & Operations Trail)
- `id TEXT PRIMARY KEY` (UUID)
- `tenant_id TEXT` (nullable for global Super Admin actions)
- `period_id TEXT` (nullable)
- `actor_kind TEXT NOT NULL CHECK (actor_kind IN ('super_admin', 'tenant_user'))`
- `actor_id TEXT NOT NULL`
- `actor_label TEXT NOT NULL`
- `action TEXT NOT NULL` (e.g. `evidence.create`, `evidence.replace`, `evidence.rename`, `evidence.delete`, `evidence.copy_period`, `period.create`, `period.lock`, `user.password_reset`, `gdrive.connect`, `gdrive.disconnect`, `tenant.suspend`)
- `target_type TEXT NOT NULL DEFAULT ''`
- `target_id TEXT NOT NULL DEFAULT ''`
- `details_json TEXT NOT NULL DEFAULT '{}'`
- `created_at TEXT NOT NULL`
- Index: `CREATE INDEX idx_audit_tenant_created ON audit_logs(tenant_id, created_at DESC);`

#### Permanent Tenant Deletion (Super Admin Action — Fulfills `/privacy` Deletion Policy)
- Child tables keep `ON DELETE RESTRICT` to prevent accidental cascading data loss from user or period deletes.
- To permanently delete a tenant (e.g. buyer offboarding or `/privacy` deletion request), Super Admin invokes `DELETE /api/super/tenants/:id` (with explicit confirmation), which executes **one atomic D1 `db.batch([...])`** deleting in strict dependency order:
  1. `upload_sessions`, `oauth_states`, `tenant_drive_folders`, `audit_logs` (for that `tenant_id`, recording one global `super_admin` deletion audit entry with `tenant_id = NULL` and anonymized/slug details)
  2. `evidence_files`, `indicator_scores`, `indicator_notes`, `period_assessors`
  3. `assessment_periods` (releasing logo FK references), `users`
  4. `UPDATE tenants SET current_school_logo_asset_id = NULL, current_pkkm_logo_asset_id = NULL WHERE id = ?`, `DELETE FROM tenant_assets WHERE tenant_id = ?`, `DELETE FROM tenants WHERE id = ?`
- **Google Drive Files & D1 Backup Retention on Tenant Deletion (explicitly stated in `/privacy` & confirmation dialog):**
  - Deleting a tenant wipes all live SaaS database records, encrypted Google Drive OAuth refresh tokens, and uploaded logos from PKKM SaaS servers, while leaving all files previously uploaded to the buyer's own Google Drive untouched.
  - **Public-link warning:** Because uploaded Drive files keep their existing *"anyone with the link"* sharing permissions (and may contain SK, ijazah, or student data), `/privacy` and the confirmation dialog explicitly instruct the buyer to revoke sharing or delete the `PKKM - <Nama Madrasah>` folder in their Google Drive if they no longer want those links accessible.
  - **Backup retention:** Automated Cloudflare D1 Time Travel backups may retain deleted database records for Cloudflare's backup retention window (up to 30 days on Workers Paid) before expiring automatically.

---

### 5.3 Authentication, Isolation, Privacy & Subscription Enforcement
- **Tenant-Keyed Session Cookies (Multi-Tab Safe):**
  - Super Admin cookie: `pkkm_super_session` (`HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/`), HMAC claims `{ kind: "super", sub, sv, exp }`.
  - Tenant user cookie: **`pkkm_sess_<slug>`** (`HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/`), HMAC claims `{ kind: "tenant", sub, tenantId, slug, role, sv, exp }`. Using a slug-keyed cookie name ensures an assessor or consultant logged into `/m/madrasah-a` and `/m/madrasah-b` simultaneously never overwrites either session.
  - On every authenticated request, the Worker verifies `claims.sv === userRow.session_version` and `userRow.is_active === 1`. Password resets or deactivations increment `session_version` and revoke all existing sessions immediately.
- **Password Policy & Multi-Layer Rate Limiting (No Account-Wide Hard Lockout):**
  - **Minimum password length:** `>= 8` characters for tenant `users` (`admin` & `assessor`), `>= 12` characters for `super_admins` (enforced server-side on create, password change, and reset).
  - Login endpoints enforce lockouts in `login_rate_limits` keyed by **`ip_hash + scope + username`** (plus aggregate `ip_hash + scope` threshold). Against distributed guessing from many IPs against one account, an `acct:<scope>:<username>` bucket (> 30 failures across IPs in 15 min) applies a **short bounded progressive delay** (500–1500 ms before password check) — never a hard account-wide lockout (and no unbuilt CAPTCHA/Turnstile gate in v1) so legitimate admins can always sign in.
- **Offline Pending Queue Isolation & Rejection Handling:**
  - Browser `localStorage` pending score/note/meta queues MUST be keyed by **`pkkm_pending:${tenantId}:${periodId}:${userId}`** (never bare `userId`) so offline edits from Period 2026 can never flush into Period 2027 or another madrasah.
  - **Explicit server-rejection handling (never silently drop edits):**
    - **`401` (Session Expired):** Keep queued edits in `localStorage`, pause flushing, open login modal, and auto-resume flushing after re-login.
    - **`402` (`SUBSCRIPTION_EXPIRED`) or `423` (`PERIOD_LOCKED`):** Keep queued edits intact, pause auto-retry, and display a persistent banner explaining why sync is paused with explicit buttons to **Unduh Backup JSON Lokal**, **Coba Sinkron Ulang** (once unlocked/renewed), or **Buang Antrean Lokal**.
    - **`400` / `403`:** Surface the error clearly and keep edits downloadable via local JSON backup instead of discarding them silently.
- **Privacy Guarantee (`public_preview` & Login):**
  - **Default is `public_preview = 0` (Wajib Login).** Unauthenticated visitors on `/m/:slug` see only the madrasah brand header (name + logos) and a standard `username + password` login prompt (there is NO public `/accounts` endpoint exposing staff usernames or display names); `/api/m/:slug/evidence` and period details return `401`.
  - **Active-Period-Only Public Preview:** Even when a Buyer Admin opts in to `public_preview = 1`, unauthenticated requests (`GET /bootstrap`, `GET /evidence`) can ONLY access the single **active, non-deleted period** (`is_active = 1 AND deleted_at IS NULL`) — soft-deleted and inactive/archived periods strictly require authentication (`401`/`404`).
  - **Scores, Notes & Exports are NEVER public:** `/api/m/:slug/assessment/*` strictly requires authentication, and **`GET /api/m/:slug/export` strictly requires `role === 'admin'`** (`403` for assessors so Assessor A can never export Assessor B's scores).
  - **Explicit Drive Link Disclosure:** Admin Settings clearly explains that `Wajib Login` gates the portal UI and API, whereas anyone who already possesses a direct Google Drive file URL can still open that unlisted link unless the admin removes/unshares it in Drive.
- **Subscription Lifecycle (`subscription_until` & `status`):**
  - `status === 'suspended'`: Hard block (`403 TENANT_SUSPENDED`) for manual administrative suspension.
  - `subscription_until` expired (`now > subscription_until`): **Read-Only / Grace Mode** — users can still **log in / log out**, browse bukti, inspect past scores, and export `Hasil PKKM.pdf` / `Catatan Asesor.pdf` / JSON backups (exports strictly exclude `gdrive_refresh_token_enc`, `password_hash`, and `password_salt`), while all data-mutating endpoints (upload, update, delete, score, note, settings edit) return `402 SUBSCRIPTION_EXPIRED` with a friendly renewal banner.

---

### 5.4 Master Template, Multi-Period Behavior & Scoring Rules
- **Master Template (`public/data/pkkm-template.js`, `template_version = 'juknis_1111_2019_v1'`):**
  - Bagian 1 (`Usaha Pengembangan Madrasah`): 25 indicators, max 100.
  - Bagian 2 (`Pelaksanaan Tugas Manajerial`): 41 indicators, max 164.
  - Bagian 3 (`Pengembangan Kewirausahaan`): 18 indicators, max 72.
  - Bagian 4 (`Supervisi Kepada Guru dan Tenaga Kependidikan`): 11 indicators, max 44.
  - Bagian 5 / E (`Hasil Kinerja Kepala Madrasah`): 13 indicators (`5.1.1`–`5.1.2`, `5.2.1`–`5.2.2`, `5.3.1`–`5.3.2`, `5.4.1`–`5.4.7`), max 52.
  - **Immutable Sequential `slot_key` Rule:** Never derive `slot_key` from the printed item numbers in `Instrumen PKKM.pdf` (the source PDF contains duplicate numbering such as `1.4.2` repeating `(2)` five times, and `1.5.1` / `1.5.2` repeating `(2)`). Instead, the template extractor assigns each slot its own **immutable sequential key (`"s1"`, `"s2"`, `"s3"`, ..., plus `"extra"` for `+ Bukti Pendukung / Tambahan`)** per indicator and **never renumbers or alters existing keys** within a `template_version`, because `evidence_files.slot_key` references them permanently. Display badges show clean sequential numbers (`1`, `2`, `3`, ..., `+`).
- **Period Mode Switching:**
  - `tahunan` → 95 indicators, `maxTotal = 380`.
  - `4_tahunan` → 108 indicators, `maxTotal = 432`.
  - Switching `4_tahunan` → `tahunan` is non-destructive (hides Bagian 5 without deleting stored Bagian 5 bukti/scores/notes).
- **Official Scoring, Rounding, Completeness & Multi-Assessor Rules** *(confirmed with assessors; keep formula and thresholds in one shared module `public/js/shared/scoring.js` imported by both Worker and browser so any future Juknis adjustments are trivial)*:
  - **Per-Assessor Score:** Each assessor scores independently into `indicator_scores(tenant_id, period_id, user_id, code)` and writes notes into `indicator_notes`.
  - **Formula & Exact Integer-Hundredths Rounding:**
    - Compute all percentages and averages in **exact integer hundredths** to eliminate IEEE-754 floating-point drift (e.g. `(25.00 + 40.79) / 2 = 32.895` MUST round half-up to `32.90`, never `32.89`):
      - Per-assessor: `nilaiHundredths = Math.floor((totalScore * 20000 + maxTotal) / (2 * maxTotal))` where `maxTotal` is `380` (`tahunan`, `95` indicators) or `432` (`4_tahunan`, `108` indicators).
      - Combined average across `k` complete assessors: `avgHundredths = Math.floor((sumHundredths * 2 + k) / (2 * k))`.
      - Display value: `nilaiAkhir = nilaiHundredths / 100`, formatted with 2 decimals and Indonesian decimal comma (`91,25`). Predicate comparisons operate on exact `nilaiHundredths` (`> 9000`, `> 7500`, `> 6000`, `> 5000`).
  - **Mode-Scoped Filtering, Completeness & Unscored Notifications (No Extra Confirmation Step Needed):**
    - All counts (`totalScored`, `totalScore`, `byPart`, `Nilai Akhir`, and completeness checks) MUST strictly filter to **indicator codes belonging to the period's current `pkkm_mode`** (only the 95 Bagian 1–4 codes in `tahunan`, or all 108 Bagian 1–5 codes in `4_tahunan`). Hidden Bagian 5 scores retained in D1 after switching from `4_tahunan` → `tahunan` are **never** counted toward `totalScored` or `totalScore` while in `tahunan` mode.
    - All indicators of the active mode are required (`95` for `tahunan` / max `380`; `108` for `4_tahunan` / max `432` — no N/A skip option in v1).
    - An assessor's evaluation is **incomplete** whenever mode-filtered `totalScored < totalIndicators` (`< 95` in `tahunan`, `< 108` in `4_tahunan`).
    - While incomplete, the sidebar score card, Cetak screen, and PDF **NEVER display a misleading final predicate**; instead, they display **`Belum lengkap (n/95)`** (or **`Belum lengkap (n/108)`**).
    - **Unscored-item notifications:**
      1. **When leaving a Bagian:** If a logged-in writable user has scored at least 1 indicator in the current Bagian but leaves unscored indicators behind, switching to another Bagian shows a **non-blocking toast notification** (e.g. *"Bagian 1 masih menyisakan 3 indikator belum dinilai (1.3.2, 1.5.4, 1.7.1)"* with a 1-click **"Kembali & Filter"** button) so assessors never miss items accidentally while staying free to jump across sections.
      2. **Filter in table:** Quick **"Belum Dinilai"** filter pill/counter in the toolbar.
      3. **When opening / exporting `Cetak Hasil PKKM`:** Displays an explicit warning banner listing the count and codes of unscored indicators per Bagian (with a quick jump button), and clicking **Unduh / Cetak PDF** while incomplete prompts a brief confirmation (*"Masih ada X indikator belum dinilai — PDF akan ditandai DRAFT tanpa predikat akhir dan belum masuk Rekap Gabungan. Lanjutkan unduh DRAFT?"*).
    - Once `totalScored === totalIndicators`, the official final predicate activates automatically — no separate "submit/confirm" button required from assessors.
  - **Predikat Kinerja Thresholds (applied ONLY when `totalScored === totalIndicators`; `predikat(nilai)` takes the decimal value and converts internally via `Math.round(nilai * 100)` to compare exact integer hundredths):**
    ```js
    function predikat(nilai) {
      const h = Math.round(nilai * 100);
      if (h > 9000) return "Amat Baik"; // 90.01 – 100.00
      if (h > 7500) return "Baik";      // 75.01 – 90.00
      if (h > 6000) return "Cukup";     // 60.01 – 75.00
      if (h > 5000) return "Sedang";    // 50.01 – 60.00
      return "Kurang";                  //  0.00 – 50.00
    }
    ```
  - **Multi-Assessor PDF Rule:**
    - **Per-Asesor (Primary):** Every assessor generates and signs their own `Hasil PKKM.pdf` (and `Catatan Asesor.pdf`). Incomplete assessments are clearly stamped **`DRAFT`** on every page until all indicators are scored. Buyer Admin can monitor and export any individual assessor's `Hasil PKKM.pdf` via *Mode Pantau*.
    - **Rekap Rata-Rata Gabungan (Buyer Admin Option — Complete Assessors Only):** **Only complete assessors (`totalScored === totalIndicators`)** are included in the **Rekap Rata-Rata Gabungan** calculation and PDF. Incomplete assessors are listed separately in the UI as *"Belum lengkap (n/95) — belum masuk rata-rata gabungan"*. When **≥ 2 complete assessors** exist for the period, Buyer Admin can export the **Rekap Gabungan Antar-Asesor PDF** showing each complete assessor's component subtotals, individual `Nilai Akhir`, the **Rata-Rata Nilai Akhir Gabungan** (simple average of included assessors' `Nilai Akhir`, rounded to 2 decimal places), the resulting **Predikat Gabungan**, and signature lines for all included assessors.
- **Versioned JSON Import / Export Format:**
  - Export/Import schema: `{ version: 3, templateVersion: "juknis_1111_2019_v1", pkkmMode: "tahunan" | "4_tahunan", periodLabel, exportedAt, assessor: { namaPenilai, nipPenilai, tempatTanggal }, scores: { [code]: 1..4 }, notes: { [code]: string } }` (also accepts legacy `version: 2` files for backward compatibility).
  - Server strictly validates every code against the target period's allowed indicator set (rejecting `5.x.x` when importing into a `tahunan` period, or warning cleanly), integer bounds `1..4`, and note length `<= 4000` chars; writes are rejected if the period is locked or subscription expired.

---

### 5.5 Google Drive OAuth, Secure `upload_sessions`, & Bukti Lifecycle
- **CSRF-Hardened OAuth Connect Flow:**
  1. Buyer Admin calls `GET /api/m/:slug/gdrive/oauth/start`.
  2. Worker verifies Admin session (`pkkm_sess_<slug>`), generates cryptographically random `nonce`, inserts row into `oauth_states(nonce, tenant_id, slug, user_id, expires_at)`, sets `HttpOnly`, `SameSite=Lax`, `Secure`, `Max-Age=600` cookie `pkkm_oauth_nonce=<nonce>`, and redirects to Google OAuth (`scope=https://www.googleapis.com/auth/drive.file openid email`, `access_type=offline`, `prompt=consent`, `state=<nonce>`).
  3. Callback `GET /api/oauth/google/callback?code=...&state=...` verifies `state` **matches `pkkm_oauth_nonce` cookie**, atomically consumes (`DELETE ... RETURNING *`) the single-use `oauth_states` row (rejecting replay/expired states), clears the nonce cookie, exchanges `code` for tokens, fetches `gdrive_email`, encrypts `refresh_token` with AES-256-GCM, and checks whether `gdrive_email` changed:
     - **Same Google email (reconnect):** Preserves existing `gdrive_root_folder_id`, `assessment_periods.gdrive_folder_id`, and `tenant_drive_folders` (verifying root folder still exists; recreating only if Drive returns `404`), preventing duplicate folders!
     - **New / different Google email:** Creates a fresh root folder `PKKM - <tenant.name>` and clears stale folder caches for this tenant.
  4. Logs `gdrive.connect` in `audit_logs` and redirects to `/m/:slug#settings?gdrive=connected`.
- **Safe Disconnect & Account Switch Behavior:**
  - **"Putuskan Koneksi":** Clears `gdrive_refresh_token_enc` and sets `gdrive_status = 'disconnected'` in D1 **without calling `oauth2.googleapis.com/revoke`** (avoiding accidentally revoking tokens for other madrasahs under the same yayasan Google account) and **without wiping folder ID caches** (so reconnecting the same account reuses existing folders cleanly). Already-uploaded unlisted bukti links remain viewable; `Hapus` still allows unlinking D1 rows with a notice that the file stays in Drive.
  - **Switching Google Accounts:** Allowed with a clear warning banner. Each `evidence_files` row stores `owner_gdrive_email`; if `Update`/`Hapus` targets a file owned by a previous Google account (or Drive returns `403`/`404`), D1 updates/unlinks cleanly and informs the admin.
- **Link-Sharing Capability Check:**
  - If Google rejects `{ role: "reader", type: "anyone" }` with `403` (restricted Workspace domain like `belajar.id`), the Worker returns an actionable error instructing the buyer to connect a Google account permitting *"anyone with the link"* sharing.
- **Tenant-Isolated, Duplicate-Safe Multi-Year Folder Hierarchy (`appProperties` Tagging):**
  - Visual hierarchy in Drive: `PKKM - <Nama Madrasah>` (Root) → `<period.label>` → `<indicator_code> - <tag>`.
  - **Never match or reuse folders by `name`** (two madrasahs under one yayasan Google account could share a name, two periods could share a label, and names with apostrophes like `Al-Ma'arif` break unescaped Drive `q` queries).
  - Instead, every Drive folder is tagged at creation with private **`appProperties`** and looked up exclusively via `appProperties` queries (`trashed=false` + `mimeType='application/vnd.google-apps.folder'`):
    - Tenant root: `appProperties: { pkkmRole: "tenant_root", tenantId }`
    - Period folder: `appProperties: { pkkmRole: "period", tenantId, periodId }`
    - Indicator folder: `appProperties: { pkkmRole: "indicator", tenantId, periodId, indicatorCode }`
  - Frontend uploads multiple files in a slot sequentially (or awaits folder ensure first) so concurrent uploads never race to create duplicate folders.
- **Displayed Evidence Naming Rule (`formatEvidenceDisplayName`):**
  - **On Upload:** Automatically cleans the chosen filename into an editable **Nama Tampilan** field before upload:
    1. Strips file extension (`.pdf`, `.docx`, `.xlsx`, `.jpg`, etc.).
    2. Converts underscores (`_`) and hyphens not flanked on both sides by 4-digit years (`/(?<!\d{4})-|-(?!\d{4})/g`) to spaces — turning `SK-2026` into `SK 2026` while preserving year ranges like `2026-2027` and `2026-2030`.
    3. Collapses consecutive spaces and trims whitespace.
    4. Preserves capitalization/acronyms (`SK`, `SOP`, `RKJM`, `RKT`, `RKAM`, `PTK`) and leading numbering (`1_SK_Struktur_Organisasi_2026-2030.pdf` → `1 SK Struktur Organisasi 2026-2030`).
  - **On Update (Replace File):** Keeps the existing `display_name` by default, with a 1-click **"Pakai nama file baru"** button and direct manual editing.
- **Unified Secure Upload & Replace Flow (`upload_sessions` + `appProperties` Binding + Retry-Safe Atomic Finalize):**
  1. **Init (`POST /api/m/:slug/evidence/init-upload`):** Accepts `{ periodId, purpose: "create" | "replace", targetEvidenceId?, indicatorCode, slotKey, displayName, filename, mimeType, fileSize }`.
     - Validates Admin session, `tenant.status === 'active'`, active subscription (`subscription_until` not expired), unlocked/non-deleted period (`is_locked === 0`, `deleted_at IS NULL`), allowed MIME/ext (PDF, JPG/PNG/WEBP, DOC/DOCX, XLS/XLSX, PPT/PPTX), max 50 MB, valid `(indicatorCode, slotKey)` in template, and (if `replace`) ownership of `targetEvidenceId` in `(tenant_id, period_id)` — **capturing `expected_old_drive_file_id = targetRow.drive_file_id` right at `init-upload`**.
     - Generates `uploadSessionId` (UUID), ensures period & indicator Drive folders exist (via `appProperties`), starts a Google Drive Resumable Upload (`uploadType=resumable`, forwarding the request `Origin` header) with file metadata tagging **`appProperties: { uploadSessionId, tenantId, periodId }`**, saves a `pending` row in `upload_sessions` (including `expected_old_drive_file_id`), and returns `{ uploadSessionId, uploadUrl }`.
  2. **Transfer (Direct `PUT` or SSRF-Safe Chunk Proxy):**
     - Browser uploads directly via `XHR PUT` to `uploadUrl` with progress bar.
     - Fallback `POST /api/m/:slug/evidence/upload-chunk` accepts **`uploadSessionId` + `Content-Range` + raw chunk bytes** (4 MiB chunks): **re-checks `tenant.status === 'active'`, active subscription, and `period.is_locked === 0`** (rejecting with `423 PERIOD_LOCKED` / `402 SUBSCRIPTION_EXPIRED` if locked or expired mid-upload), reads `drive_upload_url` strictly from `upload_sessions` scoped to `(tenant_id, user_id)` (NEVER accepts `uploadUrl` from client), and proxies the chunk.
  3. **Finalize (`POST /api/m/:slug/evidence/finalize`):** Accepts **`{ uploadSessionId, driveFileId }`** only.
     - **Step A — Re-verify Guards:** Re-checks Admin session, `tenant.status === 'active'`, active subscription (`402 SUBSCRIPTION_EXPIRED`), and `period.is_locked === 0` + `deleted_at IS NULL` (`423 PERIOD_LOCKED`).
     - **Step B — Load Session (Early Idempotent Shortcut & Expiry Check):** Loads `upload_sessions` row matching `tenant_id` & `user_id` (`404` if missing). If `status === 'completed'`, fetches `evidence_files` by `session.result_evidence_id` and immediately returns `200 { ok: true, idempotent: true, evidence }` without making any Google Drive calls. If `status === 'expired'` or (`status === 'pending'` and `expires_at <= now`), returns **`410 SESSION_EXPIRED`** (without trashing anything; client prompts re-upload). Otherwise `status` must be `'pending'` and unexpired.
     - **Step C — Verify File in Drive FIRST (Never Trash Unverified Client IDs):** Fetches `GET /drive/v3/files/{driveFileId}?fields=id,name,mimeType,size,parents,trashed,appProperties` and strictly verifies:
       - `appProperties.uploadSessionId === session.id`
       - `appProperties.tenantId === tenant.id`
       - `appProperties.periodId === session.period_id`
       - `parents` contains `session.drive_folder_id`, `trashed === false`, and `size` / `mimeType` match within valid bounds.
       - **Security invariant (`finalize` only):** Inside `finalize`, no client-supplied `driveFileId` is EVER trashed before Step C verifies `appProperties.uploadSessionId` in Drive. *(Normal `DELETE /evidence/:id` reads trusted `drive_file_id` from D1, and `POST /gdrive/test` immediately trashes its own temporary probe file.)*
       - If `purpose === 'replace'`, checks `target_evidence_id` in `(tenant_id, period_id)`: if missing (`409 TARGET_DELETED`) or `targetRow.drive_file_id !== session.expected_old_drive_file_id` (`409 TARGET_CHANGED`), routes to Failure Handling below (now safely knowing `driveFileId` belongs to this session).
     - **Step D — Set Drive Permission (only AFTER Steps A–C pass):** Calls `POST /drive/v3/files/{driveFileId}/permissions` with `{ role: "reader", type: "anyone" }`. (If restricted Workspace returns `403`, rejects cleanly before touching D1.)
     - **Step E — Single Atomic, Idempotent, Retry-Safe D1 `db.batch([...])`, in this order:**
       - **1) Evidence write:** Conditional on the session still being `pending` and unexpired **and** `assessment_periods` still unlocked (`is_locked = 0`) and not deleted (`deleted_at IS NULL`). Let `evidenceId = purpose === 'create' ? crypto.randomUUID() : session.target_evidence_id`. For `create`, runs `INSERT INTO evidence_files (id, ...) SELECT ... WHERE EXISTS (...)`. For `replace`, runs `UPDATE evidence_files SET ... WHERE id = session.target_evidence_id AND tenant_id = ? AND period_id = ? AND drive_file_id = session.expected_old_drive_file_id AND EXISTS (...)`.
       - **2) Conditional audit log (before session flip):** `INSERT INTO audit_logs (...) SELECT ... WHERE EXISTS (SELECT 1 FROM upload_sessions WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?) AND EXISTS (SELECT 1 FROM evidence_files WHERE id = evidenceId AND tenant_id = ? AND period_id = ? AND drive_file_id = driveFileId)` — ensures zero duplicate audit rows on overlapping/failed requests.
       - **3) Conditional session flip:** `UPDATE upload_sessions SET status = 'completed', result_evidence_id = evidenceId WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'pending' AND expires_at > ? AND EXISTS (SELECT 1 FROM evidence_files WHERE id = evidenceId AND tenant_id = ? AND period_id = ? AND drive_file_id = driveFileId)`.
       - *Retry safety:* Any transient D1 error rolls back the entire batch, leaving `upload_sessions.status = 'pending'` so the client can safely retry `finalize`.
     - **Failure Handling (if Step C found missing/changed target, or Step E Statement 1 affected `0` rows):**
       - **Re-read `upload_sessions` first:** If `status === 'completed'` (a concurrent duplicate request won), fetch `evidence_files` by `session.result_evidence_id`, return **`200 { ok: true, idempotent: true, evidence }`**, and **trash NOTHING**!
       - If the session is still `pending` but `expires_at <= now`, return **`410 SESSION_EXPIRED`** and trash nothing; scheduled cleanup reclaims the file.
       - If `assessment_periods.is_locked === 1` (or `deleted_at IS NOT NULL`): return **`423 PERIOD_LOCKED`** and keep `upload_sessions.status = 'pending'` (do NOT trash the newly uploaded file so Admin can unlock and retry; if never retried before expiry, the hourly scheduled cleanup reclaims it safely).
       - If `purpose === 'replace'` and `target_evidence_id` is missing (`409 TARGET_DELETED`) or `drive_file_id !== session.expected_old_drive_file_id` (`409 TARGET_CHANGED`): mark `upload_sessions.status = 'failed'`, and best-effort trash the newly uploaded `driveFileId` **ONLY IF `SELECT COUNT(*) FROM evidence_files WHERE tenant_id = ? AND drive_file_id = ?` equals `0`**.
     - **Step F — Post-Commit Ref-Count Trash (successful non-idempotent replace only):** Checks `SELECT COUNT(*) FROM evidence_files WHERE tenant_id = ? AND drive_file_id = ?` on `session.expected_old_drive_file_id` and moves the old file to Drive Trash ONLY if `count === 0`. *(Invariant for all evidence deletes/replacements: no evidence `drive_file_id` is ever trashed while any `evidence_files` row for that tenant still references it.)*
- **Rename Only (`PATCH /api/m/:slug/evidence/:id`):**
  - Updates `display_name` in D1 (and Drive file `name` if connected & owned by current Google account), writes `audit_logs` (`evidence.rename`).
- **Delete (`DELETE /api/m/:slug/evidence/:id`):**
  - Confirmation modal naming the file → Worker deletes the `evidence_files` row, checks **ref-count** of `drive_file_id` across all remaining `evidence_files` for `tenant_id`, and moves `drive_file_id` to Drive Trash ONLY if `count === 0` (gracefully ignoring `403`/`404`/disconnected states while returning a clear status note). Writes `audit_logs` (`evidence.delete`).
- **Salin Bukti dari Periode Lalu (`POST /api/m/:slug/periods/:periodId/copy-evidence`):**
  - Buyer Admin selects a source period (e.g. `PKKM 2026`) and optionally chooses all parts or specific Bagian (`1`–`5`) to copy into the target period (e.g. `PKKM 2027`), skipping exact duplicate `(indicator_code, slot_key, drive_file_id)` rows.
  - Copies `evidence_files` metadata rows pointing to the existing `drive_file_id` (setting `copied_from_evidence_id`) — instant, zero Drive duplication, and protected by the ref-count Trash guard so deleting/updating a file in 2027 never trashes the file while 2026 still references it! Writes `audit_logs` (`evidence.copy_period`).

---

### 5.6 UI Structure, Dual Logos & Admin Controls
- **Portal Header:** Displays **Logo Sekolah/Madrasah** + **Nama Madrasah & Active Period Selector** + **Logo PKKM** (with crisp default SVG emblems when custom logos aren't uploaded), search bar, and account button.
- **Bukti Slot Row:**
  ```text
  [▼ (1) Bagan/struktur organisasi                           2 berkas ]  [+ Upload]*
    ├─ 1 SK Struktur Organisasi 2026-2030 [PDF]   [Pratinjau] [Update]* [Hapus]*
    └─ 2 Lampiran Bagan Struktur [PDF]            [Pratinjau] [Update]* [Hapus]*

  (* visible only when logged in as Buyer Admin, period is unlocked, and subscription is active)
  ```
- **Buyer Admin Settings (`#settings`, Admin only — 5 Tabs):**
  1. **Profil & Logo Madrasah:** Upload/replace/reset **Logo Sekolah/Madrasah** & **Logo PKKM** (PNG/JPG/WEBP <= 512 KB), Nama Madrasah, Jenjang, NPSN, NSM, Nama & NIP Kepala Madrasah, Akreditasi, Alamat/Footer, Toggle *Wajib Login (Default)* vs *Pratinjau Publik* (with clear security notice), Tautan Referensi (`http(s)` validated).
  2. **Periode PKKM (Multi-Tahun):** List periods (Label, Tahun, Tahun Pelajaran, Mode `Tahunan`/`4 Tahunan`, Snapshot Kepala Madrasah, Status `Aktif`/`Terkunci`), **+ Tambah Periode Baru**, **Salin Bukti dari Periode Lalu**, Edit Periode/Mode/Snapshot, Jadikan Aktif, Kunci/Buka Kunci Arsip, Soft-Delete Periode.
  3. **Google Drive:** Status badge, connected email, Root Folder link, **Hubungkan / Ganti Akun Google Drive**, **Putuskan Koneksi**, **Uji Koneksi** (verifies token + folder + link-sharing permission).
  4. **Akun & Akses:** Copyable `/m/<slug>` link, Asesor account management (Tambah, Edit Nama, Reset Password, **Nonaktifkan / Aktifkan Kembali** — never hard-delete), Ubah Password Admin.
  5. **Ekspor & Log Aktivitas:** Unduh backup penuh JSON metadata periode/madrasah (skor, catatan, daftar bukti + link Drive) & lihat riwayat `audit_logs` terbaru.
- **Super Admin Console (`/superadmin`):**
  - Searchable tenant table (Nama Madrasah, Jenjang, NPSN, Slug, Periode Aktif & Mode, Status, `subscription_until`, Drive Status, File Count, Created Date).
  - Actions: **+ Tambah Pembeli** (tenant + initial period + Buyer Admin + optional Asesor + `subscription_until`), **Edit Profil/Slug/Langganan**, **Reset Password Admin Pembeli** (increments `session_version`), **Aktifkan / Tangguhkan**, **Ekspor Data Tenant**, **Hapus Tenant Permanen** (atomic D1 batch delete + Drive files untouched notice), **Lihat Audit Log**, **Buka Portal**.

---

### 5.7 Dynamic Unicode/Arabic PDF Export (`pkkm-pdf-export.js`)
- Uses the verified-generic 15-page `Instrumen PKKM.pdf` (`juknis_1111_2019_v1`).
- **Unicode & Arabic BiDi Font Support:** Bundles `@pdf-lib/fontkit`, `bidi-js` (stored locally in `public/vendor/bidi.min.js` — zero CDN), and compact Unicode fonts (`NotoSans-Regular/Bold` + `NotoNaskhArabic-Regular`). Uses `bidi-js` **strictly to order visual runs on each wrapped line**, while **leaving characters inside each Arabic run in their original logical order** (because `fontkit` already handles Arabic OpenType shaping and glyph direction — pre-reversing characters inside a run would render Arabic backwards). Unsupported emoji characters are sanitized gracefully. Automated tests extract text via `pdfjs-dist` and include visual inspection of rendered Arabic text.
- **Dual Logo Embedding:** Fetches the period's snapshotted logos (`/api/m/:slug/assets/<school_logo_asset_id>` left and `/api/m/:slug/assets/<pkkm_logo_asset_id>` right, falling back to current tenant logos or neutral emblem) same-origin and embeds them on Rekapitulasi & Catatan Asesor headers (converting WebP to PNG via `<canvas>` client-side if needed).
- **Mode-Specific Output (using frozen Period Snapshots & Completeness Status):**
  - **Incomplete Assessment (`DRAFT` Mode — Every Page Stamped):** Whenever mode-filtered `totalScored < totalIndicators`, the generated `Hasil PKKM.pdf` stamps a visible **`DRAFT — BELUM LENGKAP (n/95)`** (or **`n/108`**) header/watermark banner on **every single page of the PDF** (including all instrument pages, Page 15's total & signature block in `4_tahunan`, the Rekapitulasi page, and any attached Catatan pages) and displays `Belum Lengkap (n/95)` / `Belum Lengkap (n/108)` in the Predikat slot instead of a final predicate.
  - **`tahunan` (95 / 380):** Pages 1–14 (Bagian E masked with annual note) + Page 15 **Rekapitulasi Hasil PKKM Tahunan** (using period's frozen `madrasah_name_snapshot`, `npsn_snapshot`, `nsm_snapshot`, `headmaster_name_snapshot`, `headmaster_nip_snapshot`, `accreditation_badge_snapshot`, `address_footer_snapshot`, **plus the Assessor signature block** with `tempatTanggal`, `Penilai / Asesor PKKM,`, `namaPenilai`, and `NIP. <nipPenilai>`) + optional Page 16+ Lampiran Catatan Asesor.
  - **`4_tahunan` (108 / 432):** All 15 pages unmasked (`5.1.1`–`5.4.7` checked, Bagian E subtotal `/ 52`, Total `/ 432`, and assessor signature on Page 15) + Page 16 **Rekapitulasi Hasil PKKM 4 Tahunan** (Komponen A–E, frozen period identity snapshots, **plus the Assessor signature block**) + optional Page 17+ Lampiran Catatan Asesor.
  - **Rekap Rata-Rata Gabungan (when ≥ 2 complete assessors scored all indicators):** Generates a dedicated multi-assessor summary PDF including **only complete assessors**, showing per-assessor component scores, individual `Nilai Akhir`, averaged `Nilai Akhir Gabungan` (2 decimal places), `Predikat Gabungan`, and multi-assessor signature block.
- Dynamic filenames (`Hasil_PKKM_<Slug>_<Year>.pdf`, `Rekap_Gabungan_PKKM_<Slug>_<Year>.pdf`, `Catatan_Asesor_<Slug>_<Year>.pdf`) with zero hardcoded MTs WI Kebarongan or `2026` references.

---

## 6. Phased v1 Delivery Milestones

1. **Stage 1 — Multi-Tenant Core, Multi-Period, Dual Logos & Assessment Engine:**
   - Scaffold `F:\pkkm-saas` (`wrangler.jsonc`, `migrations/0001_saas_init.sql` with all composite FKs & indexes, `scripts/extract-template.mjs`, `scripts/seed-superadmin.mjs`).
   - Auth & isolation (`pkkm_sess_<slug>`, `pkkm_super_session`, `session_version`, PBKDF2 100k, `IP + username` login rate limiting + aggregate per-IP throttling, CSP headers).
   - Super Admin core (create/list/edit/suspend tenants & initial period/admin).
   - Portal UI with period switcher, `Tahunan` (95/380) & `4 Tahunan` (108/432) modes, `public_preview = 0` default login gate, dual editable logos (`tenant_assets`), assessor scoring/notes, tenant+period+user offline pending queue, versioned JSON import/export, and automated tenant/period isolation tests.
2. **Stage 2 — Google Drive OAuth, `upload_sessions` & Manual Bukti CRUD:**
   - Hardened OAuth flow (`oauth_states` + `HttpOnly` nonce cookie, safe disconnect, account-switch handling, link-sharing check).
   - Early verification of Google Drive resumable upload CORS `Origin` header forwarding + SSRF-safe `upload_sessions` chunk proxy fallback.
   - Manual bukti CRUD UI (`+ Upload`, `Pratinjau`, `Update` rename/replace, `Hapus`) with `formatEvidenceDisplayName`, duplicate-folder prevention, ref-count-safe Drive Trash, **"Salin Bukti dari Periode Lalu"**, and `audit_logs`.
3. **Stage 3 — Dynamic Unicode/Arabic PDF Export, Full Super Admin & Production Verification Readiness:**
   - Dynamic `pkkm-pdf-export.js` supporting `Tahunan` (95/380), `4 Tahunan` (108/432), Per-Asesor & **Rekap Rata-Rata Gabungan**, dual same-origin logo embedding, and `@pdf-lib/fontkit` Unicode/Arabic rendering (tested explicitly with Arabic text).
   - Full Super Admin controls (`subscription_until` Read-Only Grace Mode, audit log viewer, full tenant data export, period soft-delete recovery).
   - Public `/`, `/privacy` (including retention/deletion policy), and `/terms` pages ready for Google OAuth Production verification on custom domain, plus end-to-end verification suite.

---

## 7. What Is Left to the Builder

- Exact CSS polish, responsive breakpoints, default SVG emblems for Logo Sekolah & Logo PKKM, and modal layouts (preserving `@PKKM 2026`'s clean emerald/amber identity).
- Pagination/search details inside Super Admin tenant & audit log tables.
- Exact chunk upload retry backoff parameters and progress bar animation details.
- Choosing the exact compact Noto Sans + Noto Naskh Arabic TTF/WOFF font files to bundle under `public/vendor/fonts/` for `@pdf-lib/fontkit`.
- Cloudflare deployment & provisioning commands (`wrangler d1 create pkkm-saas-db`, `wrangler secret put ...`, custom domain binding, and Google Cloud Console OAuth verification checklist).
