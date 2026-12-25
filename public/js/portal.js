import { PKKM_TEMPLATE } from "../data/pkkm-template.js";
import { computeSummary } from "./shared/scoring.js";
import { TEMPLATE_VERSION } from "./shared/templateIndex.js";
import { renderAdminSettings } from "./admin-settings.js";

const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function esc(str) {
  if (str === null || str === undefined) return "";
  return String(str).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

function isSafeHttpUrl(raw) {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw.trim());
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.length > 0;
  } catch {
    return false;
  }
}

function formatIndoDecimal(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0,00";
  return num.toFixed(2).replace(".", ",");
}

function extractSlug() {
  const match = window.location.pathname.match(/^\/m\/([^/]+)\/?$/i);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]).toLowerCase();
  } catch {
    return "";
  }
}

function defaultEmblemSvg(kind) {
  if (kind === "pkkm") {
    return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#fffbeb"/>
      <circle cx="32" cy="32" r="22" fill="#f59e0b" fill-opacity="0.18" stroke="#d97706" stroke-width="2.5"/>
      <path d="M22 33.5 29 40.5 43 25.5" stroke="#14532d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect width="64" height="64" rx="14" fill="#ecfdf5"/>
    <path d="M32 12 49 20v12c0 11.4-7.4 18.8-17 22-9.6-3.2-17-10.6-17-22V20l17-8Z" fill="#166534"/>
    <path d="M32 22 40 31h-5v10h-6V31h-5l8-9Z" fill="#fef3c7"/>
  </svg>`;
}

const SLUG = extractSlug();

const state = {
  bootstrapped: false,
  tenant: null,
  authenticated: false,
  user: null,
  requiresLogin: false,
  subscriptionExpired: false,
  periods: [],
  activePeriod: null,
  users: [],
  targetUserId: "",
  assessment: null,
  combined: null,
  view: "part", // "part" | "cetak" | "settings"
  activePartId: "1",
  activeGroup: "all",
  expandedParts: new Set(["1"]),
  settingsTab: "profile",
  searchQuery: "",
  filterUnscored: false,
  expandedAll: true,
  expandedIndicators: new Set(),
  flushingQueue: false,
};

const els = {
  appLoading: document.getElementById("app-loading"),
  appError: document.getElementById("app-error"),
  loginGate: document.getElementById("login-gate"),
  portalShell: document.getElementById("portal-shell"),
  sidebarToggle: document.getElementById("sidebar-toggle"),
  sidebarBackdrop: document.getElementById("sidebar-backdrop"),
  sidebar: document.getElementById("sidebar"),
  workspaceGrid: document.querySelector(".workspace-grid"),
  topbarSchoolLogo: document.getElementById("topbar-school-logo"),
  topbarPkkmLogo: document.getElementById("topbar-pkkm-logo"),
  brandName: document.getElementById("brand-madrasah-name"),
  brandLevel: document.getElementById("brand-badge-level"),
  periodSwitcher: document.getElementById("period-switcher"),
  periodLabelStatic: document.getElementById("period-label-static"),
  periodModeBadge: document.getElementById("period-mode-badge"),
  periodLockBadge: document.getElementById("period-lock-badge"),
  globalSearch: document.getElementById("global-search"),
  searchClear: document.getElementById("search-clear"),
  accountControls: document.getElementById("account-controls"),
  partsNav: document.getElementById("parts-nav"),
  scoreCard: document.getElementById("score-card"),
  monitorPanel: document.getElementById("monitor-panel"),
  navCetak: document.getElementById("nav-cetak"),
  navSettings: document.getElementById("nav-settings"),
  refLinksBox: document.getElementById("reference-links-box"),
  statusBanners: document.getElementById("status-banners"),
  viewRoot: document.getElementById("view-root"),
  portalFooter: document.getElementById("portal-footer"),
  modalRoot: document.getElementById("modal-root"),
  scorePopover: document.getElementById("score-popover"),
  notePopover: document.getElementById("note-popover"),
  toastRoot: document.getElementById("toast-root"),
};

let activeScoreCode = null;
let activeNoteCode = null;

// ---------------- API & Errors ----------------
class ApiError extends Error {
  constructor(status, code, message, data = null) {
    super(message || `Request gagal (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = code || "ERROR";
    this.data = data;
  }
}

async function apiFetch(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (!headers.has("X-Requested-With")) {
    headers.set("X-Requested-With", "PKKM");
  }
  let body = opts.body;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers,
    body,
    credentials: "same-origin",
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error || "HTTP_ERROR",
      data?.message || `Permintaan gagal (${res.status})`,
      data
    );
  }
  return data ?? {};
}

// ---------------- Logo Helpers ----------------
function resolveLogoUrl(kind, assetId) {
  if (!SLUG) return null;
  if (assetId) {
    return `/api/m/${encodeURIComponent(SLUG)}/assets/${encodeURIComponent(assetId)}`;
  }
  if (kind === "school" && state.tenant?.current_school_logo_asset_id) {
    return `/api/m/${encodeURIComponent(SLUG)}/assets/school-logo`;
  }
  if (kind === "pkkm" && state.tenant?.current_pkkm_logo_asset_id) {
    return `/api/m/${encodeURIComponent(SLUG)}/assets/pkkm-logo`;
  }
  return null;
}

function logoMarkup(kind, assetId, alt) {
  const url = resolveLogoUrl(kind, assetId);
  if (!url) return defaultEmblemSvg(kind);
  return `<img src="${esc(url)}" alt="${esc(alt)}" data-fallback-kind="${esc(kind)}">`;
}

function bindLogoFallbacks(root) {
  if (!root) return;
  root.querySelectorAll("img[data-fallback-kind]").forEach((img) => {
    img.addEventListener(
      "error",
      () => {
        const kind = img.getAttribute("data-fallback-kind") || "school";
        const parent = img.parentElement;
        if (parent) {
          parent.innerHTML = defaultEmblemSvg(kind);
        }
      },
      { once: true }
    );
  });
}

// ---------------- Toast & Modal ----------------
let activeModalConfirm = null;

function showToast({ message, tone = "success", actionLabel = "", onAction = null, durationMs = 5500 }) {
  if (!els.toastRoot) return;
  const toast = document.createElement("div");
  toast.className = `toast ${tone === "warning" ? "toast-warning" : tone === "error" ? "toast-error" : ""}`;
  toast.setAttribute("role", tone === "error" ? "alert" : "status");
  toast.innerHTML = `
    <div class="toast-top">
      <div>${esc(message)}</div>
      <button type="button" class="toast-close" aria-label="Tutup">&times;</button>
    </div>
    ${
      actionLabel && typeof onAction === "function"
        ? `<div class="toast-actions"><button type="button" class="btn btn-amber btn-sm" data-toast-action>${esc(actionLabel)}</button></div>`
        : ""
    }
  `;

  const remove = () => {
    if (toast.parentElement) toast.remove();
  };
  toast.querySelector(".toast-close")?.addEventListener("click", remove);
  toast.querySelector("[data-toast-action]")?.addEventListener("click", () => {
    onAction();
    remove();
  });
  els.toastRoot.appendChild(toast);
  if (durationMs > 0) {
    setTimeout(remove, durationMs);
  }
}

function closeModal() {
  activeModalConfirm = null;
  if (els.modalRoot) {
    els.modalRoot.innerHTML = "";
    els.modalRoot.classList.add("hidden");
  }
}

function openModal({
  title,
  bodyHtml,
  confirmLabel = "Simpan",
  confirmClass = "btn-primary",
  hideFooter = false,
  onConfirm = null,
}) {
  if (!els.modalRoot) return;
  activeModalConfirm = typeof onConfirm === "function" ? onConfirm : null;
  els.modalRoot.innerHTML = `
    <div class="modal-card">
      <div class="modal-header">
        <h2 class="modal-title">${esc(title)}</h2>
        <button type="button" class="toast-close" style="color:var(--slate-500)" data-modal-close aria-label="Tutup">&times;</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${
        hideFooter
          ? ""
          : `<div class="modal-footer">
               <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
               <button type="button" class="btn ${esc(confirmClass)}" id="modal-confirm-btn">${esc(confirmLabel)}</button>
             </div>`
      }
    </div>
  `;
  els.modalRoot.classList.remove("hidden");

  els.modalRoot.querySelectorAll("[data-modal-close]").forEach((btn) => {
    btn.addEventListener("click", closeModal);
  });
  els.modalRoot.querySelector("#modal-confirm-btn")?.addEventListener("click", async () => {
    if (!activeModalConfirm) {
      closeModal();
      return;
    }
    try {
      await activeModalConfirm();
    } catch (err) {
      showToast({ message: err.message || "Operasi gagal.", tone: "error" });
    }
  });
}

// ---------------- Scoped Offline Pending Queue ----------------
function currentQueueKey() {
  const tenantId = state.tenant?.id;
  const periodId = state.activePeriod?.id;
  const userId = state.user?.id;
  if (!tenantId || !periodId || !userId) return null;
  // Never queue while viewing another user in Mode Pantau
  if (state.targetUserId && state.targetUserId !== userId) return null;
  return `pkkm_pending:${tenantId}:${periodId}:${userId}`;
}

function emptyQueue() {
  return { meta: null, scores: {}, notes: {}, paused: false, lastError: null };
}

function readQueue(key = currentQueueKey()) {
  if (!key) return emptyQueue();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return emptyQueue();
    const parsed = JSON.parse(raw);
    return {
      meta: parsed?.meta && typeof parsed.meta === "object" ? parsed.meta : null,
      scores: parsed?.scores && typeof parsed.scores === "object" ? parsed.scores : {},
      notes: parsed?.notes && typeof parsed.notes === "object" ? parsed.notes : {},
      paused: Boolean(parsed?.paused),
      lastError: parsed?.lastError || null,
    };
  } catch {
    return emptyQueue();
  }
}

function writeQueue(queue, key = currentQueueKey()) {
  if (!key) return;
  const hasItems =
    Boolean(queue.meta) ||
    Object.keys(queue.scores).length > 0 ||
    Object.keys(queue.notes).length > 0;
  try {
    if (!hasItems) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(queue));
    }
  } catch {
    showToast({
      message: "Penyimpanan lokal browser penuh — segera unduh backup JSON.",
      tone: "error",
    });
  }
}

function clearPendingQueue(key = currentQueueKey()) {
  writeQueue(emptyQueue(), key);
}

function collectUserPendingQueues(tenantId, userId) {
  if (!tenantId || !userId) return { keys: [], totalItems: 0 };
  const prefix = `pkkm_pending:${tenantId}:`;
  const suffix = `:${userId}`;
  const keys = [];
  let totalItems = 0;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix) && k.endsWith(suffix)) {
        keys.push(k);
        totalItems += countQueueItems(readQueue(k));
      }
    }
  } catch {}
  return { keys, totalItems };
}

function purgeUserPendingQueues(tenantId, userId) {
  const { keys } = collectUserPendingQueues(tenantId, userId);
  for (const k of keys) {
    try {
      window.localStorage.removeItem(k);
    } catch {}
  }
}

