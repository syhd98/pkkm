# Short Design Doc: Portal Scoring/Notes (`@PKKM 2026` Model) & Wide Preview Modal

**Date:** 2026-12-24
**Status:** Approved

## Intent & Why

During Stage 1 (`Task 6`), the indicator scoring and assessor-note controls in `pkkm-saas` were built with small single-color inline `1 2 3 4` buttons and a modal-only note viewer. That lost the high-contrast scannability, always-visible inline notes, and misclick protection assessors rely on in `@PKKM 2026`.

Separately, the evidence **Pratinjau** modal rendered at `520px` wide on laptops because `.modal-card { max-width: 520px }` appeared after `.modal-card-wide { max-width: 1040px }` in `public/css/portal.css` with equal specificity.

## Goals, Non-Goals, Anti-Goals

- **Goals:**
  - Port `@PKKM 2026` scoring & note interactions into `public/portal.html`, `public/css/portal.css`, and `public/js/portal.js` (Opsi A).
  - Keep assessor notes always visible inline below each indicator's expected evidence description (`.ind-note-box`).
  - Fix the modal CSS cascade bug and make the Preview Modal wide/tall on laptops (`min(1260px, calc(100vw - 32px))` × `min(90vh, 920px)`) and full-screen edge-to-edge on mobile (`<= 640px`).
- **Non-Goals:** Changing D1 schema, API endpoints, offline queue storage format, or Google Drive upload flow.
- **Anti-Goals:** Inline `<script>` tags or `on*=` attributes (strict CSP `script-src 'self'` must remain intact); unescaped dynamic HTML; hardcoded legacy madrasah/year strings.

## Approaches Considered

- **Opsi A — Full `@PKKM 2026` model (Selected):** Red `Beri Penilaian` → green `✓ Dinilai` button, large `21px` 4-color `.score-chip` (`4` green, `3` blue, `2` amber, `1` red), floating 4-card score popover (`1 Kurang`–`4 Sangat Baik` + `Hapus Nilai`), amber `Catatan` / `✎ Catatan ✓` button, always-visible inline `.ind-note-box`, and floating note popover with `Lengkap` quick-fill. Trades 1 extra click for zero misclicks, maximum visual contrast, and familiarity.
- **Opsi B — Hybrid 1-click inline (Rejected):** Color-coded inline `1 2 3 4` buttons + inline notes. Faster by 1 click, but lacks score labels while picking and increases accidental clicks on laptops/touchscreens.
- **Layout decision:** Retained the per-indicator card layout (rather than reverting to a 3-column table) so Google Drive `+ Upload` / `Update` / `Hapus` slot controls stay spacious on both laptop and mobile screens.

## Key Implementation Details

- **Score & Note Popovers (`portal.html`, `portal.css`, `portal.js`):**
  - `#score-popover` (`position: fixed; z-index: 120; width: 284px`) with 4 labeled cards, `Hapus Nilai`, and dynamic footer label (`PKKM Tahunan — 95 indikator` / `PKKM 4 Tahunan — 108 indikator`).
  - `#note-popover` (`position: fixed; z-index: 122; width: 390px`) with textarea (`maxlength="4000"`), live char count, `Hapus Catatan`, quick-fill **`Lengkap`** (saves immediately), and `Simpan`.
  - Read-only states (Mode Pantau, locked period, expired Grace Mode) still show the large colored `.score-chip` and inline `.ind-note-box` without edit controls.
  - Popovers clamp to the viewport, flip above/below automatically, center cleanly on `<= 520px`, and close on outside click, `Escape`, resize, part/view switch, or period switch.
- **Wide / Responsive Preview Modal (`portal.css`, `evidence-manager.js`):**
  - Declare `.modal-card.modal-card-medium`, `.modal-card.modal-card-wide`, and `.modal-card.modal-card-preview` **after** `.modal-card` with higher specificity.
  - Use a dark emerald `.preview-modal-header` bar with `Buka Tab Baru`, `Unduh`, and red `Tutup` button; `.preview-frame-wrap` uses `flex: 1 1 auto; min-height: 0` so the Drive iframe fills 100% of remaining height.
  - Toggle `.preview-modal-root` on `#evidence-preview-modal` so mobile (`<= 640px`) expands to `100vw × 100dvh` with zero padding/radius.
