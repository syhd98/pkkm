// Super Admin Console (/superadmin)
// Strict CSP: zero inline scripts or inline on*= event attributes.
// All dynamic text escaped via esc().

const AUDIT_PAGE_SIZE = 50;
const LEVELS = ["", "RA", "MI", "MTs", "MA", "Lainnya"];
const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const state = {
  superAdmin: null,
  activeView: "tenants",
  tenants: [],
  allTenantsCache: [],
  tenantQuery: "",
  tenantFilter: "all",
  auditLogs: [],
  auditTenantId: "",
  auditQuery: "",
  auditOffset: 0,
  auditHasMore: false,
  loadingTenants: false,
  loadingAudit: false,
};

const dom = {};

function esc(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

function slugifyName(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function formatDate(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("id-ID", { dateStyle: "medium" });
}

function formatUtcDate(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("id-ID", { dateStyle: "medium", timeZone: "UTC" });
}

function formatDateTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

function toDateInputValue(iso) {
  if (typeof iso !== "string" || !iso.trim()) return "";
  const match = iso.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}

function fromDateInputValue(dateStr) {
  const trimmed = String(dateStr || "").trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T23:59:59.000Z`;
  }
  return trimmed;
}

function formatModeLabel(mode) {
  return mode === "4_tahunan" ? "4 Tahunan" : "Tahunan";
}

function parseDetailsSummary(detailsJson) {
  if (!detailsJson || detailsJson === "{}") return "-";
  try {
    const parsed = typeof detailsJson === "string" ? JSON.parse(detailsJson) : detailsJson;
    if (!parsed || typeof parsed !== "object") return String(detailsJson);
    const entries = Object.entries(parsed);
    if (entries.length === 0) return "-";
    return entries.map(([k, v]) => `${k}: ${String(v)}`).join(" | ");
  } catch {
    return String(detailsJson).slice(0, 180);
  }
}

function showToast(message, variant = "success") {
  if (!dom.toastRoot) return;
  const el = document.createElement("div");
  el.className = `toast${variant === "error" ? " toast-error" : variant === "warn" ? " toast-warn" : ""}`;
  el.textContent = message;
  dom.toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (!headers.has("X-Requested-With")) {
    headers.set("X-Requested-With", "PKKM");
  }
  let body = options.body;
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  }
  const res = await fetch(path, {
    method: options.method || "GET",
    headers,
    body,
    credentials: "same-origin",
  });
  let data = null;
  const contentType = res.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    if (res.status === 401 && !options.ignoreUnauthorized) {
      handleSessionExpired();
    }
    const err = new Error(data?.message || `Permintaan gagal (HTTP ${res.status}).`);
    err.status = res.status;
    err.code = data?.error || "REQUEST_FAILED";
    err.data = data;
    throw err;
  }
  return data;
}

function handleSessionExpired() {
  state.superAdmin = null;
  closeModal();
  showScreen("login");
  showToast("Sesi Super Admin berakhir. Silakan login kembali.", "warn");
}

function showScreen(screen) {
  dom.loading.classList.toggle("hidden", screen !== "loading");
  dom.login.classList.toggle("hidden", screen !== "login");
  dom.app.classList.toggle("hidden", screen !== "app");
}

function openModal({ title, bodyHtml, footerHtml = "", size = "md", danger = false, onBind }) {
  dom.modalRoot.innerHTML = `
    <div class="modal-dialog${size === "sm" ? " modal-sm" : ""}" role="document">
      <div class="modal-header">
        <h2 class="modal-title${danger ? " danger" : ""}">${esc(title)}</h2>
        <button type="button" class="modal-close" data-modal-close aria-label="Tutup dialog">&times;</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ""}
    </div>
  `;
  dom.modalRoot.classList.remove("hidden");
  dom.modalRoot.querySelectorAll("[data-modal-close]").forEach((btn) => {
    btn.addEventListener("click", closeModal);
  });
  if (typeof onBind === "function") {
    onBind(dom.modalRoot);
  }
  const firstInput = dom.modalRoot.querySelector("input, select, textarea, button:not([data-modal-close])");
  if (firstInput) firstInput.focus();
}

function closeModal() {
  dom.modalRoot.classList.add("hidden");
  dom.modalRoot.innerHTML = "";
}

function switchView(view) {
  state.activeView = view === "audit" ? "audit" : "tenants";
  dom.viewTenants.classList.toggle("hidden", state.activeView !== "tenants");
  dom.viewAudit.classList.toggle("hidden", state.activeView !== "audit");
  document.querySelectorAll(".sa-nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-view") === state.activeView);
  });
  if (state.activeView === "audit") {
    syncAuditTenantSelect();
    loadAuditLogs();
  }
}

function renderKpis() {
  const list = state.allTenantsCache;
  const total = list.length;
  const suspended = list.filter((t) => t.status === "suspended").length;
  const grace = list.filter((t) => t.status === "active" && t.subscriptionExpired).length;
  const activeValid = total - suspended - grace;
  const totalFiles = list.reduce((sum, t) => sum + Number(t.evidenceCount || 0), 0);
  const driveConnected = list.filter((t) => t.gdrive_status === "connected").length;

  dom.kpiGrid.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Total Madrasah</div>
      <div class="kpi-value">${esc(total)}</div>
      <div class="kpi-sub">${esc(driveConnected)} terhubung Google Drive</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Aktif Normal</div>
      <div class="kpi-value">${esc(activeValid)}</div>
      <div class="kpi-sub">Langganan aktif &amp; siap tulis</div>
    </div>
    <div class="kpi-card${grace > 0 || suspended > 0 ? " kpi-warn" : ""}">
      <div class="kpi-label">Grace Mode / Ditangguhkan</div>
      <div class="kpi-value">${esc(grace)} / ${esc(suspended)}</div>
      <div class="kpi-sub">Grace baca-ekspor / akses diblokir</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Total Berkas Bukti</div>
      <div class="kpi-value">${esc(totalFiles)}</div>
      <div class="kpi-sub">Metadata bukti lintas madrasah</div>
    </div>
  `;
}

function getFilteredTenants() {
  return state.tenants.filter((t) => {
    if (state.tenantFilter === "active") {
      return t.status === "active" && !t.subscriptionExpired;
    }
    if (state.tenantFilter === "grace") {
      return t.status === "active" && Boolean(t.subscriptionExpired);
    }
    if (state.tenantFilter === "suspended") {
      return t.status === "suspended";
    }
    return true;
  });
}

function renderSubscriptionCell(tenant) {
  if (!tenant.subscription_until) {
    return `<span class="chip chip-slate">Tanpa Batas</span>`;
  }
  const dateLabel = formatUtcDate(tenant.subscription_until);
  if (tenant.subscriptionExpired) {
    return `
      <span class="chip chip-amber">Grace Mode (Berakhir)</span>
      <div class="cell-sub">Berakhir ${esc(dateLabel)}</div>
    `;
  }
  return `
    <span class="chip chip-emerald">Aktif</span>
    <div class="cell-sub">s.d. ${esc(dateLabel)}</div>
  `;
}

function renderDriveCell(tenant) {
  if (tenant.gdrive_status === "connected") {
    return `
      <span class="chip chip-emerald">Terhubung</span>
      <div class="cell-sub">${esc(tenant.gdrive_email || "-")}</div>
    `;
  }
  if (tenant.gdrive_status === "error") {
    return `
      <span class="chip chip-red">Gangguan</span>
      <div class="cell-sub">${esc(tenant.gdrive_email || "Perlu hubungkan ulang")}</div>
    `;
  }
  return `<span class="chip chip-slate">Belum Terhubung</span>`;
}

function renderPeriodCell(tenant) {
  const p = tenant.activePeriod;
  const deletedBadge =
    tenant.deletedPeriodCount > 0
      ? `<div class="cell-sub"><span class="chip chip-amber">${esc(tenant.deletedPeriodCount)} periode terhapus</span></div>`
      : "";
  if (!p) {
    return `
      <span class="chip chip-slate">Belum ada periode aktif</span>
      ${deletedBadge}
    `;
  }
  const modeChip =
    p.pkkm_mode === "4_tahunan"
      ? `<span class="chip chip-blue">4 Tahunan</span>`
      : `<span class="chip chip-emerald">Tahunan</span>`;
  const lockChip = p.is_locked === 1 ? ` <span class="chip chip-amber">Terkunci</span>` : "";
  return `
    <div class="cell-title">${esc(p.label)}</div>
    <div class="cell-sub">${modeChip}${lockChip}</div>
    ${deletedBadge}
  `;
}

function renderTenantsTable() {
  if (state.loadingTenants) {
    dom.tenantsBody.innerHTML = `
      <div class="empty-state">
        <div class="spinner" aria-hidden="true"></div>
        <p>Memuat daftar madrasah...</p>
      </div>
    `;
    return;
  }

  const rows = getFilteredTenants();
  if (rows.length === 0) {
    dom.tenantsBody.innerHTML = `
      <div class="empty-state">
        <strong>Belum ada madrasah yang cocok.</strong>
        <span>Gunakan tombol "+ Tambah Pembeli" untuk mendaftarkan madrasah baru atau ubah kata kunci pencarian.</span>
      </div>
    `;
    return;
  }

  dom.tenantsBody.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Nama Madrasah</th>
          <th>Jenjang</th>
          <th>NPSN</th>
          <th>Slug &amp; Portal</th>
          <th>Periode Aktif &amp; Mode</th>
          <th>Status</th>
          <th>Langganan</th>
          <th>Google Drive</th>
          <th>Berkas</th>
          <th>Dibuat</th>
          <th>Aksi</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((t) => {
            const rowClass =
              t.status === "suspended"
                ? "row-suspended"
                : t.subscriptionExpired
                  ? "row-grace"
                  : "";
            const statusChip =
              t.status === "suspended"
                ? `<span class="chip chip-red">Ditangguhkan</span>`
                : `<span class="chip chip-emerald">Aktif</span>`;
            const toggleLabel = t.status === "suspended" ? "Aktifkan" : "Tangguhkan";
            const toggleClass = t.status === "suspended" ? "btn-secondary" : "btn-amber";
            const previewNote =
              t.public_preview === 1
                ? `<span class="chip chip-blue">Pratinjau Publik</span>`
                : `<span class="chip chip-slate">Wajib Login</span>`;

            return `
              <tr class="${rowClass}" data-tenant-id="${esc(t.id)}">
                <td>
                  <div class="cell-title">${esc(t.name)}</div>
                  <div class="cell-sub">${esc(t.headmaster_name || "Kepala Madrasah belum diisi")}</div>
                  <div class="cell-sub">${previewNote}</div>
                </td>
                <td><span class="chip chip-slate">${esc(t.level || "-")}</span></td>
                <td>
                  <div>${esc(t.npsn || "-")}</div>
                  ${t.nsm ? `<div class="cell-sub">NSM: ${esc(t.nsm)}</div>` : ""}
                </td>
                <td>
                  <div><code class="slug-code">${esc(t.slug)}</code></div>
                  <a class="portal-link" href="/m/${esc(encodeURIComponent(t.slug))}" target="_blank" rel="noopener noreferrer">Buka Portal &rarr;</a>
                </td>
                <td>${renderPeriodCell(t)}</td>
                <td>${statusChip}</td>
                <td>${renderSubscriptionCell(t)}</td>
                <td>${renderDriveCell(t)}</td>
                <td>
                  <div class="cell-title">${esc(t.evidenceCount ?? 0)}</div>
                  <div class="cell-sub">${esc(t.userCount ?? 0)} akun</div>
                </td>
                <td>${esc(formatDate(t.created_at))}</td>
                <td>
                  <div class="actions-grid">
                    <button type="button" class="btn btn-secondary btn-xs" data-action="edit" data-id="${esc(t.id)}">Edit</button>
                    <button type="button" class="btn btn-secondary btn-xs" data-action="reset-pw" data-id="${esc(t.id)}">Reset Password</button>
                    <button type="button" class="btn ${toggleClass} btn-xs" data-action="toggle-status" data-id="${esc(t.id)}">${esc(toggleLabel)}</button>
                    <button type="button" class="btn btn-secondary btn-xs" data-action="restore-periods" data-id="${esc(t.id)}">Pulihkan Periode</button>
                    <button type="button" class="btn btn-secondary btn-xs" data-action="export" data-id="${esc(t.id)}">Ekspor JSON</button>
                    <button type="button" class="btn btn-secondary btn-xs" data-action="audit" data-id="${esc(t.id)}">Audit Log</button>
                    <button type="button" class="btn btn-danger-outline btn-xs" data-action="delete" data-id="${esc(t.id)}">Hapus Permanen</button>
                  </div>
                </td>
              </tr>
            `;
          })
          .join("")}
      </tbody>
    </table>
  `;
}

function findTenantById(id) {
  return (
    state.tenants.find((t) => t.id === id) ||
    state.allTenantsCache.find((t) => t.id === id) ||
    null
  );
}

async function loadTenants({ refreshCache = false } = {}) {
  state.loadingTenants = true;
  renderTenantsTable();
  try {
    const query = state.tenantQuery.trim();
    if (!query) {
      const data = await apiFetch("/api/super/tenants");
      state.tenants = Array.isArray(data?.tenants) ? data.tenants : [];
      state.allTenantsCache = state.tenants.slice();
    } else if (refreshCache || state.allTenantsCache.length === 0) {
      const [filtered, full] = await Promise.all([
        apiFetch(`/api/super/tenants?q=${encodeURIComponent(query)}`),
        apiFetch("/api/super/tenants"),
      ]);
      state.tenants = Array.isArray(filtered?.tenants) ? filtered.tenants : [];
      state.allTenantsCache = Array.isArray(full?.tenants) ? full.tenants : [];
    } else {
      const data = await apiFetch(`/api/super/tenants?q=${encodeURIComponent(query)}`);
      state.tenants = Array.isArray(data?.tenants) ? data.tenants : [];
    }
    renderKpis();
    syncAuditTenantSelect();
  } catch (err) {
    if (err.status !== 401) {
      showToast(err.message || "Gagal memuat daftar madrasah.", "error");
    }
  } finally {
    state.loadingTenants = false;
    renderTenantsTable();
  }
}

function syncAuditTenantSelect() {
  if (!dom.auditTenantSelect) return;
  const currentVal = state.auditTenantId;
  const options = [
    `<option value="">Semua Madrasah (Termasuk Global)</option>`,
    ...state.allTenantsCache.map(
      (t) =>
        `<option value="${esc(t.id)}"${t.id === currentVal ? " selected" : ""}>${esc(t.name)} (${esc(t.slug)})</option>`
    ),
  ];
  dom.auditTenantSelect.innerHTML = options.join("");
  dom.auditTenantSelect.value = currentVal;
}

function renderAuditTable() {
  if (state.loadingAudit) {
    dom.auditBody.innerHTML = `
      <div class="empty-state">
        <div class="spinner" aria-hidden="true"></div>
        <p>Memuat riwayat audit log...</p>
      </div>
    `;
    return;
  }

  if (state.auditLogs.length === 0) {
    dom.auditBody.innerHTML = `
      <div class="empty-state">
        <strong>Tidak ada catatan audit log ditemukan.</strong>
        <span>Ubah filter madrasah atau kata kunci pencarian untuk melihat catatan lainnya.</span>
      </div>
    `;
  } else {
    const tenantMap = new Map(state.allTenantsCache.map((t) => [t.id, t]));
    dom.auditBody.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Waktu</th>
            <th>Madrasah / Konteks</th>
            <th>Aktor</th>
            <th>Aksi</th>
            <th>Target</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          ${state.auditLogs
            .map((entry) => {
              const t = entry.tenant_id ? tenantMap.get(entry.tenant_id) : null;
              const tenantDisplay = entry.tenant_id
                ? t
                  ? `<div class="cell-title">${esc(t.name)}</div><div class="cell-sub"><code class="slug-code">${esc(t.slug)}</code></div>`
                  : `<code class="slug-code">${esc(entry.tenant_id)}</code>`
                : `<span class="chip chip-slate">Global / Sistem</span>`;
              const actorChip =
                entry.actor_kind === "super_admin"
                  ? `<span class="chip chip-amber">Super Admin</span>`
                  : `<span class="chip chip-blue">Pengguna Tenant</span>`;

              return `
                <tr>
                  <td>${esc(formatDateTime(entry.created_at))}</td>
                  <td>${tenantDisplay}</td>
                  <td>
                    <div class="cell-title">${esc(entry.actor_label || entry.actor_id)}</div>
                    <div class="cell-sub">${actorChip}</div>
                  </td>
                  <td><code class="slug-code">${esc(entry.action)}</code></td>
                  <td>
                    <div>${esc(entry.target_type || "-")}</div>
                    ${entry.target_id ? `<div class="cell-sub">${esc(entry.target_id)}</div>` : ""}
                  </td>
                  <td><div class="details-mono">${esc(parseDetailsSummary(entry.details_json))}</div></td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    `;
  }

  const start = state.auditLogs.length === 0 ? 0 : state.auditOffset + 1;
  const end = state.auditOffset + state.auditLogs.length;
  dom.auditSummary.textContent =
    state.auditLogs.length === 0
      ? "0 catatan ditampilkan"
      : `Menampilkan catatan ${start}–${end}`;
  dom.auditPrev.disabled = state.auditOffset === 0 || state.loadingAudit;
  dom.auditNext.disabled = !state.auditHasMore || state.loadingAudit;
}

async function loadAuditLogs() {
  state.loadingAudit = true;
  renderAuditTable();
  try {
    const params = new URLSearchParams();
    params.set("limit", String(AUDIT_PAGE_SIZE));
    params.set("offset", String(state.auditOffset));
    if (state.auditTenantId) params.set("tenantId", state.auditTenantId);
    if (state.auditQuery.trim()) params.set("q", state.auditQuery.trim());
    const data = await apiFetch(`/api/super/audit-logs?${params.toString()}`);
    const logs = Array.isArray(data?.auditLogs) ? data.auditLogs : [];
    state.auditLogs = logs;
    state.auditHasMore = logs.length === AUDIT_PAGE_SIZE;
  } catch (err) {
    if (err.status !== 401) {
      showToast(err.message || "Gagal memuat audit log.", "error");
    }
  } finally {
    state.loadingAudit = false;
    renderAuditTable();
  }
}

/* ==================== Modals ==================== */

function openAddTenantModal() {
  const levelOptions = LEVELS.map(
    (lv) => `<option value="${esc(lv)}">${esc(lv || "— Pilih Jenjang —")}</option>`
  ).join("");

  openModal({
    title: "Tambah Madrasah Pembeli Baru",
    bodyHtml: `
      <div id="add-tenant-error" class="alert alert-error hidden" role="alert"></div>
      <form id="add-tenant-form" class="form-stack">
        <div class="form-section">
          <h3 class="form-section-title">1. Profil Madrasah &amp; Langganan</h3>
          <div class="form-grid">
            <div class="field field-full">
              <label for="add-name">Nama Madrasah *</label>
              <input id="add-name" name="name" type="text" class="input" placeholder="Contoh: MTs Negeri Contoh" required>
            </div>
            <div class="field">
              <label for="add-slug">Slug URL (/m/&lt;slug&gt;) *</label>
              <input id="add-slug" name="slug" type="text" class="input" placeholder="madrasah-slug" pattern="[a-z0-9][a-z0-9-]{1,46}[a-z0-9]" required>
              <span class="field-hint">Huruf kecil, angka, dan tanda hubung (3–48 karakter).</span>
            </div>
            <div class="field">
              <label for="add-level">Jenjang</label>
              <select id="add-level" name="level" class="select">${levelOptions}</select>
            </div>
            <div class="field">
              <label for="add-npsn">NPSN</label>
              <input id="add-npsn" name="npsn" type="text" class="input" placeholder="8 digit NPSN">
            </div>
            <div class="field">
              <label for="add-nsm">NSM</label>
              <input id="add-nsm" name="nsm" type="text" class="input" placeholder="12 digit NSM">
            </div>
            <div class="field">
              <label for="add-hm-name">Nama Kepala Madrasah</label>
              <input id="add-hm-name" name="headmasterName" type="text" class="input" placeholder="Nama lengkap &amp; gelar">
            </div>
            <div class="field">
              <label for="add-hm-nip">NIP Kepala Madrasah</label>
              <input id="add-hm-nip" name="headmasterNip" type="text" class="input" placeholder="NIP (opsional)">
            </div>
            <div class="field">
              <label for="add-accred">Akreditasi</label>
              <input id="add-accred" name="accreditationBadge" type="text" class="input" placeholder="Contoh: A / Unggul">
            </div>
            <div class="field">
              <label for="add-sub-until">Batas Langganan (Opsional)</label>
              <input id="add-sub-until" name="subscriptionUntil" type="date" class="input">
              <span class="field-hint">Kosongkan untuk tanpa batas. Jika lewat, portal masuk Grace Mode baca &amp; ekspor.</span>
            </div>
            <div class="field field-full">
              <label for="add-address">Alamat / Footer</label>
              <input id="add-address" name="addressFooter" type="text" class="input" placeholder="Alamat lengkap madrasah">
            </div>
          </div>
        </div>

        <div class="form-section">
          <h3 class="form-section-title">2. Periode PKKM Awal</h3>
          <div class="form-grid">
            <div class="field">
              <label for="add-period-label">Label Periode *</label>
              <input id="add-period-label" name="periodLabel" type="text" class="input" placeholder="PKKM TTTT" required>
            </div>
            <div class="field">
              <label for="add-period-year">Tahun *</label>
              <input id="add-period-year" name="yearLabel" type="text" class="input" placeholder="TTTT" required>
            </div>
            <div class="field">
              <label for="add-period-ay">Tahun Pelajaran</label>
              <input id="add-period-ay" name="academicYear" type="text" class="input" placeholder="TTTT/TTTT">
            </div>
            <div class="field">
              <label for="add-period-mode">Mode PKKM *</label>
              <select id="add-period-mode" name="pkkmMode" class="select">
                <option value="tahunan">Tahunan (95 Indikator / Maks 380)</option>
                <option value="4_tahunan">4 Tahunan (108 Indikator / Maks 432)</option>
              </select>
            </div>
            <div class="field field-full">
              <label for="add-period-city">Tempat &amp; Tanggal Default Tanda Tangan</label>
              <input id="add-period-city" name="cityDateDefault" type="text" class="input" placeholder="Kota, Tanggal Bulan Tahun">
            </div>
          </div>
        </div>

        <div class="form-section">
          <h3 class="form-section-title">3. Akun Admin Madrasah (Wajib)</h3>
          <div class="form-grid">
            <div class="field">
              <label for="add-admin-user">Username Admin *</label>
              <input id="add-admin-user" name="adminUsername" type="text" class="input" value="admin" required>
            </div>
            <div class="field">
              <label for="add-admin-name">Nama Tampilan Admin *</label>
              <input id="add-admin-name" name="adminDisplayName" type="text" class="input" placeholder="Admin Madrasah" required>
            </div>
            <div class="field field-full">
              <label for="add-admin-pass">Password Admin (minimal 8 karakter) *</label>
              <input id="add-admin-pass" name="adminPassword" type="password" class="input" minlength="8" autocomplete="new-password" required>
            </div>
          </div>
        </div>

        <div class="form-section">
          <label class="checkbox-row">
            <input id="add-include-assessor" type="checkbox">
            <span>Sekaligus buat akun Asesor awal (opsional)</span>
          </label>
          <div id="add-assessor-fields" class="form-grid hidden" style="margin-top: 12px;">
            <div class="field">
              <label for="add-asr-user">Username Asesor *</label>
              <input id="add-asr-user" name="assessorUsername" type="text" class="input" placeholder="asesor1">
            </div>
            <div class="field">
              <label for="add-asr-name">Nama Tampilan Asesor *</label>
              <input id="add-asr-name" name="assessorDisplayName" type="text" class="input" placeholder="Pengawas Madrasah">
            </div>
            <div class="field field-full">
              <label for="add-asr-pass">Password Asesor (minimal 8 karakter) *</label>
              <input id="add-asr-pass" name="assessorPassword" type="password" class="input" minlength="8" autocomplete="new-password">
            </div>
            <div class="field">
              <label for="add-asr-penilai">Nama Penilai Default</label>
              <input id="add-asr-penilai" name="assessorDefaultName" type="text" class="input" placeholder="Nama lengkap untuk tanda tangan">
            </div>
            <div class="field">
              <label for="add-asr-nip">NIP Penilai Default</label>
              <input id="add-asr-nip" name="assessorDefaultNip" type="text" class="input" placeholder="NIP penilai">
            </div>
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
      <button type="submit" form="add-tenant-form" id="add-tenant-submit" class="btn btn-primary">Simpan &amp; Buat Workspace</button>
    `,
    onBind(root) {
      const form = root.querySelector("#add-tenant-form");
      const errBox = root.querySelector("#add-tenant-error");
      const nameInput = root.querySelector("#add-name");
      const slugInput = root.querySelector("#add-slug");
      const includeAsr = root.querySelector("#add-include-assessor");
      const asrFields = root.querySelector("#add-assessor-fields");
      const submitBtn = root.querySelector("#add-tenant-submit");
      let slugManuallyEdited = false;

      slugInput.addEventListener("input", () => {
        slugManuallyEdited = slugInput.value.trim().length > 0;
      });
      slugInput.addEventListener("blur", () => {
        if (slugInput.value.trim()) {
          slugInput.value = slugifyName(slugInput.value);
        }
      });
      nameInput.addEventListener("input", () => {
        if (!slugManuallyEdited) {
          slugInput.value = slugifyName(nameInput.value);
        }
      });

      includeAsr.addEventListener("change", () => {
        const checked = includeAsr.checked;
        asrFields.classList.toggle("hidden", !checked);
        root.querySelector("#add-asr-user").required = checked;
        root.querySelector("#add-asr-name").required = checked;
        root.querySelector("#add-asr-pass").required = checked;
      });

      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        errBox.classList.add("hidden");
        const fd = new FormData(form);
        const adminPassword = String(fd.get("adminPassword") || "");
        if (adminPassword.length < 8) {
          errBox.textContent = "Password Admin minimal 8 karakter.";
          errBox.classList.remove("hidden");
          return;
        }

        const payload = {
          name: String(fd.get("name") || "").trim(),
          slug: String(fd.get("slug") || "").trim().toLowerCase(),
          level: String(fd.get("level") || ""),
          npsn: String(fd.get("npsn") || "").trim(),
          nsm: String(fd.get("nsm") || "").trim(),
          headmasterName: String(fd.get("headmasterName") || "").trim(),
          headmasterNip: String(fd.get("headmasterNip") || "").trim(),
          accreditationBadge: String(fd.get("accreditationBadge") || "").trim(),
          addressFooter: String(fd.get("addressFooter") || "").trim(),
          subscriptionUntil: fromDateInputValue(fd.get("subscriptionUntil")),
          period: {
            label: String(fd.get("periodLabel") || "").trim(),
            yearLabel: String(fd.get("yearLabel") || "").trim(),
            academicYear: String(fd.get("academicYear") || "").trim(),
            pkkmMode: String(fd.get("pkkmMode") || "tahunan"),
            cityDateDefault: String(fd.get("cityDateDefault") || "").trim(),
          },
          admin: {
            username: String(fd.get("adminUsername") || "").trim().toLowerCase(),
            displayName: String(fd.get("adminDisplayName") || "").trim(),
            password: adminPassword,
          },
        };

        if (includeAsr.checked) {
          const asrPass = String(fd.get("assessorPassword") || "");
          if (asrPass.length < 8) {
            errBox.textContent = "Password Asesor minimal 8 karakter.";
            errBox.classList.remove("hidden");
            return;
          }
          payload.assessor = {
            username: String(fd.get("assessorUsername") || "").trim().toLowerCase(),
            displayName: String(fd.get("assessorDisplayName") || "").trim(),
            password: asrPass,
            defaultNamaPenilai: String(fd.get("assessorDefaultName") || "").trim(),
            defaultNip: String(fd.get("assessorDefaultNip") || "").trim(),
          };
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Menyimpan...";
        try {
          const created = await apiFetch("/api/super/tenants", {
            method: "POST",
            json: payload,
          });
          closeModal();
          showToast(`Madrasah "${created.tenant.name}" berhasil dibuat (/m/${created.tenant.slug}).`);
          await loadTenants({ refreshCache: true });
        } catch (err) {
          errBox.textContent = err.message || "Gagal membuat tenant.";
          errBox.classList.remove("hidden");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Simpan & Buat Workspace";
        }
      });
    },
  });
}

function openEditTenantModal(tenant) {
  const levelOptions = LEVELS.map(
    (lv) =>
      `<option value="${esc(lv)}"${lv === (tenant.level || "") ? " selected" : ""}>${esc(lv || "— Pilih Jenjang —")}</option>`
  ).join("");
  const subDateVal = toDateInputValue(tenant.subscription_until);

  openModal({
    title: `Edit Profil, Slug & Langganan — ${tenant.name}`,
    bodyHtml: `
      <div id="edit-tenant-error" class="alert alert-error hidden" role="alert"></div>
      <form id="edit-tenant-form" class="form-stack">
        <div class="form-grid">
          <div class="field field-full">
            <label for="edit-name">Nama Madrasah *</label>
            <input id="edit-name" name="name" type="text" class="input" value="${esc(tenant.name)}" required>
          </div>
          <div class="field">
            <label for="edit-slug">Slug URL (/m/&lt;slug&gt;) *</label>
            <input id="edit-slug" name="slug" type="text" class="input" value="${esc(tenant.slug)}" required>
          </div>
          <div class="field">
            <label for="edit-level">Jenjang</label>
            <select id="edit-level" name="level" class="select">${levelOptions}</select>
          </div>
          <div class="field">
            <label for="edit-npsn">NPSN</label>
            <input id="edit-npsn" name="npsn" type="text" class="input" value="${esc(tenant.npsn || "")}">
          </div>
          <div class="field">
            <label for="edit-nsm">NSM</label>
            <input id="edit-nsm" name="nsm" type="text" class="input" value="${esc(tenant.nsm || "")}">
          </div>
          <div class="field">
            <label for="edit-hm-name">Nama Kepala Madrasah</label>
            <input id="edit-hm-name" name="headmaster_name" type="text" class="input" value="${esc(tenant.headmaster_name || "")}">
          </div>
          <div class="field">
            <label for="edit-hm-nip">NIP Kepala Madrasah</label>
            <input id="edit-hm-nip" name="headmaster_nip" type="text" class="input" value="${esc(tenant.headmaster_nip || "")}">
          </div>
          <div class="field">
            <label for="edit-accred">Akreditasi</label>
            <input id="edit-accred" name="accreditation_badge" type="text" class="input" value="${esc(tenant.accreditation_badge || "")}">
          </div>
          <div class="field">
            <label for="edit-status">Status Akses</label>
            <select id="edit-status" name="status" class="select">
              <option value="active"${tenant.status === "active" ? " selected" : ""}>Aktif</option>
              <option value="suspended"${tenant.status === "suspended" ? " selected" : ""}>Ditangguhkan (Blokir Penuh 403)</option>
            </select>
          </div>
          <div class="field field-full">
            <label for="edit-address">Alamat / Footer</label>
            <input id="edit-address" name="address_footer" type="text" class="input" value="${esc(tenant.address_footer || "")}">
          </div>
          <div class="field">
            <label for="edit-sub-until">Batas Langganan (subscription_until)</label>
            <div class="toolbar-group">
              <input id="edit-sub-until" name="subscription_until" type="date" class="input" value="${esc(subDateVal)}" style="flex:1;">
              <button type="button" id="edit-clear-sub" class="btn btn-secondary btn-xs">Tanpa Batas</button>
            </div>
            <span class="field-hint">Jika tanggal sudah terlewati, workspace otomatis masuk Read-Only / Export Grace Mode.</span>
          </div>
          <div class="field">
            <label for="edit-public-preview">Privasi Portal Bukti</label>
            <select id="edit-public-preview" name="public_preview" class="select">
              <option value="0"${tenant.public_preview === 0 ? " selected" : ""}>Wajib Login (Default)</option>
              <option value="1"${tenant.public_preview === 1 ? " selected" : ""}>Pratinjau Bukti Publik</option>
            </select>
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
      <button type="submit" form="edit-tenant-form" id="edit-tenant-submit" class="btn btn-primary">Simpan Perubahan</button>
    `,
    onBind(root) {
      const form = root.querySelector("#edit-tenant-form");
      const errBox = root.querySelector("#edit-tenant-error");
      const subInput = root.querySelector("#edit-sub-until");
      const clearBtn = root.querySelector("#edit-clear-sub");
      const submitBtn = root.querySelector("#edit-tenant-submit");

      clearBtn.addEventListener("click", () => {
        subInput.value = "";
      });

      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        errBox.classList.add("hidden");
        const fd = new FormData(form);
        const payload = {
          name: String(fd.get("name") || "").trim(),
          slug: String(fd.get("slug") || "").trim().toLowerCase(),
          level: String(fd.get("level") || ""),
          npsn: String(fd.get("npsn") || "").trim(),
          nsm: String(fd.get("nsm") || "").trim(),
          headmaster_name: String(fd.get("headmaster_name") || "").trim(),
          headmaster_nip: String(fd.get("headmaster_nip") || "").trim(),
          accreditation_badge: String(fd.get("accreditation_badge") || "").trim(),
          address_footer: String(fd.get("address_footer") || "").trim(),
          status: String(fd.get("status") || "active"),
          subscription_until: fromDateInputValue(fd.get("subscription_until")),
          public_preview: Number(fd.get("public_preview") || "0"),
        };

        submitBtn.disabled = true;
        submitBtn.textContent = "Menyimpan...";
        try {
          await apiFetch(`/api/super/tenants/${encodeURIComponent(tenant.id)}`, {
            method: "PATCH",
            json: payload,
          });
          closeModal();
          showToast(`Data madrasah "${payload.name}" berhasil diperbarui.`);
          await loadTenants({ refreshCache: true });
        } catch (err) {
          errBox.textContent = err.message || "Gagal memperbarui data tenant.";
          errBox.classList.remove("hidden");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Simpan Perubahan";
        }
      });
    },
  });
}

function openChangeSuperPasswordModal() {
  openModal({
    title: "Ganti Password Super Admin",
    size: "sm",
    bodyHtml: `
      <div class="alert alert-info" style="margin-bottom: 14px;">
        Mengganti password akan langsung mencabut sesi Super Admin lain yang sedang aktif. Perangkat ini akan tetap masuk dengan sesi baru.
      </div>
      <div id="sa-chg-pw-error" class="alert alert-error hidden" role="alert" style="margin-bottom: 12px;"></div>
      <form id="sa-chg-pw-form" class="form-stack">
        <div class="field">
          <label for="sa-chg-pw-current">Password Saat Ini *</label>
          <input id="sa-chg-pw-current" name="currentPassword" type="password" class="input" autocomplete="current-password" required>
        </div>
        <div class="field">
          <label for="sa-chg-pw-new">Password Baru (minimal 12 karakter) *</label>
          <input id="sa-chg-pw-new" name="newPassword" type="password" class="input" minlength="12" autocomplete="new-password" required>
        </div>
        <div class="field">
          <label for="sa-chg-pw-confirm">Konfirmasi Password Baru *</label>
          <input id="sa-chg-pw-confirm" name="confirmPassword" type="password" class="input" minlength="12" autocomplete="new-password" required>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
      <button type="submit" form="sa-chg-pw-form" id="sa-chg-pw-submit" class="btn btn-primary">Simpan Password Baru</button>
    `,
    onBind(root) {
      const form = root.querySelector("#sa-chg-pw-form");
      const errBox = root.querySelector("#sa-chg-pw-error");
      const submitBtn = root.querySelector("#sa-chg-pw-submit");

      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        errBox.classList.add("hidden");
        const fd = new FormData(form);
        const currentPassword = String(fd.get("currentPassword") || "");
        const newPassword = String(fd.get("newPassword") || "");
        const confirmPassword = String(fd.get("confirmPassword") || "");

        if (!currentPassword) {
          errBox.textContent = "Password saat ini wajib diisi.";
          errBox.classList.remove("hidden");
          return;
        }
        if (newPassword.length < 12) {
          errBox.textContent = "Password baru minimal 12 karakter.";
          errBox.classList.remove("hidden");
          return;
        }
        if (newPassword !== confirmPassword) {
          errBox.textContent = "Konfirmasi password baru tidak cocok.";
          errBox.classList.remove("hidden");
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Menyimpan...";
        try {
          const res = await apiFetch("/api/super/password", {
            method: "PUT",
            json: { currentPassword, newPassword },
            ignoreUnauthorized: true,
          });
          if (res?.superAdmin) {
            state.superAdmin = res.superAdmin;
          }
          closeModal();
          showToast("Password Super Admin berhasil diperbarui.");
        } catch (err) {
          if (err.code === "UNAUTHORIZED") {
            handleSessionExpired();
            return;
          }
          errBox.textContent =
            err.code === "INVALID_CREDENTIALS"
              ? "Password saat ini salah."
              : err.message || "Gagal memperbarui password Super Admin.";
          errBox.classList.remove("hidden");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Simpan Password Baru";
        }
      });
    },
  });
}

function openResetPasswordModal(tenant) {
  openModal({
    title: `Reset Password Admin — ${tenant.name}`,
    size: "sm",
    bodyHtml: `
      <div class="alert alert-info" style="margin-bottom: 14px;">
        Mereset password admin utama madrasah <strong>${esc(tenant.name)}</strong> (<code class="slug-code">${esc(tenant.slug)}</code>) akan langsung mencabut semua sesi login admin yang sedang aktif.
      </div>
      <div id="reset-pw-error" class="alert alert-error hidden" role="alert" style="margin-bottom: 12px;"></div>
      <form id="reset-pw-form" class="form-stack">
        <div class="field">
          <label for="reset-pw-new">Password Baru (minimal 8 karakter) *</label>
          <input id="reset-pw-new" name="password" type="password" class="input" minlength="8" autocomplete="new-password" required>
        </div>
        <div class="field">
          <label for="reset-pw-confirm">Konfirmasi Password Baru *</label>
          <input id="reset-pw-confirm" name="confirmPassword" type="password" class="input" minlength="8" autocomplete="new-password" required>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
      <button type="submit" form="reset-pw-form" id="reset-pw-submit" class="btn btn-primary">Simpan Password Baru</button>
    `,
    onBind(root) {
      const form = root.querySelector("#reset-pw-form");
      const errBox = root.querySelector("#reset-pw-error");
      const submitBtn = root.querySelector("#reset-pw-submit");

      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        errBox.classList.add("hidden");
        const fd = new FormData(form);
        const password = String(fd.get("password") || "");
        const confirmPassword = String(fd.get("confirmPassword") || "");
        if (password.length < 8) {
          errBox.textContent = "Password baru minimal 8 karakter.";
          errBox.classList.remove("hidden");
          return;
        }
        if (password !== confirmPassword) {
          errBox.textContent = "Konfirmasi password tidak cocok.";
          errBox.classList.remove("hidden");
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Memproses...";
        try {
          const res = await apiFetch(
            `/api/super/tenants/${encodeURIComponent(tenant.id)}/reset-admin-password`,
            {
              method: "POST",
              json: { password },
            }
          );
          closeModal();
          showToast(
            `Password admin "${res?.user?.username || "admin"}" pada ${tenant.name} berhasil direset.`
          );
        } catch (err) {
          errBox.textContent = err.message || "Gagal mereset password admin.";
          errBox.classList.remove("hidden");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Simpan Password Baru";
        }
      });
    },
  });
}

function openToggleStatusModal(tenant) {
  const willSuspend = tenant.status !== "suspended";
  const nextStatus = willSuspend ? "suspended" : "active";

  openModal({
    title: willSuspend ? `Tangguhkan Madrasah — ${tenant.name}` : `Aktifkan Kembali — ${tenant.name}`,
    size: "sm",
    danger: willSuspend,
    bodyHtml: `
      <div class="alert ${willSuspend ? "alert-warn" : "alert-info"}">
        ${
          willSuspend
            ? `Menangguhkan <strong>${esc(tenant.name)}</strong> (<code class="slug-code">${esc(tenant.slug)}</code>) akan memblokir seluruh akses portal dan API dengan status <strong>403 TENANT_SUSPENDED</strong> hingga diaktifkan kembali.`
            : `Mengaktifkan kembali <strong>${esc(tenant.name)}</strong> (<code class="slug-code">${esc(tenant.slug)}</code>) akan membuka kembali akses portal sesuai masa aktif langganan.`
        }
      </div>
      <div id="toggle-status-error" class="alert alert-error hidden" role="alert" style="margin-top: 12px;"></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
      <button type="button" id="toggle-status-confirm" class="btn ${willSuspend ? "btn-danger" : "btn-primary"}">${
        willSuspend ? "Ya, Tangguhkan" : "Ya, Aktifkan"
      }</button>
    `,
    onBind(root) {
      const btn = root.querySelector("#toggle-status-confirm");
      const errBox = root.querySelector("#toggle-status-error");
      btn.addEventListener("click", async () => {
        errBox.classList.add("hidden");
        btn.disabled = true;
        try {
          await apiFetch(`/api/super/tenants/${encodeURIComponent(tenant.id)}`, {
            method: "PATCH",
            json: { status: nextStatus },
          });
          closeModal();
          showToast(
            willSuspend
              ? `Madrasah "${tenant.name}" telah ditangguhkan.`
              : `Madrasah "${tenant.name}" telah diaktifkan kembali.`
          );
          await loadTenants({ refreshCache: true });
        } catch (err) {
          errBox.textContent = err.message || "Gagal mengubah status madrasah.";
          errBox.classList.remove("hidden");
          btn.disabled = false;
        }
      });
    },
  });
}

async function openRestorePeriodsModal(tenant) {
  openModal({
    title: `Pulihkan Periode Terhapus — ${tenant.name}`,
    bodyHtml: `
      <div class="alert alert-info" style="margin-bottom: 14px;">
        Periode yang dipulihkan akan muncul kembali di daftar periode madrasah dalam status <strong>non-aktif</strong> (<code>is_active = 0</code>) sehingga tidak mengganggu periode aktif saat ini.
      </div>
      <div id="restore-periods-error" class="alert alert-error hidden" role="alert" style="margin-bottom: 12px;"></div>
      <div id="restore-periods-content">
        <div class="empty-state">
          <div class="spinner" aria-hidden="true"></div>
          <p>Memuat daftar periode...</p>
        </div>
      </div>
    `,
    footerHtml: `<button type="button" class="btn btn-secondary" data-modal-close>Tutup</button>`,
    onBind(root) {
      const contentEl = root.querySelector("#restore-periods-content");
      const errBox = root.querySelector("#restore-periods-error");

      async function fetchAndRenderPeriods() {
        errBox.classList.add("hidden");
        try {
          const data = await apiFetch(
            `/api/super/tenants/${encodeURIComponent(tenant.id)}/periods`
          );
          const periods = Array.isArray(data?.periods) ? data.periods : [];
          const deleted = periods.filter((p) => p.deleted_at !== null);
          const normal = periods.filter((p) => p.deleted_at === null);

          let html = `<h3 class="form-section-title">Periode Terhapus (${esc(deleted.length)})</h3>`;
          if (deleted.length === 0) {
            html += `<p class="panel-subtitle" style="margin-bottom: 16px;">Tidak ada periode terhapus (soft-deleted) pada madrasah ini.</p>`;
          } else {
            html += deleted
              .map(
                (p) => `
                  <div class="period-item is-deleted">
                    <div>
                      <div class="cell-title">${esc(p.label)} <span class="chip chip-slate">${esc(formatModeLabel(p.pkkm_mode))}</span></div>
                      <div class="cell-sub">Tahun: ${esc(p.year_label)}${p.academic_year ? ` &bull; TA ${esc(p.academic_year)}` : ""} &bull; Dihapus: ${esc(formatDateTime(p.deleted_at))}</div>
                    </div>
                    <button type="button" class="btn btn-primary btn-xs" data-restore-period="${esc(p.id)}">Pulihkan Periode</button>
                  </div>
                `
              )
              .join("");
          }

          html += `<h3 class="form-section-title" style="margin-top: 16px;">Periode Tersedia (${esc(normal.length)})</h3>`;
          if (normal.length === 0) {
            html += `<p class="panel-subtitle">Belum ada periode tersedia.</p>`;
          } else {
            html += normal
              .map(
                (p) => `
                  <div class="period-item">
                    <div>
                      <div class="cell-title">
                        ${esc(p.label)}
                        ${p.is_active === 1 ? `<span class="chip chip-emerald">Aktif</span>` : `<span class="chip chip-slate">Non-Aktif</span>`}
                        ${p.is_locked === 1 ? `<span class="chip chip-amber">Terkunci</span>` : ""}
                      </div>
                      <div class="cell-sub">Tahun: ${esc(p.year_label)} &bull; Mode: ${esc(formatModeLabel(p.pkkm_mode))}</div>
                    </div>
                  </div>
                `
              )
              .join("");
          }

          contentEl.innerHTML = html;
          contentEl.querySelectorAll("[data-restore-period]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const periodId = btn.getAttribute("data-restore-period");
              if (!periodId) return;
              btn.disabled = true;
              btn.textContent = "Memulihkan...";
              errBox.classList.add("hidden");
              try {
                const res = await apiFetch(
                  `/api/super/tenants/${encodeURIComponent(tenant.id)}/periods/${encodeURIComponent(periodId)}/restore`,
                  { method: "POST" }
                );
                showToast(`Periode "${res?.period?.label || periodId}" berhasil dipulihkan.`);
                await fetchAndRenderPeriods();
                await loadTenants({ refreshCache: true });
              } catch (err) {
                errBox.textContent = err.message || "Gagal memulihkan periode.";
                errBox.classList.remove("hidden");
                btn.disabled = false;
                btn.textContent = "Pulihkan Periode";
              }
            });
          });
        } catch (err) {
          errBox.textContent = err.message || "Gagal memuat daftar periode.";
          errBox.classList.remove("hidden");
          contentEl.innerHTML = "";
        }
      }

      fetchAndRenderPeriods();
    },
  });
}

function openPermanentDeleteModal(tenant) {
  const driveFolderName = `PKKM - ${tenant.name}`;

  openModal({
    title: `Hapus Tenant Permanen — ${tenant.name}`,
    danger: true,
    bodyHtml: `
      <div class="alert alert-error" style="margin-bottom: 14px;">
        <strong>Tindakan ini tidak dapat dibatalkan!</strong>
        <ul>
          <li>Seluruh data basis data aktif PKKM SaaS untuk <strong>${esc(tenant.name)}</strong> (profil, semua periode, akun, skor, catatan, daftar bukti, logo tersimpan, serta token OAuth Google Drive terenkripsi) akan dihapus permanen.</li>
          <li><strong>Berkas di Google Drive pembeli tetap utuh:</strong> Berkas yang sebelumnya diunggah ke Google Drive pembeli <strong>tidak ikut dihapus</strong> dan masih mempertahankan izin berbagi <em>"siapa saja yang memiliki tautan"</em> (<em>"anyone with the link"</em>). Informasikan pembeli untuk mencabut izin berbagi atau menghapus folder <strong>${esc(driveFolderName)}</strong> di Google Drive mereka apabila tautan tersebut tidak lagi ingin dapat diakses.</li>
          <li><strong>Retensi cadangan basis data:</strong> Cadangan otomatis <strong>Cloudflare D1 Time Travel</strong> dapat masih menyimpan salinan catatan basis data yang dihapus hingga <strong>30 hari</strong> sebelum kedaluwarsa secara otomatis.</li>
        </ul>
      </div>
      <div id="delete-tenant-error" class="alert alert-error hidden" role="alert" style="margin-bottom: 12px;"></div>
      <form id="delete-tenant-form" class="form-stack">
        <div class="field">
          <label for="delete-slug-confirm">Ketik ulang slug madrasah persis (<code class="slug-code">${esc(tenant.slug)}</code>) untuk konfirmasi:</label>
          <input
            id="delete-slug-confirm"
            name="confirmSlug"
            type="text"
            class="input"
            autocomplete="off"
            placeholder="${esc(tenant.slug)}"
            required
          >
        </div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
      <button type="submit" form="delete-tenant-form" id="delete-tenant-submit" class="btn btn-danger" disabled>Hapus Tenant Permanen</button>
    `,
    onBind(root) {
      const form = root.querySelector("#delete-tenant-form");
      const input = root.querySelector("#delete-slug-confirm");
      const submitBtn = root.querySelector("#delete-tenant-submit");
      const errBox = root.querySelector("#delete-tenant-error");

      input.addEventListener("input", () => {
        submitBtn.disabled = input.value.trim() !== tenant.slug;
      });

      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        if (input.value.trim() !== tenant.slug) return;
        errBox.classList.add("hidden");
        submitBtn.disabled = true;
        submitBtn.textContent = "Menghapus permanen...";
        try {
          await apiFetch(`/api/super/tenants/${encodeURIComponent(tenant.id)}`, {
            method: "DELETE",
          });
          closeModal();
          showToast(
            `Tenant "${tenant.name}" (${tenant.slug}) berhasil dihapus permanen. Berkas Google Drive pembeli tetap utuh.`,
            "warn"
          );
          if (state.auditTenantId === tenant.id) {
            state.auditTenantId = "";
          }
          await loadTenants({ refreshCache: true });
        } catch (err) {
          errBox.textContent = err.message || "Gagal menghapus tenant secara permanen.";
          errBox.classList.remove("hidden");
          submitBtn.disabled = false;
          submitBtn.textContent = "Hapus Tenant Permanen";
        }
      });
    },
  });
}

async function handleExportTenant(tenant) {
  try {
    const res = await fetch(`/api/super/tenants/${encodeURIComponent(tenant.id)}/export`, {
      method: "GET",
      credentials: "same-origin",
    });
    if (!res.ok) {
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      let message = `Gagal mengekspor data (HTTP ${res.status}).`;
      try {
        const errData = await res.json();
        if (errData?.message) message = errData.message;
      } catch {
        // ignore JSON parse error
      }
      throw new Error(message);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pkkm-export-${tenant.slug}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Ekspor JSON untuk "${tenant.name}" berhasil diunduh.`);
  } catch (err) {
    showToast(err.message || "Gagal mengekspor JSON tenant.", "error");
  }
}