function countQueueItems(queue = readQueue()) {
  return (
    (queue.meta ? 1 : 0) +
    Object.keys(queue.scores || {}).length +
    Object.keys(queue.notes || {}).length
  );
}

function applyQueueOverlay(assessment) {
  if (!assessment) return assessment;
  const q = readQueue();
  if (countQueueItems(q) === 0) return assessment;
  const mergedScores = { ...assessment.scores };
  for (const [code, val] of Object.entries(q.scores)) {
    if (val === null) {
      delete mergedScores[code];
    } else {
      mergedScores[code] = val;
    }
  }
  const mergedNotes = { ...assessment.notes };
  for (const [code, val] of Object.entries(q.notes)) {
    if (!val || !String(val).trim()) {
      delete mergedNotes[code];
    } else {
      mergedNotes[code] = val;
    }
  }
  const mergedMeta = q.meta
    ? {
        ...assessment.assessorMeta,
        nama_penilai: q.meta.namaPenilai ?? assessment.assessorMeta?.nama_penilai ?? "",
        nip: q.meta.nip ?? assessment.assessorMeta?.nip ?? "",
        tempat_tanggal: q.meta.tempatTanggal ?? assessment.assessorMeta?.tempat_tanggal ?? "",
      }
    : assessment.assessorMeta;
  return {
    ...assessment,
    scores: mergedScores,
    notes: mergedNotes,
    assessorMeta: mergedMeta,
    summary: computeSummary(mergedScores, assessment.period.pkkm_mode),
  };
}

function downloadJsonFile(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildVersionedExport(includePending = false) {
  const a = state.assessment;
  const period = state.activePeriod;
  const scores = { ...(a?.scores || {}) };
  const notes = { ...(a?.notes || {}) };
  const payload = {
    version: 3,
    templateVersion: TEMPLATE_VERSION,
    pkkmMode: period?.pkkm_mode || "tahunan",
    periodLabel: period?.label || "",
    exportedAt: new Date().toISOString(),
    assessor: {
      namaPenilai: a?.assessorMeta?.nama_penilai || "",
      nipPenilai: a?.assessorMeta?.nip || "",
      tempatTanggal: a?.assessorMeta?.tempat_tanggal || "",
    },
    scores,
    notes,
  };
  if (includePending) {
    payload.pendingQueue = readQueue();
  }
  return payload;
}

function handleWriteError(opKind, opPayload, err) {
  const q = readQueue();
  if (opKind === "score") {
    q.scores[opPayload.code] = opPayload.score;
  } else if (opKind === "note") {
    q.notes[opPayload.code] = opPayload.note;
  } else if (opKind === "meta") {
    q.meta = {
      namaPenilai: opPayload.namaPenilai,
      nip: opPayload.nip,
      tempatTanggal: opPayload.tempatTanggal,
    };
  }

  const isNetworkErr = !(err instanceof ApiError);
  if (isNetworkErr || err.status >= 500) {
    q.paused = false;
    q.lastError = {
      status: isNetworkErr ? 0 : err.status,
      code: isNetworkErr ? "OFFLINE" : err.code,
      message: isNetworkErr
        ? "Koneksi terputus. Perubahan disimpan di antrean lokal dan akan disinkronkan saat online."
        : err.message,
      at: new Date().toISOString(),
    };
    writeQueue(q);
    renderBanners();
    showToast({
      message: "Disimpan sementara di antrean offline lokal.",
      tone: "warning",
    });
    return;
  }

  // Server explicitly rejected: NEVER silently drop queued edits
  q.paused = true;
  q.lastError = {
    status: err.status,
    code: err.code,
    message: err.message,
    at: new Date().toISOString(),
  };
  writeQueue(q);
  renderBanners();

  if (err.status === 401) {
    openReloginModal();
  } else {
    showToast({ message: err.message || "Sinkronisasi ditolak server.", tone: "error" });
  }
}

async function flushPendingQueue({ forceResume = false } = {}) {
  const key = currentQueueKey();
  if (!key || state.flushingQueue) return;
  const q = readQueue(key);
  if (countQueueItems(q) === 0) return;
  if (q.paused && !forceResume) {
    renderBanners();
    return;
  }

  state.flushingQueue = true;
  const periodId = state.activePeriod.id;
  try {
    if (q.meta) {
      await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/meta`, {
        method: "PUT",
        json: { periodId, ...q.meta },
      });
      q.meta = null;
      writeQueue(q, key);
    }

    for (const [code, score] of Object.entries({ ...q.scores })) {
      await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/score`, {
        method: "PUT",
        json: { periodId, code, score },
      });
      delete q.scores[code];
      writeQueue(q, key);
    }

    for (const [code, note] of Object.entries({ ...q.notes })) {
      await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/note`, {
        method: "PUT",
        json: { periodId, code, note },
      });
      delete q.notes[code];
      writeQueue(q, key);
    }

    q.paused = false;
    q.lastError = null;
    writeQueue(q, key);
    showToast({ message: "Antrean perubahan lokal berhasil disinkronkan.", tone: "success" });
    if (state.activePeriod?.id === periodId) {
      await loadAssessment();
      if (state.user?.role === "admin") {
        await loadCombinedAssessment();
      }
      renderAll();
    }
  } catch (err) {
    const isNetworkErr = !(err instanceof ApiError);
    q.paused = !isNetworkErr && err.status < 500;
    q.lastError = {
      status: isNetworkErr ? 0 : err.status,
      code: isNetworkErr ? "OFFLINE" : err.code,
      message: isNetworkErr
        ? "Koneksi masih terputus. Antrean lokal tetap disimpan."
        : err.message,
      at: new Date().toISOString(),
    };
    writeQueue(q, key);
    renderBanners();
    if (!isNetworkErr && err.status === 401) {
      openReloginModal();
    } else if (!isNetworkErr) {
      showToast({ message: err.message || "Sinkronisasi gagal.", tone: "error" });
    }
  } finally {
    state.flushingQueue = false;
  }
}

// ---------------- Template Helpers ----------------
function visibleParts() {
  const mode = state.activePeriod?.pkkm_mode || "tahunan";
  return PKKM_TEMPLATE.parts.filter((part) => mode === "4_tahunan" || part.id !== "5");
}

function getPartStats(partId) {
  const part = PKKM_TEMPLATE.parts.find((p) => p.id === partId);
  if (!part) return { total: 0, scored: 0, unscoredCodes: [] };
  const scores = state.assessment?.scores || {};
  let total = 0;
  let scored = 0;
  const unscoredCodes = [];
  for (const grp of part.groups) {
    for (const ind of grp.indicators) {
      total += 1;
      const val = scores[ind.code];
      if (Number.isInteger(val) && val >= 1 && val <= 4) {
        scored += 1;
      } else {
        unscoredCodes.push(ind.code);
      }
    }
  }
  return { total, scored, unscoredCodes };
}

function maybeNotifyLeavingPart(prevPartId) {
  if (!prevPartId || !state.authenticated || !state.assessment || state.assessment.readOnly) {
    return;
  }
  const { total, scored, unscoredCodes } = getPartStats(prevPartId);
  if (scored > 0 && scored < total) {
    const preview = unscoredCodes.slice(0, 5).join(", ");
    const extra = unscoredCodes.length > 5 ? ` (+${unscoredCodes.length - 5} lainnya)` : "";
    showToast({
      message: `Bagian ${prevPartId} masih menyisakan ${unscoredCodes.length} indikator belum dinilai (${preview}${extra})`,
      tone: "warning",
      durationMs: 9000,
      actionLabel: "Kembali & Filter",
      onAction: () => {
        state.view = "part";
        state.activePartId = prevPartId;
        state.filterUnscored = true;
        window.location.hash = `#bagian-${prevPartId}`;
        renderAll();
        window.scrollTo({ top: 0, behavior: "smooth" });
      },
    });
  }
}

function navigateTo(nextView, nextPartId = null, options = {}) {
  const leavingPart =
    state.view === "part" &&
    (nextView !== "part" || (nextPartId && nextPartId !== state.activePartId));
  const prevPartId = state.activePartId;

  if (nextView === "settings" && state.user?.role !== "admin") {
    return;
  }

  const switchingPart = nextView === "part" && nextPartId && nextPartId !== state.activePartId;
  state.view = nextView;
  if (nextView === "part" && nextPartId) {
    state.activePartId = nextPartId;
    state.expandedParts.add(nextPartId);
    if (options.activeGroup !== undefined) {
      state.activeGroup = options.activeGroup;
    } else if (switchingPart) {
      state.activeGroup = "all";
    }
    window.location.hash = `#bagian-${nextPartId}`;
  } else if (nextView === "cetak") {
    window.location.hash = "#cetak";
  } else if (nextView === "settings") {
    window.location.hash = "#settings";
  }

  closeAllPopovers();
  closeMobileSidebar();
  if (leavingPart) {
    maybeNotifyLeavingPart(prevPartId);
  }
  renderAll();
  if (nextView === "cetak" && state.user?.role === "admin") {
    loadCombinedAssessment().then(() => {
      if (state.view === "cetak") renderCetakView();
    });
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function applyHashRoute() {
  const rawHash = window.location.hash || "";
  const [hashPathRaw, hashQuery = ""] = rawHash.split("?");
  const hashPath = hashPathRaw.toLowerCase();
  const params = new URLSearchParams(hashQuery);
  const gdriveResult = params.get("gdrive");

  if (hashPath === "#settings" && state.user?.role === "admin") {
    state.view = "settings";
    if (gdriveResult === "connected" || gdriveResult === "denied") {
      state.settingsTab = "drive";
      if (gdriveResult === "connected") {
        showToast({ message: "Google Drive berhasil terhubung.", tone: "success" });
      } else {
        showToast({ message: "Otorisasi Google Drive dibatalkan.", tone: "warning" });
      }
      if (window.history && typeof window.history.replaceState === "function") {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}#settings`
        );
      }
    }
  } else if (hashPath === "#cetak") {
    state.view = "cetak";
  } else if (hashPath.startsWith("#bagian-")) {
    const id = hashPath.replace("#bagian-", "").trim();
    if (visibleParts().some((p) => p.id === id)) {
      state.view = "part";
      state.activePartId = id;
      state.activeGroup = "all";
      state.expandedParts.add(id);
    }
  }
}

const MOBILE_SIDEBAR_MQ =
  typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 960px)") : null;
const SIDEBAR_COLLAPSE_KEY = "pkkm_sidebar_collapsed";
let desktopSidebarCollapsed = false;
try {
  desktopSidebarCollapsed = window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
} catch {}

function isMobileSidebarMode() {
  return MOBILE_SIDEBAR_MQ ? MOBILE_SIDEBAR_MQ.matches : window.innerWidth <= 960;
}

