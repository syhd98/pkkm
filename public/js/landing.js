const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;
const RESERVED_SLUGS = new Set([
  "api",
  "superadmin",
  "privacy",
  "terms",
  "assets",
  "m",
]);

export function normalizeSlug(raw) {
  return String(raw ?? "").trim().toLowerCase();
}

export function isValidWorkspaceSlug(slug) {
  const normalized = normalizeSlug(slug);
  return SLUG_RE.test(normalized) && !RESERVED_SLUGS.has(normalized);
}

export function buildWorkspaceUrl(raw) {
  const normalized = normalizeSlug(raw);
  if (!isValidWorkspaceSlug(normalized)) {
    return null;
  }
  return `/m/${normalized}`;
}

function initWorkspaceLauncher() {
  const form = document.getElementById("workspace-launcher-form");
  const input = document.getElementById("workspace-slug-input");
  const errorEl = document.getElementById("workspace-slug-error");
  const previewEl = document.getElementById("workspace-url-preview");

  if (!form || !input) return;

  function showError(message) {
    if (!errorEl) return;
    if (message) {
      errorEl.textContent = message;
      errorEl.classList.remove("hidden");
    } else {
      errorEl.textContent = "";
      errorEl.classList.add("hidden");
    }
  }

  function updatePreview() {
    const normalized = normalizeSlug(input.value);
    if (previewEl) {
      previewEl.textContent = `/m/${normalized || "slug-madrasah"}`;
    }
  }

  input.addEventListener("input", () => {
    showError("");
    updatePreview();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const normalized = normalizeSlug(input.value);
    const targetUrl = buildWorkspaceUrl(normalized);
    if (!targetUrl) {
      showError(
        "Slug tidak valid. Gunakan 3–48 karakter huruf kecil, angka, dan tanda hubung (-), serta bukan kata terpesan."
      );
      input.focus();
      return;
    }
    showError("");
    window.location.assign(targetUrl);
  });

  updatePreview();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initWorkspaceLauncher);
  } else {
    initWorkspaceLauncher();
  }
}