/* ==================== Event Binding & Init ==================== */

function bindEvents() {
  dom.loginForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    dom.loginError.classList.add("hidden");
    const username = dom.usernameInput.value.trim();
    const password = dom.passwordInput.value;
    if (!username || !password) {
      dom.loginError.textContent = "Username dan password wajib diisi.";
      dom.loginError.classList.remove("hidden");
      return;
    }

    dom.loginSubmit.disabled = true;
    dom.loginSubmit.textContent = "Memverifikasi...";
    try {
      const data = await apiFetch("/api/super/login", {
        method: "POST",
        json: { username, password },
        ignoreUnauthorized: true,
      });
      dom.passwordInput.value = "";
      enterConsole(data.superAdmin);
    } catch (err) {
      dom.loginError.textContent = err.message || "Login gagal. Periksa kembali kredensial Anda.";
      dom.loginError.classList.remove("hidden");
    } finally {
      dom.loginSubmit.disabled = false;
      dom.loginSubmit.textContent = "Masuk ke Konsol";
    }
  });

  dom.changePwBtn.addEventListener("click", openChangeSuperPasswordModal);

  dom.logoutBtn.addEventListener("click", async () => {
    try {
      await apiFetch("/api/super/logout", { method: "POST", ignoreUnauthorized: true });
    } catch {
      // ignore network error on logout
    }
    state.superAdmin = null;
    state.tenants = [];
    state.allTenantsCache = [];
    state.auditLogs = [];
    closeModal();
    showScreen("login");
    showToast("Anda telah keluar dari Konsol Super Admin.");
  });

  document.querySelectorAll(".sa-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchView(btn.getAttribute("data-view") || "tenants");
    });
  });

  dom.btnAddTenant.addEventListener("click", openAddTenantModal);
  dom.btnRefreshTenants.addEventListener("click", () => loadTenants({ refreshCache: true }));

  dom.tenantSearchForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    state.tenantQuery = dom.tenantSearchInput.value.trim();
    loadTenants();
  });

  dom.tenantFilterSelect.addEventListener("change", () => {
    state.tenantFilter = dom.tenantFilterSelect.value;
    renderTenantsTable();
  });

  // Delegated actions on tenant table
  dom.tenantsBody.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.getAttribute("data-action");
    const id = btn.getAttribute("data-id");
    const tenant = findTenantById(id);
    if (!tenant) return;

    if (action === "edit") {
      openEditTenantModal(tenant);
    } else if (action === "reset-pw") {
      openResetPasswordModal(tenant);
    } else if (action === "toggle-status") {
      openToggleStatusModal(tenant);
    } else if (action === "restore-periods") {
      openRestorePeriodsModal(tenant);
    } else if (action === "export") {
      handleExportTenant(tenant);
    } else if (action === "audit") {
      state.auditTenantId = tenant.id;
      state.auditOffset = 0;
      switchView("audit");
    } else if (action === "delete") {
      openPermanentDeleteModal(tenant);
    }
  });

  // Audit controls
  dom.btnRefreshAudit.addEventListener("click", () => loadAuditLogs());
  dom.auditFilterForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    state.auditTenantId = dom.auditTenantSelect.value;
    state.auditQuery = dom.auditSearchInput.value.trim();
    state.auditOffset = 0;
    loadAuditLogs();
  });
  dom.auditTenantSelect.addEventListener("change", () => {
    state.auditTenantId = dom.auditTenantSelect.value;
    state.auditOffset = 0;
    loadAuditLogs();
  });
  dom.auditClearBtn.addEventListener("click", () => {
    state.auditTenantId = "";
    state.auditQuery = "";
    state.auditOffset = 0;
    dom.auditTenantSelect.value = "";
    dom.auditSearchInput.value = "";
    loadAuditLogs();
  });
  dom.auditPrev.addEventListener("click", () => {
    state.auditOffset = Math.max(0, state.auditOffset - AUDIT_PAGE_SIZE);
    loadAuditLogs();
  });
  dom.auditNext.addEventListener("click", () => {
    if (!state.auditHasMore) return;
    state.auditOffset += AUDIT_PAGE_SIZE;
    loadAuditLogs();
  });

  // Modal backdrop & Escape close
  dom.modalRoot.addEventListener("click", (ev) => {
    if (ev.target === dom.modalRoot) {
      closeModal();
    }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !dom.modalRoot.classList.contains("hidden")) {
      closeModal();
    }
  });
}