function syncSidebarUi() {
  if (isMobileSidebarMode()) {
    els.workspaceGrid?.classList.remove("sidebar-collapsed");
    const isOpen = Boolean(els.sidebar?.classList.contains("open"));
    els.sidebarBackdrop?.classList.toggle("hidden", !isOpen);
    els.sidebarToggle?.setAttribute("aria-expanded", isOpen ? "true" : "false");
    els.sidebarToggle?.setAttribute("title", isOpen ? "Tutup navigasi" : "Buka navigasi");
  } else {
    els.sidebar?.classList.remove("open");
    els.sidebarBackdrop?.classList.add("hidden");
    els.workspaceGrid?.classList.toggle("sidebar-collapsed", desktopSidebarCollapsed);
    const isVisible = !desktopSidebarCollapsed;
    els.sidebarToggle?.setAttribute("aria-expanded", isVisible ? "true" : "false");
    els.sidebarToggle?.setAttribute(
      "title",
      isVisible ? "Sembunyikan sidebar" : "Tampilkan sidebar"
    );
  }
}

function closeMobileSidebar() {
  els.sidebar?.classList.remove("open");
  els.sidebarBackdrop?.classList.add("hidden");
  syncSidebarUi();
}

// ---------------- Data Loading ----------------
async function loadAssessment() {
  if (!state.authenticated || !state.activePeriod) {
    state.assessment = null;
    return;
  }
  const requestedPeriodId = state.activePeriod.id;
  const requestedTargetId = state.targetUserId;
  const params = new URLSearchParams({ periodId: requestedPeriodId });
  if (state.user?.role === "admin" && requestedTargetId && requestedTargetId !== state.user.id) {
    params.set("target", requestedTargetId);
  }
  const data = await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment?${params.toString()}`);
  if (state.activePeriod?.id !== requestedPeriodId || state.targetUserId !== requestedTargetId) {
    return;
  }
  state.subscriptionExpired = Boolean(data.subscriptionExpired);
  if (data.period && data.period.id === state.activePeriod.id) {
    state.activePeriod = data.period;
    const idx = state.periods.findIndex((p) => p.id === data.period.id);
    if (idx !== -1) {
      state.periods[idx] = data.period;
    }
  }
  state.assessment =
    !requestedTargetId || requestedTargetId === state.user.id
      ? applyQueueOverlay(data)
      : data;
}

async function loadCombinedAssessment() {
  if (!state.authenticated || state.user?.role !== "admin" || !state.activePeriod) {
    state.combined = null;
    return;
  }
  const requestedPeriodId = state.activePeriod.id;
  try {
    const data = await apiFetch(
      `/api/m/${encodeURIComponent(SLUG)}/assessment/combined?periodId=${encodeURIComponent(requestedPeriodId)}`
    );
    if (state.activePeriod?.id !== requestedPeriodId) return;
    state.combined = data;
  } catch {
    if (state.activePeriod?.id !== requestedPeriodId) return;
    state.combined = null;
  }
}

async function refreshData({ preserveView = false, selectPeriodId = null } = {}) {
  const prevPeriodId = selectPeriodId || state.activePeriod?.id || null;
  const boot = await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/bootstrap`);
  state.tenant = boot.tenant;
  state.authenticated = Boolean(boot.authenticated);
  state.user = boot.user || null;
  state.requiresLogin = Boolean(boot.requiresLogin);
  state.subscriptionExpired = Boolean(boot.subscriptionExpired || boot.tenant?.subscriptionExpired);
  state.bootstrapped = true;

  if (state.tenant?.name) {
    document.title = `PKKM — ${state.tenant.name}`;
  }

  if (state.requiresLogin) {
    state.periods = [];
    state.activePeriod = null;
    state.assessment = null;
    showLoginGate();
    return;
  }

  if (state.authenticated) {
    const [periodsRes, usersRes] = await Promise.all([
      apiFetch(`/api/m/${encodeURIComponent(SLUG)}/periods`),
      state.user?.role === "admin"
        ? apiFetch(`/api/m/${encodeURIComponent(SLUG)}/users`)
        : Promise.resolve({ users: [] }),
    ]);
    state.periods = Array.isArray(periodsRes.periods) ? periodsRes.periods : [];
    state.users = Array.isArray(usersRes.users) ? usersRes.users : [];
    const chosen =
      (prevPeriodId && state.periods.find((p) => p.id === prevPeriodId)) ||
      state.periods.find((p) => p.is_active === 1) ||
      state.periods[0] ||
      boot.activePeriod ||
      null;
    state.activePeriod = chosen;
    await loadAssessment();
    if (state.user?.role === "admin") {
      await loadCombinedAssessment();
    }
  } else {
    state.periods = boot.activePeriod ? [boot.activePeriod] : [];
    state.activePeriod = boot.activePeriod || null;
    state.users = [];
    state.assessment = null;
    state.combined = null;
  }

  // Ensure activePartId exists in current mode
  const parts = visibleParts();
  if (!parts.some((p) => p.id === state.activePartId)) {
    state.activePartId = parts[0]?.id || "1";
    state.activeGroup = "all";
    state.expandedParts.add(state.activePartId);
  }
  if (!preserveView) {
    applyHashRoute();
  }

  if (typeof hooks.clearEvidenceCache === "function") {
    hooks.clearEvidenceCache(SLUG);
  }

  showPortalShell();
  renderAll();
  if (state.authenticated) {
    flushPendingQueue({ forceResume: false });
  }
}

// ---------------- Auth UI ----------------
function showErrorScreen(title, message) {
  els.appLoading?.classList.add("hidden");
  els.loginGate?.classList.add("hidden");
  els.portalShell?.classList.add("hidden");
  if (!els.appError) return;
  els.appError.innerHTML = `
    <div class="state-card">
      <h1 class="login-title">${esc(title)}</h1>
      <p class="login-subtitle">${esc(message)}</p>
      <a href="/" class="btn btn-primary">Kembali ke Beranda</a>
    </div>
  `;
  els.appError.classList.remove("hidden");
}

function showLoginGate() {
  els.appLoading?.classList.add("hidden");
  els.appError?.classList.add("hidden");
  els.portalShell?.classList.add("hidden");
  if (!els.loginGate) return;

  const tenant = state.tenant || {};
  els.loginGate.innerHTML = `
    <div class="login-card">
      <div class="login-logos">
        <div class="login-logo-box">${logoMarkup("school", tenant.current_school_logo_asset_id, "Logo Madrasah")}</div>
        <div class="login-logo-box">${logoMarkup("pkkm", tenant.current_pkkm_logo_asset_id, "Logo PKKM")}</div>
      </div>
      <h1 class="login-title">${esc(tenant.name || "Portal PKKM")}</h1>
      <p class="login-subtitle">Silakan masuk menggunakan akun Admin atau Asesor yang terdaftar.</p>
      <form id="login-gate-form">
        <div id="login-gate-err" class="form-error hidden"></div>
        <div class="field">
          <label for="gate-username">Username</label>
          <input id="gate-username" class="input" required autocomplete="username" autofocus>
        </div>
        <div class="field">
          <label for="gate-password">Password</label>
          <input id="gate-password" type="password" class="input" required autocomplete="current-password">
        </div>
        <button type="submit" class="btn btn-primary btn-block">Masuk ke Portal</button>
      </form>
    </div>
  `;
  els.loginGate.classList.remove("hidden");
  bindLogoFallbacks(els.loginGate);

  els.loginGate.querySelector("#login-gate-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = els.loginGate.querySelector("#login-gate-err");
    errBox?.classList.add("hidden");
    const username = els.loginGate.querySelector("#gate-username")?.value.trim() || "";
    const password = els.loginGate.querySelector("#gate-password")?.value || "";
    try {
      await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/login`, {
        method: "POST",
        json: { username, password },
      });
      await refreshData();
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || "Username atau password salah.";
        errBox.classList.remove("hidden");
      }
    }
  });
}

function openReloginModal({ sessionExpired = true } = {}) {
  const title = sessionExpired
    ? "Sesi Login Berakhir — Masuk Kembali"
    : "Masuk ke Portal";
  const subtitle = sessionExpired
    ? "Perubahan Anda tetap tersimpan di antrean lokal browser. Masuk kembali untuk melanjutkan sinkronisasi otomatis."
    : "Masukkan username dan password akun Admin atau Asesor yang terdaftar.";
  const submitLabel = sessionExpired ? "Masuk & Sinkronkan" : "Masuk";
  openModal({
    title,
    bodyHtml: `
      <p style="margin:0 0 12px;font-size:13px;color:var(--text-muted)">
        ${esc(subtitle)}
      </p>
      <form id="relogin-form">
        <div id="relogin-err" class="form-error hidden"></div>
        <div class="field">
          <label for="relogin-username">Username</label>
          <input id="relogin-username" class="input" required autocomplete="username" value="${esc(state.user?.username || "")}">
        </div>
        <div class="field">
          <label for="relogin-password">Password</label>
          <input id="relogin-password" type="password" class="input" required autocomplete="current-password">
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
          <button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>
        </div>
      </form>
    `,
    hideFooter: true,
  });

  const form = document.querySelector("#relogin-form");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = form.querySelector("#relogin-err");
    errBox?.classList.add("hidden");
    try {
      await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/login`, {
        method: "POST",
        json: {
          username: form.querySelector("#relogin-username")?.value.trim() || "",
          password: form.querySelector("#relogin-password")?.value || "",
        },
      });
      closeModal();
      await refreshData({ preserveView: true });
      if (sessionExpired) {
        await flushPendingQueue({ forceResume: true });
      }
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || "Gagal login kembali.";
        errBox.classList.remove("hidden");
      }
    }
  });
}

function showPortalShell() {
  els.appLoading?.classList.add("hidden");
  els.appError?.classList.add("hidden");
  els.loginGate?.classList.add("hidden");
  els.portalShell?.classList.remove("hidden");
}

// ---------------- Rendering ----------------
function renderAll() {
  renderTopbar();
  renderSidebar();
  renderBanners();
  renderMain();
  renderFooter();
}

