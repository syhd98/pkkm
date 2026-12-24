import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  normalizeSlug,
  isValidWorkspaceSlug,
  buildWorkspaceUrl,
} from "../public/js/landing.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const BINARY_EXTENSIONS = new Set([
  ".pdf",
  ".ttf",
  ".woff",
  ".woff2",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
  ".zip",
]);

function walkFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Brand hygiene & strict CSP static HTML checks across public/ and src/", () => {
  it("contains zero occurrences of hardcoded legacy madrasah strings ('Kebarongan', '20363427') anywhere in public/ or src/", () => {
    const files = [
      ...walkFiles(path.join(ROOT, "public")),
      ...walkFiles(path.join(ROOT, "src")),
    ];
    expect(files.length).toBeGreaterThan(0);

    const violations = [];
    for (const filePath of files) {
      const ext = path.extname(filePath).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;
      const content = fs.readFileSync(filePath, "utf8");
      if (/kebarongan/i.test(content) || content.includes("20363427")) {
        violations.push(path.relative(ROOT, filePath));
      }
    }
    expect(violations).toEqual([]);
  });

  it("all public/*.html pages exist and strictly obey script-src 'self' (zero inline <script> and zero on*= attributes)", () => {
    const expectedHtmlFiles = [
      "index.html",
      "privacy.html",
      "terms.html",
      "portal.html",
      "superadmin.html",
    ];
    for (const filename of expectedHtmlFiles) {
      const fullPath = path.join(ROOT, "public", filename);
      expect(fs.existsSync(fullPath), `Missing public/${filename}`).toBe(true);
    }

    const htmlFiles = walkFiles(path.join(ROOT, "public")).filter((f) =>
      f.toLowerCase().endsWith(".html")
    );
    expect(htmlFiles.length).toBeGreaterThanOrEqual(expectedHtmlFiles.length);

    const inlineScriptViolations = [];
    const inlineHandlerViolations = [];

    for (const filePath of htmlFiles) {
      const html = fs.readFileSync(filePath, "utf8");
      const rel = path.relative(ROOT, filePath);

      // Every <script ...>...</script> must declare src= and have an empty body.
      const scriptTagRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
      let match;
      while ((match = scriptTagRe.exec(html)) !== null) {
        const attrs = match[1] || "";
        const body = (match[2] || "").trim();
        if (!/\bsrc\s*=/i.test(attrs) || body.length > 0) {
          inlineScriptViolations.push(rel);
          break;
        }
      }

      // Disallow any inline event handler attribute such as onclick=, onsubmit=, onload=, etc.
      if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(html)) {
        inlineHandlerViolations.push(rel);
      }
    }

    expect(inlineScriptViolations).toEqual([]);
    expect(inlineHandlerViolations).toEqual([]);
  });
});

describe("Landing workspace slug launcher helpers (public/js/landing.js)", () => {
  it("normalizes and validates workspace slugs strictly matching server regex and reserved words", () => {
    expect(normalizeSlug("  MTs-Al-Falah-2026  ")).toBe("mts-al-falah-2026");
    expect(isValidWorkspaceSlug("mts-al-falah")).toBe(true);
    expect(isValidWorkspaceSlug("mi01")).toBe(true);
    expect(isValidWorkspaceSlug("ab")).toBe(false);
    expect(isValidWorkspaceSlug("-leading-dash")).toBe(false);
    expect(isValidWorkspaceSlug("trailing-dash-")).toBe(false);
    expect(isValidWorkspaceSlug("has_underscore")).toBe(false);
    expect(isValidWorkspaceSlug("has space")).toBe(false);
    expect(isValidWorkspaceSlug("a".repeat(49))).toBe(false);

    for (const reserved of ["api", "superadmin", "privacy", "terms", "assets", "m"]) {
      expect(isValidWorkspaceSlug(reserved)).toBe(false);
    }
  });

  it("builds safe /m/<slug> workspace URLs and returns null for invalid slugs", () => {
    expect(buildWorkspaceUrl("  MAN-1-Banyumas ")).toBe("/m/man-1-banyumas");
    expect(buildWorkspaceUrl("superadmin")).toBeNull();
    expect(buildWorkspaceUrl("../etc/passwd")).toBeNull();
    expect(buildWorkspaceUrl("")).toBeNull();
  });
});

describe("Portal @PKKM 2026 scoring/notes popovers & wide preview modal CSS invariants", () => {
  it("declares #score-popover, #note-popover, and #pdf-preview-modal mounts in public/portal.html", () => {
    const html = fs.readFileSync(path.join(ROOT, "public", "portal.html"), "utf8");
    expect(html).toContain('id="score-popover"');
    expect(html).toContain('id="note-popover"');
    expect(html).toContain('id="pdf-preview-modal"');
  });

  it("declares compound .modal-card.modal-card-wide and .modal-card.modal-card-preview after .modal-card in portal.css", () => {
    const css = fs.readFileSync(path.join(ROOT, "public", "css", "portal.css"), "utf8");
    const baseIdx = css.indexOf("\n.modal-card {");
    const wideIdx = css.indexOf(".modal-card.modal-card-wide {");
    const previewIdx = css.indexOf(".modal-card.modal-card-preview {");
    expect(baseIdx).toBeGreaterThan(-1);
    expect(wideIdx).toBeGreaterThan(baseIdx);
    expect(previewIdx).toBeGreaterThan(baseIdx);
    expect(css).toContain(".ind-note-box {");
    expect(css).toContain(".score-chip.sc-4 {");
    expect(css).toContain(".score-chip.sc-1 {");
    expect(css).toContain(".sb-part-group {");
    expect(css).toContain(".sb-unsur-list {");
    expect(css).toContain(".pt-chevron {");
    expect(css).toContain(".modal-root.preview-modal-root {");
    expect(css).toContain(".pdf-doc-row {");
    expect(css).toContain(".workspace-grid.sidebar-collapsed {");
    expect(css).toContain(".workspace-grid.sidebar-collapsed .sidebar {");
    expect(css).toContain(".indicator-card.is-evidence-collapsed .indicator-top {");
    expect(css).not.toMatch(/\.sidebar-toggle\s*\{\s*display\s*:\s*none\s*;/);
    expect(css).toContain("50vw");
    expect(css).toContain("50vh");
  });

  it("exposes PDF preview actions and modal helper in public/js/pkkm-pdf-export.js", () => {
    const js = fs.readFileSync(path.join(ROOT, "public", "js", "pkkm-pdf-export.js"), "utf8");
    expect(js).toContain("btn-pdf-hasil-preview");
    expect(js).toContain("openPdfPreviewModal");
  });

  it("supports expanding indicator evidence slots via collapsed card header click in public/js/portal.js", () => {
    const js = fs.readFileSync(path.join(ROOT, "public", "js", "portal.js"), "utf8");
    expect(js).toContain("expandedIndicators");
    expect(js).toContain("data-ind-header");
  });
});
