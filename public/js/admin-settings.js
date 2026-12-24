// Buyer Admin Settings module (5 tabs: Profil & Logo, Periode PKKM, Google Drive, Akun & Akses, Ekspor & Audit)
// Strict CSP: zero inline scripts or inline event attributes.

const SETTINGS_TABS = [
  { id: "profile", label: "Profil & Logo Madrasah" },
  { id: "periods", label: "Periode PKKM" },
  { id: "drive", label: "Google Drive" },
  { id: "accounts", label: "Akun & Akses" },
  { id: "export", label: "Ekspor & Log Aktivitas" },
];

function isSafeHttpUrl(raw) {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw.trim());
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.length > 0;
  } catch {
    return false;
  }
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

function formatModeLabel(mode) {
  return mode === "4_tahunan" ? "4 Tahunan (108 Indikator)" : "Tahunan (95 Indikator)";
}

function parseDetailsSummary(detailsJson) {
  if (!detailsJson || detailsJson === "{}") return "-";
  try {
    const obj = typeof detailsJson === "string" ? JSON.parse(detailsJson) : detailsJson;
    if (!obj || typeof obj !== "object") return "-";
    return Object.entries(obj)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(" | ");
  } catch {
    return String(detailsJson).slice(0, 120);
  }
}

export function renderAdminSettings(container, ctx) {
  const {
    esc,
    slug,
    state,
    hooks,
    apiFetch,
    showToast,
    openModal,
    closeModal,
    refreshData,
    logoMarkup,
    bindLogoFallbacks,
  } = ctx;

  const tenant = state.tenant || {};
  const disabledAttr = state.subscriptionExpired ? "disabled" : "";
  const activeTab = SETTINGS_TABS.some((t) => t.id === state.settingsTab)
    ? state.settingsTab
    : "profile";
  state.settingsTab = activeTab;

  container.innerHTML = `
    <div class="panel">
      <div class="part-header">
        <div>
          <h1 class="part-title">Pengaturan Admin Madrasah</h1>
          <p class="part-subtitle">Kelola identitas madrasah, logo ganda, periode PKKM multi-tahun, akun penilai, dan cadangan data.</p>
        </div>
      </div>
      <div class="tabs" role="tablist" aria-label="Tab pengaturan admin">
        ${SETTINGS_TABS.map(
          (tab) => `
          <button
            type="button"
            role="tab"
            class="tab-btn ${tab.id === activeTab ? "active" : ""}"
            aria-selected="${tab.id === activeTab ? "true" : "false"}"
            data-settings-tab="${esc(tab.id)}"
          >${esc(tab.label)}</button>`
        ).join("")}
      </div>
      <div id="settings-tab-body"></div>
    </div>
  `;

  container.querySelectorAll("[data-settings-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.settingsTab = btn.getAttribute("data-settings-tab") || "profile";
      renderAdminSettings(container, ctx);
    });
  });

  const bodyEl = container.querySelector("#settings-tab-body");
  if (!bodyEl) return;

  if (activeTab === "profile") {
    renderProfileTab(bodyEl);
  } else if (activeTab === "periods") {
    renderPeriodsTab(bodyEl);
  } else if (activeTab === "drive") {
    renderDriveTab(bodyEl);
  } else if (activeTab === "accounts") {
    renderAccountsTab(bodyEl);
  } else if (activeTab === "export") {
    renderExportTab(bodyEl);
  }

  function renderProfileTab(target) {
    const refs = Array.isArray(tenant.reference_links) ? tenant.reference_links : [];
    const schoolAssetId = tenant.current_school_logo_asset_id || null;
    const pkkmAssetId = tenant.current_pkkm_logo_asset_id || null;

    target.innerHTML = `
      <div class="logo-editor-grid">
        <div class="logo-card">
          <div class="logo-preview">${logoMarkup("school", schoolAssetId, "Logo Madrasah")}</div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:800;font-size:13.5px;margin-bottom:3px">Logo Sekolah / Madrasah</div>
            <div class="field-hint" style="margin-bottom:8px">PNG, JPG, atau WEBP (maks. 512 KB).</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <input type="file" id="upload-school-logo" accept="image/png,image/jpeg,image/webp" class="hidden" ${disabledAttr}>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-pick-school-logo" ${disabledAttr}>Unggah Logo</button>
            </div>
          </div>
        </div>
        <div class="logo-card">
          <div class="logo-preview">${logoMarkup("pkkm", pkkmAssetId, "Logo PKKM")}</div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:800;font-size:13.5px;margin-bottom:3px">Logo PKKM</div>
            <div class="field-hint" style="margin-bottom:8px">PNG, JPG, atau WEBP (maks. 512 KB).</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <input type="file" id="upload-pkkm-logo" accept="image/png,image/jpeg,image/webp" class="hidden" ${disabledAttr}>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-pick-pkkm-logo" ${disabledAttr}>Unggah Logo</button>
            </div>
          </div>
        </div>
      </div>

      <label class="checkbox-row" style="margin-bottom:18px">
        <input type="checkbox" id="chk-apply-logo-active" checked ${disabledAttr}>
        <span>Terapkan ke periode aktif (jika tidak terkunci). Periode terkunci &amp; arsip lama tetap aman.</span>
      </label>

      <form id="form-tenant-profile">
        <div id="profile-form-err" class="form-error hidden"></div>
        <div class="form-grid">
          <div class="field">
            <label for="prof-name">Nama Madrasah *</label>
            <input id="prof-name" class="input" required value="${esc(tenant.name || "")}" ${disabledAttr}>
          </div>
          <div class="field">
            <label for="prof-level">Jenjang</label>
            <select id="prof-level" class="select" ${disabledAttr}>
              ${["", "RA", "MI", "MTs", "MA", "Lainnya"]
                .map(
                  (lvl) =>
                    `<option value="${esc(lvl)}" ${tenant.level === lvl ? "selected" : ""}>${esc(
                      lvl || "-- Pilih Jenjang --"
                    )}</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="field">
            <label for="prof-npsn">NPSN</label>
            <input id="prof-npsn" class="input" value="${esc(tenant.npsn || "")}" ${disabledAttr}>
          </div>
          <div class="field">
            <label for="prof-nsm">NSM</label>
            <input id="prof-nsm" class="input" value="${esc(tenant.nsm || "")}" ${disabledAttr}>
          </div>
          <div class="field">
            <label for="prof-hm-name">Nama Kepala Madrasah (Saat Ini)</label>
            <input id="prof-hm-name" class="input" value="${esc(tenant.headmaster_name || "")}" ${disabledAttr}>
          </div>
          <div class="field">
            <label for="prof-hm-nip">NIP Kepala Madrasah</label>
            <input id="prof-hm-nip" class="input" value="${esc(tenant.headmaster_nip || "")}" ${disabledAttr}>
          </div>
          <div class="field">
            <label for="prof-accred">Status Akreditasi</label>
            <input id="prof-accred" class="input" placeholder="Contoh: A / Unggul" value="${esc(tenant.accreditation_badge || "")}" ${disabledAttr}>
          </div>
          <div class="field">
            <label for="prof-address">Alamat / Footer Portal</label>
            <input id="prof-address" class="input" value="${esc(tenant.address_footer || "")}" ${disabledAttr}>
          </div>
        </div>

        <div class="panel" style="background:var(--surface-soft);box-shadow:none;margin:8px 0 14px;padding:14px">
          <div style="font-weight:800;font-size:13.5px;margin-bottom:6px">Privasi Akses Portal</div>
          <label class="checkbox-row" style="margin-bottom:6px">
            <input type="checkbox" id="prof-public-preview" ${tenant.public_preview === 1 ? "checked" : ""} ${disabledAttr}>
            <span>Izinkan Pratinjau Publik (tanpa login untuk melihat daftar bukti periode aktif)</span>
          </label>
          <p class="field-hint" style="margin:0">
            Default sistem adalah <strong>Wajib Login</strong>. Skor &amp; catatan penilai <strong>tidak pernah publik</strong>.
            Catatan keamanan: pengaturan Wajib Login mengunci antarmuka portal &amp; API, namun siapa pun yang sudah memiliki tautan langsung berkas Google Drive tetap dapat membukanya kecuali izin berbagi dihapus di Drive.
          </p>
        </div>

        <div class="panel" style="background:var(--surface-soft);box-shadow:none;margin:8px 0 16px;padding:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">
            <div style="font-weight:800;font-size:13.5px">Tautan Referensi (http:// atau https://)</div>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-add-ref-row" ${disabledAttr}>+ Tambah Tautan</button>
          </div>
          <div id="ref-rows-container"></div>
        </div>

        <div style="display:flex;justify-content:flex-end">
          <button type="submit" class="btn btn-primary" ${disabledAttr}>Simpan Profil Madrasah</button>
        </div>
      </form>
    `;

    bindLogoFallbacks(target);

    const refRows = refs.map((r) => ({
      label: typeof r === "object" && r ? String(r.label || r.title || "") : "",
      url: typeof r === "string" ? r : String(r?.url || ""),
    }));

    const refContainer = target.querySelector("#ref-rows-container");
    function drawRefRows() {
      if (!refContainer) return;
      if (refRows.length === 0) {
        refContainer.innerHTML = `<div class="field-hint">Belum ada tautan referensi.</div>`;
        return;
      }
      refContainer.innerHTML = refRows
        .map(
          (row, idx) => `
          <div class="ref-row-edit" data-ref-idx="${idx}">
            <input type="text" class="input" data-ref-field="label" placeholder="Label tautan" value="${esc(row.label)}" ${disabledAttr}>
            <input type="url" class="input" data-ref-field="url" placeholder="https://contoh.go.id" value="${esc(row.url)}" ${disabledAttr}>
            <button type="button" class="btn btn-danger-outline btn-sm" data-remove-ref="${idx}" ${disabledAttr}>Hapus</button>
          </div>`
        )
        .join("");

      refContainer.querySelectorAll("[data-ref-field]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const wrap = inp.closest("[data-ref-idx]");
          const idx = Number(wrap?.getAttribute("data-ref-idx"));
          const field = inp.getAttribute("data-ref-field");
          if (Number.isInteger(idx) && refRows[idx] && field) {
            refRows[idx][field] = inp.value;
          }
        });
      });

      refContainer.querySelectorAll("[data-remove-ref]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-remove-ref"));
          if (Number.isInteger(idx)) {
            refRows.splice(idx, 1);
            drawRefRows();
          }
        });
      });
    }
    drawRefRows();

    target.querySelector("#btn-add-ref-row")?.addEventListener("click", () => {
      refRows.push({ label: "", url: "" });
      drawRefRows();
    });

    async function handleLogoUpload(assetKey, fileInput) {
      const file = fileInput?.files?.[0];
      if (!file) return;
      if (file.size > 512 * 1024) {
        showToast({ message: "Ukuran logo maksimal 512 KB.", tone: "error" });
        fileInput.value = "";
        return;
      }
      const applyActive = target.querySelector("#chk-apply-logo-active")?.checked !== false;
      const fd = new FormData();
      fd.append("file", file);
      fd.append("applyToActivePeriod", applyActive ? "true" : "false");

      try {
        const res = await apiFetch(`/api/m/${encodeURIComponent(slug)}/assets/${assetKey}`, {
          method: "POST",
          body: fd,
        });
        showToast({
          message: res.asset?.appliedToActivePeriod
            ? "Logo berhasil diperbarui dan diterapkan ke periode aktif."
            : "Logo berhasil disimpan untuk periode baru berikutnya.",
          tone: "success",
        });
        await refreshData({ preserveView: true });
      } catch (err) {
        showToast({ message: err.message || "Gagal mengunggah logo.", tone: "error" });
      } finally {
        fileInput.value = "";
      }
    }

    const schoolInput = target.querySelector("#upload-school-logo");
    const pkkmInput = target.querySelector("#upload-pkkm-logo");
    target.querySelector("#btn-pick-school-logo")?.addEventListener("click", () => schoolInput?.click());
    target.querySelector("#btn-pick-pkkm-logo")?.addEventListener("click", () => pkkmInput?.click());
    schoolInput?.addEventListener("change", () => handleLogoUpload("school_logo", schoolInput));
    pkkmInput?.addEventListener("change", () => handleLogoUpload("pkkm_logo", pkkmInput));

    target.querySelector("#form-tenant-profile")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = target.querySelector("#profile-form-err");
      errBox?.classList.add("hidden");

      const filteredRefs = refRows
        .map((r) => ({ label: r.label.trim(), url: r.url.trim() }))
        .filter((r) => r.url.length > 0);
      for (const r of filteredRefs) {
        if (!isSafeHttpUrl(r.url)) {
          if (errBox) {
            errBox.textContent = `Tautan referensi tidak valid (wajib http:// atau https://): ${r.url}`;
            errBox.classList.remove("hidden");
          }
          return;
        }
      }

      const payload = {
        name: target.querySelector("#prof-name")?.value.trim() || "",
        level: target.querySelector("#prof-level")?.value || "",
        npsn: target.querySelector("#prof-npsn")?.value.trim() || "",
        nsm: target.querySelector("#prof-nsm")?.value.trim() || "",
        headmaster_name: target.querySelector("#prof-hm-name")?.value.trim() || "",
        headmaster_nip: target.querySelector("#prof-hm-nip")?.value.trim() || "",
        accreditation_badge: target.querySelector("#prof-accred")?.value.trim() || "",
        address_footer: target.querySelector("#prof-address")?.value.trim() || "",
        public_preview: target.querySelector("#prof-public-preview")?.checked ? 1 : 0,
        reference_links: filteredRefs,
      };

      try {
        await apiFetch(`/api/m/${encodeURIComponent(slug)}/settings`, {
          method: "PUT",
          json: payload,
        });
        showToast({ message: "Profil madrasah berhasil disimpan.", tone: "success" });
        await refreshData({ preserveView: true });
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || "Gagal menyimpan profil.";
          errBox.classList.remove("hidden");
        }
      }
    });
  }

  function renderPeriodsTab(target) {
    const periods = Array.isArray(state.periods) ? state.periods : [];
    target.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <p class="field-hint" style="margin:0">Setiap periode menyimpan snapshot identitas madrasah &amp; logo tersendiri sehingga arsip lama tidak pernah berubah.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-evidence" ${disabledAttr}>Salin Bukti dari Periode Lalu</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-create-period" ${disabledAttr}>+ Tambah Periode Baru</button>
        </div>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Label &amp; Tahun</th>
              <th>Mode PKKM</th>
              <th>Snapshot Kepala Madrasah</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${
              periods.length === 0
                ? `<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">Belum ada periode penilaian.</td></tr>`
                : periods
                    .map(
                      (p) => `
                <tr>
                  <td>
                    <div style="font-weight:800">${esc(p.label)}</div>
                    <div class="field-hint">${esc(p.year_label)}${p.academic_year ? ` &bull; ${esc(p.academic_year)}` : ""}</div>
                  </td>
                  <td><span class="chip ${p.pkkm_mode === "4_tahunan" ? "chip-blue" : "chip-emerald"}">${esc(formatModeLabel(p.pkkm_mode))}</span></td>
                  <td>
                    <div>${esc(p.headmaster_name_snapshot || "-")}</div>
                    <div class="field-hint">${esc(p.headmaster_nip_snapshot ? `NIP. ${p.headmaster_nip_snapshot}` : "")}</div>
                  </td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap">
                      ${p.is_active === 1 ? `<span class="chip chip-emerald">Aktif</span>` : `<span class="chip chip-soft">Arsip</span>`}
                      ${p.is_locked === 1 ? `<span class="chip chip-amber">Terkunci</span>` : ""}
                    </div>
                  </td>
                  <td>
                    <div class="row-actions">
                      ${
                        p.is_active !== 1
                          ? `<button type="button" class="btn btn-secondary btn-sm" data-period-activate="${esc(p.id)}" ${disabledAttr}>Jadikan Aktif</button>`
                          : ""
                      }
                      <button type="button" class="btn btn-secondary btn-sm" data-period-edit="${esc(p.id)}" ${disabledAttr || (p.is_locked === 1 ? "disabled" : "")}>Edit</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-period-lock="${esc(p.id)}" data-lock-val="${p.is_locked === 1 ? "0" : "1"}" ${disabledAttr}>${p.is_locked === 1 ? "Buka Kunci" : "Kunci"}</button>
                      ${
                        p.is_locked !== 1 && periods.length > 1
                          ? `<button type="button" class="btn btn-danger-outline btn-sm" data-period-delete="${esc(p.id)}" ${disabledAttr}>Hapus</button>`
                          : ""
                      }
                    </div>
                  </td>
                </tr>`
                    )
                    .join("")
            }
          </tbody>
        </table>
      </div>
    `;

    target.querySelector("#btn-create-period")?.addEventListener("click", () => openPeriodModal(null));
    target.querySelector("#btn-copy-evidence")?.addEventListener("click", () => {
      const targetPeriod = state.activePeriod || periods[0] || null;
      if (typeof hooks.copyEvidenceHandler === "function") {
        hooks.copyEvidenceHandler({
          slug,
          tenant,
          targetPeriod,
          periods,
          subscriptionExpired: state.subscriptionExpired,
          apiFetch,
          showToast,
          esc,
          refreshData,
        });
      } else {
        showToast({
          message: "Fitur Salin Bukti dari Periode Lalu akan aktif setelah modul Google Drive (Tahap 2) dipasang.",
          tone: "warning",
        });
      }
    });

    target.querySelectorAll("[data-period-activate]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-period-activate");
        try {
          await apiFetch(`/api/m/${encodeURIComponent(slug)}/periods/${encodeURIComponent(id)}/activate`, {
            method: "POST",
          });
          showToast({ message: "Periode aktif berhasil diganti.", tone: "success" });
          await refreshData({ preserveView: true, selectPeriodId: id });
        } catch (err) {
          showToast({ message: err.message || "Gagal mengaktifkan periode.", tone: "error" });
        }
      });
    });

    target.querySelectorAll("[data-period-lock]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-period-lock");
        const locked = btn.getAttribute("data-lock-val") === "1";
        try {
          await apiFetch(`/api/m/${encodeURIComponent(slug)}/periods/${encodeURIComponent(id)}/lock`, {
            method: "POST",
            json: { locked },
          });
          showToast({
            message: locked ? "Periode berhasil dikunci." : "Kunci periode dibuka.",
            tone: "success",
          });
          await refreshData({ preserveView: true });
        } catch (err) {
          showToast({ message: err.message || "Gagal mengubah status kunci.", tone: "error" });
        }
      });
    });

    target.querySelectorAll("[data-period-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-period-edit");
        const found = periods.find((p) => p.id === id);
        if (found) openPeriodModal(found);
      });
    });

    target.querySelectorAll("[data-period-delete]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-period-delete");
        const found = periods.find((p) => p.id === id);
        if (!found) return;
        openModal({
          title: "Hapus Periode PKKM",
          bodyHtml: `<p style="margin:0;font-size:13.5px">Yakin ingin menghapus sementara (soft-delete) periode <strong>${esc(found.label)}</strong>? Data dapat dipulihkan oleh Super Admin bila diperlukan.</p>`,
          confirmLabel: "Ya, Hapus Periode",
          confirmClass: "btn-danger",
          onConfirm: async () => {
            await apiFetch(`/api/m/${encodeURIComponent(slug)}/periods/${encodeURIComponent(found.id)}`, {
              method: "DELETE",
            });
            closeModal();
            showToast({ message: "Periode berhasil dihapus sementara.", tone: "success" });
            await refreshData({ preserveView: true });
          },
        });
      });
    });
  }

  function openPeriodModal(existing) {
    const isEdit = Boolean(existing);
    openModal({
      title: isEdit ? `Edit Periode: ${existing.label}` : "Tambah Periode PKKM Baru",
      bodyHtml: `
        <form id="modal-period-form">
          <div id="modal-period-err" class="form-error hidden"></div>
          <div class="field">
            <label for="per-label">Label Periode *</label>
            <input id="per-label" class="input" required placeholder="Contoh: PKKM Tahunan" value="${esc(existing?.label || "")}">
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="per-year">Tahun *</label>
              <input id="per-year" class="input" required placeholder="Contoh: TTTT" value="${esc(existing?.year_label || "")}">
            </div>
            <div class="field">
              <label for="per-ay">Tahun Pelajaran</label>
              <input id="per-ay" class="input" placeholder="Contoh: TTTT/TTTT" value="${esc(existing?.academic_year || "")}">
            </div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="per-mode">Mode Instrumen</label>
              <select id="per-mode" class="select">
                <option value="tahunan" ${existing?.pkkm_mode !== "4_tahunan" ? "selected" : ""}>Tahunan (95 indikator / maks 380)</option>
                <option value="4_tahunan" ${existing?.pkkm_mode === "4_tahunan" ? "selected" : ""}>4 Tahunan (108 indikator / maks 432)</option>
              </select>
            </div>
            <div class="field">
              <label for="per-city-date">Default Tempat &amp; Tanggal</label>
              <input id="per-city-date" class="input" placeholder="Kota, Tanggal" value="${esc(existing?.city_date_default || "")}">
            </div>
          </div>
          ${
            isEdit
              ? `
              <div class="form-grid">
                <div class="field">
                  <label for="per-hm-name">Snapshot Kepala Madrasah</label>
                  <input id="per-hm-name" class="input" value="${esc(existing.headmaster_name_snapshot || "")}">
                </div>
                <div class="field">
                  <label for="per-hm-nip">Snapshot NIP Kepala</label>
                  <input id="per-hm-nip" class="input" value="${esc(existing.headmaster_nip_snapshot || "")}">
                </div>
              </div>`
              : `
              <label class="checkbox-row">
                <input type="checkbox" id="per-make-active" checked>
                <span>Jadikan periode aktif setelah dibuat</span>
              </label>`
          }
          <p class="field-hint" style="margin-top:8px">Mengubah mode 4 Tahunan &rarr; Tahunan bersifat non-destruktif; skor Bagian 5 tetap tersimpan di basis data dan hanya disembunyikan dari perhitungan Tahunan.</p>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
            <button type="submit" class="btn btn-primary">${isEdit ? "Simpan Perubahan" : "Buat Periode"}</button>
          </div>
        </form>
      `,
      hideFooter: true,
    });

    const form = document.querySelector("#modal-period-form");
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = form.querySelector("#modal-period-err");
      errBox?.classList.add("hidden");

      try {
        if (isEdit) {
          await apiFetch(`/api/m/${encodeURIComponent(slug)}/periods/${encodeURIComponent(existing.id)}`, {
            method: "PATCH",
            json: {
              label: form.querySelector("#per-label")?.value.trim(),
              year_label: form.querySelector("#per-year")?.value.trim(),
              academic_year: form.querySelector("#per-ay")?.value.trim(),
              pkkm_mode: form.querySelector("#per-mode")?.value,
              city_date_default: form.querySelector("#per-city-date")?.value.trim(),
              headmaster_name_snapshot: form.querySelector("#per-hm-name")?.value.trim(),
              headmaster_nip_snapshot: form.querySelector("#per-hm-nip")?.value.trim(),
            },
          });
          showToast({ message: "Periode berhasil diperbarui.", tone: "success" });
        } else {
          const created = await apiFetch(`/api/m/${encodeURIComponent(slug)}/periods`, {
            method: "POST",
            json: {
              label: form.querySelector("#per-label")?.value.trim(),
              yearLabel: form.querySelector("#per-year")?.value.trim(),
              academicYear: form.querySelector("#per-ay")?.value.trim(),
              pkkmMode: form.querySelector("#per-mode")?.value,
              cityDateDefault: form.querySelector("#per-city-date")?.value.trim(),
              isActive: form.querySelector("#per-make-active")?.checked === true,
            },
          });
          showToast({ message: "Periode baru berhasil dibuat.", tone: "success" });
          closeModal();
          await refreshData({
            preserveView: true,
            selectPeriodId: created.period?.id,
          });
          return;
        }
        closeModal();
        await refreshData({ preserveView: true });
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || "Gagal menyimpan periode.";
          errBox.classList.remove("hidden");
        }
      }
    });
  }

  function renderDriveTab(target) {
    if (typeof hooks.driveSettingsTab === "function") {
      hooks.driveSettingsTab(target, {
        slug,
        tenant,
        period: state.activePeriod,
        subscriptionExpired: state.subscriptionExpired,
        apiFetch,
        showToast,
        esc,
        refreshData,
      });
      return;
    }
    target.innerHTML = `
      <div class="banner banner-blue" style="margin-bottom:0">
        <div class="banner-body">
          <div class="banner-title">Integrasi Google Drive Madrasah (Tahap 2)</div>
          <div>Status koneksi saat ini: <strong>${esc(tenant.gdrive_status || "disconnected")}</strong>${
            tenant.gdrive_email ? ` (${esc(tenant.gdrive_email)})` : ""
          }. Modul OAuth 1-klik dan pengelolaan unggahan berkas bukti manual akan aktif pada tahap berikutnya.</div>
        </div>
      </div>
    `;
  }

  function renderAccountsTab(target) {
    const portalUrl = `${window.location.origin}/m/${slug}`;
    const users = Array.isArray(state.users) ? state.users : [];
    const meId = state.user?.id;

    target.innerHTML = `
      <div class="copy-url-box">
        <span style="font-size:12px;font-weight:700;color:var(--emerald-900)">Tautan Portal:</span>
        <code>${esc(portalUrl)}</code>
        <button type="button" class="btn btn-primary btn-sm" id="btn-copy-portal-url">Salin Tautan</button>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <h2 style="margin:0;font-size:15px;color:var(--emerald-900)">Daftar Akun Admin &amp; Asesor</h2>
        <button type="button" class="btn btn-primary btn-sm" id="btn-create-user" ${disabledAttr}>+ Tambah Akun</button>
      </div>

      <div class="table-wrap" style="margin-bottom:20px">
        <table class="data-table">
          <thead>
            <tr>
              <th>Nama &amp; Username</th>
              <th>Peran</th>
              <th>Default Identitas Penilai</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${users
              .map(
                (u) => `
              <tr>
                <td>
                  <div style="font-weight:800">${esc(u.display_name)}</div>
                  <div class="field-hint">@${esc(u.username)}</div>
                </td>
                <td><span class="chip ${u.role === "admin" ? "chip-amber" : "chip-emerald"}">${u.role === "admin" ? "Admin" : "Asesor"}</span></td>
                <td>
                  <div>${esc(u.default_nama_penilai || "-")}</div>
                  <div class="field-hint">${esc(u.default_nip ? `NIP. ${u.default_nip}` : "")}</div>
                </td>
                <td><span class="chip ${u.is_active === 1 ? "chip-emerald" : "chip-red"}">${u.is_active === 1 ? "Aktif" : "Nonaktif"}</span></td>
                <td>
                  <div class="row-actions">
                    <button type="button" class="btn btn-secondary btn-sm" data-user-edit="${esc(u.id)}" ${disabledAttr}>Edit</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-user-resetpw="${esc(u.id)}" ${disabledAttr}>Reset Password</button>
                    ${
                      u.id !== meId
                        ? `<button type="button" class="btn ${u.is_active === 1 ? "btn-danger-outline" : "btn-secondary"} btn-sm" data-user-toggle="${esc(u.id)}" data-active-val="${u.is_active === 1 ? "0" : "1"}" ${disabledAttr}>${u.is_active === 1 ? "Nonaktifkan" : "Aktifkan"}</button>`
                        : ""
                    }
                  </div>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>

      <div class="panel" style="background:var(--surface-soft);box-shadow:none;margin:0;padding:16px">
        <h3 style="margin:0 0 10px;font-size:14.5px;color:var(--emerald-900)">Ubah Password Akun Saya</h3>
        <form id="form-change-own-pw">
          <div id="own-pw-err" class="form-error hidden"></div>
          <div class="form-grid">
            <div class="field">
              <label for="own-pw-current">Password Saat Ini *</label>
              <input id="own-pw-current" type="password" class="input" required autocomplete="current-password" ${disabledAttr}>
            </div>
            <div class="field">
              <label for="own-pw-new">Password Baru (min. 8 karakter) *</label>
              <input id="own-pw-new" type="password" class="input" required minlength="8" autocomplete="new-password" ${disabledAttr}>
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm" ${disabledAttr}>Simpan Password Baru</button>
        </form>
      </div>
    `;

    target.querySelector("#btn-copy-portal-url")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(portalUrl);
        showToast({ message: "Tautan portal berhasil disalin.", tone: "success" });
      } catch {
        showToast({ message: portalUrl, tone: "warning" });
      }
    });

    target.querySelector("#btn-create-user")?.addEventListener("click", () => openUserModal(null));

    target.querySelectorAll("[data-user-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = users.find((u) => u.id === btn.getAttribute("data-user-edit"));
        if (found) openUserModal(found);
      });
    });

    target.querySelectorAll("[data-user-resetpw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = users.find((u) => u.id === btn.getAttribute("data-user-resetpw"));
        if (!found) return;
        openModal({
          title: `Reset Password: ${found.display_name}`,
          bodyHtml: `
            <form id="modal-resetpw-form">
              <div id="modal-resetpw-err" class="form-error hidden"></div>
              <div class="field">
                <label for="resetpw-input">Password Baru (min. 8 karakter) *</label>
                <input id="resetpw-input" type="password" class="input" required minlength="8" autocomplete="new-password">
              </div>
              <p class="field-hint">Mereset password akan mencabut seluruh sesi login aktif pengguna ini.</p>
              <div class="modal-footer">
                <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
                <button type="submit" class="btn btn-primary">Reset Password</button>
              </div>
            </form>
          `,
          hideFooter: true,
        });
        const form = document.querySelector("#modal-resetpw-form");
        form?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const errBox = form.querySelector("#modal-resetpw-err");
          errBox?.classList.add("hidden");
          try {
            await apiFetch(
              `/api/m/${encodeURIComponent(slug)}/users/${encodeURIComponent(found.id)}/reset-password`,
              {
                method: "POST",
                json: { password: form.querySelector("#resetpw-input")?.value || "" },
              }
            );
            closeModal();
            showToast({ message: "Password pengguna berhasil direset.", tone: "success" });
          } catch (err) {
            if (errBox) {
              errBox.textContent = err.message || "Gagal mereset password.";
              errBox.classList.remove("hidden");
            }
          }
        });
      });
    });

    target.querySelectorAll("[data-user-toggle]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-user-toggle");
        const isActive = btn.getAttribute("data-active-val") === "1" ? 1 : 0;
        try {
          await apiFetch(`/api/m/${encodeURIComponent(slug)}/users/${encodeURIComponent(id)}`, {
            method: "PATCH",
            json: { is_active: isActive },
          });
          showToast({
            message: isActive === 1 ? "Akun diaktifkan kembali." : "Akun dinonaktifkan (riwayat skor tetap aman).",
            tone: "success",
          });
          await refreshData({ preserveView: true });
        } catch (err) {
          showToast({ message: err.message || "Gagal memperbarui status akun.", tone: "error" });
        }
      });
    });

    target.querySelector("#form-change-own-pw")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = target.querySelector("#own-pw-err");
      errBox?.classList.add("hidden");
      try {
        await apiFetch(`/api/m/${encodeURIComponent(slug)}/password`, {
          method: "PUT",
          json: {
            currentPassword: target.querySelector("#own-pw-current")?.value || "",
            newPassword: target.querySelector("#own-pw-new")?.value || "",
          },
        });
        target.querySelector("#own-pw-current").value = "";
        target.querySelector("#own-pw-new").value = "";
        showToast({ message: "Password Anda berhasil diubah.", tone: "success" });
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || "Gagal mengubah password.";
          errBox.classList.remove("hidden");
        }
      }
    });
  }

  function openUserModal(existing) {
    const isEdit = Boolean(existing);
    const meId = state.user?.id;
    const isSelfEdit = isEdit && existing.id === meId;
    openModal({
      title: isEdit ? `Edit Akun: @${existing.username}` : "Tambah Akun Asesor / Admin",
      bodyHtml: `
        <form id="modal-user-form">
          <div id="modal-user-err" class="form-error hidden"></div>
          ${
            isEdit
              ? ""
              : `
              <div class="form-grid">
                <div class="field">
                  <label for="usr-username">Username *</label>
                  <input id="usr-username" class="input" required autocomplete="off">
                </div>
                <div class="field">
                  <label for="usr-password">Password (min. 8 karakter) *</label>
                  <input id="usr-password" type="password" class="input" required minlength="8" autocomplete="new-password">
                </div>
              </div>`
          }
          <div class="form-grid">
            <div class="field">
              <label for="usr-display">Nama Tampilan *</label>
              <input id="usr-display" class="input" required value="${esc(existing?.display_name || "")}">
            </div>
            <div class="field">
              <label for="usr-role">Peran</label>
              <select id="usr-role" class="select" ${isSelfEdit ? "disabled" : ""}>
                <option value="assessor" ${existing?.role !== "admin" ? "selected" : ""}>Asesor / Penilai</option>
                <option value="admin" ${existing?.role === "admin" ? "selected" : ""}>Admin Madrasah</option>
              </select>
              ${
                isSelfEdit
                  ? `<div class="field-hint">Peran akun Anda sendiri tidak dapat diturunkan.</div>`
                  : ""
              }
            </div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="usr-nama-penilai">Default Nama Penilai</label>
              <input id="usr-nama-penilai" class="input" value="${esc(existing?.default_nama_penilai || "")}">
            </div>
            <div class="field">
              <label for="usr-nip">Default NIP Penilai</label>
              <input id="usr-nip" class="input" value="${esc(existing?.default_nip || "")}">
            </div>
          </div>
          <p class="field-hint">Perubahan identitas default hanya berlaku pada periode yang belum pernah ditulis; periode lama tetap membeku.</p>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-modal-close>Batal</button>
            <button type="submit" class="btn btn-primary">${isEdit ? "Simpan" : "Buat Akun"}</button>
          </div>
        </form>
      `,
      hideFooter: true,
    });

    const form = document.querySelector("#modal-user-form");
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = form.querySelector("#modal-user-err");
      errBox?.classList.add("hidden");
      try {
        if (isEdit) {
          const patchPayload = {
            display_name: form.querySelector("#usr-display")?.value.trim(),
            default_nama_penilai: form.querySelector("#usr-nama-penilai")?.value.trim(),
            default_nip: form.querySelector("#usr-nip")?.value.trim(),
          };
          if (!isSelfEdit) {
            patchPayload.role = form.querySelector("#usr-role")?.value;
          }
          await apiFetch(`/api/m/${encodeURIComponent(slug)}/users/${encodeURIComponent(existing.id)}`, {
            method: "PATCH",
            json: patchPayload,
          });
          showToast({ message: "Data akun berhasil diperbarui.", tone: "success" });
        } else {
          await apiFetch(`/api/m/${encodeURIComponent(slug)}/users`, {
            method: "POST",
            json: {
              username: form.querySelector("#usr-username")?.value.trim(),
              password: form.querySelector("#usr-password")?.value || "",
              displayName: form.querySelector("#usr-display")?.value.trim(),
              role: form.querySelector("#usr-role")?.value,
              defaultNamaPenilai: form.querySelector("#usr-nama-penilai")?.value.trim(),
              defaultNip: form.querySelector("#usr-nip")?.value.trim(),
            },
          });
          showToast({ message: "Akun baru berhasil dibuat.", tone: "success" });
        }
        closeModal();
        await refreshData({ preserveView: true });
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || "Gagal menyimpan akun.";
          errBox.classList.remove("hidden");
        }
      }
    });
  }

  function renderExportTab(target) {
    target.innerHTML = `
      <div class="panel" style="background:var(--surface-soft);box-shadow:none;margin-bottom:16px;padding:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div>
            <div style="font-weight:800;font-size:14.5px;color:var(--emerald-900)">Cadangan Data Lengkap (JSON)</div>
            <p class="field-hint" style="margin:4px 0 0">Mengunduh profil madrasah, semua periode, akun (tanpa password), skor, catatan, metadata bukti, dan log audit.</p>
          </div>
          <a class="btn btn-primary" href="/api/m/${encodeURIComponent(slug)}/export" download>Unduh Backup JSON</a>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">
        <h2 style="margin:0;font-size:15px;color:var(--emerald-900)">Log Aktivitas Terbaru</h2>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-refresh-audit">Muat Ulang Log</button>
      </div>
      <div id="audit-logs-container" class="table-wrap">
        <div class="field-hint">Memuat log aktivitas...</div>
      </div>
    `;

    const logsBox = target.querySelector("#audit-logs-container");
    async function loadLogs() {
      if (!logsBox) return;
      logsBox.innerHTML = `<div class="field-hint">Memuat log aktivitas...</div>`;
      try {
        const res = await apiFetch(`/api/m/${encodeURIComponent(slug)}/audit-logs?limit=100`);
        const logs = Array.isArray(res.auditLogs) ? res.auditLogs : [];
        if (logs.length === 0) {
          logsBox.innerHTML = `<div class="empty-state">Belum ada aktivitas tercatat.</div>`;
          return;
        }
        logsBox.innerHTML = `
          <table class="data-table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Pelaku</th>
                <th>Aksi</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              ${logs
                .map(
                  (log) => `
                <tr>
                  <td style="white-space:nowrap">${esc(formatDateTime(log.created_at))}</td>
                  <td>${esc(log.actor_label || log.actor_id)}</td>
                  <td><span class="chip chip-soft">${esc(log.action)}</span></td>
                  <td class="field-hint">${esc(parseDetailsSummary(log.details_json))}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        `;
      } catch (err) {
        logsBox.innerHTML = `<div class="form-error">${esc(err.message || "Gagal memuat audit log.")}</div>`;
      }
    }

    target.querySelector("#btn-refresh-audit")?.addEventListener("click", loadLogs);
    loadLogs();
  }
}