function renderTopbar() {
  const tenant = state.tenant || {};
  const period = state.activePeriod;
  const schoolAsset = period?.school_logo_asset_id || tenant.current_school_logo_asset_id || null;
  const pkkmAsset = period?.pkkm_logo_asset_id || tenant.current_pkkm_logo_asset_id || null;

  if (els.topbarSchoolLogo) {
    els.topbarSchoolLogo.innerHTML = logoMarkup("school", schoolAsset, "Logo Madrasah");
    bindLogoFallbacks(els.topbarSchoolLogo);
  }
  if (els.topbarPkkmLogo) {
    els.topbarPkkmLogo.innerHTML = logoMarkup("pkkm", pkkmAsset, "Logo PKKM");
    bindLogoFallbacks(els.topbarPkkmLogo);
  }
  if (els.brandName) {
    els.brandName.textContent = period?.madrasah_name_snapshot || tenant.name || "Portal PKKM";
  }
  if (els.brandLevel) {
    const lvl = period?.level_snapshot || tenant.level || "";
    if (lvl) {
      els.brandLevel.textContent = lvl;
      els.brandLevel.classList.remove("hidden");
    } else {
      els.brandLevel.classList.add("hidden");
    }
  }

  if (state.authenticated && state.periods.length > 1) {
    els.periodSwitcher.innerHTML = state.periods
      .map(
        (p) =>
          `<option value="${esc(p.id)}" ${p.id === period?.id ? "selected" : ""}>${esc(p.label)}${
            p.is_locked === 1 ? " (Terkunci)" : ""
          }</option>`
      )
      .join("");
    els.periodSwitcher.classList.remove("hidden");
    els.periodLabelStatic.classList.add("hidden");
  } else if (period) {
    els.periodSwitcher.classList.add("hidden");
    els.periodLabelStatic.textContent = period.label;
    els.periodLabelStatic.classList.remove("hidden");
  } else {
    els.periodSwitcher.classList.add("hidden");
    els.periodLabelStatic.classList.add("hidden");
  }

  if (period) {
    els.periodModeBadge.textContent =
      period.pkkm_mode === "4_tahunan" ? "4 Tahunan" : "Tahunan";
    els.periodModeBadge.classList.remove("hidden");
    els.periodLockBadge.classList.toggle("hidden", period.is_locked !== 1);
  } else {
    els.periodModeBadge.classList.add("hidden");
    els.periodLockBadge.classList.add("hidden");
  }

  if (els.accountControls) {
    if (state.authenticated && state.user) {
      els.accountControls.innerHTML = `
        <div class="account-pill">
          <span class="account-name">${esc(state.user.display_name || state.user.username)}</span>
          <span class="account-role">${state.user.role === "admin" ? "Admin Madrasah" : "Asesor / Penilai"}</span>
        </div>
        <button type="button" id="btn-logout" class="btn btn-secondary btn-sm">Keluar</button>
      `;
      els.accountControls.querySelector("#btn-logout")?.addEventListener("click", async () => {
        const performLogout = async () => {
          purgeUserPendingQueues(state.tenant?.id, state.user?.id);
          try {
            await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/logout`, { method: "POST" });
          } catch {
            // Proceed to refresh state even on logout error
          }
          state.targetUserId = "";
          state.view = "part";
          await refreshData();
        };

        const { totalItems } = collectUserPendingQueues(state.tenant?.id, state.user?.id);
        if (totalItems > 0) {
          openModal({
            title: "Keluar dengan Perubahan Belum Tersinkron?",
            bodyHtml: `<p style="margin:0;font-size:14px;line-height:1.5">Terdapat <strong>${totalItems} perubahan skor atau catatan offline</strong> yang belum tersinkron ke server. Jika Anda keluar sekarang, antrean lokal pada perangkat ini akan dihapus. Pilih <strong>Batal</strong> lalu <strong>Ekspor JSON</strong> terlebih dahulu bila sedang offline.</p>`,
            confirmLabel: "Tetap Keluar & Bersihkan",
            confirmClass: "btn-danger",
            onConfirm: async () => {
              closeModal();
              await performLogout();
            },
          });
          return;
        }

        await performLogout();
      });
    } else {
      els.accountControls.innerHTML = `<button type="button" id="btn-open-login" class="btn btn-primary btn-sm">Masuk</button>`;
      els.accountControls.querySelector("#btn-open-login")?.addEventListener("click", () => openReloginModal({ sessionExpired: false }));
    }
  }
}

function indicatorMatchesQuery(ind, q) {
  if (!q) return true;
  const hay = [
    ind.code,
    ind.tag,
    ind.text,
    ind.expected,
    ...(ind.evidences || []).map((ev) => ev.label),
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function countGroupStats(grp, scores, q) {
  let total = 0;
  let scored = 0;
  let matched = 0;
  for (const ind of grp.indicators || []) {
    total += 1;
    const s = scores[ind.code];
    if (Number.isInteger(s) && s >= 1 && s <= 4) {
      scored += 1;
    }
    if (q && indicatorMatchesQuery(ind, q)) {
      matched += 1;
    }
  }
  return { total, scored, matched };
}

function renderSidebar() {
  const parts = visibleParts();
  const isAuth = state.authenticated;
  const scores = state.assessment?.scores || {};
  const byPart = state.assessment?.summary?.byPart || {};
  const q = state.searchQuery.trim().toLowerCase();

  if (els.partsNav) {
    els.partsNav.innerHTML = parts
      .map((part) => {
        const isPartActive = state.view === "part" && state.activePartId === part.id;
        const isExpanded = state.expandedParts.has(part.id);
        const stats = byPart[part.id];
        let partIndTotal = 0;
        let partMatched = 0;
        const groupStatsList = (part.groups || []).map((grp) => {
          const gs = countGroupStats(grp, scores, q);
          partIndTotal += gs.total;
          partMatched += gs.matched;
          return { grp, gs };
        });

        const scoreLabel = stats
          ? `${stats.scored}/${stats.total}`
          : `${partIndTotal} ind.`;
        const scoreCls =
          stats && stats.scored === stats.total && stats.total > 0 ? "done" : "";
        const metaText = isAuth && stats
          ? `${stats.scored}/${stats.total} dinilai`
          : `${partIndTotal} indikator`;
        const matchBadge =
          q && partMatched > 0
            ? `<span class="pt-match">${partMatched} cocok</span>`
            : "";

        let unsurHtml = "";
        if (isExpanded) {
          const allActive = isPartActive && state.activeGroup === "all";
          const allDim = Boolean(q && partMatched === 0);
          const allCntText = q
            ? `${partMatched}`
            : isAuth && stats
              ? `${stats.scored}/${stats.total}`
              : `${partIndTotal}`;
          const unsurItems = [
            `<button type="button" class="sb-unsur-btn${allActive ? " active" : ""}${allDim ? " is-dim" : ""}" data-part-id="${esc(part.id)}" data-nav-unsur="all">
               <span class="sb-unsur-label">Semua Unsur</span>
               <span class="sb-unsur-cnt${q && partMatched > 0 ? " has-match" : ""}">${esc(allCntText)}</span>
             </button>`,
          ];
          for (const { grp, gs } of groupStatsList) {
            const isUnsurActive = isPartActive && state.activeGroup === grp.code;
            const isDim = Boolean(q && gs.matched === 0);
            const cntText = q
              ? `${gs.matched}`
              : isAuth
                ? `${gs.scored}/${gs.total}`
                : `${gs.total}`;
            const cntDone = !q && isAuth && gs.total > 0 && gs.scored === gs.total;
            const label = grp.shortTitle || `${grp.code} ${grp.title}`;
            unsurItems.push(
              `<button type="button" class="sb-unsur-btn${isUnsurActive ? " active" : ""}${isDim ? " is-dim" : ""}" data-part-id="${esc(part.id)}" data-nav-unsur="${esc(grp.code)}" title="${esc(grp.title)}">
                 <span class="sb-unsur-label">${esc(label)}</span>
                 <span class="sb-unsur-cnt${q && gs.matched > 0 ? " has-match" : cntDone ? " done" : ""}">${esc(cntText)}</span>
               </button>`
            );
          }
          unsurHtml = `<div class="sb-unsur-list">${unsurItems.join("")}</div>`;
        }

        return `
          <div class="sb-part-group" data-part="${esc(part.id)}">
            <button
              type="button"
              class="part-tab${isPartActive ? " active" : ""}"
              data-nav-part="${esc(part.id)}"
              aria-expanded="${isExpanded ? "true" : "false"}"
              title="${esc(part.title)}"
            >
              <div class="pt-top">
                <span class="pt-code">${esc(part.code)}</span>
                <span class="pt-top-right">
                  <span class="pt-score ${scoreCls}">${esc(scoreLabel)}</span>
                  <span class="pt-chevron" aria-hidden="true">${isExpanded ? "&#9662;" : "&#9656;"}</span>
                </span>
              </div>
              <div class="pt-title">${esc(part.shortTitle)}</div>
              <div class="pt-meta">
                <span>${esc(metaText)}</span>
                ${matchBadge}
              </div>
            </button>
            ${unsurHtml}
          </div>`;
      })
      .join("");

    els.partsNav.querySelectorAll("[data-nav-part]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const partId = btn.getAttribute("data-nav-part");
        if (state.view === "part" && state.activePartId === partId) {
          if (state.expandedParts.has(partId)) {
            state.expandedParts.delete(partId);
          } else {
            state.expandedParts.add(partId);
          }
          renderSidebar();
          return;
        }
        navigateTo("part", partId, { activeGroup: "all" });
      });
    });

    els.partsNav.querySelectorAll("[data-nav-unsur]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const partId = btn.getAttribute("data-part-id");
        const unsurCode = btn.getAttribute("data-nav-unsur") || "all";
        if (!partId) return;
        navigateTo("part", partId, { activeGroup: unsurCode });
      });
    });
  }

  // Live Score Card (authenticated only — scores are never public)
  if (els.scoreCard) {
    if (state.authenticated && state.assessment?.summary) {
      const s = state.assessment.summary;
      const pct = s.maxTotal > 0 ? Math.min(100, (s.totalScore / s.maxTotal) * 100) : 0;
      els.scoreCard.innerHTML = `
        <div class="score-card-top">
          <span class="score-card-label">Nilai Akhir</span>
          <span class="score-card-raw">${s.totalScore}/${s.maxTotal}</span>
        </div>
        <div class="score-card-value">${esc(formatIndoDecimal(s.nilaiAkhir))}</div>
        <div class="score-progress">
          <div class="score-progress-fill" style="width:${pct.toFixed(1)}%"></div>
        </div>
        <span class="score-predicate ${s.isComplete ? "complete" : "incomplete"}">
          ${esc(s.isComplete ? s.predikat : `Belum lengkap (${s.totalScored}/${s.totalIndicators})`)}
        </span>
      `;
      els.scoreCard.classList.remove("hidden");
    } else {
      els.scoreCard.classList.add("hidden");
    }
  }

  // Mode Pantau (Admin only)
  if (els.monitorPanel) {
    if (state.authenticated && state.user?.role === "admin") {
      const currentTarget = state.targetUserId || state.user.id;
      const options = state.users.map(
        (u) =>
          `<option value="${esc(u.id)}" ${u.id === currentTarget ? "selected" : ""}>${esc(
            u.display_name
          )}${u.id === state.user.id ? " (Saya)" : ""}${u.is_active === 0 ? " (Nonaktif)" : ""}</option>`
      );
      els.monitorPanel.innerHTML = `
        <div class="sidebar-heading">Mode Pantau Penilai</div>
        <label class="sr-only" for="monitor-select">Pilih akun penilai</label>
        <select id="monitor-select" class="monitor-select">${options.join("")}</select>
      `;
      els.monitorPanel.classList.remove("hidden");
      els.monitorPanel.querySelector("#monitor-select")?.addEventListener("change", async (e) => {
        const chosenId = e.target.value;
        state.targetUserId = chosenId === state.user.id ? "" : chosenId;
        await loadAssessment();
        renderAll();
      });
    } else {
      els.monitorPanel.classList.add("hidden");
    }
  }

  els.navCetak?.classList.toggle("active", state.view === "cetak");
  if (els.navSettings) {
    const isAdmin = state.authenticated && state.user?.role === "admin";
    els.navSettings.classList.toggle("hidden", !isAdmin);
    els.navSettings.classList.toggle("active", state.view === "settings");
  }

  // Reference links (strictly http/https)
  if (els.refLinksBox) {
    const rawRefs = Array.isArray(state.tenant?.reference_links)
      ? state.tenant.reference_links
      : [];
    const safeRefs = rawRefs.filter((r) => isSafeHttpUrl(typeof r === "string" ? r : r?.url));
    if (safeRefs.length > 0) {
      els.refLinksBox.innerHTML = `
        <div class="sidebar-heading">Tautan Referensi</div>
        <div class="ref-list">
          ${safeRefs
            .map((r) => {
              const url = typeof r === "string" ? r.trim() : r.url.trim();
              const label = typeof r === "object" && r?.label ? r.label : url;
              return `<a class="ref-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
            })
            .join("")}
        </div>
      `;
      els.refLinksBox.classList.remove("hidden");
    } else {
      els.refLinksBox.classList.add("hidden");
    }
  }
}

function renderBanners() {
  if (!els.statusBanners) return;
  const html = [];

  if (state.subscriptionExpired && state.authenticated) {
    html.push(`
      <div class="banner banner-amber" role="alert">
        <div class="banner-body">
          <div class="banner-title">Masa Langganan Berakhir — Mode Baca &amp; Ekspor</div>
          <div>Anda tetap dapat masuk, melihat bukti &amp; skor, serta mengunduh PDF / backup JSON. Perubahan data dinonaktifkan hingga langganan diperpanjang.</div>
        </div>
      </div>
    `);
  }

  if (state.activePeriod?.is_locked === 1 && state.authenticated) {
    html.push(`
      <div class="banner banner-amber">
        <div class="banner-body">
          <div class="banner-title">Periode Arsip Terkunci</div>
          <div>Periode <strong>${esc(state.activePeriod.label)}</strong> berstatus terkunci (baca-saja). Skor, catatan, mode, dan metadata tidak dapat diubah sebelum dibuka kuncinya oleh Admin.</div>
        </div>
      </div>
    `);
  }

  if (
    state.authenticated &&
    state.targetUserId &&
    state.targetUserId !== state.user?.id &&
    state.assessment?.targetUser
  ) {
    html.push(`
      <div class="banner banner-blue">
        <div class="banner-body">
          <div class="banner-title">Mode Pantau (Baca-Saja)</div>
          <div>Sedang menampilkan penilaian milik <strong>${esc(state.assessment.targetUser.display_name)}</strong>.</div>
        </div>
        <div class="banner-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-exit-monitor">Kembali ke Penilaian Saya</button>
        </div>
      </div>
    `);
  }

  const q = readQueue();
  const qCount = countQueueItems(q);
  if (state.authenticated && qCount > 0) {
    const isRejected = q.paused || (q.lastError && q.lastError.status >= 400);
    const toneClass = isRejected ? "banner-red" : "banner-amber";
    const errTitle = q.lastError?.status === 402
      ? "Sinkronisasi Dijeda — Langganan Berakhir (402)"
      : q.lastError?.status === 423
        ? "Sinkronisasi Dijeda — Periode Terkunci (423)"
        : q.lastError?.status === 401
          ? "Sinkronisasi Dijeda — Sesi Login Berakhir (401)"
          : q.lastError?.status >= 400
            ? `Sinkronisasi Ditolak Server (${q.lastError.status})`
            : "Antrean Perubahan Lokal Menunggu Sinkronisasi";
    html.push(`
      <div class="banner ${toneClass}" role="alert">
        <div class="banner-body">
          <div class="banner-title">${esc(errTitle)} (${qCount} perubahan)</div>
          <div>${esc(q.lastError?.message || "Perubahan disimpan di penyimpanan lokal browser dan tidak akan hilang.")}</div>
        </div>
        <div class="banner-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-queue-download">Unduh Backup JSON Lokal</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-queue-retry">Coba Sinkron Ulang</button>
          <button type="button" class="btn btn-danger-outline btn-sm" id="btn-queue-discard">Buang Antrean Lokal</button>
        </div>
      </div>
    `);
  }

  els.statusBanners.innerHTML = html.join("");

  els.statusBanners.querySelector("#btn-exit-monitor")?.addEventListener("click", async () => {
    state.targetUserId = "";
    await loadAssessment();
    renderAll();
  });

  els.statusBanners.querySelector("#btn-queue-download")?.addEventListener("click", () => {
    const filename = `backup-lokal-${SLUG}-${state.activePeriod?.year_label || "periode"}.json`;
    downloadJsonFile(filename, buildVersionedExport(true));
  });

  els.statusBanners.querySelector("#btn-queue-retry")?.addEventListener("click", () => {
    flushPendingQueue({ forceResume: true });
  });

  els.statusBanners.querySelector("#btn-queue-discard")?.addEventListener("click", () => {
    openModal({
      title: "Buang Antrean Lokal?",
      bodyHtml: `<p style="margin:0;font-size:13.5px">Yakin ingin membuang <strong>${qCount}</strong> perubahan lokal yang belum tersinkron? Pastikan Anda sudah mengunduh backup JSON lokal bila masih diperlukan.</p>`,
      confirmLabel: "Ya, Buang Antrean",
      confirmClass: "btn-danger",
      onConfirm: async () => {
        const key = currentQueueKey();
        if (key) window.localStorage.removeItem(key);
        closeModal();
        await loadAssessment();
        renderAll();
      },
    });
  });
}

function renderMain() {
  if (!els.viewRoot) return;
  if (!state.activePeriod && state.view !== "settings") {
    els.viewRoot.innerHTML = `<div class="empty-state">Belum ada periode PKKM aktif.</div>`;
    return;
  }

  if (state.view === "settings" && state.user?.role === "admin") {
    renderAdminSettings(els.viewRoot, {
      esc,
      slug: SLUG,
      state,
      hooks,
      apiFetch,
      showToast,
      openModal,
      closeModal,
      refreshData,
      logoMarkup,
      bindLogoFallbacks,
    });
    return;
  }

  if (state.view === "cetak") {
    renderCetakView();
    return;
  }

  renderPartView();
}

function isIndicatorEvidenceVisible(code) {
  return state.expandedAll || state.expandedIndicators.has(code);
}

function renderEvidenceListMarkup(ind) {
  return `<div class="evidence-list">
    ${(ind.evidences || [])
      .map(
        (slot) => `
      <div class="slot-row">
        <div class="slot-row-head">
          <div class="slot-label-wrap">
            <span class="slot-num ${slot.isExtra ? "extra" : ""}">${esc(slot.num)}</span>
            <span class="slot-label">${esc(slot.label)}</span>
          </div>
          <div class="slot-head-actions" data-slot-actions="${esc(ind.code)}::${esc(slot.key)}"></div>
        </div>
        <div class="slot-hook-area" data-slot-hook="${esc(ind.code)}::${esc(slot.key)}">
          <span class="slot-placeholder">Manajemen berkas Drive</span>
        </div>
      </div>`
      )
      .join("")}
  </div>`;
}

function mountEvidenceSlots(rootEl, indicators, isReadOnly) {
  if (typeof hooks.evidenceRenderer !== "function" || !rootEl) return;
  const indMap = new Map();
  for (const ind of indicators) {
    for (const slot of ind.evidences || []) {
      indMap.set(`${ind.code}::${slot.key}`, { indicator: ind, slot });
    }
  }
  rootEl.querySelectorAll("[data-slot-hook]").forEach((slotEl) => {
    const key = slotEl.getAttribute("data-slot-hook");
    const entry = indMap.get(key);
    if (entry) {
      const actionsEl = slotEl.parentElement?.querySelector("[data-slot-actions]") || null;
      slotEl.innerHTML = "";
      hooks.evidenceRenderer(slotEl, {
        slug: SLUG,
        actionsEl,
        tenant: state.tenant,
        period: state.activePeriod,
        user: state.user,
        indicator: entry.indicator,
        slot: entry.slot,
        isAdmin: state.authenticated && state.user?.role === "admin",
        readOnly: isReadOnly,
        subscriptionExpired: state.subscriptionExpired,
        esc,
        apiFetch,
        showToast,
      });
    }
  });
}

function renderPartView() {
  const part =
    visibleParts().find((p) => p.id === state.activePartId) || visibleParts()[0];
  if (!part) {
    els.viewRoot.innerHTML = `<div class="empty-state">Komponen instrumen tidak ditemukan.</div>`;
    return;
  }

  const isAuth = state.authenticated;
  const isReadOnly = !isAuth || Boolean(state.assessment?.readOnly);
  const scores = state.assessment?.scores || {};
  const notes = state.assessment?.notes || {};
  const stats = getPartStats(part.id);
  const unscoredCount = stats.unscoredCodes.length;
  const q = state.searchQuery.trim().toLowerCase();

  const filteredGroups = [];
  for (const grp of part.groups) {
    if (state.activeGroup !== "all" && grp.code !== state.activeGroup) continue;
    const inds = grp.indicators.filter((ind) => {
      if (isAuth && state.filterUnscored) {
        const s = scores[ind.code];
        if (Number.isInteger(s) && s >= 1 && s <= 4) return false;
      }
      if (q && !indicatorMatchesQuery(ind, q)) return false;
      return true;
    });
    if (inds.length > 0) {
      filteredGroups.push({ ...grp, indicators: inds });
    }
  }

  els.viewRoot.innerHTML = `
    <div class="panel">
      <div class="part-header">
        <div>
          <span class="chip chip-emerald">${esc(part.code)}</span>
          <h1 class="part-title">${esc(part.title)}</h1>
          <p class="part-subtitle">${esc(part.subtitle)}</p>
        </div>
        ${
          isAuth
            ? `<div style="text-align:right">
                 <div class="field-hint">Progres Bagian ${esc(part.id)}</div>
                 <div style="font-size:18px;font-weight:800;color:var(--emerald-900)">${stats.scored}/${stats.total} dinilai</div>
               </div>`
            : `<span class="chip chip-soft">Pratinjau Bukti Publik (Skor memerlukan login)</span>`
        }
      </div>
    </div>

    <div class="toolbar">
      <div class="toolbar-group">
        ${
          isAuth
            ? `<button type="button" id="btn-filter-unscored" class="filter-pill ${state.filterUnscored ? "active" : ""}">
                 <span>Belum Dinilai</span>
                 <span class="pill-count">${unscoredCount}</span>
               </button>`
            : ""
        }
        ${
          state.activeGroup !== "all"
            ? `<button type="button" id="btn-clear-unsur" class="unsur-filter-chip" title="Tampilkan semua unsur pada ${esc(part.code)}">
                 <span>Unsur ${esc(state.activeGroup)}</span>
                 <span aria-hidden="true">&times; Semua</span>
               </button>`
            : ""
        }
        <button type="button" id="btn-toggle-evidence" class="btn btn-secondary btn-sm">
          ${state.expandedAll ? "Sembunyikan Slot Bukti" : "Tampilkan Slot Bukti"}
        </button>
      </div>
      ${
        isAuth
          ? `<div class="toolbar-group">
               <button type="button" id="btn-toolbar-export" class="btn btn-secondary btn-sm">Ekspor JSON</button>
               ${
                 !isReadOnly
                   ? `<button type="button" id="btn-toolbar-import" class="btn btn-secondary btn-sm">Impor JSON</button>`
                   : ""
               }
             </div>`
          : ""
      }
    </div>

    <div id="part-indicators-container">
      ${
        filteredGroups.length === 0
          ? `<div class="empty-state">Tidak ada indikator yang cocok dengan filter saat ini.</div>`
          : filteredGroups
              .map(
                (grp) => `
            <section class="group-block">
              <div class="group-header">
                <span class="chip chip-emerald">${esc(grp.code)}</span>
                <span>${esc(grp.title)}</span>
              </div>
              ${grp.indicators
                .map((ind) => {
                  const val = scores[ind.code];
                  const isScored = Number.isInteger(val) && val >= 1 && val <= 4;
                  const noteText = notes[ind.code] || "";
                  const showEvidence = isIndicatorEvidenceVisible(ind.code);
                  return `
                    <article class="indicator-card ${isAuth ? (isScored ? "is-scored" : "is-unscored") : ""} ${showEvidence ? "" : "is-evidence-collapsed"}" data-ind-code="${esc(ind.code)}">
                      <div class="indicator-top" data-ind-header="${esc(ind.code)}">
                        <div class="indicator-info">
                          <div class="indicator-meta">
                            <span class="code-badge">${esc(ind.code)}</span>
                            <span class="indicator-tag">${esc(ind.tag)}</span>
                            ${
                              !showEvidence
                                ? `<span class="ind-expand-hint">Klik untuk lihat slot bukti (${(ind.evidences || []).length})</span>`
                                : ""
                            }
                          </div>
                          <p class="indicator-text">${esc(ind.text)}</p>
                          <p class="indicator-expected"><strong>Bukti diharapkan:</strong> ${esc(ind.expected || "-")}</p>
                          ${
                            isAuth && noteText
                              ? isReadOnly
                                ? `<div class="ind-note-box is-readonly">
                                     <div class="ind-note-head"><span>Catatan Asesor</span></div>
                                     <div class="ind-note-body">${esc(noteText)}</div>
                                   </div>`
                                : `<div class="ind-note-box" data-note-open="${esc(ind.code)}" role="button" tabindex="0" title="Klik untuk mengubah catatan asesor">
                                     <div class="ind-note-head"><span>Catatan Asesor</span><span class="ind-note-edit">Edit</span></div>
                                     <div class="ind-note-body">${esc(noteText)}</div>
                                   </div>`
                              : ""
                          }
                        </div>
                        ${
                          isAuth
                            ? isReadOnly
                              ? `<div class="indicator-controls">
                                   ${
                                     isScored
                                       ? `<span class="score-chip sc-${val} is-readonly" title="Nilai oleh Asesor"><span class="sc-label">Nilai</span><span class="sc-val">${val}</span></span>`
                                       : `<span class="score-chip sc-empty is-readonly" title="Belum dinilai"><span class="sc-label">Nilai</span><span class="sc-val">&minus;</span></span>`
                                   }
                                 </div>`
                              : `<div class="indicator-controls">
                                   <div class="indicator-action-stack">
                                     <button type="button" class="rev-btn ${isScored ? "checked" : ""}" data-score-open="${esc(ind.code)}" title="Pilih nilai indikator 1–4">${isScored ? "&#10003; Dinilai" : "Beri Penilaian"}</button>
                                     <button type="button" class="note-btn ${noteText ? "has-note" : ""}" data-note-open="${esc(ind.code)}" title="${noteText ? "Lihat / ubah catatan asesor" : "Tambah catatan untuk poin ini"}">${noteText ? "&#9998; Catatan &#10003;" : "Catatan"}</button>
                                   </div>
                                   ${
                                     isScored
                                       ? `<button type="button" class="score-chip sc-${val}" data-score-open="${esc(ind.code)}" title="Klik untuk ubah nilai"><span class="sc-label">Nilai</span><span class="sc-val">${val}</span></button>`
                                       : ""
                                   }
                                 </div>`
                            : ""
                        }
                      </div>
                      ${showEvidence ? renderEvidenceListMarkup(ind) : ""}
                    </article>
                  `;
                })
                .join("")}
            </section>`
              )
              .join("")
      }
    </div>
  `;

  // Bind toolbar events
  els.viewRoot.querySelector("#btn-filter-unscored")?.addEventListener("click", () => {
    state.filterUnscored = !state.filterUnscored;
    renderPartView();
  });

  els.viewRoot.querySelector("#btn-clear-unsur")?.addEventListener("click", () => {
    state.activeGroup = "all";
    renderSidebar();
    renderPartView();
  });

  els.viewRoot.querySelector("#btn-toggle-evidence")?.addEventListener("click", () => {
    state.expandedAll = !state.expandedAll;
    state.expandedIndicators.clear();
    renderPartView();
  });

  const indicatorByCode = new Map();
  for (const grp of filteredGroups) {
    for (const ind of grp.indicators) {
      indicatorByCode.set(ind.code, ind);
    }
  }

  els.viewRoot.querySelectorAll("[data-ind-header]").forEach((headerEl) => {
    headerEl.addEventListener("click", (e) => {
      if (
        e.target.closest?.(
          "button, a, input, select, textarea, [data-score-open], [data-note-open], .indicator-controls"
        )
      ) {
        return;
      }
      if (window.getSelection && String(window.getSelection()).trim().length > 0) {
        return;
      }
      const code = headerEl.getAttribute("data-ind-header");
      if (!code || isIndicatorEvidenceVisible(code)) return;
      const ind = indicatorByCode.get(code);
      if (!ind) return;
      state.expandedIndicators.add(code);
      const cardEl = headerEl.closest(".indicator-card");
      if (!cardEl) {
        renderPartView();
        return;
      }
      cardEl.classList.remove("is-evidence-collapsed");
      headerEl.querySelector(".ind-expand-hint")?.remove();
      if (!cardEl.querySelector(".evidence-list")) {
        cardEl.insertAdjacentHTML("beforeend", renderEvidenceListMarkup(ind));
        mountEvidenceSlots(cardEl, [ind], isReadOnly);
      }
    });
  });

  els.viewRoot.querySelector("#btn-toolbar-export")?.addEventListener("click", () => {
    const filename = `penilaian-pkkm-${SLUG}-${state.activePeriod?.year_label || "periode"}.json`;
    downloadJsonFile(filename, buildVersionedExport(false));
  });

  els.viewRoot.querySelector("#btn-toolbar-import")?.addEventListener("click", openImportModal);

  // Bind @PKKM 2026 floating score popover triggers
  els.viewRoot.querySelectorAll("[data-score-open]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isReadOnly) return;
      const code = btn.getAttribute("data-score-open");
      if (activeScoreCode === code && els.scorePopover && !els.scorePopover.classList.contains("hidden")) {
        closeScorePopover();
        return;
      }
      openScorePopover(code, btn);
    });
  });

  // Bind @PKKM 2026 floating note popover triggers (button & inline .ind-note-box)
  els.viewRoot.querySelectorAll("[data-note-open]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isReadOnly) return;
      const code = el.getAttribute("data-note-open");
      if (activeNoteCode === code && els.notePopover && !els.notePopover.classList.contains("hidden")) {
        closeNotePopover();
        return;
      }
      openNotePopover(code, el);
    });
    if (el.tagName !== "BUTTON") {
      el.addEventListener("keydown", (e) => {
        if (isReadOnly) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          const code = el.getAttribute("data-note-open");
          openNotePopover(code, el);
        }
      });
    }
  });

  // Plug in Stage 2 evidence renderer hook if registered
  const allFilteredIndicators = filteredGroups.flatMap((grp) => grp.indicators);
  mountEvidenceSlots(els.viewRoot, allFilteredIndicators, isReadOnly);
}