async function enterConsole(superAdmin) {
  state.superAdmin = superAdmin;
  dom.adminName.textContent = superAdmin?.display_name || superAdmin?.username || "Super Admin";
  dom.adminUsername.textContent = superAdmin?.username ? `@${superAdmin.username}` : "";
  showScreen("app");
  switchView("tenants");
  await loadTenants();
}

async function bootstrap() {
  dom.loading = document.getElementById("sa-loading");
  dom.login = document.getElementById("sa-login");
  dom.app = document.getElementById("sa-app");
  dom.loginForm = document.getElementById("sa-login-form");
  dom.loginError = document.getElementById("sa-login-error");
  dom.usernameInput = document.getElementById("sa-username");
  dom.passwordInput = document.getElementById("sa-password");
  dom.loginSubmit = document.getElementById("sa-login-submit");
  dom.adminName = document.getElementById("sa-admin-name");
  dom.adminUsername = document.getElementById("sa-admin-username");
  dom.changePwBtn = document.getElementById("sa-change-pw-btn");
  dom.logoutBtn = document.getElementById("sa-logout-btn");
  dom.kpiGrid = document.getElementById("sa-kpi-grid");
  dom.viewTenants = document.getElementById("sa-view-tenants");
  dom.viewAudit = document.getElementById("sa-view-audit");
  dom.btnAddTenant = document.getElementById("sa-btn-add-tenant");
  dom.btnRefreshTenants = document.getElementById("sa-btn-refresh-tenants");
  dom.tenantSearchForm = document.getElementById("sa-tenant-search-form");
  dom.tenantSearchInput = document.getElementById("sa-tenant-search");
  dom.tenantFilterSelect = document.getElementById("sa-tenant-filter");
  dom.tenantsBody = document.getElementById("sa-tenants-body");
  dom.btnRefreshAudit = document.getElementById("sa-btn-refresh-audit");
  dom.auditFilterForm = document.getElementById("sa-audit-filter-form");
  dom.auditTenantSelect = document.getElementById("sa-audit-tenant-select");
  dom.auditSearchInput = document.getElementById("sa-audit-search");
  dom.auditClearBtn = document.getElementById("sa-audit-clear-btn");
  dom.auditBody = document.getElementById("sa-audit-body");
  dom.auditSummary = document.getElementById("sa-audit-summary");
  dom.auditPrev = document.getElementById("sa-audit-prev");
  dom.auditNext = document.getElementById("sa-audit-next");
  dom.modalRoot = document.getElementById("sa-modal-root");
  dom.toastRoot = document.getElementById("sa-toast-root");

  bindEvents();
  showScreen("loading");

  try {
    const data = await apiFetch("/api/super/me", { ignoreUnauthorized: true });
    if (data?.superAdmin) {
      await enterConsole(data.superAdmin);
      return;
    }
  } catch {
    // not logged in
  }
  showScreen("login");
  dom.usernameInput.focus();
}

document.addEventListener("DOMContentLoaded", bootstrap);
