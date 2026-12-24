-- PKKM SaaS Multi-Tenant D1 Schema (v1)
-- SQLite foreign keys are enforced via PRAGMA foreign_keys = ON in runtime/tests.
-- Composite UNIQUE (tenant_id, id) constraints prevent cross-tenant child references.
-- No ON DELETE SET NULL on composite logo FKs (SQLite would null tenant_id and violate NOT NULL).
-- Keep ON DELETE RESTRICT on child tables; permanent tenant deletion runs in one ordered db.batch().

CREATE TABLE super_admins (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT '',
  npsn TEXT NOT NULL DEFAULT '',
  nsm TEXT NOT NULL DEFAULT '',
  headmaster_name TEXT NOT NULL DEFAULT '',
  headmaster_nip TEXT NOT NULL DEFAULT '',
  accreditation_badge TEXT NOT NULL DEFAULT '',
  address_footer TEXT NOT NULL DEFAULT '',
  current_school_logo_asset_id TEXT,
  current_pkkm_logo_asset_id TEXT,
  public_preview INTEGER NOT NULL DEFAULT 0,
  reference_links_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  subscription_until TEXT,
  gdrive_status TEXT NOT NULL DEFAULT 'disconnected' CHECK (gdrive_status IN ('disconnected', 'connected', 'error')),
  gdrive_email TEXT NOT NULL DEFAULT '',
  gdrive_refresh_token_enc TEXT NOT NULL DEFAULT '',
  gdrive_root_folder_id TEXT NOT NULL DEFAULT '',
  gdrive_connected_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tenant_assets (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  asset_key TEXT NOT NULL CHECK (asset_key IN ('school_logo', 'pkkm_logo')),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  data BLOB NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);

CREATE TABLE assessment_periods (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  template_version TEXT NOT NULL DEFAULT 'juknis_1111_2019_v1',
  label TEXT NOT NULL,
  year_label TEXT NOT NULL,
  academic_year TEXT NOT NULL DEFAULT '',
  pkkm_mode TEXT NOT NULL DEFAULT 'tahunan' CHECK (pkkm_mode IN ('tahunan', '4_tahunan')),
  city_date_default TEXT NOT NULL DEFAULT '',
  madrasah_name_snapshot TEXT NOT NULL,
  level_snapshot TEXT NOT NULL DEFAULT '',
  npsn_snapshot TEXT NOT NULL DEFAULT '',
  nsm_snapshot TEXT NOT NULL DEFAULT '',
  headmaster_name_snapshot TEXT NOT NULL DEFAULT '',
  headmaster_nip_snapshot TEXT NOT NULL DEFAULT '',
  accreditation_badge_snapshot TEXT NOT NULL DEFAULT '',
  address_footer_snapshot TEXT NOT NULL DEFAULT '',
  school_logo_asset_id TEXT,
  pkkm_logo_asset_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  gdrive_folder_id TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, school_logo_asset_id) REFERENCES tenant_assets(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, pkkm_logo_asset_id) REFERENCES tenant_assets(tenant_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX idx_one_active_period
  ON assessment_periods(tenant_id)
  WHERE is_active = 1 AND deleted_at IS NULL;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'assessor')),
  default_nama_penilai TEXT NOT NULL DEFAULT '',
  default_nip TEXT NOT NULL DEFAULT '',
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, username),
  UNIQUE (tenant_id, id)
);

CREATE TABLE period_assessors (
  tenant_id TEXT NOT NULL,
  period_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  nama_penilai TEXT NOT NULL DEFAULT '',
  nip TEXT NOT NULL DEFAULT '',
  tempat_tanggal TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, period_id, user_id),
  FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE indicator_scores (
  tenant_id TEXT NOT NULL,
  period_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  code TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 4),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, period_id, user_id, code),
  FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE indicator_notes (
  tenant_id TEXT NOT NULL,
  period_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  code TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, period_id, user_id, code),
  FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE evidence_files (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  period_id TEXT NOT NULL,
  indicator_code TEXT NOT NULL,
  slot_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  ext TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  drive_file_id TEXT NOT NULL,
  drive_folder_id TEXT NOT NULL DEFAULT '',
  owner_gdrive_email TEXT NOT NULL DEFAULT '',
  copied_from_evidence_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  uploaded_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_evidence_tenant_period_ind
  ON evidence_files(tenant_id, period_id, indicator_code, slot_key, sort_order);

CREATE INDEX idx_evidence_tenant_drive_id
  ON evidence_files(tenant_id, drive_file_id);

CREATE TABLE upload_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  period_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('create', 'replace')),
  target_evidence_id TEXT,
  expected_old_drive_file_id TEXT,
  result_evidence_id TEXT,
  indicator_code TEXT NOT NULL,
  slot_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  expected_size_bytes INTEGER NOT NULL,
  drive_folder_id TEXT NOT NULL,
  drive_upload_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'expired', 'failed')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE oauth_states (
  nonce TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE tenant_drive_folders (
  tenant_id TEXT NOT NULL,
  period_id TEXT NOT NULL,
  folder_key TEXT NOT NULL,
  drive_folder_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, period_id, folder_key),
  FOREIGN KEY (tenant_id, period_id) REFERENCES assessment_periods(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE login_rate_limits (
  rate_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  period_id TEXT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('super_admin', 'tenant_user')),
  actor_id TEXT NOT NULL,
  actor_label TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX idx_audit_tenant_created
  ON audit_logs(tenant_id, created_at DESC);