async function setIndicatorScore(code, nextScore) {
  if (!state.assessment || !state.activePeriod) return;
  if (nextScore === null) {
    delete state.assessment.scores[code];
  } else {
    state.assessment.scores[code] = nextScore;
  }
  state.assessment.summary = computeSummary(
    state.assessment.scores,
    state.activePeriod.pkkm_mode
  );
  renderSidebar();
  renderPartView();

  try {
    const res = await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/score`, {
      method: "PUT",
      json: { periodId: state.activePeriod.id, code, score: nextScore },
    });
    if (res.assessorMeta) state.assessment.assessorMeta = res.assessorMeta;
  } catch (err) {
    handleWriteError("score", { code, score: nextScore }, err);
  }
}

function positionPopover(popoverEl, anchorEl) {
  if (!popoverEl) return;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const pad = 12;
  const pw = popoverEl.offsetWidth;
  const ph = popoverEl.offsetHeight;

  // Center spacious note editor (and any popover on narrow mobile screens)
  if (popoverEl === els.notePopover || vw <= 640 || !anchorEl) {
    popoverEl.style.left = `${Math.max(pad, Math.round((vw - pw) / 2))}px`;
    popoverEl.style.top = `${Math.max(pad, Math.round((vh - ph) / 2))}px`;
    return;
  }

  const rect = anchorEl.getBoundingClientRect();

  let left = rect.left;
  if (left + pw > vw - pad) {
    left = rect.right - pw;
  }
  left = Math.max(pad, Math.min(left, vw - pw - pad));

  let top = rect.bottom + 6;
  if (top + ph > vh - pad) {
    top = rect.top - ph - 6;
  }
  top = Math.max(pad, Math.min(top, vh - ph - pad));

  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.top = `${Math.round(top)}px`;
}

function closeScorePopover() {
  activeScoreCode = null;
  if (els.scorePopover) {
    els.scorePopover.classList.add("hidden");
    els.scorePopover.innerHTML = "";
  }
}

function closeNotePopover() {
  activeNoteCode = null;
  if (els.notePopover) {
    els.notePopover.classList.add("hidden");
    els.notePopover.innerHTML = "";
  }
}

function closeAllPopovers() {
  closeScorePopover();
  closeNotePopover();
}

function openScorePopover(code, anchorEl) {
  if (!els.scorePopover || !state.assessment || !state.activePeriod) return;
  closeNotePopover();
  activeScoreCode = code;

  const currentVal = Number(state.assessment.scores?.[code]) || 0;
  const is4Year = state.activePeriod.pkkm_mode === "4_tahunan";
  const modeLabel = is4Year
    ? "PKKM 4 Tahunan — 108 indikator"
    : "PKKM Tahunan — 95 indikator";
  const options = [
    { val: 1, label: "Kurang" },
    { val: 2, label: "Cukup" },
    { val: 3, label: "Baik" },
    { val: 4, label: "Sangat Baik" },
  ];

  els.scorePopover.innerHTML = `
    <div class="score-popover-head">
      <span id="score-popover-title">Pilih Nilai Indikator ${esc(code)}</span>
      <button type="button" class="score-popover-close" id="score-popover-close" aria-label="Tutup">&times;</button>
    </div>
    <div class="score-cards-grid">
      ${options
        .map(
          (opt) => `<button
            type="button"
            class="score-card-btn ${currentVal === opt.val ? "active" : ""}"
            data-val="${opt.val}"
            aria-pressed="${currentVal === opt.val ? "true" : "false"}"
          ><strong>${opt.val}</strong><span>${esc(opt.label)}</span></button>`
        )
        .join("")}
    </div>
    <div class="score-popover-foot">
      <span class="score-popover-mode">${esc(modeLabel)}</span>
      ${
        currentVal >= 1 && currentVal <= 4
          ? `<button type="button" id="score-popover-clear" class="score-clear-btn">Hapus Nilai</button>`
          : ""
      }
    </div>
  `;
  els.scorePopover.classList.remove("hidden");
  positionPopover(els.scorePopover, anchorEl);

  els.scorePopover.querySelector("#score-popover-close")?.addEventListener("click", closeScorePopover);
  els.scorePopover.querySelectorAll(".score-card-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextScore = Number(btn.getAttribute("data-val"));
      closeScorePopover();
      await setIndicatorScore(code, nextScore);
    });
  });
  els.scorePopover.querySelector("#score-popover-clear")?.addEventListener("click", async () => {
    closeScorePopover();
    await setIndicatorScore(code, null);
  });
}

async function setIndicatorNote(code, noteVal) {
  if (!state.assessment || !state.activePeriod) return;
  const trimmed = typeof noteVal === "string" ? noteVal : "";
  if (!trimmed.trim()) {
    delete state.assessment.notes[code];
  } else {
    state.assessment.notes[code] = trimmed;
  }
  renderPartView();
  try {
    const res = await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/note`, {
      method: "PUT",
      json: { periodId: state.activePeriod.id, code, note: trimmed },
    });
    if (res.assessorMeta) state.assessment.assessorMeta = res.assessorMeta;
    showToast({
      message: trimmed.trim() ? "Catatan indikator tersimpan." : "Catatan indikator dihapus.",
      tone: "success",
    });
  } catch (err) {
    handleWriteError("note", { code, note: trimmed }, err);
  }
}

