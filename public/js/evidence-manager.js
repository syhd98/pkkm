import { formatEvidenceDisplayName } from "./shared/scoring.js";

const ALIGN_256K = 256 * 1024;
const MAX_EVIDENCE_BYTES = 50 * 1024 * 1024;
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]+$/;

export const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MiB (16 x 256 KiB)

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

const EXT_TO_MIME = new Map([
  ["pdf", "application/pdf"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
  ["doc", "application/msword"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xls", "application/vnd.ms-excel"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["ppt", "application/vnd.ms-powerpoint"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
]);

const ACCEPT_ATTR =
  ".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/pdf,image/jpeg,image/png,image/webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation";

const PART_LABELS = [
  { id: "1", label: "Bagian 1 — Usaha Pengembangan Madrasah" },
  { id: "2", label: "Bagian 2 — Pelaksanaan Tugas Manajerial" },
  { id: "3", label: "Bagian 3 — Pengembangan Kewirausahaan" },
  { id: "4", label: "Bagian 4 — Supervisi Kepada Guru & Tendik" },
  { id: "5", label: "Bagian 5 — Hasil Kinerja Kepala Madrasah (4 Tahunan)" },
];

const FALLBACK_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function defaultEsc(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (ch) => FALLBACK_ESCAPE_MAP[ch]);
}

function assertValidDriveFileId(driveFileId) {
  if (!isValidDriveFileId(driveFileId)) {
    throw new Error("ID berkas Google Drive tidak valid.");
  }
  return driveFileId;
}

/**
 * Splits a file of `totalSize` bytes into 256 KiB-aligned resumable upload ranges.
 */
export function sliceFileChunks(totalSize, chunkSize = CHUNK_SIZE) {
  if (!Number.isInteger(totalSize) || totalSize < 0) {
    throw new RangeError("totalSize harus berupa bilangan bulat >= 0.");
  }
  if (!Number.isInteger(chunkSize) || chunkSize <= 0 || chunkSize % ALIGN_256K !== 0) {
    throw new RangeError("chunkSize harus kelipatan positif dari 256 KiB (262144 byte).");
  }
  if (totalSize === 0) {
    return [];
  }

  const chunks = [];
  let start = 0;
  while (start < totalSize) {
    const end = Math.min(start + chunkSize - 1, totalSize - 1);
    const size = end - start + 1;
    chunks.push({
      start,
      end,
      size,
      contentRange: `bytes ${start}-${end}/${totalSize}`,
    });
    start = end + 1;
  }
  return chunks;
}

/**
 * Validates that a Google Drive file or folder ID matches /^[a-zA-Z0-9_-]+$/.
 */
export function isValidDriveFileId(id) {
  return typeof id === "string" && id.length > 0 && DRIVE_ID_RE.test(id);
}

/**
 * Builds a validated Google Drive embed preview URL.
 */
export function buildDrivePreviewUrl(driveFileId) {
  const safeId = assertValidDriveFileId(driveFileId);
  return `https://drive.google.com/file/d/${safeId}/preview`;
}

/**
 * Builds a validated Google Drive viewer URL.
 */
export function buildDriveViewUrl(driveFileId) {
  const safeId = assertValidDriveFileId(driveFileId);
  return `https://drive.google.com/file/d/${safeId}/view`;
}

/**
 * Builds a validated Google Drive direct download URL.
 */
export function buildDriveDownloadUrl(driveFileId) {
  const safeId = assertValidDriveFileId(driveFileId);
  return `https://drive.google.com/uc?export=download&id=${safeId}`;
}

/**
 * Creates a concurrency and modal-dismissal lock shared across evidence upload/replace modals.
 */
export function createEvidenceUploadLock() {
  let activeUploadModalId = null;

  return {
    isLocked() {
      return activeUploadModalId !== null;
    },
    getActiveModalId() {
      return activeUploadModalId;
    },
    isModalLocked(modalId) {
      return Boolean(activeUploadModalId && modalId && activeUploadModalId === modalId);
    },
    acquire(modalId) {
      if (typeof modalId !== "string" || !modalId) {
        throw new Error("modalId wajib diisi untuk mengunci proses unggah.");
      }
      if (activeUploadModalId !== null) {
        return false;
      }
      activeUploadModalId = modalId;
      return true;
    },
    release(modalId) {
      if (modalId === undefined || activeUploadModalId === modalId) {
        activeUploadModalId = null;
        return true;
      }
      return false;
    },
    canOpenModal() {
      return activeUploadModalId === null;
    },
    canCloseModal(modalId, modalEl = null) {
      if (this.isModalLocked(modalId)) {
        return false;
      }
      if (modalEl?.dataset?.locked === "1") {
        return false;
      }
      return true;
    },
  };
}

/**
 * Marks a modal element as locked/unlocked and toggles its [data-ev-modal-close] buttons.
 */
export function setModalLockedState(modalEl, locked) {
  if (!modalEl) return;
  if (locked) {
    modalEl.dataset.locked = "1";
  } else {
    delete modalEl.dataset.locked;
  }
  modalEl.querySelectorAll("[data-ev-modal-close]").forEach((btn) => {
    btn.disabled = Boolean(locked);
  });
}

function buildDriveFolderUrl(folderId) {
  if (!isValidDriveFileId(folderId)) return "";
  return `https://drive.google.com/drive/folders/${folderId}`;
}

function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} KB`;
  return `${(n / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`;
}

function formatDateTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function emailsMatch(a, b) {
  const left = String(a || "").trim().toLowerCase();
  const right = String(b || "").trim().toLowerCase();
  return Boolean(left && right && left === right);
}

function resolveMimeType(file) {
  const direct = String(file?.type || "")
    .trim()
    .toLowerCase()
    .split(";")[0]
    .trim();
  if (ALLOWED_MIME_TYPES.has(direct)) {
    return direct;
  }
  const name = String(file?.name || "");
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx !== -1) {
    const ext = name.slice(dotIdx + 1).trim().toLowerCase();
    const mapped = EXT_TO_MIME.get(ext);
    if (mapped) return mapped;
  }
  return "";
}

function validateEvidenceFile(file) {
  if (!file) return { ok: false, error: "Berkas belum dipilih." };
  const mimeType = resolveMimeType(file);
  if (!mimeType) {
    return {
      ok: false,
      error: `Jenis berkas tidak didukung: ${file.name}. Gunakan PDF, JPG, PNG, WEBP, DOC/DOCX, XLS/XLSX, atau PPT/PPTX.`,
    };
  }
  if (!Number.isInteger(file.size) || file.size <= 0) {
    return { ok: false, error: `Ukuran berkas kosong atau tidak valid: ${file.name}.` };
  }
  if (file.size > MAX_EVIDENCE_BYTES) {
    return { ok: false, error: `Ukuran berkas melebihi batas maksimal 50 MB: ${file.name}.` };
  }
  return { ok: true, mimeType };
}

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function xhrPutResumable(uploadUrl, file, mimeType, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", mimeType);

    xhr.upload.addEventListener("progress", (evt) => {
      if (evt.lengthComputable && typeof onProgress === "function") {
        onProgress(evt.loaded, evt.total);
      }
    });

    xhr.addEventListener("load", () => {
      if (xhr.status === 0) {
        const err = new Error("Koneksi langsung ke Google Drive gagal (CORS/jaringan).");
        err.isNetworkOrCors = true;
        reject(err);
        return;
      }
      const data = parseJsonSafe(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) {
        if (typeof data?.id !== "string" || !data.id) {
          reject(new Error("Respons Google Drive tidak memuat ID berkas."));
          return;
        }
        if (typeof onProgress === "function") {
          onProgress(file.size, file.size);
        }
        resolve({ driveFileId: data.id, via: "direct" });
        return;
      }
      const serverMsg =
        data?.error?.message ||
        data?.message ||
        `Unggahan langsung ditolak Google Drive (HTTP ${xhr.status}).`;
      const err = new Error(serverMsg);
      err.status = xhr.status;
      err.isNetworkOrCors = false;
      reject(err);
    });

    xhr.addEventListener("error", () => {
      const err = new Error("Koneksi langsung ke Google Drive gagal (CORS/jaringan).");
      err.isNetworkOrCors = true;
      reject(err);
    });

    xhr.addEventListener("timeout", () => {
      const err = new Error("Koneksi langsung ke Google Drive kehabisan waktu.");
      err.isNetworkOrCors = true;
      reject(err);
    });

    xhr.addEventListener("abort", () => {
      const err = new Error("Unggahan dibatalkan.");
      err.aborted = true;
      reject(err);
    });

    xhr.send(file);
  });
}

async function uploadChunksViaProxy({ slug, uploadSessionId, file, mimeType, onProgress }) {
  const chunks = sliceFileChunks(file.size, CHUNK_SIZE);
  const endpointBase = `/api/m/${encodeURIComponent(slug)}/evidence/upload-chunk?uploadSessionId=${encodeURIComponent(uploadSessionId)}`;

  for (const chunk of chunks) {
    const chunkBlob = file.slice(chunk.start, chunk.end + 1);
    const res = await fetch(endpointBase, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "X-Upload-Session-Id": uploadSessionId,
        "Content-Range": chunk.contentRange,
        "Content-Type": mimeType,
      },
      body: chunkBlob,
    });
    const text = await res.text();
    const data = parseJsonSafe(text);
    if (!res.ok) {
      const err = new Error(
        data?.message || `Gagal mengirim potongan berkas ke server (${res.status}).`
      );
      err.status = res.status;
      err.code = data?.error || "CHUNK_UPLOAD_FAILED";
      throw err;
    }
    if (typeof onProgress === "function") {
      onProgress(chunk.end + 1, file.size);
    }
    if (data?.done && data?.driveFileId) {
      return { driveFileId: data.driveFileId, via: "chunk" };
    }
  }

  throw new Error("Seluruh potongan terkirim, tetapi Google Drive belum mengembalikan ID berkas.");
}

async function executeResumableEvidenceUpload({
  slug,
  apiFetch,
  initPayload,
  file,
  mimeType,
  onStatus,
  onProgress,
}) {
  if (typeof onStatus === "function") onStatus("Menyiapkan sesi unggahan...");
  const initRes = await apiFetch(`/api/m/${encodeURIComponent(slug)}/evidence/init-upload`, {
    method: "POST",
    json: initPayload,
  });

  const { uploadSessionId, uploadUrl } = initRes;
  if (!uploadSessionId || !uploadUrl) {
    throw new Error("Respons init-upload dari server tidak lengkap.");
  }

  let transferResult;
  try {
    if (typeof onStatus === "function") onStatus("Mengunggah langsung ke Google Drive...");
    transferResult = await xhrPutResumable(uploadUrl, file, mimeType, onProgress);
  } catch (err) {
    if (!err?.isNetworkOrCors) {
      throw err;
    }
    if (typeof onStatus === "function") {
      onStatus("Mode cadangan 4 MiB aktif (proxy aman)...");
    }
    if (typeof onProgress === "function") {
      onProgress(0, file.size);
    }
    transferResult = await uploadChunksViaProxy({
      slug,
      uploadSessionId,
      file,
      mimeType,
      onProgress,
    });
  }

  if (typeof onStatus === "function") onStatus("Menyimpan & mengatur izin pratinjau...");
  const finalRes = await apiFetch(`/api/m/${encodeURIComponent(slug)}/evidence/finalize`, {
    method: "POST",
    json: {
      uploadSessionId,
      driveFileId: transferResult.driveFileId,
    },
  });

  return {
    evidence: finalRes.evidence,
    via: transferResult.via,
  };
}

function initBrowserModule() {
  const evidenceCache = new Map(); // key: `${slug}::${periodId}` -> { files, bySlot, loaded, error }
  const inFlight = new Map(); // key -> Promise
  const collapsedSlots = new Set(); // `${periodId}::${indCode}::${slotKey}`
  const mountedSlots = new Map(); // `${indCode}::${slotKey}` -> { slotEl, actionsEl, ctx }
  const backdropBound = new WeakSet();
  const uploadLock = createEvidenceUploadLock();
  let activeModalId = null;

  function cacheKey(slug, periodId) {
    return `${slug}::${periodId}`;
  }

  function slotKeyId(indCode, slotKey) {
    return `${indCode}::${slotKey}`;
  }

  function collapseKey(periodId, indCode, slotKey) {
    return `${periodId}::${indCode}::${slotKey}`;
  }

  function groupFilesBySlot(files) {
    const map = new Map();
    for (const file of files) {
      const k = slotKeyId(file.indicator_code, file.slot_key);
      if (!map.has(k)) {
        map.set(k, []);
      }
      map.get(k).push(file);
    }
    return map;
  }

  function resolveHooks() {
    return window.PKKM_PORTAL_HOOKS || {};
  }

  function resolveSlug(ctx) {
    if (ctx?.slug) return ctx.slug;
    if (ctx?.tenant?.slug) return ctx.tenant.slug;
    const match = window.location.pathname.match(/^\/m\/([^/]+)\/?$/i);
    if (!match) return "";
    try {
      return decodeURIComponent(match[1]).toLowerCase();
    } catch {
      return "";
    }
  }

  function canMutateEvidence(ctx) {
    const period = ctx?.period;
    const subExpired = Boolean(
      ctx?.subscriptionExpired ?? ctx?.tenant?.subscriptionExpired
    );
    return Boolean(
      ctx?.isAdmin && period && period.is_locked !== 1 && !subExpired
    );
  }

  function openModalEl(modalId, html, ariaLabel = "") {
    if (!uploadLock.canOpenModal()) return null;
    const el = document.getElementById(modalId);
    if (!el) return null;
    if (!closeAllEvidenceModals()) return null;
    delete el.dataset.locked;
    el.innerHTML = html;
    const resolvedLabel =
      String(ariaLabel || "").trim() ||
      el.querySelector(".modal-title")?.textContent?.trim() ||
      "";
    if (resolvedLabel) {
      el.setAttribute("aria-label", resolvedLabel);
    }
    el.classList.remove("hidden");
    activeModalId = modalId;

    el.querySelectorAll("[data-ev-modal-close]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!uploadLock.canCloseModal(modalId, el)) return;
        closeModalEl(modalId);
      });
    });
    if (!backdropBound.has(el)) {
      el.addEventListener("click", (evt) => {
        if (evt.target === el && uploadLock.canCloseModal(modalId, el)) {
          closeModalEl(modalId);
        }
      });
      backdropBound.add(el);
    }
    return el;
  }

  function closeModalEl(modalId) {
    const el = document.getElementById(modalId);
    if (!el) return false;
    if (!uploadLock.canCloseModal(modalId, el)) {
      return false;
    }
    delete el.dataset.locked;
    el.innerHTML = "";
    el.classList.remove("preview-modal-root");
    el.classList.add("hidden");
    if (activeModalId === modalId) {
      activeModalId = null;
    }
    return true;
  }

  function closeAllEvidenceModals() {
    if (uploadLock.isLocked()) {
      return false;
    }
    [
      "evidence-upload-modal",
      "evidence-update-modal",
      "evidence-delete-modal",
      "evidence-preview-modal",
      "copy-evidence-modal",
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el && uploadLock.canCloseModal(id, el) && !el.classList.contains("hidden")) {
        delete el.dataset.locked;
        el.innerHTML = "";
        el.classList.remove("preview-modal-root");
        el.classList.add("hidden");
      }
    });
    activeModalId = null;
    return true;
  }

  window.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape" && activeModalId) {
      const activeEl = document.getElementById(activeModalId);
      if (!uploadLock.canCloseModal(activeModalId, activeEl)) return;
      closeModalEl(activeModalId);
    }
  });

  function rerenderMountedSlots(targetSlug, targetPeriodId) {
    for (const entry of mountedSlots.values()) {
      if (!entry.slotEl.isConnected) {
        mountedSlots.delete(slotKeyId(entry.ctx.indicator.code, entry.ctx.slot.key));
        continue;
      }
      const entrySlug = resolveSlug(entry.ctx);
      if (entrySlug === targetSlug && entry.ctx.period?.id === targetPeriodId) {
        paintSlot(entry.slotEl, entry.actionsEl, entry.ctx);
      }
    }
  }

  function clearEvidenceCache(slug = null, periodId = null) {
    if (!slug) {
      evidenceCache.clear();
      inFlight.clear();
      return;
    }
    if (!periodId) {
      const prefix = `${slug}::`;
      for (const k of evidenceCache.keys()) {
        if (k.startsWith(prefix)) evidenceCache.delete(k);
      }
      for (const k of inFlight.keys()) {
        if (k.startsWith(prefix)) inFlight.delete(k);
      }
      return;
    }
    const k = cacheKey(slug, periodId);
    evidenceCache.delete(k);
    inFlight.delete(k);
  }

  async function loadEvidenceForPeriod(slug, periodId, apiFetch, { force = false } = {}) {
    if (!slug || !periodId || typeof apiFetch !== "function") return null;
    const key = cacheKey(slug, periodId);
    if (!force && evidenceCache.has(key)) {
      return evidenceCache.get(key);
    }
    if (!force && inFlight.has(key)) {
      return inFlight.get(key);
    }

    const promise = (async () => {
      try {
        const res = await apiFetch(
          `/api/m/${encodeURIComponent(slug)}/evidence?periodId=${encodeURIComponent(periodId)}`
        );
        const files = Array.isArray(res?.evidence) ? res.evidence : [];
        const entry = {
          files,
          bySlot: groupFilesBySlot(files),
          loaded: true,
          error: "",
        };
        evidenceCache.set(key, entry);
        return entry;
      } catch (err) {
        const entry = {
          files: [],
          bySlot: new Map(),
          loaded: true,
          error: err?.message || "Gagal memuat daftar bukti.",
        };
        evidenceCache.set(key, entry);
        return entry;
      } finally {
        inFlight.delete(key);
        rerenderMountedSlots(slug, periodId);
      }
    })();

    inFlight.set(key, promise);
    return promise;
  }

  function paintSlot(slotEl, actionsEl, ctx) {
    const esc = ctx.esc || defaultEsc;
    const slug = resolveSlug(ctx);
    const period = ctx.period;
    const indicator = ctx.indicator;
    const slot = ctx.slot;
    const canManage = canMutateEvidence(ctx);
    const key = period ? cacheKey(slug, period.id) : "";
    const cached = key ? evidenceCache.get(key) : null;
    const sKey = slotKeyId(indicator.code, slot.key);
    const files = cached?.bySlot?.get(sKey) || [];
    const cKey = period ? collapseKey(period.id, indicator.code, slot.key) : sKey;
    const isCollapsed = collapsedSlots.has(cKey);

    const actionsTarget = actionsEl || null;
    const countText = !cached
      ? "..."
      : cached.error
        ? "!"
        : `${files.length} berkas`;

    const actionsHtml = `
      <span class="chip ${files.length > 0 ? "chip-emerald" : "chip-soft"} slot-count-chip">${esc(countText)}</span>
      ${
        canManage
          ? `<button type="button" class="btn btn-primary btn-sm" data-ev-upload>+ Upload</button>`
          : ""
      }
    `;

    if (actionsTarget) {
      actionsTarget.innerHTML = actionsHtml;
      actionsTarget.querySelector("[data-ev-upload]")?.addEventListener("click", () => {
        openUploadModal(ctx);
      });
    }

    if (!cached) {
      slotEl.innerHTML = `${!actionsTarget ? `<div class="slot-inline-actions">${actionsHtml}</div>` : ""}<div class="slot-placeholder">Memuat daftar bukti...</div>`;
      if (!actionsTarget) {
        slotEl.querySelector("[data-ev-upload]")?.addEventListener("click", () => {
          openUploadModal(ctx);
        });
      }
      return;
    }

    if (cached.error) {
      slotEl.innerHTML = `
        ${!actionsTarget ? `<div class="slot-inline-actions">${actionsHtml}</div>` : ""}
        <div class="slot-error-inline">${esc(cached.error)}</div>
      `;
      if (!actionsTarget) {
        slotEl.querySelector("[data-ev-upload]")?.addEventListener("click", () => {
          openUploadModal(ctx);
        });
      }
      return;
    }

    if (files.length === 0) {
      slotEl.innerHTML = `
        ${!actionsTarget ? `<div class="slot-inline-actions">${actionsHtml}</div>` : ""}
        <div class="slot-empty-inline">Belum ada berkas bukti.</div>
      `;
      if (!actionsTarget) {
        slotEl.querySelector("[data-ev-upload]")?.addEventListener("click", () => {
          openUploadModal(ctx);
        });
      }
      return;
    }

    slotEl.innerHTML = `
      ${!actionsTarget ? `<div class="slot-inline-actions">${actionsHtml}</div>` : ""}
      <button type="button" class="slot-toggle-btn" data-ev-toggle aria-expanded="${isCollapsed ? "false" : "true"}">
        <span aria-hidden="true">${isCollapsed ? "&#9656;" : "&#9662;"}</span>
        <span>${isCollapsed ? `Tampilkan ${files.length} berkas` : `Sembunyikan daftar berkas`}</span>
      </button>
      ${
        isCollapsed
          ? ""
          : `<ul class="slot-files-list">
               ${files
                 .map((ev, idx) => {
                   const validId = isValidDriveFileId(ev.drive_file_id);
                   const viewUrl = validId ? buildDriveViewUrl(ev.drive_file_id) : "";
                   const downloadUrl = validId ? buildDriveDownloadUrl(ev.drive_file_id) : "";
                   const extLabel = ev.ext || "FILE";
                   const copiedBadge = ev.copied_from_evidence_id
                     ? `<span class="chip chip-blue">Salinan</span>`
                     : "";
                   return `
                     <li class="slot-file-item">
                       <div class="slot-file-meta">
                         <span class="slot-file-idx">${idx + 1}</span>
                         <span class="slot-file-name" title="${esc(ev.original_filename || ev.display_name)}">${esc(ev.display_name)}</span>
                         <span class="chip chip-soft ext-badge">${esc(extLabel)}</span>
                         ${copiedBadge}
                       </div>
                       <div class="slot-file-actions">
                         ${
                           validId
                             ? `<button type="button" class="btn btn-secondary btn-sm" data-ev-preview="${esc(ev.id)}">Pratinjau</button>
                                <a class="btn btn-secondary btn-sm" href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer">Buka</a>
                                <a class="btn btn-secondary btn-sm" href="${esc(downloadUrl)}" target="_blank" rel="noopener noreferrer">Unduh</a>`
                             : `<span class="chip chip-red">ID Drive tidak valid</span>`
                         }
                         ${
                           canManage
                             ? `<button type="button" class="btn btn-secondary btn-sm" data-ev-update="${esc(ev.id)}">Update</button>
                                <button type="button" class="btn btn-danger-outline btn-sm" data-ev-delete="${esc(ev.id)}">Hapus</button>`
                             : ""
                         }
                       </div>
                     </li>
                   `;
                 })
                 .join("")}
             </ul>`
      }
    `;

    if (!actionsTarget) {
      slotEl.querySelector("[data-ev-upload]")?.addEventListener("click", () => {
        openUploadModal(ctx);
      });
    }

    slotEl.querySelector("[data-ev-toggle]")?.addEventListener("click", () => {
      if (collapsedSlots.has(cKey)) {
        collapsedSlots.delete(cKey);
      } else {
        collapsedSlots.add(cKey);
      }
      paintSlot(slotEl, actionsEl, ctx);
    });

    const fileById = new Map(files.map((f) => [f.id, f]));
    slotEl.querySelectorAll("[data-ev-preview]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = fileById.get(btn.getAttribute("data-ev-preview"));
        if (item) openPreviewModal(item, esc);
      });
    });
    slotEl.querySelectorAll("[data-ev-update]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = fileById.get(btn.getAttribute("data-ev-update"));
        if (item) openUpdateModal(item, ctx);
      });
    });
    slotEl.querySelectorAll("[data-ev-delete]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = fileById.get(btn.getAttribute("data-ev-delete"));
        if (item) openDeleteModal(item, ctx);
      });
    });
  }

  function renderEvidenceSlot(slotEl, ctx) {
    if (!slotEl || !ctx?.indicator || !ctx?.slot) return;
    const slug = resolveSlug(ctx);
    const periodId = ctx.period?.id;
    const actionsEl = ctx.actionsEl || null;
    mountedSlots.set(slotKeyId(ctx.indicator.code, ctx.slot.key), {
      slotEl,
      actionsEl,
      ctx,
    });
    paintSlot(slotEl, actionsEl, ctx);
    if (slug && periodId) {
      const k = cacheKey(slug, periodId);
      if (!evidenceCache.has(k) && !inFlight.has(k)) {
        loadEvidenceForPeriod(slug, periodId, ctx.apiFetch);
      }
    }
  }

  function openPreviewModal(evidence, esc = defaultEsc) {
    let previewUrl = "";
    let viewUrl = "";
    let downloadUrl = "";
    try {
      previewUrl = buildDrivePreviewUrl(evidence.drive_file_id);
      viewUrl = buildDriveViewUrl(evidence.drive_file_id);
      downloadUrl = buildDriveDownloadUrl(evidence.drive_file_id);
    } catch {
      openModalEl(
        "evidence-preview-modal",
        `
          <div class="modal-card">
            <div class="modal-header">
              <h2 class="modal-title">Pratinjau Bukti</h2>
              <button type="button" class="modal-close-btn" data-ev-modal-close aria-label="Tutup">&times;</button>
            </div>
            <div class="modal-body">
              <div class="form-error">ID berkas Google Drive tidak valid sehingga pratinjau tidak dapat dimuat.</div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" data-ev-modal-close>Tutup</button>
            </div>
          </div>
        `
      );
      return;
    }

    const modalEl = openModalEl(
      "evidence-preview-modal",
      `
        <div class="modal-card modal-card-wide modal-card-preview">
          <div class="preview-modal-header">
            <div class="preview-header-info">
              <h2 class="modal-title">${esc(evidence.display_name)}</h2>
              <div class="field-hint">${esc(evidence.original_filename || "")} &bull; ${esc(evidence.ext || "FILE")} &bull; ${esc(formatFileSize(evidence.file_size_bytes))}</div>
            </div>
            <div class="preview-header-actions">
              <a class="preview-header-btn" href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer">Buka Tab Baru</a>
              <a class="preview-header-btn preview-btn-download" href="${esc(downloadUrl)}" target="_blank" rel="noopener noreferrer">Unduh</a>
              <button type="button" class="preview-header-btn preview-btn-close" data-ev-modal-close aria-label="Tutup">&times; Tutup</button>
            </div>
          </div>
          <div class="preview-frame-wrap">
            <iframe
              class="preview-iframe"
              src="${esc(previewUrl)}"
              allow="autoplay"
              title="Pratinjau ${esc(evidence.display_name)}"
            ></iframe>
          </div>
        </div>
      `,
      `Pratinjau ${evidence.display_name}`
    );
    modalEl?.classList.add("preview-modal-root");
  }

  function openUploadModal(ctx) {
    if (uploadLock.isLocked()) {
      ctx?.showToast?.({
        message: "Sedang ada proses unggah/ganti berkas yang berjalan. Tunggu hingga selesai.",
        tone: "warning",
      });
      return;
    }
    const esc = ctx.esc || defaultEsc;
    const slug = resolveSlug(ctx);
    const { tenant, period, indicator, slot, apiFetch, showToast } = ctx;
    const isDriveConnected = tenant?.gdrive_status === "connected";
    let queuedItems = [];
    let isUploading = false;

    const modal = openModalEl(
      "evidence-upload-modal",
      `
        <div class="modal-card modal-card-medium">
          <div class="modal-header">
            <h2 class="modal-title">Upload Bukti — ${esc(indicator.code)} (${esc(slot.num)})</h2>
            <button type="button" class="modal-close-btn" data-ev-modal-close aria-label="Tutup">&times;</button>
          </div>
          <div class="modal-body">
            <p class="field-hint" style="margin:0 0 12px">${esc(slot.label)}</p>
            ${
              !isDriveConnected
                ? `<div class="banner banner-amber" style="margin-bottom:12px">
                     <div class="banner-body">
                       <div class="banner-title">Google Drive Belum Terhubung</div>
                       <div>Hubungkan akun Google Drive terlebih dahulu melalui menu <strong>Pengaturan Admin &rarr; Google Drive</strong> sebelum mengunggah berkas.</div>
                     </div>
                   </div>`
                : ""
            }
            <div id="ev-upload-err" class="form-error hidden"></div>
            <div class="field">
              <label for="ev-upload-files">Pilih Berkas Bukti (bisa lebih dari satu)</label>
              <input id="ev-upload-files" type="file" class="input" multiple accept="${esc(ACCEPT_ATTR)}" ${!isDriveConnected ? "disabled" : ""}>
              <div class="field-hint">Format didukung: PDF, JPG, PNG, WEBP, DOC/DOCX, XLS/XLSX, PPT/PPTX. Maksimal 50 MB per berkas. Berkas diunggah berurutan agar folder indikator tidak ganda.</div>
            </div>
            <div id="ev-upload-queue" class="upload-file-list"></div>
            <div id="ev-upload-overall" class="field-hint hidden" style="margin-top:8px"></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-ev-modal-close id="ev-upload-cancel">Tutup</button>
            <button type="button" class="btn btn-primary" id="ev-upload-submit" disabled>Unggah Berkas</button>
          </div>
        </div>
      `
    );
    if (!modal) return;

    const filesInput = modal.querySelector("#ev-upload-files");
    const queueBox = modal.querySelector("#ev-upload-queue");
    const errBox = modal.querySelector("#ev-upload-err");
    const overallBox = modal.querySelector("#ev-upload-overall");
    const submitBtn = modal.querySelector("#ev-upload-submit");

    function showErr(msg) {
      if (!errBox) return;
      if (!msg) {
        errBox.textContent = "";
        errBox.classList.add("hidden");
        return;
      }
      errBox.textContent = msg;
      errBox.classList.remove("hidden");
    }

    function renderQueue() {
      if (!queueBox) return;
      if (queuedItems.length === 0) {
        queueBox.innerHTML = "";
        if (submitBtn) submitBtn.disabled = true;
        return;
      }
      queueBox.innerHTML = queuedItems
        .map(
          (item, idx) => `
          <div class="upload-file-card" data-q-idx="${idx}">
            <div class="upload-file-head">
              <span class="upload-file-orig" title="${esc(item.file.name)}">${esc(item.file.name)}</span>
              <span class="field-hint">${esc(formatFileSize(item.file.size))}</span>
            </div>
            <div class="field" style="margin-bottom:8px">
              <label for="ev-name-${idx}">Nama Tampilan</label>
              <input
                id="ev-name-${idx}"
                type="text"
                class="input"
                maxlength="200"
                data-q-name="${idx}"
                value="${esc(item.displayName)}"
                ${isUploading || item.done ? "disabled" : ""}
              >
            </div>
            <div class="progress-track ${item.status ? "" : "hidden"}" data-q-track="${idx}">
              <div class="progress-fill" data-q-fill="${idx}" style="width:${item.progress}%"></div>
            </div>
            <div class="upload-file-status ${item.error ? "is-error" : item.done ? "is-done" : ""}" data-q-status="${idx}">
              ${esc(item.error || item.status || "")}
            </div>
          </div>
        `
        )
        .join("");

      queueBox.querySelectorAll("[data-q-name]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const i = Number(inp.getAttribute("data-q-name"));
          if (queuedItems[i]) {
            queuedItems[i].displayName = inp.value;
          }
        });
      });

      const pendingCount = queuedItems.filter((it) => !it.done).length;
      if (submitBtn) {
        submitBtn.disabled = !isDriveConnected || isUploading || pendingCount === 0;
        submitBtn.textContent =
          queuedItems.length > 1 ? `Unggah Semua (${pendingCount})` : "Unggah Berkas";
      }
    }

    function updateItemUi(idx, { status, progress, error, done }) {
      const item = queuedItems[idx];
      if (!item) return;
      if (status !== undefined) item.status = status;
      if (progress !== undefined) item.progress = progress;
      if (error !== undefined) item.error = error;
      if (done !== undefined) item.done = done;

      const track = queueBox?.querySelector(`[data-q-track="${idx}"]`);
      const fill = queueBox?.querySelector(`[data-q-fill="${idx}"]`);
      const statusEl = queueBox?.querySelector(`[data-q-status="${idx}"]`);
      if (track) track.classList.remove("hidden");
      if (fill && progress !== undefined) fill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
      if (statusEl) {
        statusEl.textContent = item.error || item.status || "";
        statusEl.className = `upload-file-status ${item.error ? "is-error" : item.done ? "is-done" : ""}`;
      }
    }

    filesInput?.addEventListener("change", () => {
      showErr("");
      const selected = Array.from(filesInput.files || []);
      const next = [];
      const errors = [];
      for (const file of selected) {
        const check = validateEvidenceFile(file);
        if (!check.ok) {
          errors.push(check.error);
          continue;
        }
        next.push({
          file,
          mimeType: check.mimeType,
          displayName: formatEvidenceDisplayName(file.name) || file.name,
          progress: 0,
          status: "",
          error: "",
          done: false,
        });
      }
      queuedItems = next;
      if (errors.length > 0) {
        showErr(errors.join(" "));
      }
      renderQueue();
    });

    submitBtn?.addEventListener("click", async () => {
      if (isUploading || uploadLock.isLocked() || !isDriveConnected) return;
      showErr("");

      const pendingIndices = queuedItems
        .map((it, idx) => (it.done ? -1 : idx))
        .filter((idx) => idx >= 0);
      if (pendingIndices.length === 0) return;

      for (const idx of pendingIndices) {
        if (!queuedItems[idx].displayName.trim()) {
          showErr(`Nama Tampilan wajib diisi untuk berkas ${queuedItems[idx].file.name}.`);
          return;
        }
      }

      if (!uploadLock.acquire("evidence-upload-modal")) return;
      isUploading = true;
      setModalLockedState(modal, true);
      if (filesInput) filesInput.disabled = true;
      if (submitBtn) submitBtn.disabled = true;
      renderQueue();
      if (overallBox) overallBox.classList.remove("hidden");

      let successCount = 0;
      let failCount = 0;
      let unexpectedErr = null;

      try {
        // Strict sequential upload so parallel calls never race to create duplicate indicator folders.
        for (let pos = 0; pos < pendingIndices.length; pos += 1) {
          const idx = pendingIndices[pos];
          const item = queuedItems[idx];
          if (overallBox) {
            overallBox.textContent = `Mengunggah berkas ${pos + 1} dari ${pendingIndices.length}...`;
          }
          updateItemUi(idx, { status: "Memulai...", progress: 2, error: "" });
          try {
            const result = await executeResumableEvidenceUpload({
              slug,
              apiFetch,
              file: item.file,
              mimeType: item.mimeType,
              initPayload: {
                periodId: period.id,
                purpose: "create",
                indicatorCode: indicator.code,
                slotKey: slot.key,
                displayName: item.displayName.trim(),
                filename: item.file.name,
                mimeType: item.mimeType,
                fileSize: item.file.size,
              },
              onStatus: (msg) => updateItemUi(idx, { status: msg }),
              onProgress: (loaded, total) => {
                const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
                updateItemUi(idx, { progress: pct });
              },
            });
            successCount += 1;
            updateItemUi(idx, {
              done: true,
              progress: 100,
              status:
                result.via === "chunk"
                  ? "Selesai (via proxy 4 MiB)"
                  : "Selesai diunggah",
            });
          } catch (err) {
            failCount += 1;
            updateItemUi(idx, {
              error: err?.message || "Gagal mengunggah berkas.",
            });
          }
        }

        if (successCount > 0) {
          await loadEvidenceForPeriod(slug, period.id, apiFetch, { force: true });
        }
      } catch (err) {
        unexpectedErr = err;
      } finally {
        isUploading = false;
        uploadLock.release("evidence-upload-modal");
        setModalLockedState(modal, false);
        if (filesInput) filesInput.disabled = !isDriveConnected;
      }

      if (unexpectedErr) {
        showErr(unexpectedErr?.message || "Terjadi kesalahan saat mengunggah berkas.");
        renderQueue();
      } else if (failCount === 0) {
        closeModalEl("evidence-upload-modal");
        showToast({
          message: `${successCount} berkas bukti berhasil diunggah.`,
          tone: "success",
        });
      } else {
        if (overallBox) {
          overallBox.textContent = `Selesai: ${successCount} berhasil, ${failCount} gagal.`;
        }
        showErr("Sebagian berkas gagal diunggah. Periksa pesan pada baris yang gagal.");
        renderQueue();
      }
    });
  }

  function openUpdateModal(evidence, ctx) {
    if (uploadLock.isLocked()) {
      ctx?.showToast?.({
        message: "Sedang ada proses unggah/ganti berkas yang berjalan. Tunggu hingga selesai.",
        tone: "warning",
      });
      return;
    }
    const esc = ctx.esc || defaultEsc;
    const slug = resolveSlug(ctx);
    const { tenant, period, apiFetch, showToast } = ctx;
    const isDriveConnected = tenant?.gdrive_status === "connected";
    const ownerDiffers =
      isDriveConnected &&
      Boolean(evidence.owner_gdrive_email) &&
      !emailsMatch(evidence.owner_gdrive_email, tenant?.gdrive_email);
    let selectedFile = null;
    let selectedMime = "";
    let isSubmitting = false;

    const modal = openModalEl(
      "evidence-update-modal",
      `
        <div class="modal-card modal-card-medium">
          <div class="modal-header">
            <h2 class="modal-title">Update / Ganti Berkas Bukti</h2>
            <button type="button" class="modal-close-btn" data-ev-modal-close aria-label="Tutup">&times;</button>
          </div>
          <form id="ev-update-form" class="modal-body">
            <div id="ev-update-err" class="form-error hidden"></div>
            <div class="panel" style="background:var(--surface-soft);box-shadow:none;margin:0 0 12px;padding:12px">
              <div style="font-size:12px;font-weight:700;color:var(--slate-500);text-transform:uppercase">Berkas Saat Ini</div>
              <div style="font-weight:700;margin-top:2px">${esc(evidence.original_filename || evidence.display_name)}</div>
              <div class="field-hint">${esc(evidence.ext || "FILE")} &bull; ${esc(formatFileSize(evidence.file_size_bytes))}</div>
            </div>
            ${
              ownerDiffers
                ? `<div class="banner banner-amber" style="margin-bottom:12px">
                     <div class="banner-body">
                       <div class="banner-title">Berkas dari Akun Google Sebelumnya</div>
                       <div>Berkas ini berada di akun <strong>${esc(evidence.owner_gdrive_email)}</strong>. Mengubah nama hanya memperbarui portal; mengganti berkas akan mengunggah berkas baru ke akun Drive saat ini (${esc(tenant.gdrive_email || "-")}).</div>
                     </div>
                   </div>`
                : ""
            }
            <div class="field">
              <label for="ev-update-display-name">Nama Tampilan *</label>
              <input id="ev-update-display-name" type="text" class="input" maxlength="200" required value="${esc(evidence.display_name)}">
              <div class="field-hint">Nama tampilan lama dipertahankan secara otomatis saat mengganti berkas.</div>
            </div>
            <div class="field">
              <label for="ev-update-file">Ganti Berkas (Opsional)</label>
              <input id="ev-update-file" type="file" class="input" accept="${esc(ACCEPT_ATTR)}" ${!isDriveConnected ? "disabled" : ""}>
              ${
                !isDriveConnected
                  ? `<div class="field-hint">Google Drive belum terhubung. Anda tetap dapat mengubah Nama Tampilan di portal.</div>`
                  : `<div class="field-hint">Biarkan kosong bila hanya ingin mengubah Nama Tampilan.</div>`
              }
            </div>
            <div id="ev-update-newfile-box" class="hidden upload-file-card" style="margin-bottom:12px">
              <div class="upload-file-head">
                <span class="upload-file-orig" id="ev-update-newfile-name"></span>
                <span class="field-hint" id="ev-update-newfile-size"></span>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                <button type="button" class="btn btn-amber btn-sm" id="ev-use-new-filename">Pakai nama file baru</button>
                <button type="button" class="btn btn-secondary btn-sm" id="ev-clear-new-file">Batal ganti berkas</button>
              </div>
            </div>
            <div id="ev-update-progress-wrap" class="hidden">
              <div class="progress-track">
                <div class="progress-fill" id="ev-update-progress-fill" style="width:0%"></div>
              </div>
              <div class="upload-file-status" id="ev-update-progress-status"></div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" data-ev-modal-close>Batal</button>
              <button type="submit" class="btn btn-primary" id="ev-update-submit">Simpan Perubahan</button>
            </div>
          </form>
        </div>
      `
    );
    if (!modal) return;

    const form = modal.querySelector("#ev-update-form");
    const errBox = modal.querySelector("#ev-update-err");
    const nameInput = modal.querySelector("#ev-update-display-name");
    const fileInput = modal.querySelector("#ev-update-file");
    const newFileBox = modal.querySelector("#ev-update-newfile-box");
    const newFileNameEl = modal.querySelector("#ev-update-newfile-name");
    const newFileSizeEl = modal.querySelector("#ev-update-newfile-size");
    const useNewNameBtn = modal.querySelector("#ev-use-new-filename");
    const clearNewFileBtn = modal.querySelector("#ev-clear-new-file");
    const progressWrap = modal.querySelector("#ev-update-progress-wrap");
    const progressFill = modal.querySelector("#ev-update-progress-fill");
    const progressStatus = modal.querySelector("#ev-update-progress-status");
    const submitBtn = modal.querySelector("#ev-update-submit");

    function showErr(msg) {
      if (!errBox) return;
      if (!msg) {
        errBox.textContent = "";
        errBox.classList.add("hidden");
        return;
      }
      errBox.textContent = msg;
      errBox.classList.remove("hidden");
    }

    fileInput?.addEventListener("change", () => {
      showErr("");
      const f = fileInput.files?.[0] || null;
      if (!f) {
        selectedFile = null;
        selectedMime = "";
        newFileBox?.classList.add("hidden");
        return;
      }
      const check = validateEvidenceFile(f);
      if (!check.ok) {
        selectedFile = null;
        selectedMime = "";
        fileInput.value = "";
        newFileBox?.classList.add("hidden");
        showErr(check.error);
        return;
      }
      selectedFile = f;
      selectedMime = check.mimeType;
      if (newFileNameEl) newFileNameEl.textContent = f.name;
      if (newFileSizeEl) newFileSizeEl.textContent = formatFileSize(f.size);
      newFileBox?.classList.remove("hidden");
      // Preserve existing display_name by default!
    });

    useNewNameBtn?.addEventListener("click", () => {
      if (selectedFile && nameInput) {
        nameInput.value = formatEvidenceDisplayName(selectedFile.name) || selectedFile.name;
        nameInput.focus();
      }
    });

    clearNewFileBtn?.addEventListener("click", () => {
      selectedFile = null;
      selectedMime = "";
      if (fileInput) fileInput.value = "";
      newFileBox?.classList.add("hidden");
    });

    form?.addEventListener("submit", async (evt) => {
      evt.preventDefault();
      if (isSubmitting || uploadLock.isLocked()) return;
      showErr("");
      const displayName = nameInput?.value.trim() || "";
      if (!displayName) {
        showErr("Nama Tampilan wajib diisi.");
        return;
      }

      if (!uploadLock.acquire("evidence-update-modal")) return;
      isSubmitting = true;
      setModalLockedState(modal, true);
      if (submitBtn) submitBtn.disabled = true;
      if (fileInput) fileInput.disabled = true;
      if (nameInput) nameInput.disabled = true;
      if (useNewNameBtn) useNewNameBtn.disabled = true;
      if (clearNewFileBtn) clearNewFileBtn.disabled = true;

      let toastPayload = null;
      let submitErr = null;
      try {
        if (!selectedFile) {
          const res = await apiFetch(
            `/api/m/${encodeURIComponent(slug)}/evidence/${encodeURIComponent(evidence.id)}`,
            {
              method: "PATCH",
              json: { displayName },
            }
          );
          await loadEvidenceForPeriod(slug, period.id, apiFetch, { force: true });
          toastPayload = {
            message: res.driveNote || "Nama bukti berhasil diperbarui.",
            tone: res.driveNote ? "warning" : "success",
          };
        } else {
          progressWrap?.classList.remove("hidden");
          const result = await executeResumableEvidenceUpload({
            slug,
            apiFetch,
            file: selectedFile,
            mimeType: selectedMime,
            initPayload: {
              periodId: period.id,
              purpose: "replace",
              targetEvidenceId: evidence.id,
              indicatorCode: evidence.indicator_code,
              slotKey: evidence.slot_key,
              displayName,
              filename: selectedFile.name,
              mimeType: selectedMime,
              fileSize: selectedFile.size,
            },
            onStatus: (msg) => {
              if (progressStatus) progressStatus.textContent = msg;
            },
            onProgress: (loaded, total) => {
              const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
              if (progressFill) progressFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
            },
          });
          await loadEvidenceForPeriod(slug, period.id, apiFetch, { force: true });
          toastPayload = {
            message:
              result.via === "chunk"
                ? "Berkas bukti berhasil diganti (via proxy 4 MiB)."
                : "Berkas bukti berhasil diganti.",
            tone: "success",
          };
        }
      } catch (err) {
        submitErr = err;
      } finally {
        isSubmitting = false;
        uploadLock.release("evidence-update-modal");
        setModalLockedState(modal, false);
        if (submitBtn) submitBtn.disabled = false;
        if (fileInput) fileInput.disabled = !isDriveConnected;
        if (nameInput) nameInput.disabled = false;
        if (useNewNameBtn) useNewNameBtn.disabled = false;
        if (clearNewFileBtn) clearNewFileBtn.disabled = false;
      }

      if (submitErr) {
        showErr(submitErr?.message || "Gagal memperbarui bukti.");
      } else {
        closeModalEl("evidence-update-modal");
        if (toastPayload) showToast(toastPayload);
      }
    });
  }

  function openDeleteModal(evidence, ctx) {
    const esc = ctx.esc || defaultEsc;
    const slug = resolveSlug(ctx);
    const { tenant, period, apiFetch, showToast } = ctx;
    const isDriveConnected = tenant?.gdrive_status === "connected";
    const ownerDiffers =
      isDriveConnected &&
      Boolean(evidence.owner_gdrive_email) &&
      !emailsMatch(evidence.owner_gdrive_email, tenant?.gdrive_email);

    const modal = openModalEl(
      "evidence-delete-modal",
      `
        <div class="modal-card">
          <div class="modal-header">
            <h2 class="modal-title">Hapus Bukti?</h2>
            <button type="button" class="modal-close-btn" data-ev-modal-close aria-label="Tutup">&times;</button>
          </div>
          <div class="modal-body">
            <div id="ev-delete-err" class="form-error hidden"></div>
            <p style="margin:0 0 10px;font-size:13.5px">
              Yakin ingin menghapus bukti <strong>${esc(evidence.display_name)}</strong>
              (${esc(evidence.original_filename || evidence.ext || "berkas")})?
            </p>
            <p class="field-hint" style="margin:0">
              ${
                !isDriveConnected
                  ? "Google Drive sedang tidak terhubung: bukti akan dilepas dari portal dan berkas asli tetap berada di Google Drive."
                  : ownerDiffers
                    ? "Berkas berada pada akun Google sebelumnya: bukti akan dilepas dari portal dan berkas asli tetap berada di akun Drive lama."
                    : "Jika berkas masih dirujuk oleh periode lain, berkas asli tidak akan dipindahkan ke Sampah Google Drive."
              }
            </p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-ev-modal-close>Batal</button>
            <button type="button" class="btn btn-danger" id="ev-delete-confirm">Ya, Hapus Bukti</button>
          </div>
        </div>
      `,
      "Konfirmasi Hapus Bukti"
    );
    if (!modal) return;

    const confirmBtn = modal.querySelector("#ev-delete-confirm");
    const errBox = modal.querySelector("#ev-delete-err");

    confirmBtn?.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      errBox?.classList.add("hidden");
      try {
        const res = await apiFetch(
          `/api/m/${encodeURIComponent(slug)}/evidence/${encodeURIComponent(evidence.id)}`,
          { method: "DELETE" }
        );
        await loadEvidenceForPeriod(slug, period.id, apiFetch, { force: true });
        closeModalEl("evidence-delete-modal");
        showToast({
          message: res.driveNote || "Bukti berhasil dihapus.",
          tone: res.driveNote ? "warning" : "success",
        });
      } catch (err) {
        if (errBox) {
          errBox.textContent = err?.message || "Gagal menghapus bukti.";
          errBox.classList.remove("hidden");
        }
        confirmBtn.disabled = false;
      }
    });
  }

  function renderDriveSettingsTab(target, ctx) {
    const esc = ctx.esc || defaultEsc;
    const hooks = resolveHooks();
    const portalState = typeof hooks.getState === "function" ? hooks.getState() : null;
    const tenant = ctx.tenant || {};
    const slug = resolveSlug({ ...ctx, tenant });
    const apiFetch = ctx.apiFetch;
    const showToast = ctx.showToast;
    const refreshData = ctx.refreshData;
    const subExpired = Boolean(
      ctx.subscriptionExpired ?? portalState?.subscriptionExpired ?? tenant.subscriptionExpired
    );
    const disabledAttr = subExpired ? "disabled" : "";
    const status = String(tenant.gdrive_status || "disconnected").toLowerCase();
    const isConnected = status === "connected";
    const isError = status === "error";
    const statusLabel = isConnected
      ? "Terhubung"
      : isError
        ? "Gangguan Koneksi"
        : "Belum Terhubung";
    const statusChipClass = isConnected
      ? "chip-emerald"
      : isError
        ? "chip-red"
        : "chip-soft";
    const folderUrl = buildDriveFolderUrl(tenant.gdrive_root_folder_id || "");

    target.innerHTML = `
      <div class="drive-status-card">
        <div class="drive-status-head">
          <div>
            <div style="font-size:12px;font-weight:700;color:var(--slate-500);text-transform:uppercase;margin-bottom:4px">Status Koneksi Google Drive</div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="chip ${statusChipClass}">${esc(statusLabel)}</span>
              ${
                tenant.gdrive_email
                  ? `<strong style="font-size:13.5px;color:var(--text-main)">${esc(tenant.gdrive_email)}</strong>`
                  : `<span class="field-hint">Belum ada akun Google tertaut.</span>`
              }
            </div>
          </div>
          ${
            folderUrl
              ? `<a class="btn btn-secondary btn-sm" href="${esc(folderUrl)}" target="_blank" rel="noopener noreferrer">Buka Folder Root Drive</a>`
              : ""
          }
        </div>

        <div class="drive-meta-grid">
          <div>
            <div class="field-hint">Terakhir Terhubung</div>
            <div style="font-weight:700;font-size:13px">${esc(formatDateTime(tenant.gdrive_connected_at))}</div>
          </div>
          <div>
            <div class="field-hint">ID Folder Root</div>
            <div style="font-weight:700;font-size:13px;word-break:break-all">${esc(tenant.gdrive_root_folder_id || "-")}</div>
          </div>
        </div>
      </div>

      ${
        isConnected || (isError && Boolean(tenant.gdrive_email))
          ? `<div class="banner banner-amber" style="margin-bottom:14px">
               <div class="banner-body">
                 <div class="banner-title">Peringatan Ganti Akun Google Drive</div>
                 <div>Menghubungkan ulang dengan email yang sama akan memakai ulang folder yang sudah ada. Jika Anda mengganti ke akun Google berbeda, sistem akan membuat folder root baru sementara berkas lama tetap berada di akun sebelumnya.</div>
               </div>
             </div>`
          : `<div class="banner banner-blue" style="margin-bottom:14px">
               <div class="banner-body">
                 <div class="banner-title">Penyimpanan Bukti di Google Drive Madrasah</div>
                 <div>Gunakan akun Google yang mengizinkan berbagi tautan (<em>siapa saja yang memiliki link</em>) agar Asesor dapat melihat pratinjau berkas secara langsung.</div>
               </div>
             </div>`
      }

      <div class="row-actions" style="margin-bottom:14px">
        <button type="button" class="btn btn-primary" id="btn-gdrive-connect" ${disabledAttr}>
          ${isConnected ? "Ganti Akun Google Drive" : isError ? "Hubungkan Ulang Google Drive" : "Hubungkan Google Drive"}
        </button>
        ${
          isConnected || isError
            ? `<button type="button" class="btn btn-secondary" id="btn-gdrive-test">Uji Koneksi</button>`
            : ""
        }
        ${
          isConnected || isError
            ? `<button type="button" class="btn btn-danger-outline" id="btn-gdrive-disconnect" ${disabledAttr}>Putuskan Koneksi</button>`
            : ""
        }
      </div>

      <div id="gdrive-test-result" class="hidden"></div>
    `;

    const oauthStartUrl = `/api/m/${encodeURIComponent(slug)}/gdrive/oauth/start`;
    target.querySelector("#btn-gdrive-connect")?.addEventListener("click", () => {
      if (subExpired) return;
      if (!tenant.gdrive_email) {
        window.location.assign(oauthStartUrl);
        return;
      }
      const modal = openModalEl(
        "evidence-delete-modal",
        `
          <div class="modal-card">
            <div class="modal-header">
              <h2 class="modal-title">Hubungkan Ulang / Ganti Akun Drive</h2>
              <button type="button" class="modal-close-btn" data-ev-modal-close aria-label="Tutup">&times;</button>
            </div>
            <div class="modal-body">
              <p style="margin:0 0 10px;font-size:13.5px">
                Akun saat ini: <strong>${esc(tenant.gdrive_email || "-")}</strong>.
              </p>
              <p class="field-hint" style="margin:0">
                Jika Anda memilih email yang sama, folder yang ada tetap digunakan tanpa duplikasi. Jika Anda memilih akun Google berbeda, folder root baru akan dibuat dan berkas lama tetap tersimpan di akun sebelumnya.
              </p>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" data-ev-modal-close>Batal</button>
              <button type="button" class="btn btn-primary" id="btn-confirm-gdrive-oauth">Lanjutkan ke Google</button>
            </div>
          </div>
        `,
        "Hubungkan Ulang / Ganti Akun Drive"
      );
      modal?.querySelector("#btn-confirm-gdrive-oauth")?.addEventListener("click", () => {
        window.location.assign(oauthStartUrl);
      });
    });

    const resultBox = target.querySelector("#gdrive-test-result");
    target.querySelector("#btn-gdrive-test")?.addEventListener("click", async (evt) => {
      const btn = evt.currentTarget;
      if (!resultBox) return;
      btn.disabled = true;
      resultBox.className = "banner banner-blue";
      resultBox.innerHTML = `<div class="banner-body">Sedang menguji token, folder root, dan izin berbagi tautan Google Drive...</div>`;
      try {
        const res = await apiFetch(`/api/m/${encodeURIComponent(slug)}/gdrive/test`, {
          method: "POST",
        });
        resultBox.className = "banner banner-emerald";
        resultBox.innerHTML = `
          <div class="banner-body">
            <div class="banner-title">Uji Koneksi Berhasil</div>
            <div>Akun <strong>${esc(res.email || tenant.gdrive_email || "-")}</strong> terhubung, folder root valid, dan izin berbagi tautan publik berfungsi.</div>
          </div>
        `;
        showToast({ message: "Uji koneksi Google Drive berhasil.", tone: "success" });
      } catch (err) {
        const isRestricted = err?.code === "GDRIVE_RESTRICTED_DOMAIN" || err?.data?.restrictedDomain;
        const isInvalidGrant = err?.code === "GDRIVE_INVALID_GRANT";
        const errMessage = err?.message || "Gagal menguji koneksi Google Drive.";
        const errHtml = `
          <div class="banner-body">
            <div class="banner-title">${esc(
              isRestricted
                ? "Domain Google Workspace Membatasi Berbagi Tautan"
                : "Uji Koneksi Gagal"
            )}</div>
            <div>${esc(errMessage)}</div>
            ${
              isRestricted
                ? `<div class="field-hint" style="margin-top:6px;color:inherit">Saran: Hubungkan akun Google pribadi atau akun Workspace yang mengizinkan opsi berbagi <em>siapa saja yang memiliki link</em>.</div>`
                : ""
            }
          </div>
        `;
        resultBox.className = "banner banner-red";
        resultBox.innerHTML = errHtml;
        if (isInvalidGrant) {
          showToast({ message: errMessage, tone: "error" });
          if (typeof refreshData === "function") {
            await refreshData({ preserveView: true });
            const freshResultBox = document.getElementById("gdrive-test-result");
            if (freshResultBox) {
              freshResultBox.className = "banner banner-red";
              freshResultBox.innerHTML = errHtml;
            }
          }
        }
      } finally {
        btn.disabled = false;
      }
    });

    target.querySelector("#btn-gdrive-disconnect")?.addEventListener("click", () => {
      if (subExpired) return;
      const modal = openModalEl(
        "evidence-delete-modal",
        `
          <div class="modal-card">
            <div class="modal-header">
              <h2 class="modal-title">Putuskan Koneksi Google Drive?</h2>
              <button type="button" class="modal-close-btn" data-ev-modal-close aria-label="Tutup">&times;</button>
            </div>
            <div class="modal-body">
              <p style="margin:0 0 10px;font-size:13.5px">
                Koneksi Google Drive untuk madrasah ini akan diputus tanpa mencabut izin Google bagi madrasah lain di akun yang sama.
              </p>
              <p class="field-hint" style="margin:0">
                Tautan bukti yang sudah terunggah tetap dapat dilihat. Anda masih dapat mengubah nama atau melepas tautan bukti dari portal.
              </p>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" data-ev-modal-close>Batal</button>
              <button type="button" class="btn btn-danger" id="btn-confirm-gdrive-disconnect">Ya, Putuskan</button>
            </div>
          </div>
        `,
        "Putuskan Koneksi Google Drive?"
      );
      const confirmDisconnectBtn = modal?.querySelector("#btn-confirm-gdrive-disconnect");
      confirmDisconnectBtn?.addEventListener("click", async () => {
        if (confirmDisconnectBtn.disabled) return;
        confirmDisconnectBtn.disabled = true;
        try {
          await apiFetch(`/api/m/${encodeURIComponent(slug)}/gdrive/disconnect`, {
            method: "POST",
          });
          closeModalEl("evidence-delete-modal");
          showToast({ message: "Koneksi Google Drive berhasil diputus.", tone: "success" });
          if (typeof refreshData === "function") {
            await refreshData({ preserveView: true });
          }
        } catch (err) {
          confirmDisconnectBtn.disabled = false;
          showToast({
            message: err?.message || "Gagal memutuskan koneksi Google Drive.",
            tone: "error",
          });
        }
      });
    });
  }

  function openCopyEvidenceModal(ctx) {
    const esc = ctx.esc || defaultEsc;
    const hooks = resolveHooks();
    const portalState = typeof hooks.getState === "function" ? hooks.getState() : null;
    const tenant = ctx.tenant || {};
    const slug = resolveSlug({ ...ctx, tenant });
    const targetPeriod = ctx.targetPeriod;
    const periods = Array.isArray(ctx.periods) ? ctx.periods : [];
    const sourcePeriods = periods.filter((p) => targetPeriod && p.id !== targetPeriod.id);
    const subExpired = Boolean(
      ctx.subscriptionExpired ?? portalState?.subscriptionExpired ?? tenant.subscriptionExpired
    );
    const isTargetLocked = !targetPeriod || targetPeriod.is_locked === 1;

    const modal = openModalEl(
      "copy-evidence-modal",
      `
        <div class="modal-card modal-card-medium">
          <div class="modal-header">
            <h2 class="modal-title">Salin Bukti dari Periode Lalu</h2>
            <button type="button" class="modal-close-btn" data-ev-modal-close aria-label="Tutup">&times;</button>
          </div>
          <form id="copy-evidence-form" class="modal-body">
            <div id="copy-ev-err" class="form-error hidden"></div>
            <div id="copy-ev-result" class="hidden" style="margin-bottom:12px"></div>
            <div class="field">
              <label>Periode Tujuan</label>
              <div class="copy-target-box">
                <strong>${esc(targetPeriod?.label || "-")}</strong>
                ${
                  isTargetLocked
                    ? `<span class="chip chip-amber">Terkunci</span>`
                    : `<span class="chip chip-emerald">Siap Menerima Salinan</span>`
                }
              </div>
            </div>
            ${
              isTargetLocked
                ? `<div class="banner banner-amber" style="margin-bottom:12px">
                     <div class="banner-body">Periode tujuan sedang terkunci. Buka kunci terlebih dahulu sebelum menyalin bukti.</div>
                   </div>`
                : ""
            }
            ${
              sourcePeriods.length === 0
                ? `<div class="banner banner-blue" style="margin-bottom:12px">
                     <div class="banner-body">Minimal diperlukan 2 periode PKKM untuk menyalin bukti dari periode lain.</div>
                   </div>`
                : `
                <div class="field">
                  <label for="copy-source-period">Periode Sumber *</label>
                  <select id="copy-source-period" class="select" required ${isTargetLocked || subExpired ? "disabled" : ""}>
                    ${sourcePeriods
                      .map(
                        (p) =>
                          `<option value="${esc(p.id)}">${esc(p.label)}${p.year_label ? ` (${esc(p.year_label)})` : ""}</option>`
                      )
                      .join("")}
                  </select>
                </div>
                <div class="field">
                  <label>Pilih Bagian yang Disalin</label>
                  <div class="parts-checkbox-grid">
                    ${PART_LABELS.map(
                      (part) => `
                        <label class="checkbox-row">
                          <input type="checkbox" class="copy-part-chk" value="${esc(part.id)}" checked ${isTargetLocked || subExpired ? "disabled" : ""}>
                          <span>${esc(part.label)}</span>
                        </label>
                      `
                    ).join("")}
                  </div>
                  <div class="field-hint">Metadata bukti disalin tanpa menduplikasi berkas di Google Drive. Berkas yang sudah ada di slot tujuan akan dilewati otomatis.</div>
                </div>`
            }
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" data-ev-modal-close>Tutup</button>
              <button
                type="submit"
                class="btn btn-primary"
                id="copy-ev-submit"
                ${sourcePeriods.length === 0 || isTargetLocked || subExpired ? "disabled" : ""}
              >Salin Bukti</button>
            </div>
          </form>
        </div>
      `
    );
    if (!modal) return;

    const form = modal.querySelector("#copy-evidence-form");
    const errBox = modal.querySelector("#copy-ev-err");
    const resultBox = modal.querySelector("#copy-ev-result");
    const submitBtn = modal.querySelector("#copy-ev-submit");

    form?.addEventListener("submit", async (evt) => {
      evt.preventDefault();
      if (!targetPeriod || isTargetLocked || subExpired || sourcePeriods.length === 0) return;

      errBox?.classList.add("hidden");
      resultBox?.classList.add("hidden");
      const sourcePeriodId = modal.querySelector("#copy-source-period")?.value || "";
      const checkedParts = Array.from(modal.querySelectorAll(".copy-part-chk:checked")).map(
        (el) => el.value
      );
      if (checkedParts.length === 0) {
        if (errBox) {
          errBox.textContent = "Pilih minimal satu Bagian untuk disalin.";
          errBox.classList.remove("hidden");
        }
        return;
      }

      const payload = { sourcePeriodId };
      if (checkedParts.length < PART_LABELS.length) {
        payload.parts = checkedParts;
      }

      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await ctx.apiFetch(
          `/api/m/${encodeURIComponent(slug)}/periods/${encodeURIComponent(targetPeriod.id)}/copy-evidence`,
          { method: "POST", json: payload }
        );
        await loadEvidenceForPeriod(slug, targetPeriod.id, ctx.apiFetch, { force: true });
        if (typeof ctx.refreshData === "function") {
          await ctx.refreshData({ preserveView: true });
        }
        const summaryMsg = `Salin bukti selesai: ${res.copiedCount ?? 0} disalin, ${res.skippedCount ?? 0} dilewati (duplikat).`;
        if (resultBox) {
          resultBox.className = "banner banner-emerald";
          resultBox.innerHTML = `<div class="banner-body"><strong>${esc(summaryMsg)}</strong></div>`;
        }
        ctx.showToast({ message: summaryMsg, tone: "success" });
      } catch (err) {
        if (errBox) {
          errBox.textContent = err?.message || "Gagal menyalin bukti dari periode sumber.";
          errBox.classList.remove("hidden");
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  const hooks = (window.PKKM_PORTAL_HOOKS = window.PKKM_PORTAL_HOOKS || {});
  hooks.clearEvidenceCache = clearEvidenceCache;
  hooks.refreshEvidence = (slug, periodId, apiFetch) =>
    loadEvidenceForPeriod(slug, periodId, apiFetch, { force: true });

  if (typeof hooks.registerEvidenceRenderer === "function") {
    hooks.registerEvidenceRenderer(renderEvidenceSlot);
  } else {
    hooks.evidenceRenderer = renderEvidenceSlot;
  }

  if (typeof hooks.registerDriveSettingsTab === "function") {
    hooks.registerDriveSettingsTab(renderDriveSettingsTab);
  } else {
    hooks.driveSettingsTab = renderDriveSettingsTab;
  }

  if (typeof hooks.registerCopyEvidenceHandler === "function") {
    hooks.registerCopyEvidenceHandler(openCopyEvidenceModal);
  } else {
    hooks.copyEvidenceHandler = openCopyEvidenceModal;
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  initBrowserModule();
}