function openNotePopover(code, anchorEl) {
  if (!els.notePopover || !state.assessment || !state.activePeriod) return;
  closeScorePopover();
  activeNoteCode = code;

  const existing = state.assessment.notes?.[code] || "";
  els.notePopover.innerHTML = `
    <div class="note-popover-head">
      <span id="note-popover-title">Catatan Indikator ${esc(code)}</span>
      <button type="button" class="score-popover-close" id="note-popover-close" aria-label="Tutup">&times;</button>
    </div>
    <textarea id="note-popover-textarea" class="note-textarea" rows="4" maxlength="4000" placeholder="Tulis catatan, temuan, atau rekomendasi untuk pengembangan madrasah...">${esc(existing)}</textarea>
    <div class="note-popover-meta"><span id="note-popover-count">${existing.length}/4000 karakter</span></div>
    <div class="note-popover-foot">
      <button type="button" id="note-popover-delete" class="score-clear-btn">Hapus Catatan</button>
      <div class="note-popover-actions">
        <button type="button" id="note-popover-quick-lengkap" class="note-quick-btn" title="Isi cepat catatan 'Lengkap'">Lengkap</button>
        <button type="button" id="note-popover-save" class="note-save-btn">Simpan</button>
      </div>
    </div>
  `;
  els.notePopover.classList.remove("hidden");
  positionPopover(els.notePopover, anchorEl);

  const textarea = els.notePopover.querySelector("#note-popover-textarea");
  const counter = els.notePopover.querySelector("#note-popover-count");
  textarea?.focus();
  if (textarea) {
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }
  textarea?.addEventListener("input", () => {
    if (counter) counter.textContent = `${textarea.value.length}/4000 karakter`;
  });

  els.notePopover.querySelector("#note-popover-close")?.addEventListener("click", closeNotePopover);
  els.notePopover.querySelector("#note-popover-delete")?.addEventListener("click", async () => {
    closeNotePopover();
    await setIndicatorNote(code, "");
  });
  els.notePopover.querySelector("#note-popover-quick-lengkap")?.addEventListener("click", async () => {
    if (textarea) textarea.value = "Lengkap";
    closeNotePopover();
    await setIndicatorNote(code, "Lengkap");
  });
  els.notePopover.querySelector("#note-popover-save")?.addEventListener("click", async () => {
    const val = textarea?.value || "";
    closeNotePopover();
    await setIndicatorNote(code, val);
  });
}

function openImportModal() {
  openModal({
    title: "Impor Penilaian (JSON v2 / v3)",
    bodyHtml: `
      <form id="import-json-form">
        <div id="import-err" class="form-error hidden"></div>
        <div class="field">
          <label for="import-file">Pilih Berkas JSON</label>
          <input id="import-file" type="file" accept="application/json,.json" class="input" required>
        </div>
        <p class="field-hint">
          Impor ke periode <strong>${esc(state.activePeriod?.label || "")}</strong>
          (mode: <strong>${esc(state.activePeriod?.pkkm_mode === "4_tahunan" ? "4 Tahunan" : "Tahunan")}</strong>).
          Kode Bagian 5 akan ditolak pada periode Tahunan.
        </p>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
          <button type="submit" class="btn btn-primary">Impor Sekarang</button>
        </div>
      </form>
    `,
    hideFooter: true,
  });

  document.querySelector("#import-json-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = document.querySelector("#import-err");
    errBox?.classList.add("hidden");
    const file = document.querySelector("#import-file")?.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const importPeriodId = state.activePeriod.id;
      const importQueueKey = currentQueueKey();
      const res = await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/import`, {
        method: "POST",
        json: { periodId: importPeriodId, payload: parsed },
      });
      clearPendingQueue(importQueueKey);
      closeModal();
      showToast({
        message: `Impor berhasil: ${res.importedScores} skor & ${res.importedNotes} catatan.`,
        tone: "success",
      });
      if (state.activePeriod?.id === importPeriodId) {
        await loadAssessment();
        if (state.user?.role === "admin") await loadCombinedAssessment();
        renderAll();
      }
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || "Berkas JSON tidak valid atau ditolak server.";
        errBox.classList.remove("hidden");
      }
    }
  });
}

function renderCetakView() {
  if (!state.authenticated || !state.assessment) {
    els.viewRoot.innerHTML = `
      <div class="panel">
        <h1 class="part-title">Cetak Hasil PKKM</h1>
        <p class="part-subtitle" style="margin-bottom:14px">Skor dan catatan penilai bersifat privat. Silakan masuk terlebih dahulu.</p>
        <button type="button" id="btn-cetak-login" class="btn btn-primary">Masuk ke Portal</button>
      </div>
    `;
    els.viewRoot.querySelector("#btn-cetak-login")?.addEventListener("click", () => openReloginModal({ sessionExpired: false }));
    return;
  }

  const a = state.assessment;
  const s = a.summary;
  const isReadOnly = Boolean(a.readOnly);
  const parts = visibleParts();
  const incompleteParts = parts
    .map((p) => ({ id: p.id, code: p.code, ...getPartStats(p.id) }))
    .filter((p) => p.unscoredCodes.length > 0);
  const meta = a.assessorMeta || {};

  els.viewRoot.innerHTML = `
    <div class="panel">
      <div class="part-header">
        <div>
          <span class="chip ${s.isComplete ? "chip-emerald" : "chip-amber"}">${esc(
            s.isComplete ? "Lengkap — Siap Cetak Resmi" : `DRAFT — ${s.statusLabel}`
          )}</span>
          <h1 class="part-title">Cetak Hasil PKKM</h1>
          <p class="part-subtitle">Periode: <strong>${esc(state.activePeriod.label)}</strong> &bull; Mode: <strong>${esc(
            state.activePeriod.pkkm_mode === "4_tahunan" ? "4 Tahunan (108/432)" : "Tahunan (95/380)"
          )}</strong></p>
        </div>
        <div class="toolbar-group">
          <button type="button" id="btn-cetak-export-json" class="btn btn-secondary btn-sm">Ekspor JSON</button>
          ${
            !isReadOnly
              ? `<button type="button" id="btn-cetak-import-json" class="btn btn-secondary btn-sm">Impor JSON</button>
                 <button type="button" id="btn-cetak-reset" class="btn btn-danger-outline btn-sm">Reset Nilai Saya</button>`
              : ""
          }
        </div>
      </div>

      ${
        !s.isComplete
          ? `<div class="banner banner-amber" style="margin-bottom:14px">
               <div class="banner-body">
                 <div class="banner-title">Masih ada ${s.totalIndicators - s.totalScored} indikator belum dinilai</div>
                 <div>Ekspor PDF saat belum lengkap akan ditandai <strong>DRAFT</strong> tanpa predikat akhir dan belum masuk Rekap Rata-Rata Gabungan.</div>
                 <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
                   ${incompleteParts
                     .map((ip) => {
                       const sample = ip.unscoredCodes.slice(0, 4).join(", ");
                       const more = ip.unscoredCodes.length > 4 ? ` +${ip.unscoredCodes.length - 4}` : "";
                       return `<button type="button" class="btn btn-secondary btn-sm" data-jump-part="${esc(ip.id)}">
                         ${esc(ip.code)}: ${ip.unscoredCodes.length} belum dinilai (${esc(sample + more)})
                       </button>`;
                     })
                     .join("")}
                 </div>
               </div>
             </div>`
          : ""
      }

      <div class="summary-kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Nilai Akhir</div>
          <div class="kpi-value">${esc(formatIndoDecimal(s.nilaiAkhir))}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Skor</div>
          <div class="kpi-value">${s.totalScore} / ${s.maxTotal}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Indikator Dinilai</div>
          <div class="kpi-value">${s.totalScored} / ${s.totalIndicators}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Predikat</div>
          <div class="kpi-value" style="font-size:18px">${esc(s.isComplete ? s.predikat : s.statusLabel)}</div>
        </div>
      </div>

      <h2 style="font-size:15px;color:var(--emerald-900);margin:14px 0 8px">Identitas Penilai pada Periode Ini</h2>
      <form id="form-assessor-meta">
        <div class="form-grid">
          <div class="field">
            <label for="meta-nama">Nama Penilai / Asesor</label>
            <input id="meta-nama" class="input" value="${esc(meta.nama_penilai || "")}" ${isReadOnly ? "disabled" : ""}>
          </div>
          <div class="field">
            <label for="meta-nip">NIP Penilai</label>
            <input id="meta-nip" class="input" value="${esc(meta.nip || "")}" ${isReadOnly ? "disabled" : ""}>
          </div>
        </div>
        <div class="field">
          <label for="meta-tempat">Tempat &amp; Tanggal</label>
          <input id="meta-tempat" class="input" placeholder="Kota, Tanggal" value="${esc(meta.tempat_tanggal || "")}" ${isReadOnly ? "disabled" : ""}>
        </div>
        ${
          !isReadOnly
            ? `<button type="submit" class="btn btn-primary btn-sm">Simpan Identitas Penilai</button>`
            : ""
        }
      </form>
    </div>

    <div class="panel" id="pdf-export-hook">
      <div class="banner banner-blue" style="margin-bottom:0">
        <div class="banner-body">
          <div class="banner-title">Memuat Modul Ekspor PDF...</div>
          <div>Menyiapkan generator PDF dinamis Unicode/Arabic &amp; logo ganda.</div>
        </div>
      </div>
    </div>

    ${
      state.user?.role === "admin" && state.combined
        ? `<div class="panel">
             <div class="part-header" style="margin-bottom:10px">
               <div>
                 <h2 style="margin:0;font-size:16px;color:var(--emerald-900)">Rekap Rata-Rata Gabungan Antar-Asesor</h2>
                 <p class="field-hint" style="margin:2px 0 0">Hanya asesor yang menilai seluruh ${state.combined.totalIndicators} indikator yang masuk perhitungan rata-rata gabungan.</p>
               </div>
               ${
                 state.combined.averageNilaiAkhir !== null
                   ? `<div style="text-align:right">
                        <div class="field-hint">Rata-Rata Gabungan</div>
                        <div style="font-size:20px;font-weight:800;color:var(--emerald-900)">${esc(formatIndoDecimal(state.combined.averageNilaiAkhir))} &bull; ${esc(state.combined.predikat || "")}</div>
                      </div>`
                   : ""
               }
             </div>
             <div class="table-wrap">
               <table class="data-table">
                 <thead>
                   <tr>
                     <th>Asesor</th>
                     <th>Status</th>
                     <th>Total Skor</th>
                     <th>Nilai Akhir</th>
                     <th>Predikat</th>
                   </tr>
                 </thead>
                 <tbody>
                   ${[...(state.combined.completeAssessors || []), ...(state.combined.incompleteAssessors || [])]
                     .map(
                       (item) => `
                     <tr>
                       <td style="font-weight:700">${esc(item.displayName)}</td>
                       <td>
                         <span class="chip ${item.isComplete ? "chip-emerald" : "chip-amber"}">
                           ${esc(item.isComplete ? "Lengkap" : `${item.statusLabel} — belum masuk rata-rata gabungan`)}
                         </span>
                       </td>
                       <td>${item.totalScore}</td>
                       <td>${esc(formatIndoDecimal(item.nilaiAkhir))}</td>
                       <td>${esc(item.isComplete ? item.predikat : "-")}</td>
                     </tr>`
                     )
                     .join("") || `<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">Belum ada data penilaian pada periode ini.</td></tr>`}
                 </tbody>
               </table>
             </div>
           </div>`
        : ""
    }
  `;

  els.viewRoot.querySelectorAll("[data-jump-part]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const partId = btn.getAttribute("data-jump-part");
      state.filterUnscored = true;
      navigateTo("part", partId);
    });
  });

  els.viewRoot.querySelector("#btn-cetak-export-json")?.addEventListener("click", () => {
    const filename = `penilaian-pkkm-${SLUG}-${state.activePeriod?.year_label || "periode"}.json`;
    downloadJsonFile(filename, buildVersionedExport(false));
  });

  els.viewRoot.querySelector("#btn-cetak-import-json")?.addEventListener("click", openImportModal);

  els.viewRoot.querySelector("#btn-cetak-reset")?.addEventListener("click", () => {
    openModal({
      title: "Reset Penilaian Saya",
      bodyHtml: `<p style="margin:0;font-size:13.5px">Yakin ingin menghapus seluruh skor &amp; catatan Anda pada periode <strong>${esc(state.activePeriod.label)}</strong>? Tindakan ini tidak memengaruhi penilaian asesor lain.</p>`,
      confirmLabel: "Ya, Reset Nilai",
      confirmClass: "btn-danger",
      onConfirm: async () => {
        await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/reset`, {
          method: "POST",
          json: { periodId: state.activePeriod.id },
        });
        const key = currentQueueKey();
        if (key) window.localStorage.removeItem(key);
        closeModal();
        await loadAssessment();
        if (state.user?.role === "admin") await loadCombinedAssessment();
        renderAll();
        showToast({ message: "Penilaian Anda berhasil direset.", tone: "success" });
      },
    });
  });

  els.viewRoot.querySelector("#form-assessor-meta")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isReadOnly) return;
    const payload = {
      namaPenilai: els.viewRoot.querySelector("#meta-nama")?.value.trim() || "",
      nip: els.viewRoot.querySelector("#meta-nip")?.value.trim() || "",
      tempatTanggal: els.viewRoot.querySelector("#meta-tempat")?.value.trim() || "",
    };
    state.assessment.assessorMeta = {
      ...state.assessment.assessorMeta,
      nama_penilai: payload.namaPenilai,
      nip: payload.nip,
      tempat_tanggal: payload.tempatTanggal,
    };
    try {
      const res = await apiFetch(`/api/m/${encodeURIComponent(SLUG)}/assessment/meta`, {
        method: "PUT",
        json: { periodId: state.activePeriod.id, ...payload },
      });
      if (res.assessorMeta) state.assessment.assessorMeta = res.assessorMeta;
      showToast({ message: "Identitas penilai berhasil disimpan.", tone: "success" });
    } catch (err) {
      handleWriteError("meta", payload, err);
    }
  });

  // Plug in Stage 3 PDF exporter hook if registered
  const pdfEl = els.viewRoot.querySelector("#pdf-export-hook");
  if (pdfEl && typeof hooks.pdfExporter === "function") {
    pdfEl.innerHTML = "";
    hooks.pdfExporter(pdfEl, {
      slug: SLUG,
      tenant: state.tenant,
      period: state.activePeriod,
      user: state.user,
      targetUser: a.targetUser,
      assessment: a,
      combined: state.combined,
      isAdmin: state.user?.role === "admin",
      template: PKKM_TEMPLATE,
      apiFetch,
      showToast,
      openModal,
      closeModal,
      esc,
    });
  }
}

function renderFooter() {
  if (!els.portalFooter) return;
  const madrasahName =
    state.activePeriod?.madrasah_name_snapshot || state.tenant?.name || "Portal PKKM";
  const addr = state.activePeriod?.address_footer_snapshot || state.tenant?.address_footer || "";
  const accred = state.activePeriod?.accreditation_badge_snapshot || state.tenant?.accreditation_badge || "";
  els.portalFooter.innerHTML = `
    <span>${esc(madrasahName)}${accred ? ` &bull; Akreditasi ${esc(accred)}` : ""}${addr ? ` &bull; ${esc(addr)}` : ""}</span>
    <span>Instrumen Juknis ${esc(TEMPLATE_VERSION)}</span>
  `;
}

// ---------------- Extension Hooks ----------------
const hooks = (window.PKKM_PORTAL_HOOKS = Object.assign(
  {
    evidenceRenderer: null,
    driveSettingsTab: null,
    copyEvidenceHandler: null,
    pdfExporter: null,
    registerEvidenceRenderer(fn) {
      this.evidenceRenderer = fn;
      if (state.bootstrapped && state.view === "part") renderPartView();
    },
    registerDriveSettingsTab(fn) {
      this.driveSettingsTab = fn;
      if (state.bootstrapped && state.view === "settings") renderMain();
    },
    registerCopyEvidenceHandler(fn) {
      this.copyEvidenceHandler = fn;
      if (state.bootstrapped && state.view === "settings") renderMain();
    },
    registerPdfExporter(fn) {
      this.pdfExporter = fn;
      if (state.bootstrapped && state.view === "cetak") renderCetakView();
    },
    getState() {
      return state;
    },
    refreshData,
    apiFetch,
    showToast,
    esc,
  },
  window.PKKM_PORTAL_HOOKS || {}
));

// ---------------- Global Event Wiring ----------------
els.sidebarToggle?.addEventListener("click", () => {
  if (isMobileSidebarMode()) {
    els.sidebar?.classList.toggle("open");
    syncSidebarUi();
    return;
  }
  desktopSidebarCollapsed = !desktopSidebarCollapsed;
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, desktopSidebarCollapsed ? "1" : "0");
  } catch {}
  closeAllPopovers();
  syncSidebarUi();
});
els.sidebarBackdrop?.addEventListener("click", closeMobileSidebar);
syncSidebarUi();

els.periodSwitcher?.addEventListener("change", async (e) => {
  closeAllPopovers();
  const id = e.target.value;
  const chosen = state.periods.find((p) => p.id === id);
  if (!chosen) return;
  state.activePeriod = chosen;
  state.targetUserId = "";
  state.expandedIndicators.clear();
  const parts = visibleParts();
  if (!parts.some((p) => p.id === state.activePartId)) {
    state.activePartId = parts[0]?.id || "1";
    state.activeGroup = "all";
    state.expandedParts.add(state.activePartId);
  }
  await loadAssessment();
  if (state.user?.role === "admin") await loadCombinedAssessment();
  renderAll();
  flushPendingQueue({ forceResume: false });
});

els.globalSearch?.addEventListener("input", () => {
  state.searchQuery = els.globalSearch.value;
  els.searchClear?.classList.toggle("hidden", !state.searchQuery);
  renderSidebar();
  if (state.view === "part") renderPartView();
});

els.searchClear?.addEventListener("click", () => {
  state.searchQuery = "";
  if (els.globalSearch) els.globalSearch.value = "";
  els.searchClear?.classList.add("hidden");
  renderSidebar();
  if (state.view === "part") renderPartView();
});

els.navCetak?.addEventListener("click", () => navigateTo("cetak"));
els.navSettings?.addEventListener("click", () => navigateTo("settings"));

els.modalRoot?.addEventListener("click", (e) => {
  if (e.target === els.modalRoot) closeModal();
});

window.addEventListener("online", () => {
  if (state.authenticated) flushPendingQueue({ forceResume: false });
});

document.addEventListener("click", (e) => {
  if (
    activeScoreCode &&
    els.scorePopover &&
    !els.scorePopover.classList.contains("hidden") &&
    !els.scorePopover.contains(e.target) &&
    !e.target.closest?.("[data-score-open]")
  ) {
    closeScorePopover();
  }
  if (
    activeNoteCode &&
    els.notePopover &&
    !els.notePopover.classList.contains("hidden") &&
    !els.notePopover.contains(e.target) &&
    !e.target.closest?.("[data-note-open]")
  ) {
    closeNotePopover();
  }
});

window.addEventListener("resize", () => {
  closeAllPopovers();
  syncSidebarUi();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (activeScoreCode || activeNoteCode) {
      closeAllPopovers();
      return;
    }
    if (isMobileSidebarMode() && els.sidebar?.classList.contains("open")) {
      closeMobileSidebar();
      return;
    }
    if (els.modalRoot && !els.modalRoot.classList.contains("hidden")) {
      closeModal();
    }
  }
});

// ---------------- Boot ----------------
async function boot() {
  if (!SLUG) {
    showErrorScreen("Portal Tidak Valid", "Alamat portal madrasah tidak ditemukan.");
    return;
  }
  try {
    await refreshData();
  } catch (err) {
    if (err instanceof ApiError && err.status === 403 && err.code === "TENANT_SUSPENDED") {
      showErrorScreen("Akses Ditangguhkan", err.message);
      return;
    }
    if (err instanceof ApiError && err.status === 404) {
      showErrorScreen("Madrasah Tidak Ditemukan", `Workspace /m/${SLUG} tidak terdaftar.`);
      return;
    }
    showErrorScreen("Gagal Memuat Portal", err.message || "Terjadi gangguan koneksi.");
  }
}

boot();
