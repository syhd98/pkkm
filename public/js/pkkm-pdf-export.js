import {
  computeSummary,
  predikat as predikatFromNilai,
} from "./shared/scoring.js";

// Verified coordinates on public/Instrumen PKKM.pdf (15 pages, 1008 x 612 pt landscape)
// Pages 1-14 (95 rows, Bagian 1-4) + Pages 14-15 (13 rows, Bagian 5 / E: 5.1.1 - 5.4.7)
export const PKKM_PDF_MAP = {
  pageWidth: 1008.0,
  pageHeight: 612.0,
  colBounds: [
    [564.84, 590.64],
    [590.64, 615.6],
    [615.6, 637.32],
    [637.32, 662.28],
  ],
  rows: [
    // Bagian 1 — Usaha Pengembangan Madrasah (25)
    ["1.1.1", "1", 0, 103.08, 169.08],
    ["1.1.2", "1", 0, 169.08, 246.72],
    ["1.1.3", "1", 0, 246.72, 277.2],
    ["1.2.1", "1", 0, 277.2, 352.68],
    ["1.2.2", "1", 0, 352.68, 420.12],
    ["1.2.3", "1", 0, 420.12, 474.48],
    ["1.2.4", "1", 0, 474.48, 539.76],
    ["1.3.1", "1", 1, 90.0, 159.12],
    ["1.3.2", "1", 1, 159.12, 207.0],
    ["1.3.3", "1", 1, 207.0, 233.76],
    ["1.4.1", "1", 1, 233.76, 288.84],
    ["1.4.2", "1", 1, 288.84, 342.48],
    ["1.4.3", "1", 1, 342.48, 433.2],
    ["1.4.4", "1", 1, 433.2, 539.88],
    ["1.5.1", "1", 2, 90.0, 146.76],
    ["1.5.2", "1", 2, 146.76, 209.88],
    ["1.5.3", "1", 2, 209.88, 261.36],
    ["1.5.4", "1", 2, 261.36, 312.12],
    ["1.6.1", "1", 2, 312.12, 352.68],
    ["1.6.2", "1", 2, 352.68, 416.52],
    ["1.6.3", "1", 2, 416.52, 472.32],
    ["1.6.4", "1", 2, 472.32, 535.44],
    ["1.7.1", "1", 3, 90.0, 175.08],
    ["1.7.2", "1", 3, 175.08, 235.32],
    ["1.7.3", "1", 3, 235.32, 292.68],
    // Bagian 2 — Pelaksanaan Tugas Manajerial (41)
    ["2.1.1", "2", 3, 350.64, 402.84],
    ["2.1.2", "2", 3, 402.84, 468.84],
    ["2.1.3", "2", 3, 468.84, 521.76],
    ["2.1.4", "2", 4, 90.0, 133.08],
    ["2.2.1", "2", 4, 133.08, 187.44],
    ["2.2.2", "2", 4, 187.44, 243.24],
    ["2.2.3", "2", 4, 243.24, 318.72],
    ["2.2.4", "2", 4, 318.72, 396.36],
    ["2.3.1", "2", 4, 396.36, 466.68],
    ["2.3.2", "2", 4, 466.68, 526.2],
    ["2.3.3", "2", 5, 90.0, 181.68],
    ["2.3.4", "2", 5, 181.68, 252.0],
    ["2.4.1", "2", 5, 252.0, 293.28],
    ["2.4.2", "2", 5, 293.28, 357.12],
    ["2.4.3", "2", 5, 357.12, 421.68],
    ["2.4.4", "2", 5, 421.68, 487.68],
    ["2.5.1", "2", 5, 487.68, 555.12],
    ["2.5.2", "2", 6, 90.0, 127.92],
    ["2.5.3", "2", 6, 127.92, 164.88],
    ["2.5.4", "2", 6, 164.88, 208.44],
    ["2.6.1", "2", 6, 208.44, 265.08],
    ["2.6.2", "2", 6, 265.08, 304.2],
    ["2.6.3", "2", 6, 304.2, 372.36],
    ["2.6.4", "2", 6, 372.36, 434.04],
    ["2.7.1", "2", 6, 434.04, 505.92],
    ["2.7.2", "2", 7, 90.0, 158.4],
    ["2.7.3", "2", 7, 158.4, 224.4],
    ["2.7.4", "2", 7, 224.4, 325.32],
    ["2.7.5", "2", 7, 325.32, 398.64],
    ["2.8.1", "2", 7, 398.64, 458.16],
    ["2.8.2", "2", 7, 458.16, 507.48],
    ["2.8.3", "2", 8, 90.0, 152.64],
    ["2.8.4", "2", 8, 152.64, 201.96],
    ["2.9.1", "2", 8, 201.96, 253.44],
    ["2.9.2", "2", 8, 253.44, 328.92],
    ["2.9.3", "2", 8, 328.92, 375.36],
    ["2.9.4", "2", 8, 375.36, 431.16],
    ["2.10.1", "2", 8, 431.16, 474.0],
    ["2.10.2", "2", 8, 474.0, 516.84],
    ["2.10.3", "2", 8, 516.84, 555.24],
    ["2.10.4", "2", 9, 90.0, 134.52],
    // Bagian 3 — Pengembangan Kewirausahaan (18)
    ["3.1.1", "3", 9, 191.88, 227.4],
    ["3.1.2", "3", 9, 227.4, 285.48],
    ["3.1.3", "3", 9, 285.48, 336.96],
    ["3.1.4", "3", 9, 336.96, 393.6],
    ["3.2.1", "3", 9, 393.6, 483.6],
    ["3.2.2", "3", 10, 90.0, 172.2],
    ["3.2.3", "3", 10, 172.2, 254.88],
    ["3.2.4", "3", 10, 254.88, 289.68],
    ["3.3.1", "3", 10, 289.68, 356.4],
    ["3.3.2", "3", 10, 356.4, 436.92],
    ["3.3.3", "3", 10, 436.92, 493.56],
    ["3.4.1", "3", 10, 493.56, 552.36],
    ["3.4.2", "3", 11, 90.0, 146.76],
    ["3.4.3", "3", 11, 146.76, 178.68],
    ["3.5.1", "3", 11, 178.68, 230.88],
    ["3.5.2", "3", 11, 230.88, 286.68],
    ["3.5.3", "3", 11, 286.68, 365.76],
    ["3.5.4", "3", 11, 365.76, 452.88],
    // Bagian 4 — Supervisi Kepada Guru dan Tenaga Kependidikan (11)
    ["4.1.1", "4", 12, 90.0, 155.52],
    ["4.1.2", "4", 12, 155.52, 208.44],
    ["4.1.3", "4", 12, 208.44, 249.72],
    ["4.2.1", "4", 12, 249.72, 302.64],
    ["4.2.2", "4", 12, 302.64, 359.28],
    ["4.2.3", "4", 12, 359.28, 437.64],
    ["4.2.4", "4", 12, 437.64, 502.92],
    ["4.3.1", "4", 12, 502.92, 552.24],
    ["4.3.2", "4", 13, 90.0, 140.28],
    ["4.3.3", "4", 13, 140.28, 186.72],
    ["4.3.4", "4", 13, 186.72, 248.4],
    // Bagian 5 / E — Hasil Kinerja Kepala Madrasah (13, 4-Tahunan, Pages 14-15)
    ["5.1.1", "5", 13, 314.4, 347.04],
    ["5.1.2", "5", 13, 347.04, 376.08],
    ["5.2.1", "5", 13, 376.08, 415.92],
    ["5.2.2", "5", 13, 415.92, 454.32],
    ["5.3.1", "5", 13, 454.32, 487.68],
    ["5.3.2", "5", 13, 487.68, 527.52],
    ["5.4.1", "5", 13, 527.52, 551.4],
    ["5.4.2", "5", 14, 90.0, 125.76],
    ["5.4.3", "5", 14, 125.76, 147.48],
    ["5.4.4", "5", 14, 147.48, 177.96],
    ["5.4.5", "5", 14, 177.96, 208.44],
    ["5.4.6", "5", 14, 208.44, 249.0],
    ["5.4.7", "5", 14, 249.0, 300.48],
  ],
  subtotals: {
    "1": {
      skorRow: { p: 3, y0: 292.68, y1: 306.48 },
      maksRow: { p: 3, y0: 306.48, y1: 320.28 },
      perolehanRow: { p: 3, y0: 320.28, y1: 331.8 },
    },
    "2": {
      skorRow: { p: 9, y0: 134.52, y1: 148.32 },
      maksRow: { p: 9, y0: 148.32, y1: 164.28 },
      perolehanRow: { p: 9, y0: 164.28, y1: 178.8 },
    },
    "3": {
      skorRow: { p: 11, y0: 452.88, y1: 465.96 },
      maksRow: { p: 11, y0: 465.96, y1: 479.04 },
      perolehanRow: { p: 11, y0: 479.04, y1: 491.28 },
    },
    "4": {
      skorRow: { p: 13, y0: 248.4, y1: 269.4 },
      maksRow: { p: 13, y0: 269.4, y1: 283.92 },
      perolehanRow: { p: 13, y0: 283.92, y1: 299.16 },
    },
    "5": {
      skorRow: { p: 14, y0: 300.48, y1: 317.88 },
      maksRow: { p: 14, y0: 317.88, y1: 335.28 },
      perolehanRow: { p: 14, y0: 335.28, y1: 351.24 },
    },
  },
  grandTotal: {
    p: 14,
    jumlahTotalRow: { p: 14, y0: 351.24, y1: 366.48 },
    maksTotalRow: { p: 14, y0: 366.48, y1: 381.24 },
    nilaiTotalRow: { p: 14, y0: 381.24, y1: 396.48 },
    signature: {
      p: 14,
      x: 592.44,
      maxX: 880.0,
      dateYTop: 416.4,
      nameYTop: 502.08,
      nipX: 615.0,
      nipYTop: 514.32,
    },
  },
  partEMask: {
    p: 13,
    x0: 47.92,
    x1: 883.64,
    y0: 300.16,
    y1: 560.0,
    topLineY: 299.16,
    tableX0: 49.92,
    tableX1: 881.64,
  },
};

export const PART_META = [
  { id: "1", no: "A", label: "Usaha Pengembangan Madrasah", count: 25, maxScore: 100 },
  { id: "2", no: "B", label: "Pelaksanaan Tugas Manajerial", count: 41, maxScore: 164 },
  { id: "3", no: "C", label: "Pengembangan Kewirausahaan", count: 18, maxScore: 72 },
  { id: "4", no: "D", label: "Supervisi Kepada Guru dan Tenaga Kependidikan", count: 11, maxScore: 44 },
  { id: "5", no: "E", label: "Hasil Kinerja Kepala Madrasah", count: 13, maxScore: 52 },
];

const RTL_SCRIPT_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

let cachedBidiInstance = null;

function getBidiInstance(explicitBidi) {
  if (explicitBidi && typeof explicitBidi.getEmbeddingLevels === "function") {
    return explicitBidi;
  }
  if (cachedBidiInstance) return cachedBidiInstance;
  if (typeof globalThis !== "undefined" && typeof globalThis.bidi_js === "function") {
    cachedBidiInstance = globalThis.bidi_js();
    return cachedBidiInstance;
  }
  return null;
}

function formatIndoDecimal(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0,00";
  return num.toFixed(2).replace(".", ",");
}

function sanitizeSlugPart(raw, fallback) {
  const clean = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean || fallback;
}

export function buildPdfFilename(kind, slug, yearLabel) {
  const safeSlug = sanitizeSlugPart(slug, "madrasah");
  const safeYear = sanitizeSlugPart(yearLabel, "periode");
  if (kind === "rekap_gabungan") {
    return `Rekap_Gabungan_PKKM_${safeSlug}_${safeYear}.pdf`;
  }
  if (kind === "catatan") {
    return `Catatan_Asesor_${safeSlug}_${safeYear}.pdf`;
  }
  return `Hasil_PKKM_${safeSlug}_${safeYear}.pdf`;
}

function hasFontGlyph(pdfFont, codePoint) {
  const rawFont = pdfFont?.embedder?.font;
  if (rawFont && typeof rawFont.hasGlyphForCodePoint === "function") {
    try {
      return Boolean(rawFont.hasGlyphForCodePoint(codePoint));
    } catch {
      return false;
    }
  }
  // Safe heuristic fallback if font internals differ
  if (codePoint >= 0x20 && codePoint <= 0x7e) return true;
  if (codePoint >= 0xa0 && codePoint <= 0x024f) return true;
  return false;
}

export function sanitizePdfText(raw, fontLatin = null, fontArabic = null) {
  if (raw === null || raw === undefined) return "";
  const normalized = String(raw)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\t/g, "  ")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2705\u2713\u2714]/g, "[v]")
    .replace(/[\u274C\u2717\u2718]/g, "[x]")
    .replace(/\u26A0\uFE0F?/g, "[!]")
    .replace(/[\u2B50\u2605]/g, "*")
    .replace(/[\u2022\u25CF\u25AA]/g, "-");

  let out = "";
  for (const ch of normalized) {
    const cp = ch.codePointAt(0);
    if (cp === 0x0a) {
      out += "\n";
      continue;
    }
    if (cp < 0x20 || cp === 0x7f || cp === 0xfe0e || cp === 0xfe0f || cp === 0x200d) {
      continue;
    }
    if (fontLatin || fontArabic) {
      if (
        (fontLatin && hasFontGlyph(fontLatin, cp)) ||
        (fontArabic && hasFontGlyph(fontArabic, cp))
      ) {
        out += ch;
      }
      continue;
    }
    // Without embedded font handles, keep BMP printable Latin/punctuation & Arabic blocks
    if (
      (cp >= 0x20 && cp <= 0x024f) ||
      (cp >= 0x0600 && cp <= 0x06ff) ||
      (cp >= 0x0750 && cp <= 0x077f) ||
      (cp >= 0x08a0 && cp <= 0x08ff) ||
      (cp >= 0x2000 && cp <= 0x206f) ||
      (cp >= 0xfb50 && cp <= 0xfdff) ||
      (cp >= 0xfe70 && cp <= 0xfeff)
    ) {
      out += ch;
    }
  }
  return out;
}

function detectParaDirection(paraText, bidi) {
  if (!RTL_SCRIPT_RE.test(paraText)) return "ltr";
  if (bidi && typeof bidi.getEmbeddingLevels === "function") {
    const emb = bidi.getEmbeddingLevels(paraText, undefined);
    const p = emb?.paragraphs?.[0];
    if (p && p.level === 1) return "rtl";
  }
  return "ltr";
}

function reorderLevelRunsVisual(runs) {
  if (runs.length <= 1) return runs;
  let maxLevel = 0;
  let minOdd = Infinity;
  for (const r of runs) {
    if (r.level > maxLevel) maxLevel = r.level;
    if ((r.level & 1) === 1 && r.level < minOdd) minOdd = r.level;
  }
  if (!Number.isFinite(minOdd)) return runs;

  const out = runs.slice();
  for (let lvl = maxLevel; lvl >= minOdd; lvl--) {
    let i = 0;
    while (i < out.length) {
      if (out[i].level >= lvl) {
        let j = i;
        while (j + 1 < out.length && out[j + 1].level >= lvl) j++;
        if (j > i) {
          let lo = i;
          let hi = j;
          while (lo < hi) {
            const tmp = out[lo];
            out[lo] = out[hi];
            out[hi] = tmp;
            lo++;
            hi--;
          }
        }
        i = j + 1;
      } else {
        i++;
      }
    }
  }
  return out;
}

function splitRunByFont(runText, isRtl, fontLatin, fontArabic, bidi) {
  const subRuns = [];
  let curFont = null;
  let curIsArabic = false;
  let buf = "";

  const flush = () => {
    if (!buf) return;
    subRuns.push({ text: buf, font: curFont, isArabic: curIsArabic, rtl: isRtl });
    buf = "";
  };

  for (const ch of runText) {
    const cp = ch.codePointAt(0);
    let chosenFont;
    let chosenIsArabic;

    if (isRtl) {
      if (fontArabic && hasFontGlyph(fontArabic, cp)) {
        chosenFont = fontArabic;
        chosenIsArabic = true;
      } else {
        chosenFont = fontLatin;
        chosenIsArabic = false;
      }
    } else if (ARABIC_CHAR_RE.test(ch) && fontArabic && hasFontGlyph(fontArabic, cp)) {
      chosenFont = fontArabic;
      chosenIsArabic = true;
    } else if (hasFontGlyph(fontLatin, cp)) {
      chosenFont = fontLatin;
      chosenIsArabic = false;
    } else if (fontArabic && hasFontGlyph(fontArabic, cp)) {
      chosenFont = fontArabic;
      chosenIsArabic = true;
    } else {
      continue;
    }

    let outCh = ch;
    if (isRtl && !chosenIsArabic && bidi && typeof bidi.getMirroredCharacter === "function") {
      const mirrored = bidi.getMirroredCharacter(ch);
      if (mirrored) outCh = mirrored;
    }

    if (chosenFont !== curFont) {
      flush();
      curFont = chosenFont;
      curIsArabic = chosenIsArabic;
    }
    buf += outCh;
  }
  flush();

  // In an RTL run, multiple font sub-runs flow right-to-left visually.
  // Characters INSIDE each Arabic sub-run remain strictly in logical order so
  // fontkit shapes and orders them RTL natively without double-reversing!
  if (isRtl && subRuns.length > 1) {
    subRuns.reverse();
  }
  return subRuns;
}

/**
 * Compute visual left-to-right runs for a single wrapped line.
 * Uses bidi-js strictly to order visual runs; characters inside each Arabic run stay
 * in logical order so @pdf-lib/fontkit performs Arabic OpenType shaping & RTL ordering natively.
 */
export function layoutBidiLineRuns(line, fontLatin, fontArabic, bidi, paraDir = "ltr") {
  if (!line) return [];
  if (!RTL_SCRIPT_RE.test(line)) {
    return [{ text: line, font: fontLatin, isArabic: false, rtl: false }];
  }

  let levelRuns;
  if (bidi && typeof bidi.getEmbeddingLevels === "function") {
    const emb = bidi.getEmbeddingLevels(line, paraDir);
    const levels = emb.levels;
    levelRuns = [];
    let start = 0;
    for (let i = 1; i <= line.length; i++) {
      if (i === line.length || levels[i] !== levels[start]) {
        levelRuns.push({
          text: line.slice(start, i),
          level: levels[start],
        });
        start = i;
      }
    }
    levelRuns = reorderLevelRunsVisual(levelRuns);
  } else {
    // Fallback script grouping if bidi instance unavailable
    levelRuns = [];
    let curRtl = null;
    let buf = "";
    for (const ch of line) {
      const chRtl = ARABIC_CHAR_RE.test(ch) ? true : ch === " " && curRtl === true ? true : false;
      if (curRtl !== null && chRtl !== curRtl) {
        levelRuns.push({ text: buf, level: curRtl ? 1 : 0 });
        buf = "";
      }
      curRtl = chRtl;
      buf += ch;
    }
    if (buf) levelRuns.push({ text: buf, level: curRtl ? 1 : 0 });
  }

  const visualSegments = [];
  for (const run of levelRuns) {
    const isRtl = (run.level & 1) === 1;
    const subs = splitRunByFont(run.text, isRtl, fontLatin, fontArabic, bidi);
    for (const s of subs) visualSegments.push(s);
  }
  return visualSegments;
}

function measureMixedLineWidth(line, fontLatin, fontArabic, size, bidi, paraDir = "ltr") {
  if (!line) return 0;
  const segs = layoutBidiLineRuns(line, fontLatin, fontArabic, bidi, paraDir);
  let total = 0;
  for (const seg of segs) {
    total += seg.font.widthOfTextAtSize(seg.text, size);
  }
  return total;
}

function wrapMixedText(rawText, fontLatin, fontArabic, size, maxWidth, bidi) {
  const clean = sanitizePdfText(rawText, fontLatin, fontArabic);
  const paragraphs = clean.split("\n");
  const lines = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push({ text: "", paraDir: "ltr" });
      continue;
    }
    const paraDir = detectParaDirection(para, bidi);
    const words = para.trim().split(/\s+/);
    let cur = "";

    for (const word of words) {
      const candidate = cur ? `${cur} ${word}` : word;
      if (measureMixedLineWidth(candidate, fontLatin, fontArabic, size, bidi, paraDir) <= maxWidth) {
        cur = candidate;
      } else {
        if (cur) {
          lines.push({ text: cur, paraDir });
          cur = "";
        }
        if (measureMixedLineWidth(word, fontLatin, fontArabic, size, bidi, paraDir) <= maxWidth) {
          cur = word;
        } else {
          let chunk = "";
          for (const ch of word) {
            const nextChunk = chunk + ch;
            if (
              measureMixedLineWidth(nextChunk, fontLatin, fontArabic, size, bidi, paraDir) <=
              maxWidth
            ) {
              chunk = nextChunk;
            } else {
              if (chunk) lines.push({ text: chunk, paraDir });
              chunk = ch;
            }
          }
          cur = chunk;
        }
      }
    }
    if (cur) lines.push({ text: cur, paraDir });
  }

  return lines.length > 0 ? lines : [{ text: "", paraDir: "ltr" }];
}

function drawMixedText(page, textOrLineObj, opts) {
  const {
    x,
    y,
    size,
    color,
    fontLatin,
    fontArabic,
    bidi,
    align = "left",
    boxWidth = 0,
    opacity,
  } = opts;
  const lineText =
    typeof textOrLineObj === "string"
      ? sanitizePdfText(textOrLineObj, fontLatin, fontArabic)
      : textOrLineObj.text;
  if (!lineText) return 0;

  const paraDir =
    typeof textOrLineObj === "string"
      ? detectParaDirection(lineText, bidi)
      : textOrLineObj.paraDir || "ltr";
  const segs = layoutBidiLineRuns(lineText, fontLatin, fontArabic, bidi, paraDir);
  let totalW = 0;
  const widths = segs.map((seg) => {
    const w = seg.font.widthOfTextAtSize(seg.text, size);
    totalW += w;
    return w;
  });

  let cursorX = x;
  if (align === "center" && boxWidth > 0) {
    cursorX = x + (boxWidth - totalW) / 2;
  } else if (align === "right" && boxWidth > 0) {
    cursorX = x + boxWidth - totalW;
  }

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const drawOpts = {
      x: cursorX,
      y,
      size,
      font: seg.font,
      color,
    };
    if (opacity !== undefined) drawOpts.opacity = opacity;
    page.drawText(seg.text, drawOpts);
    cursorX += widths[i];
  }
  return totalW;
}

function drawCenteredText(page, text, x0, x1, yTop, yBottom, font, size, color, pageH) {
  const str = String(text);
  const w = font.widthOfTextAtSize(str, size);
  const cx = (x0 + x1) / 2;
  const cy = pageH - (yTop + yBottom) / 2;
  page.drawText(str, {
    x: cx - w / 2,
    y: cy - size * 0.34,
    size,
    font,
    color,
  });
}

function drawVectorCheckmark(page, cx, cy, size, color, PDFLib) {
  const s = size || 6.5;
  const x1 = cx - s * 0.58;
  const y1 = cy + s * 0.04;
  const x2 = cx - s * 0.12;
  const y2 = cy - s * 0.44;
  const x3 = cx + s * 0.65;
  const y3 = cy + s * 0.52;
  page.drawLine({
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
    thickness: 2.0,
    color,
    lineCap: PDFLib.LineCapStyle.Round,
  });
  page.drawLine({
    start: { x: x2, y: y2 },
    end: { x: x3, y: y3 },
    thickness: 2.0,
    color,
    lineCap: PDFLib.LineCapStyle.Round,
  });
}

async function embedFontsBundle(outDoc, fontkit, fonts) {
  if (!fontkit) {
    throw new Error("Library @pdf-lib/fontkit belum dimuat.");
  }
  if (!fonts?.regular || !fonts?.bold || !fonts?.arabic) {
    throw new Error("Font Unicode/Arabic (NotoSans-Regular, NotoSans-Bold, NotoNaskhArabic-Regular) belum lengkap.");
  }
  outDoc.registerFontkit(fontkit);
  const [fontRegular, fontBold, fontArabic] = await Promise.all([
    outDoc.embedFont(fonts.regular, { subset: true }),
    outDoc.embedFont(fonts.bold, { subset: true }),
    outDoc.embedFont(fonts.arabic, { subset: true }),
  ]);
  return { fontRegular, fontBold, fontArabic };
}

function sniffImageKind(bytes, mimeType = "") {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  const m = String(mimeType || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpeg";
  return null;
}

async function embedLogoSafe(outDoc, logoInput) {
  if (!logoInput) return null;
  const bytes = logoInput instanceof Uint8Array ? logoInput : logoInput.bytes;
  const mimeType = logoInput instanceof Uint8Array ? "" : logoInput.mimeType || "";
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return null;
  const kind = sniffImageKind(bytes, mimeType);
  try {
    if (kind === "png") return await outDoc.embedPng(bytes);
    if (kind === "jpeg") return await outDoc.embedJpg(bytes);
    return null;
  } catch {
    return null;
  }
}

function drawLogoOrEmblem(page, img, x, y, boxSize, kind, PDFLib) {
  const { rgb } = PDFLib;
  if (img) {
    const scale = Math.min(boxSize / img.width, boxSize / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    page.drawImage(img, {
      x: x + (boxSize - drawW) / 2,
      y: y + (boxSize - drawH) / 2,
      width: drawW,
      height: drawH,
    });
    return;
  }
  // Neutral vector emblem fallback when custom logo is not uploaded
  const bg = kind === "pkkm" ? rgb(1.0, 0.98, 0.92) : rgb(0.93, 0.99, 0.96);
  const border = kind === "pkkm" ? rgb(0.85, 0.47, 0.02) : rgb(0.08, 0.33, 0.18);
  page.drawRectangle({
    x,
    y,
    width: boxSize,
    height: boxSize,
    color: bg,
    borderColor: border,
    borderWidth: 1.2,
  });
  page.drawCircle({
    x: x + boxSize / 2,
    y: y + boxSize / 2,
    size: boxSize * 0.3,
    borderColor: border,
    borderWidth: 1.4,
    color: rgb(1, 1, 1),
  });
  if (kind === "pkkm") {
    drawVectorCheckmark(page, x + boxSize / 2, y + boxSize / 2, boxSize * 0.22, border, PDFLib);
  }
}

function drawDualLogoHeader(page, ctx) {
  const {
    W,
    H,
    marginX,
    title1,
    title2,
    subtitle,
    schoolLogoImg,
    pkkmLogoImg,
    fontBold,
    fontRegular,
    fontArabic,
    bidi,
    PDFLib,
    accentColor,
  } = ctx;
  const { rgb } = PDFLib;
  const emeraldDark = rgb(0.08, 0.33, 0.18);
  const textColor = rgb(0.06, 0.09, 0.16);
  const slateMuted = rgb(0.28, 0.33, 0.41);

  const logoSize = 44;
  const topY = 30;
  const logoY = H - topY - logoSize;

  drawLogoOrEmblem(page, schoolLogoImg, marginX, logoY, logoSize, "school", PDFLib);
  drawLogoOrEmblem(page, pkkmLogoImg, W - marginX - logoSize, logoY, logoSize, "pkkm", PDFLib);

  const textBoxX = marginX + logoSize + 14;
  const textBoxW = W - marginX * 2 - (logoSize + 14) * 2;

  drawMixedText(page, title1, {
    x: textBoxX,
    y: H - 46,
    size: 13.0,
    color: emeraldDark,
    fontLatin: fontBold,
    fontArabic,
    bidi,
    align: "center",
    boxWidth: textBoxW,
  });

  if (title2) {
    drawMixedText(page, title2, {
      x: textBoxX,
      y: H - 63,
      size: 10.8,
      color: textColor,
      fontLatin: fontBold,
      fontArabic,
      bidi,
      align: "center",
      boxWidth: textBoxW,
    });
  }

  if (subtitle) {
    drawMixedText(page, subtitle, {
      x: textBoxX,
      y: H - 76,
      size: 8.6,
      color: slateMuted,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
      align: "center",
      boxWidth: textBoxW,
    });
  }

  page.drawLine({
    start: { x: marginX, y: H - 84 },
    end: { x: W - marginX, y: H - 84 },
    thickness: 1.8,
    color: accentColor || emeraldDark,
  });
}

function normalizePeriodSnapshot(periodSnapshot) {
  const p = periodSnapshot || {};
  const pkkmMode = p.pkkm_mode === "4_tahunan" ? "4_tahunan" : "tahunan";
  const madrasahName = (p.madrasah_name_snapshot || p.madrasahName || "Madrasah").trim();
  const level = (p.level_snapshot || p.level || "").trim();
  const npsn = (p.npsn_snapshot || p.npsn || "").trim();
  const nsm = (p.nsm_snapshot || p.nsm || "").trim();
  const headmasterName = (p.headmaster_name_snapshot || p.headmasterName || "-").trim();
  const headmasterNip = (p.headmaster_nip_snapshot || p.headmasterNip || "").trim();
  const accreditation = (p.accreditation_badge_snapshot || p.accreditation || "").trim();
  const addressFooter = (p.address_footer_snapshot || p.addressFooter || "").trim();
  const yearLabel = (p.year_label || p.yearLabel || "").trim();
  const academicYear = (p.academic_year || p.academicYear || "").trim();
  const label = (p.label || (yearLabel ? `PKKM ${yearLabel}` : "PKKM")).trim();
  const cityDateDefault = (p.city_date_default || p.cityDateDefault || "").trim();
  return {
    pkkmMode,
    madrasahName,
    level,
    npsn,
    nsm,
    headmasterName,
    headmasterNip,
    accreditation,
    addressFooter,
    yearLabel,
    academicYear,
    label,
    cityDateDefault,
  };
}

function normalizeAssessorMeta(assessorMeta, periodSnap) {
  const m = assessorMeta || {};
  const namaPenilai = String(m.namaPenilai ?? m.nama_penilai ?? "").trim();
  const nipPenilai = String(m.nipPenilai ?? m.nip ?? "").trim();
  const tempatTanggal = String(
    m.tempatTanggal ?? m.tempat_tanggal ?? periodSnap?.cityDateDefault ?? ""
  ).trim();
  return {
    namaPenilai,
    nipPenilai,
    tempatTanggal,
    namaDisplay: namaPenilai || ".........................................................",
    nipDisplay: nipPenilai || "............................................",
    tglDisplay:
      tempatTanggal || "...................................., ........................",
  };
}

function buildFooterText(periodSnap) {
  const parts = [periodSnap.madrasahName];
  if (periodSnap.accreditation) parts.push(`Akreditasi ${periodSnap.accreditation}`);
  if (periodSnap.addressFooter) parts.push(periodSnap.addressFooter);
  return `Dokumen dihasilkan otomatis oleh Portal PKKM — ${parts.join(" | ")}`;
}

function stampDraftOnAllPages(outDoc, summary, fonts, bidi, PDFLib) {
  const { rgb, degrees } = PDFLib;
  const pages = outDoc.getPages();
  const stampText = `DRAFT — BELUM LENGKAP (${summary.totalScored}/${summary.totalIndicators})`;
  const bannerBg = rgb(1.0, 0.95, 0.85);
  const bannerBorder = rgb(0.85, 0.35, 0.05);
  const bannerTextColor = rgb(0.72, 0.14, 0.08);

  for (const page of pages) {
    const { width: W, height: H } = page.getSize();
    // Prominent top-right DRAFT ribbon on every single page (above table/header content)
    const boxW = 248;
    const boxH = 16;
    const boxX = W - 52 - boxW;
    const boxY = H - 22;
    page.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
      color: bannerBg,
      borderColor: bannerBorder,
      borderWidth: 0.9,
    });
    drawMixedText(page, stampText, {
      x: boxX,
      y: boxY + 4.5,
      size: 7.8,
      color: bannerTextColor,
      fontLatin: fonts.fontBold,
      fontArabic: fonts.fontArabic,
      bidi,
      align: "center",
      boxWidth: boxW,
    });

    // Subtle diagonal watermark across page center
    page.drawText("DRAFT", {
      x: W * 0.34,
      y: H * 0.38,
      size: 76,
      font: fonts.fontBold,
      color: rgb(0.82, 0.22, 0.15),
      opacity: 0.1,
      rotate: degrees(22),
    });
  }
}

function computeColStatsByPart(scoresMap, pkkmMode) {
  const partIds = pkkmMode === "4_tahunan" ? ["1", "2", "3", "4", "5"] : ["1", "2", "3", "4"];
  const stats = {};
  for (const pid of partIds) {
    stats[pid] = { colCounts: [0, 0, 0, 0], colSums: [0, 0, 0, 0], subtotal: 0 };
  }
  for (const row of PKKM_PDF_MAP.rows) {
    const [code, partId] = row;
    if (!stats[partId]) continue;
    const val = Number(scoresMap && scoresMap[code]);
    if (Number.isInteger(val) && val >= 1 && val <= 4) {
      stats[partId].colCounts[val - 1] += 1;
      stats[partId].colSums[val - 1] += val;
      stats[partId].subtotal += val;
    }
  }
  return stats;
}

function collectNoteEntries(notesMap, scoresMap, indicatorMeta, pkkmMode) {
  const entries = [];
  if (!notesMap || typeof notesMap !== "object") return entries;
  const partById = {};
  for (const pm of PART_META) partById[pm.id] = pm;

  for (const row of PKKM_PDF_MAP.rows) {
    const [code, partId] = row;
    if (pkkmMode !== "4_tahunan" && partId === "5") continue;
    const raw = typeof notesMap[code] === "string" ? notesMap[code].trim() : "";
    if (!raw) continue;
    const pm = partById[partId] || { id: partId, no: "", label: "" };
    const metaObj = indicatorMeta && indicatorMeta[code] ? indicatorMeta[code] : {};
    const val = Number(scoresMap && scoresMap[code]);
    const score = Number.isInteger(val) && val >= 1 && val <= 4 ? val : 0;
    entries.push({
      partId,
      partNo: pm.no,
      partLabel: pm.label,
      code,
      text: typeof metaObj.text === "string" ? metaObj.text : "",
      score,
      note: raw,
    });
  }
  return entries;
}

function formatScoreLabel(score) {
  if (score === 4) return "4 (SB)";
  if (score === 3) return "3 (B)";
  if (score === 2) return "2 (C)";
  if (score === 1) return "1 (K)";
  return "-";
}

function appendCatatanPages(outDoc, ctx) {
  const {
    entries,
    periodSnap,
    assessor,
    isStandalone,
    fonts,
    schoolLogoImg,
    pkkmLogoImg,
    bidi,
    PDFLib,
  } = ctx;
  const { fontRegular, fontBold, fontArabic } = fonts;
  const { rgb } = PDFLib;

  const W = PKKM_PDF_MAP.pageWidth;
  const H = PKKM_PDF_MAP.pageHeight;
  const marginX = 56;
  const contentW = W - marginX * 2;
  const maxY = H - 48;

  const colW = [62, 286, 68, 480]; // sums to 896
  const colX = [marginX];
  for (let k = 0; k < colW.length; k++) colX.push(colX[k] + colW[k]);

  const white = rgb(1, 1, 1);
  const textColor = rgb(0.06, 0.09, 0.16);
  const emeraldDark = rgb(0.08, 0.33, 0.18);
  const emeraldBorder = rgb(0.53, 0.94, 0.67);
  const amberBg = rgb(1.0, 0.98, 0.92);
  const amberBorder = rgb(0.96, 0.62, 0.04);
  const amberDark = rgb(0.57, 0.25, 0.05);
  const partBannerBg = rgb(0.93, 0.99, 0.96);
  const rowAltBg = rgb(0.985, 0.99, 0.99);
  const slateLine = rgb(0.2, 0.25, 0.33);
  const slateMuted = rgb(0.28, 0.33, 0.41);

  const modeTitle = periodSnap.pkkmMode === "4_tahunan" ? "PKKM 4 TAHUNAN" : "PKKM TAHUNAN";
  const headerRowH = 26;
  const partBannerH = 22;
  const indFontSize = 8.4;
  const noteFontSize = 8.8;
  const lineH = 13.0;
  const padY = 7;
  const generatedPages = [];

  function drawTableHeader(page, topY) {
    page.drawRectangle({
      x: marginX,
      y: H - topY - headerRowH,
      width: contentW,
      height: headerRowH,
      color: emeraldDark,
      borderColor: slateLine,
      borderWidth: 0.75,
    });
    const titles = ["Kode", "Indikator Kerja", "Nilai", "Catatan & Rekomendasi Asesor"];
    titles.forEach((ht, idx) => {
      const tw = fontBold.widthOfTextAtSize(ht, 9.2);
      const tx =
        idx === 0 || idx === 2 ? (colX[idx] + colX[idx + 1]) / 2 - tw / 2 : colX[idx] + 8;
      page.drawText(ht, { x: tx, y: H - topY - 16.5, size: 9.2, font: fontBold, color: white });
    });
    for (let k = 1; k < colW.length; k++) {
      page.drawLine({
        start: { x: colX[k], y: H - topY },
        end: { x: colX[k], y: H - topY - headerRowH },
        thickness: 0.75,
        color: emeraldBorder,
      });
    }
    return topY + headerRowH;
  }

  function startFirstPage() {
    const page = outDoc.addPage([W, H]);
    generatedPages.push(page);

    const t1 = isStandalone
      ? `CATATAN & REKOMENDASI ASESOR ${modeTitle}`
      : `LAMPIRAN CATATAN & REKOMENDASI ASESOR ${modeTitle}`;
    const t2 = `${periodSnap.madrasahName.toUpperCase()} — ${periodSnap.label.toUpperCase()}`;
    const subParts = [];
    if (periodSnap.npsn) subParts.push(`NPSN: ${periodSnap.npsn}`);
    if (periodSnap.nsm) subParts.push(`NSM: ${periodSnap.nsm}`);
    if (periodSnap.academicYear) subParts.push(`TA ${periodSnap.academicYear}`);

    drawDualLogoHeader(page, {
      W,
      H,
      marginX,
      title1: t1,
      title2: t2,
      subtitle: subParts.join("  |  "),
      schoolLogoImg,
      pkkmLogoImg,
      fontBold,
      fontRegular,
      fontArabic,
      bidi,
      PDFLib,
      accentColor: amberBorder,
    });

    const boxTop = 92;
    const boxH = 44;
    page.drawRectangle({
      x: marginX,
      y: H - boxTop - boxH,
      width: contentW,
      height: boxH,
      color: amberBg,
      borderColor: amberBorder,
      borderWidth: 1.0,
    });

    const leftX = marginX + 12;
    const rightX = marginX + contentW / 2 + 12;
    const idLine = periodSnap.npsn
      ? `${periodSnap.madrasahName} (NPSN ${periodSnap.npsn})`
      : periodSnap.madrasahName;
    drawMixedText(page, `Nama Madrasah   : ${idLine}`, {
      x: leftX,
      y: H - boxTop - 16,
      size: 9.0,
      color: textColor,
      fontLatin: fontBold,
      fontArabic,
      bidi,
    });
    const headLine = periodSnap.headmasterNip
      ? `${periodSnap.headmasterName} (NIP. ${periodSnap.headmasterNip})`
      : periodSnap.headmasterName;
    drawMixedText(page, `Kepala Madrasah : ${headLine}`, {
      x: leftX,
      y: H - boxTop - 32,
      size: 8.8,
      color: textColor,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
    });
    drawMixedText(page, `Jumlah Indikator Bercatatan : ${entries.length} Indikator`, {
      x: rightX,
      y: H - boxTop - 16,
      size: 9.0,
      color: amberDark,
      fontLatin: fontBold,
      fontArabic,
      bidi,
    });
    drawMixedText(page, `Penilai / Asesor : ${assessor.namaPenilai || "-"}`, {
      x: rightX,
      y: H - boxTop - 32,
      size: 8.8,
      color: textColor,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
    });

    return { page, curY: drawTableHeader(page, boxTop + boxH + 10) };
  }

  function startContPage(withTableHeader) {
    const page = outDoc.addPage([W, H]);
    generatedPages.push(page);
    const runHead = isStandalone
      ? `CATATAN & REKOMENDASI ASESOR ${modeTitle} (Lanjutan)`
      : `LAMPIRAN CATATAN & REKOMENDASI ASESOR ${modeTitle} (Lanjutan)`;
    drawMixedText(page, runHead, {
      x: marginX,
      y: H - 40,
      size: 10.2,
      color: emeraldDark,
      fontLatin: fontBold,
      fontArabic,
      bidi,
    });
    drawMixedText(page, periodSnap.madrasahName, {
      x: marginX,
      y: H - 40,
      size: 8.8,
      color: slateMuted,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
      align: "right",
      boxWidth: contentW,
    });
    page.drawLine({
      start: { x: marginX, y: H - 48 },
      end: { x: W - marginX, y: H - 48 },
      thickness: 1.2,
      color: amberBorder,
    });
    const startY = 58;
    return { page, curY: withTableHeader ? drawTableHeader(page, startY) : startY };
  }

  function drawPartBanner(page, topY, entry) {
    page.drawRectangle({
      x: marginX,
      y: H - topY - partBannerH,
      width: contentW,
      height: partBannerH,
      color: partBannerBg,
      borderColor: slateLine,
      borderWidth: 0.75,
    });
    drawMixedText(page, `Bagian ${entry.partId} (${entry.partNo}). ${entry.partLabel}`, {
      x: marginX + 10,
      y: H - topY - 14.5,
      size: 9.0,
      color: emeraldDark,
      fontLatin: fontBold,
      fontArabic,
      bidi,
    });
    return topY + partBannerH;
  }

  function drawEntrySlice(page, topY, codeLabel, indLines, scoreLabel, noteLines, isAlt) {
    const maxLines = Math.max(1, indLines.length, noteLines.length);
    const rowH = padY * 2 + maxLines * lineH;
    page.drawRectangle({
      x: marginX,
      y: H - topY - rowH,
      width: contentW,
      height: rowH,
      color: isAlt ? rowAltBg : white,
      borderColor: slateLine,
      borderWidth: 0.75,
    });

    const codeStr = sanitizePdfText(codeLabel, fontBold, fontArabic);
    const codeW = fontBold.widthOfTextAtSize(codeStr, 8.6);
    page.drawText(codeStr, {
      x: (colX[0] + colX[1]) / 2 - codeW / 2,
      y: H - topY - padY - 8.8,
      size: 8.6,
      font: fontBold,
      color: emeraldDark,
    });

    indLines.forEach((ln, idx) => {
      if (!ln.text) return;
      drawMixedText(page, ln, {
        x: colX[1] + 7,
        y: H - topY - padY - 8.8 - idx * lineH,
        size: indFontSize,
        color: textColor,
        fontLatin: fontRegular,
        fontArabic,
        bidi,
      });
    });

    const scoreStr = sanitizePdfText(scoreLabel, fontBold, fontArabic);
    const scoreW = fontBold.widthOfTextAtSize(scoreStr, 8.5);
    page.drawText(scoreStr, {
      x: (colX[2] + colX[3]) / 2 - scoreW / 2,
      y: H - topY - padY - 8.8,
      size: 8.5,
      font: fontBold,
      color: scoreLabel === "-" ? slateMuted : emeraldDark,
    });

    noteLines.forEach((ln, idx) => {
      if (!ln.text) return;
      drawMixedText(page, ln, {
        x: colX[3] + 8,
        y: H - topY - padY - 8.8 - idx * lineH,
        size: noteFontSize,
        color: textColor,
        fontLatin: fontRegular,
        fontArabic,
        bidi,
        align: ln.paraDir === "rtl" ? "right" : "left",
        boxWidth: colW[3] - 16,
      });
    });

    for (let k = 1; k < colW.length; k++) {
      page.drawLine({
        start: { x: colX[k], y: H - topY },
        end: { x: colX[k], y: H - topY - rowH },
        thickness: 0.65,
        color: slateLine,
      });
    }
    return topY + rowH;
  }

  let state = startFirstPage();
  let lastPartId = null;

  entries.forEach((entry, entryIdx) => {
    const indLinesAll = wrapMixedText(
      entry.text || "-",
      fontRegular,
      fontArabic,
      indFontSize,
      colW[1] - 14,
      bidi
    );
    const noteLinesAll = wrapMixedText(
      entry.note,
      fontRegular,
      fontArabic,
      noteFontSize,
      colW[3] - 16,
      bidi
    );
    const scoreLabel = formatScoreLabel(entry.score);
    const needBanner = entry.partId !== lastPartId;

    const freshPageStartY = 58 + headerRowH;
    const maxChunkLines = Math.max(1, Math.floor((maxY - freshPageStartY - padY * 2) / lineH));

    if (noteLinesAll.length <= maxChunkLines && indLinesAll.length <= maxChunkLines) {
      const rowH = padY * 2 + Math.max(1, indLinesAll.length, noteLinesAll.length) * lineH;
      const neededH = (needBanner ? partBannerH : 0) + rowH;
      if (state.curY + neededH > maxY) {
        state = startContPage(true);
      }
      if (needBanner) {
        state.curY = drawPartBanner(state.page, state.curY, entry);
        lastPartId = entry.partId;
      }
      state.curY = drawEntrySlice(
        state.page,
        state.curY,
        entry.code,
        indLinesAll,
        scoreLabel,
        noteLinesAll,
        entryIdx % 2 === 1
      );
    } else {
      let offset = 0;
      let isFirstSlice = true;
      while (offset < noteLinesAll.length || isFirstSlice) {
        const bannerCost = isFirstSlice && needBanner ? partBannerH : 0;
        let availLines = Math.floor((maxY - state.curY - bannerCost - padY * 2) / lineH);
        const minNeeded = isFirstSlice ? Math.min(Math.max(indLinesAll.length, 3), maxChunkLines) : 3;
        if (availLines < minNeeded) {
          state = startContPage(true);
          availLines = Math.floor((maxY - state.curY - bannerCost - padY * 2) / lineH);
        }
        if (isFirstSlice && needBanner) {
          state.curY = drawPartBanner(state.page, state.curY, entry);
          lastPartId = entry.partId;
        }
        const take = Math.max(1, availLines);
        const sliceNotes = noteLinesAll.slice(offset, offset + take);
        const sliceInd = isFirstSlice ? indLinesAll : [{ text: "(lanjutan catatan)", paraDir: "ltr" }];
        const sliceCode = isFirstSlice ? entry.code : `${entry.code}*`;
        state.curY = drawEntrySlice(
          state.page,
          state.curY,
          sliceCode,
          sliceInd,
          isFirstSlice ? scoreLabel : "",
          sliceNotes,
          entryIdx % 2 === 1
        );
        offset += sliceNotes.length;
        isFirstSlice = false;
      }
    }
  });

  // Signature block
  const sigBlockH = 104;
  if (state.curY + 18 + sigBlockH > maxY) {
    state = startContPage(false);
  }
  const sigTop = state.curY + 20;
  drawMixedText(
    state.page,
    "Keterangan Nilai: 4 = Sangat Baik (SB)  |  3 = Baik (B)  |  2 = Cukup (C)  |  1 = Kurang (K)",
    {
      x: marginX,
      y: H - sigTop,
      size: 8.2,
      color: slateMuted,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
    }
  );
  drawMixedText(
    state.page,
    "Catatan ini diserahkan kepada madrasah sebagai bahan evaluasi dan tindak lanjut pengembangan berikutnya.",
    {
      x: marginX,
      y: H - sigTop - 14,
      size: 8.2,
      color: slateMuted,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
    }
  );

  const sigX = W - marginX - 270;
  drawMixedText(state.page, assessor.tglDisplay, {
    x: sigX,
    y: H - sigTop,
    size: 9.8,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });
  drawMixedText(state.page, "Penilai / Asesor PKKM,", {
    x: sigX,
    y: H - sigTop - 15,
    size: 9.8,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });
  drawMixedText(state.page, assessor.namaDisplay, {
    x: sigX,
    y: H - sigTop - 70,
    size: 10.0,
    color: textColor,
    fontLatin: fontBold,
    fontArabic,
    bidi,
  });
  drawMixedText(state.page, `NIP. ${assessor.nipDisplay}`, {
    x: sigX,
    y: H - sigTop - 85,
    size: 9.4,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });

  const footerStr = buildFooterText(periodSnap);
  const totalNotesPages = generatedPages.length;
  generatedPages.forEach((pg, idx) => {
    drawMixedText(pg, footerStr, {
      x: marginX,
      y: 22,
      size: 7.8,
      color: slateMuted,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
    });
    const pgLabel = `Halaman Catatan ${idx + 1} / ${totalNotesPages}`;
    drawMixedText(pg, pgLabel, {
      x: marginX,
      y: 22,
      size: 8.0,
      color: slateMuted,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
      align: "right",
      boxWidth: contentW,
    });
  });
}

function drawRekapitulasiPage(outDoc, ctx) {
  const {
    summary,
    periodSnap,
    assessor,
    fonts,
    schoolLogoImg,
    pkkmLogoImg,
    bidi,
    PDFLib,
  } = ctx;
  const { fontRegular, fontBold, fontArabic } = fonts;
  const { rgb } = PDFLib;

  const W = PKKM_PDF_MAP.pageWidth;
  const H = PKKM_PDF_MAP.pageHeight;
  const marginX = 56;
  const contentW = W - marginX * 2;
  const isFourYear = periodSnap.pkkmMode === "4_tahunan";
  const activeParts = isFourYear ? PART_META : PART_META.slice(0, 4);

  const white = rgb(1, 1, 1);
  const textColor = rgb(0.06, 0.09, 0.16);
  const emeraldDark = rgb(0.08, 0.33, 0.18);
  const emeraldBg = rgb(0.93, 0.99, 0.96);
  const emeraldBorder = rgb(0.53, 0.94, 0.67);
  const amberBg = rgb(1.0, 0.97, 0.9);
  const amberBorder = rgb(0.85, 0.47, 0.02);
  const amberDark = rgb(0.65, 0.25, 0.05);
  const slateLine = rgb(0.2, 0.25, 0.33);
  const slateMuted = rgb(0.28, 0.33, 0.41);

  const page = outDoc.addPage([W, H]);

  const title1 = isFourYear
    ? "REKAPITULASI HASIL PENILAIAN KINERJA KEPALA MADRASAH (PKKM 4 TAHUNAN)"
    : "REKAPITULASI HASIL PENILAIAN KINERJA KEPALA MADRASAH (PKKM TAHUNAN)";
  const title2 = `${periodSnap.madrasahName.toUpperCase()} — ${periodSnap.label.toUpperCase()}`;
  const subPieces = [];
  if (periodSnap.level) subPieces.push(`Jenjang ${periodSnap.level}`);
  if (periodSnap.npsn) subPieces.push(`NPSN: ${periodSnap.npsn}`);
  if (periodSnap.nsm) subPieces.push(`NSM: ${periodSnap.nsm}`);
  if (periodSnap.accreditation) subPieces.push(`Akreditasi: ${periodSnap.accreditation}`);

  drawDualLogoHeader(page, {
    W,
    H,
    marginX,
    title1,
    title2,
    subtitle: subPieces.join("  |  "),
    schoolLogoImg,
    pkkmLogoImg,
    fontBold,
    fontRegular,
    fontArabic,
    bidi,
    PDFLib,
    accentColor: emeraldDark,
  });

  // Identity Box (frozen period snapshots)
  const idTop = 94;
  const idH = 58;
  page.drawRectangle({
    x: marginX,
    y: H - idTop - idH,
    width: contentW,
    height: idH,
    color: emeraldBg,
    borderColor: emeraldBorder,
    borderWidth: 1.0,
  });
  const infoLeftX = marginX + 14;
  const infoRightX = marginX + contentW / 2 + 10;

  drawMixedText(page, `Nama Madrasah   : ${periodSnap.madrasahName}`, {
    x: infoLeftX,
    y: H - idTop - 18,
    size: 9.4,
    color: textColor,
    fontLatin: fontBold,
    fontArabic,
    bidi,
  });
  const idNumbers = [
    periodSnap.npsn ? `NPSN ${periodSnap.npsn}` : "",
    periodSnap.nsm ? `NSM ${periodSnap.nsm}` : "",
    periodSnap.academicYear ? `TA ${periodSnap.academicYear}` : "",
  ]
    .filter(Boolean)
    .join(" / ");
  drawMixedText(page, `Identitas / TA    : ${idNumbers || "-"}`, {
    x: infoLeftX,
    y: H - idTop - 34,
    size: 9.0,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });
  const headStr = periodSnap.headmasterNip
    ? `${periodSnap.headmasterName} (NIP. ${periodSnap.headmasterNip})`
    : periodSnap.headmasterName;
  drawMixedText(page, `Kepala Madrasah : ${headStr}`, {
    x: infoLeftX,
    y: H - idTop - 49,
    size: 9.0,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });

  drawMixedText(
    page,
    isFourYear
      ? "Jenis Penilaian    : PKKM 4 Tahunan (Komponen A s.d. E)"
      : "Jenis Penilaian    : PKKM Tahunan (Komponen A s.d. D)",
    {
      x: infoRightX,
      y: H - idTop - 18,
      size: 9.4,
      color: emeraldDark,
      fontLatin: fontBold,
      fontArabic,
      bidi,
    }
  );
  drawMixedText(
    page,
    isFourYear
      ? "Skor Maksimal     : 432 (108 Indikator x 4)"
      : "Skor Maksimal     : 380 (95 Indikator x 4; Bagian E dilewati)",
    {
      x: infoRightX,
      y: H - idTop - 34,
      size: 9.0,
      color: textColor,
      fontLatin: fontRegular,
      fontArabic,
      bidi,
    }
  );
  drawMixedText(
    page,
    `Progres Dinilai    : ${summary.totalScored} dari ${summary.totalIndicators} Indikator (${
      summary.isComplete ? "Lengkap" : "DRAFT - Belum Lengkap"
    })`,
    {
      x: infoRightX,
      y: H - idTop - 49,
      size: 9.0,
      color: summary.isComplete ? textColor : amberDark,
      fontLatin: summary.isComplete ? fontRegular : fontBold,
      fontArabic,
      bidi,
    }
  );

  // Recap Table
  const tblTop = 166;
  const colW = [54, 412, 110, 110, 110, 100]; // sums to 896
  const colX = [marginX];
  for (let k = 0; k < colW.length; k++) colX.push(colX[k] + colW[k]);

  const rowH = isFourYear ? 25.5 : 28.5;
  page.drawRectangle({
    x: marginX,
    y: H - tblTop - rowH,
    width: contentW,
    height: rowH,
    color: emeraldDark,
  });
  const headers = [
    "No",
    "Komponen Tugas Utama Kepala Madrasah",
    "Indikator Dinilai",
    "Skor Perolehan",
    "Skor Maksimal",
    "Capaian (%)",
  ];
  headers.forEach((ht, idx) => {
    const tw = fontBold.widthOfTextAtSize(ht, 9.2);
    const tx = idx === 1 ? colX[idx] + 10 : (colX[idx] + colX[idx + 1]) / 2 - tw / 2;
    page.drawText(ht, {
      x: tx,
      y: H - tblTop - rowH * 0.64,
      size: 9.2,
      font: fontBold,
      color: white,
    });
  });

  let curY = tblTop + rowH;
  activeParts.forEach((pm, rIdx) => {
    const ps = summary.byPart[pm.id] || { scored: 0, total: pm.count, score: 0, maxScore: pm.maxScore };
    const pctHundredths =
      ps.maxScore > 0 ? Math.floor((ps.score * 20000 + ps.maxScore) / (2 * ps.maxScore)) : 0;
    const pctStr = `${formatIndoDecimal(pctHundredths / 100)}%`;
    const bg = rIdx % 2 === 1 ? rgb(0.97, 0.98, 0.99) : white;
    page.drawRectangle({
      x: marginX,
      y: H - curY - rowH,
      width: contentW,
      height: rowH,
      color: bg,
      borderColor: slateLine,
      borderWidth: 0.75,
    });
    const vals = [
      pm.no,
      `${pm.id}. ${pm.label}`,
      `${ps.scored} / ${pm.count}`,
      String(ps.score),
      String(pm.maxScore),
      pctStr,
    ];
    vals.forEach((vt, idx) => {
      const fnt = idx === 3 ? fontBold : fontRegular;
      const fcol = idx === 3 ? emeraldDark : textColor;
      const tw = fnt.widthOfTextAtSize(vt, 9.4);
      const tx = idx === 1 ? colX[idx] + 10 : (colX[idx] + colX[idx + 1]) / 2 - tw / 2;
      page.drawText(vt, {
        x: tx,
        y: H - curY - rowH * 0.64,
        size: 9.4,
        font: fnt,
        color: fcol,
      });
    });
    curY += rowH;
  });

  // Total Row
  const nilaiStr = formatIndoDecimal(summary.nilaiAkhir);
  page.drawRectangle({
    x: marginX,
    y: H - curY - rowH,
    width: contentW,
    height: rowH,
    color: rgb(0.86, 0.99, 0.91),
    borderColor: emeraldDark,
    borderWidth: 1.0,
  });
  const totalVals = [
    "",
    isFourYear
      ? "JUMLAH SKOR TOTAL PKKM 4 TAHUNAN (KOMPONEN A - E)"
      : "JUMLAH SKOR TOTAL PKKM TAHUNAN (KOMPONEN A - D)",
    `${summary.totalScored} / ${summary.totalIndicators}`,
    String(summary.totalScore),
    String(summary.maxTotal),
    `${nilaiStr}%`,
  ];
  totalVals.forEach((vt, idx) => {
    if (!vt) return;
    const tw = fontBold.widthOfTextAtSize(vt, 9.5);
    const tx = idx === 1 ? colX[idx] + 10 : (colX[idx] + colX[idx + 1]) / 2 - tw / 2;
    page.drawText(vt, {
      x: tx,
      y: H - curY - rowH * 0.64,
      size: 9.5,
      font: fontBold,
      color: emeraldDark,
    });
  });
  curY += rowH;

  for (let k = 1; k < colW.length; k++) {
    page.drawLine({
      start: { x: colX[k], y: H - tblTop },
      end: { x: colX[k], y: H - curY },
      thickness: 0.75,
      color: slateLine,
    });
  }

  // Nilai Akhir & Predikat Highlight Bar
  const resTop = curY + 10;
  const resH = 36;
  page.drawRectangle({
    x: marginX,
    y: H - resTop - resH,
    width: contentW,
    height: resH,
    color: summary.isComplete ? emeraldBg : amberBg,
    borderColor: summary.isComplete ? emeraldDark : amberBorder,
    borderWidth: 1.2,
  });

  const formulaLabel = isFourYear ? "NILAI AKHIR PKKM 4 TAHUNAN" : "NILAI AKHIR PKKM TAHUNAN";
  page.drawText(
    `${formulaLabel} = (${summary.totalScore} / ${summary.maxTotal}) x 100 = ${nilaiStr}`,
    {
      x: marginX + 14,
      y: H - resTop - 22,
      size: 10.6,
      font: fontBold,
      color: summary.isComplete ? emeraldDark : amberDark,
    }
  );

  const predText = summary.isComplete
    ? `PREDIKAT KINERJA: ${summary.predikat.toUpperCase()}`
    : `PREDIKAT: Belum Lengkap (${summary.totalScored}/${summary.totalIndicators})`;
  const predW = fontBold.widthOfTextAtSize(predText, 10.8);
  page.drawText(predText, {
    x: W - marginX - predW - 14,
    y: H - resTop - 22,
    size: 10.8,
    font: fontBold,
    color: summary.isComplete ? emeraldDark : amberDark,
  });

  // Official Predikat scale legend (matches spec §5.4 exact hundredths thresholds)
  page.drawText(
    "Skala Predikat:  90,01 - 100,00 = Amat Baik  |  75,01 - 90,00 = Baik  |  60,01 - 75,00 = Cukup  |  50,01 - 60,00 = Sedang  |  0,00 - 50,00 = Kurang",
    {
      x: marginX,
      y: H - resTop - resH - 14,
      size: 8.0,
      font: fontRegular,
      color: slateMuted,
    }
  );

  // Assessor signature block (right side)
  const sigX = W - marginX - 270;
  const sigTop = resTop + resH + 30;
  drawMixedText(page, assessor.tglDisplay, {
    x: sigX,
    y: H - sigTop,
    size: 9.8,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });
  drawMixedText(page, "Penilai / Asesor PKKM,", {
    x: sigX,
    y: H - sigTop - 14,
    size: 9.8,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });
  drawMixedText(page, assessor.namaDisplay, {
    x: sigX,
    y: H - sigTop - 68,
    size: 10.0,
    color: textColor,
    fontLatin: fontBold,
    fontArabic,
    bidi,
  });
  drawMixedText(page, `NIP. ${assessor.nipDisplay}`, {
    x: sigX,
    y: H - sigTop - 83,
    size: 9.4,
    color: textColor,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });

  // Footer
  drawMixedText(page, buildFooterText(periodSnap), {
    x: marginX,
    y: 22,
    size: 7.8,
    color: slateMuted,
    fontLatin: fontRegular,
    fontArabic,
    bidi,
  });
}

/**
 * Generate full Hasil PKKM PDF (Tahunan: 15p + notes; 4-Tahunan: 16p + notes).
 */
export async function generateHasilPkkmPdf(
  PDFLib,
  fontkit,
  instrumenBytes,
  fonts,
  logos,
  scoresMap,
  periodSnapshot,
  assessorMeta,
  options = {}
) {
  if (!PDFLib || !PDFLib.PDFDocument) {
    throw new Error("Library pdf-lib belum siap dimuat.");
  }
  const { PDFDocument, rgb } = PDFLib;
  const periodSnap = normalizePeriodSnapshot(periodSnapshot);
  const assessor = normalizeAssessorMeta(assessorMeta, periodSnap);
  const bidi = getBidiInstance(options?.bidi);
  const isFourYear = periodSnap.pkkmMode === "4_tahunan";

  const srcDoc = await PDFDocument.load(instrumenBytes);
  const outDoc = await PDFDocument.create();

  const embeddedFonts = await embedFontsBundle(outDoc, fontkit, fonts);
  const [schoolLogoImg, pkkmLogoImg] = await Promise.all([
    embedLogoSafe(outDoc, logos?.school),
    embedLogoSafe(outDoc, logos?.pkkm),
  ]);

  // Copy Pages 1..14 for Tahunan, or all Pages 1..15 for 4-Tahunan
  const targetSrcPages = isFourYear
    ? Math.min(15, srcDoc.getPageCount())
    : Math.min(14, srcDoc.getPageCount());
  const pageIndices = [];
  for (let i = 0; i < targetSrcPages; i++) pageIndices.push(i);
  const copiedPages = await outDoc.copyPages(srcDoc, pageIndices);
  copiedPages.forEach((p) => outDoc.addPage(p));

  const pages = outDoc.getPages();
  const H = PKKM_PDF_MAP.pageHeight;
  const colBounds = PKKM_PDF_MAP.colBounds;
  const checkColor = rgb(0.08, 0.33, 0.18);
  const textColor = rgb(0.06, 0.09, 0.16);
  const white = rgb(1, 1, 1);
  const emeraldDark = rgb(0.08, 0.33, 0.18);
  const emeraldBg = rgb(0.93, 0.99, 0.96);
  const emeraldBorder = rgb(0.53, 0.94, 0.67);
  const slateMuted = rgb(0.28, 0.33, 0.41);

  const summary = computeSummary(scoresMap || {}, periodSnap.pkkmMode);
  const colStats = computeColStatsByPart(scoresMap || {}, periodSnap.pkkmMode);

  // 1. Stamp vector checkmarks on scored rows
  for (const row of PKKM_PDF_MAP.rows) {
    const [code, partId, pageIdx, y0, y1] = row;
    if (!isFourYear && partId === "5") continue;
    const val = Number(scoresMap && scoresMap[code]);
    if (!(Number.isInteger(val) && val >= 1 && val <= 4)) continue;
    const page = pages[pageIdx];
    if (!page) continue;
    const [bx0, bx1] = colBounds[val - 1];
    const cx = (bx0 + bx1) / 2;
    const cy = H - (y0 + y1) / 2;
    drawVectorCheckmark(page, cx, cy, 6.8, checkColor, PDFLib);
  }

  // 2. White-mask original '0' cells and write calculated subtotals for active parts
  const activePartIds = isFourYear ? ["1", "2", "3", "4", "5"] : ["1", "2", "3", "4"];
  for (const pid of activePartIds) {
    const blk = PKKM_PDF_MAP.subtotals[pid];
    const pStats = colStats[pid];
    const sRow = blk.skorRow;
    const pRow = blk.perolehanRow;
    const pageS = pages[sRow.p];
    const pageP = pages[pRow.p];
    if (!pageS || !pageP) continue;

    for (let c = 0; c < 4; c++) {
      const [bx0, bx1] = colBounds[c];
      pageS.drawRectangle({
        x: bx0 + 1.6,
        y: H - sRow.y1 + 1.6,
        width: bx1 - bx0 - 3.2,
        height: sRow.y1 - sRow.y0 - 3.2,
        color: white,
      });
      drawCenteredText(
        pageS,
        String(pStats.colSums[c]),
        bx0,
        bx1,
        sRow.y0,
        sRow.y1,
        embeddedFonts.fontBold,
        8.5,
        textColor,
        H
      );
    }

    const mergedX0 = colBounds[0][0];
    const mergedX1 = colBounds[3][1];
    pageP.drawRectangle({
      x: mergedX0 + 1.8,
      y: H - pRow.y1 + 1.6,
      width: mergedX1 - mergedX0 - 3.6,
      height: pRow.y1 - pRow.y0 - 3.2,
      color: white,
    });
    drawCenteredText(
      pageP,
      String(pStats.subtotal),
      mergedX0,
      mergedX1,
      pRow.y0,
      pRow.y1,
      embeddedFonts.fontBold,
      9.0,
      emeraldDark,
      H
    );
  }

  // 3. Mode-specific handling for Page 14 (mask Bagian E in Tahunan) or Page 15 (Totals + Signature in 4-Tahunan)
  if (!isFourYear) {
    const p14 = pages[13];
    const mask = PKKM_PDF_MAP.partEMask;
    p14.drawRectangle({
      x: mask.x0 - 2,
      y: H - mask.y1 - 4,
      width: mask.x1 - mask.x0 + 4,
      height: mask.y1 - mask.y0 + 5,
      color: white,
    });
    p14.drawLine({
      start: { x: mask.tableX0, y: H - mask.topLineY },
      end: { x: mask.tableX1, y: H - mask.topLineY },
      thickness: 1.6,
      color: rgb(0, 0, 0),
    });

    const noteYTop = mask.topLineY + 18;
    const noteH = 38;
    p14.drawRectangle({
      x: mask.tableX0,
      y: H - noteYTop - noteH,
      width: mask.tableX1 - mask.tableX0,
      height: noteH,
      color: emeraldBg,
      borderColor: emeraldBorder,
      borderWidth: 1.0,
    });
    p14.drawText(
      "Catatan PKKM Tahunan: Bagian E (Hasil Kinerja Kepala Madrasah, 5.1 - 5.4) merupakan instrumen penilaian 4 tahunan sehingga dilewati pada penilaian tahunan ini.",
      {
        x: mask.tableX0 + 14,
        y: H - noteYTop - 16,
        size: 9.0,
        font: embeddedFonts.fontBold,
        color: emeraldDark,
      }
    );
    p14.drawText(
      "Rekapitulasi Skor Bagian A-D (Skor Maksimal 380), Nilai Akhir (Skala 100), Predikat, dan Pengesahan Penilai disajikan pada halaman berikutnya (Halaman 15).",
      {
        x: mask.tableX0 + 14,
        y: H - noteYTop - 30,
        size: 8.6,
        font: embeddedFonts.fontRegular,
        color: slateMuted,
      }
    );
  } else {
    // 4-Tahunan Page 15: Grand Total (/ 432), Nilai Akhir, and Assessor signature
    const gt = PKKM_PDF_MAP.grandTotal;
    const p15 = pages[gt.p];
    if (p15) {
      const mergedX0 = colBounds[0][0];
      const mergedX1 = colBounds[3][1];

      // JUMLAH SKOR TOTAL
      p15.drawRectangle({
        x: mergedX0 + 1.8,
        y: H - gt.jumlahTotalRow.y1 + 1.4,
        width: mergedX1 - mergedX0 - 3.6,
        height: gt.jumlahTotalRow.y1 - gt.jumlahTotalRow.y0 - 2.8,
        color: white,
      });
      drawCenteredText(
        p15,
        String(summary.totalScore),
        mergedX0,
        mergedX1,
        gt.jumlahTotalRow.y0,
        gt.jumlahTotalRow.y1,
        embeddedFonts.fontBold,
        9.0,
        emeraldDark,
        H
      );

      // SKOR TOTAL PEROLEHAN PENILAIAN KINERJA KEPALA MADRASAH (Skala 100)
      p15.drawRectangle({
        x: mergedX0 + 1.8,
        y: H - gt.nilaiTotalRow.y1 + 1.4,
        width: mergedX1 - mergedX0 - 3.6,
        height: gt.nilaiTotalRow.y1 - gt.nilaiTotalRow.y0 - 2.8,
        color: white,
      });
      drawCenteredText(
        p15,
        formatIndoDecimal(summary.nilaiAkhir),
        mergedX0,
        mergedX1,
        gt.nilaiTotalRow.y0,
        gt.nilaiTotalRow.y1,
        embeddedFonts.fontBold,
        9.2,
        emeraldDark,
        H
      );

      // Fill Page 15 signature lines if assessor info provided
      const sig = gt.signature;
      if (assessor.tempatTanggal) {
        p15.drawRectangle({
          x: sig.x - 2,
          y: H - sig.dateYTop - 3,
          width: sig.maxX - sig.x,
          height: 14,
          color: white,
        });
        drawMixedText(p15, assessor.tempatTanggal, {
          x: sig.x,
          y: H - sig.dateYTop,
          size: 9.2,
          color: textColor,
          fontLatin: embeddedFonts.fontRegular,
          fontArabic: embeddedFonts.fontArabic,
          bidi,
        });
      }
      if (assessor.namaPenilai) {
        p15.drawRectangle({
          x: sig.x - 2,
          y: H - sig.nameYTop - 3,
          width: sig.maxX - sig.x,
          height: 14,
          color: white,
        });
        drawMixedText(p15, assessor.namaPenilai, {
          x: sig.x,
          y: H - sig.nameYTop,
          size: 9.5,
          color: textColor,
          fontLatin: embeddedFonts.fontBold,
          fontArabic: embeddedFonts.fontArabic,
          bidi,
        });
      }
      if (assessor.nipPenilai) {
        drawMixedText(p15, assessor.nipPenilai, {
          x: sig.nipX,
          y: H - sig.nipYTop,
          size: 9.0,
          color: textColor,
          fontLatin: embeddedFonts.fontRegular,
          fontArabic: embeddedFonts.fontArabic,
          bidi,
        });
      }
    }
  }

  // 4. Add Rekapitulasi Page (Page 15 for Tahunan, Page 16 for 4-Tahunan)
  drawRekapitulasiPage(outDoc, {
    summary,
    periodSnap,
    assessor,
    fonts: embeddedFonts,
    schoolLogoImg,
    pkkmLogoImg,
    bidi,
    PDFLib,
  });

  // 5. Optional Lampiran Catatan & Rekomendasi Asesor (Page 16+ or 17+)
  if (options?.includeNotes && options?.notesMap) {
    const noteEntries = collectNoteEntries(
      options.notesMap,
      scoresMap,
      options.indicatorMeta,
      periodSnap.pkkmMode
    );
    if (noteEntries.length > 0) {
      appendCatatanPages(outDoc, {
        entries: noteEntries,
        periodSnap,
        assessor,
        isStandalone: false,
        fonts: embeddedFonts,
        schoolLogoImg,
        pkkmLogoImg,
        bidi,
        PDFLib,
      });
    }
  }

  // 6. Stamp DRAFT on EVERY SINGLE PAGE if incomplete
  if (!summary.isComplete) {
    stampDraftOnAllPages(outDoc, summary, embeddedFonts, bidi, PDFLib);
  }

  // 7. Dynamic PDF Metadata (strictly zero hardcoded school names/years)
  const modeLabel = isFourYear ? "4 Tahunan" : "Tahunan";
  outDoc.setTitle(`Hasil PKKM ${modeLabel} — ${periodSnap.madrasahName} (${periodSnap.label})`);
  outDoc.setSubject(`Instrumen & Rekapitulasi Hasil PKKM ${modeLabel} ${periodSnap.label}`);
  outDoc.setAuthor(assessor.namaPenilai || periodSnap.madrasahName);
  outDoc.setCreator("PKKM SaaS");
  outDoc.setProducer("PKKM SaaS PDF Generator");

  return await outDoc.save();
}

/**
 * Generate standalone Catatan & Rekomendasi Asesor PDF with dual logos & Unicode/Arabic BiDi.
 */
export async function generateCatatanAsesorPdf(
  PDFLib,
  fontkit,
  fonts,
  logos,
  notesMap,
  scoresMap,
  periodSnapshot,
  assessorMeta,
  options = {}
) {
  if (!PDFLib || !PDFLib.PDFDocument) {
    throw new Error("Library pdf-lib belum siap dimuat.");
  }
  const periodSnap = normalizePeriodSnapshot(periodSnapshot);
  const assessor = normalizeAssessorMeta(assessorMeta, periodSnap);
  const bidi = getBidiInstance(options?.bidi);

  const entries = collectNoteEntries(
    notesMap,
    scoresMap,
    options?.indicatorMeta,
    periodSnap.pkkmMode
  );
  if (entries.length === 0) {
    throw new Error("Belum ada catatan asesor untuk diunduh.");
  }

  const { PDFDocument } = PDFLib;
  const outDoc = await PDFDocument.create();
  const embeddedFonts = await embedFontsBundle(outDoc, fontkit, fonts);
  const [schoolLogoImg, pkkmLogoImg] = await Promise.all([
    embedLogoSafe(outDoc, logos?.school),
    embedLogoSafe(outDoc, logos?.pkkm),
  ]);

  appendCatatanPages(outDoc, {
    entries,
    periodSnap,
    assessor,
    isStandalone: true,
    fonts: embeddedFonts,
    schoolLogoImg,
    pkkmLogoImg,
    bidi,
    PDFLib,
  });

  const summary = computeSummary(scoresMap || {}, periodSnap.pkkmMode);
  if (!summary.isComplete) {
    stampDraftOnAllPages(outDoc, summary, embeddedFonts, bidi, PDFLib);
  }

  const modeLabel = periodSnap.pkkmMode === "4_tahunan" ? "4 Tahunan" : "Tahunan";
  outDoc.setTitle(
    `Catatan & Rekomendasi Asesor PKKM ${modeLabel} — ${periodSnap.madrasahName} (${periodSnap.label})`
  );
  outDoc.setSubject(`Catatan dan Rekomendasi Pengembangan Madrasah ${periodSnap.label}`);
  outDoc.setAuthor(assessor.namaPenilai || periodSnap.madrasahName);
  outDoc.setCreator("PKKM SaaS");
  outDoc.setProducer("PKKM SaaS PDF Generator");

  return await outDoc.save();
}

function normalizeCombinedCompleteAssessors(combinedSummary, pkkmMode) {
  const expectedTotal = pkkmMode === "4_tahunan" ? 108 : 95;
  const maxTotal = expectedTotal * 4;
  const rawList = Array.isArray(combinedSummary?.completeAssessors)
    ? combinedSummary.completeAssessors
    : Array.isArray(combinedSummary?.assessors)
      ? combinedSummary.assessors
      : [];

  const normalized = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    if (item.scores && typeof item.scores === "object") {
      const s = computeSummary(item.scores, pkkmMode);
      if (!s.isComplete) continue;
      normalized.push({
        userId: item.userId || "",
        displayName: item.displayName || item.namaPenilai || "Asesor",
        namaPenilai: (item.namaPenilai || item.displayName || "Asesor").trim(),
        nip: String(item.nip || item.nipPenilai || "").trim(),
        tempatTanggal: String(item.tempatTanggal || item.tempat_tanggal || "").trim(),
        totalScored: s.totalScored,
        totalScore: s.totalScore,
        nilaiHundredths: s.nilaiHundredths,
        nilaiAkhir: s.nilaiAkhir,
        predikat: s.predikat,
        byPart: s.byPart,
      });
      continue;
    }

    if (Number.isInteger(item.totalScored) && item.totalScored !== expectedTotal) continue;
    const isComplete =
      item.isComplete === true ||
      (Number.isInteger(item.totalScored) && item.totalScored === expectedTotal);
    if (!isComplete) continue;

    const totalScore = Number.isFinite(Number(item.totalScore)) ? Number(item.totalScore) : 0;
    const nilaiHundredths = Number.isInteger(item.nilaiHundredths)
      ? item.nilaiHundredths
      : Number.isInteger(item.totalScore)
        ? Math.floor((totalScore * 20000 + maxTotal) / (2 * maxTotal))
        : Math.round(Number(item.nilaiAkhir || 0) * 100);
    const nilaiAkhir = nilaiHundredths / 100;

    normalized.push({
      userId: item.userId || "",
      displayName: item.displayName || item.namaPenilai || "Asesor",
      namaPenilai: (item.namaPenilai || item.displayName || "Asesor").trim(),
      nip: String(item.nip || item.nipPenilai || "").trim(),
      tempatTanggal: String(item.tempatTanggal || item.tempat_tanggal || "").trim(),
      totalScored: expectedTotal,
      totalScore,
      nilaiHundredths,
      nilaiAkhir,
      predikat: predikatFromNilai(nilaiAkhir),
      byPart: item.byPart || {},
    });
  }

  return normalized;
}

/**
 * Generate Rekap Rata-Rata Gabungan Antar-Asesor PDF (complete assessors only, exact integer-hundredths).
 */
export async function generateRekapGabunganPdf(
  PDFLib,
  fontkit,
  fonts,
  logos,
  combinedSummary,
  periodSnapshot,
  options = {}
) {
  if (!PDFLib || !PDFLib.PDFDocument) {
    throw new Error("Library pdf-lib belum siap dimuat.");
  }
  const periodSnap = normalizePeriodSnapshot(periodSnapshot);
  const bidi = getBidiInstance(options?.bidi);
  const isFourYear = periodSnap.pkkmMode === "4_tahunan";
  const activeParts = isFourYear ? PART_META : PART_META.slice(0, 4);
  const totalIndicators = isFourYear ? 108 : 95;
  const maxTotal = totalIndicators * 4;

  // Strictly include ONLY complete assessors and recompute average in exact integer hundredths
  const completeAssessors = normalizeCombinedCompleteAssessors(
    combinedSummary,
    periodSnap.pkkmMode
  );
  if (completeAssessors.length < 2) {
    throw new Error(
      "Rekap Gabungan memerlukan minimal 2 asesor yang telah menyelesaikan seluruh indikator."
    );
  }

  const k = completeAssessors.length;
  const sumHundredths = completeAssessors.reduce((acc, a) => acc + a.nilaiHundredths, 0);
  const avgHundredths = Math.floor((sumHundredths * 2 + k) / (2 * k));
  const averageNilaiAkhir = avgHundredths / 100;
  const combinedPredikat = predikatFromNilai(averageNilaiAkhir);

  const { PDFDocument, rgb } = PDFLib;
  const outDoc = await PDFDocument.create();
  const embeddedFonts = await embedFontsBundle(outDoc, fontkit, fonts);
  const [schoolLogoImg, pkkmLogoImg] = await Promise.all([
    embedLogoSafe(outDoc, logos?.school),
    embedLogoSafe(outDoc, logos?.pkkm),
  ]);

  const W = PKKM_PDF_MAP.pageWidth;
  const H = PKKM_PDF_MAP.pageHeight;
  const marginX = 56;
  const contentW = W - marginX * 2;
  const maxY = H - 46;

  const white = rgb(1, 1, 1);
  const textColor = rgb(0.06, 0.09, 0.16);
  const emeraldDark = rgb(0.08, 0.33, 0.18);
  const emeraldBg = rgb(0.93, 0.99, 0.96);
  const emeraldBorder = rgb(0.53, 0.94, 0.67);
  const slateLine = rgb(0.2, 0.25, 0.33);
  const slateMuted = rgb(0.28, 0.33, 0.41);

  const page = outDoc.addPage([W, H]);

  const modeLabel = isFourYear ? "PKKM 4 TAHUNAN" : "PKKM TAHUNAN";
  const title1 = `REKAPITULASI RATA-RATA GABUNGAN ANTAR-ASESOR (${modeLabel})`;
  const title2 = `${periodSnap.madrasahName.toUpperCase()} — ${periodSnap.label.toUpperCase()}`;
  const subPieces = [];
  if (periodSnap.level) subPieces.push(`Jenjang ${periodSnap.level}`);
  if (periodSnap.npsn) subPieces.push(`NPSN: ${periodSnap.npsn}`);
  if (periodSnap.nsm) subPieces.push(`NSM: ${periodSnap.nsm}`);
  if (periodSnap.accreditation) subPieces.push(`Akreditasi: ${periodSnap.accreditation}`);

  drawDualLogoHeader(page, {
    W,
    H,
    marginX,
    title1,
    title2,
    subtitle: subPieces.join("  |  "),
    schoolLogoImg,
    pkkmLogoImg,
    fontBold: embeddedFonts.fontBold,
    fontRegular: embeddedFonts.fontRegular,
    fontArabic: embeddedFonts.fontArabic,
    bidi,
    PDFLib,
    accentColor: emeraldDark,
  });

  // Identity Box
  const idTop = 94;
  const idH = 52;
  page.drawRectangle({
    x: marginX,
    y: H - idTop - idH,
    width: contentW,
    height: idH,
    color: emeraldBg,
    borderColor: emeraldBorder,
    borderWidth: 1.0,
  });
  const infoLeftX = marginX + 14;
  const infoRightX = marginX + contentW / 2 + 10;

  drawMixedText(page, `Nama Madrasah   : ${periodSnap.madrasahName}`, {
    x: infoLeftX,
    y: H - idTop - 18,
    size: 9.2,
    color: textColor,
    fontLatin: embeddedFonts.fontBold,
    fontArabic: embeddedFonts.fontArabic,
    bidi,
  });
  const headStr = periodSnap.headmasterNip
    ? `${periodSnap.headmasterName} (NIP. ${periodSnap.headmasterNip})`
    : periodSnap.headmasterName;
  drawMixedText(page, `Kepala Madrasah : ${headStr}`, {
    x: infoLeftX,
    y: H - idTop - 36,
    size: 9.0,
    color: textColor,
    fontLatin: embeddedFonts.fontRegular,
    fontArabic: embeddedFonts.fontArabic,
    bidi,
  });
  drawMixedText(
    page,
    `Mode & Skor Maks : ${isFourYear ? "4 Tahunan" : "Tahunan"} (${totalIndicators} Indikator / Maks ${maxTotal})`,
    {
      x: infoRightX,
      y: H - idTop - 18,
      size: 9.2,
      color: emeraldDark,
      fontLatin: embeddedFonts.fontBold,
      fontArabic: embeddedFonts.fontArabic,
      bidi,
    }
  );
  drawMixedText(page, `Asesor Lengkap   : ${k} Asesor (hanya penilai lengkap 100%)`, {
    x: infoRightX,
    y: H - idTop - 36,
    size: 9.0,
    color: textColor,
    fontLatin: embeddedFonts.fontRegular,
    fontArabic: embeddedFonts.fontArabic,
    bidi,
  });

  // Table columns: No | Nama Asesor | Komp A..D (or A..E) | Total Skor | Nilai Akhir | Predikat
  const partColW = isFourYear ? 60 : 72;
  const nameColW = contentW - 34 - activeParts.length * partColW - 86 - 88 - 100;
  const colW = [34, nameColW, ...activeParts.map(() => partColW), 86, 88, 100];
  const colX = [marginX];
  for (let i = 0; i < colW.length; i++) colX.push(colX[i] + colW[i]);

  const tblTop = 160;
  const rowH = 26;
  page.drawRectangle({
    x: marginX,
    y: H - tblTop - rowH,
    width: contentW,
    height: rowH,
    color: emeraldDark,
  });

  const headers = [
    "No",
    "Nama Penilai / Asesor",
    ...activeParts.map((pm) => `Bag. ${pm.no}`),
    `Skor (/${maxTotal})`,
    "Nilai Akhir",
    "Predikat",
  ];
  headers.forEach((ht, idx) => {
    const tw = embeddedFonts.fontBold.widthOfTextAtSize(ht, 8.8);
    const tx = idx === 1 ? colX[idx] + 8 : (colX[idx] + colX[idx + 1]) / 2 - tw / 2;
    page.drawText(ht, {
      x: tx,
      y: H - tblTop - 16.5,
      size: 8.8,
      font: embeddedFonts.fontBold,
      color: white,
    });
  });

  let curY = tblTop + rowH;
  completeAssessors.forEach((a, idx) => {
    const bg = idx % 2 === 1 ? rgb(0.97, 0.98, 0.99) : white;
    page.drawRectangle({
      x: marginX,
      y: H - curY - rowH,
      width: contentW,
      height: rowH,
      color: bg,
      borderColor: slateLine,
      borderWidth: 0.75,
    });

    const rowVals = [
      String(idx + 1),
      a.namaPenilai || a.displayName,
      ...activeParts.map((pm) => {
        const partObj = a.byPart?.[pm.id];
        return partObj && Number.isFinite(Number(partObj.score)) ? String(partObj.score) : "-";
      }),
      String(a.totalScore),
      formatIndoDecimal(a.nilaiAkhir),
      a.predikat || predikatFromNilai(a.nilaiAkhir),
    ];

    rowVals.forEach((vt, cIdx) => {
      const isBold = cIdx === 1 || cIdx === rowVals.length - 2;
      const fnt = isBold ? embeddedFonts.fontBold : embeddedFonts.fontRegular;
      const fcol = cIdx === rowVals.length - 2 ? emeraldDark : textColor;
      if (cIdx === 1) {
        drawMixedText(page, vt, {
          x: colX[cIdx] + 8,
          y: H - curY - 16.5,
          size: 8.8,
          color: fcol,
          fontLatin: fnt,
          fontArabic: embeddedFonts.fontArabic,
          bidi,
        });
      } else {
        const tw = fnt.widthOfTextAtSize(vt, 8.8);
        const tx = (colX[cIdx] + colX[cIdx + 1]) / 2 - tw / 2;
        page.drawText(vt, { x: tx, y: H - curY - 16.5, size: 8.8, font: fnt, color: fcol });
      }
    });

    curY += rowH;
  });

  // Combined Average Row
  const avgStr = formatIndoDecimal(averageNilaiAkhir);
  page.drawRectangle({
    x: marginX,
    y: H - curY - rowH,
    width: contentW,
    height: rowH,
    color: rgb(0.86, 0.99, 0.91),
    borderColor: emeraldDark,
    borderWidth: 1.0,
  });

  const avgLabel = `RATA-RATA GABUNGAN (${k} ASESOR LENGKAP)`;
  page.drawText(avgLabel, {
    x: colX[1] + 8,
    y: H - curY - 16.5,
    size: 9.2,
    font: embeddedFonts.fontBold,
    color: emeraldDark,
  });
  const avgValIdx = colW.length - 2;
  const predValIdx = colW.length - 1;
  const avgW = embeddedFonts.fontBold.widthOfTextAtSize(avgStr, 9.6);
  page.drawText(avgStr, {
    x: (colX[avgValIdx] + colX[avgValIdx + 1]) / 2 - avgW / 2,
    y: H - curY - 16.5,
    size: 9.6,
    font: embeddedFonts.fontBold,
    color: emeraldDark,
  });
  const predW = embeddedFonts.fontBold.widthOfTextAtSize(combinedPredikat, 9.4);
  page.drawText(combinedPredikat, {
    x: (colX[predValIdx] + colX[predValIdx + 1]) / 2 - predW / 2,
    y: H - curY - 16.5,
    size: 9.4,
    font: embeddedFonts.fontBold,
    color: emeraldDark,
  });
  curY += rowH;

  for (let c = 1; c < colW.length; c++) {
    page.drawLine({
      start: { x: colX[c], y: H - tblTop },
      end: { x: colX[c], y: H - curY },
      thickness: 0.75,
      color: slateLine,
    });
  }

  // Highlight Summary Bar
  const resTop = curY + 12;
  const resH = 36;
  page.drawRectangle({
    x: marginX,
    y: H - resTop - resH,
    width: contentW,
    height: resH,
    color: emeraldBg,
    borderColor: emeraldDark,
    borderWidth: 1.2,
  });
  page.drawText(`NILAI AKHIR GABUNGAN (${k} ASESOR) = ${avgStr}`, {
    x: marginX + 14,
    y: H - resTop - 22,
    size: 11.0,
    font: embeddedFonts.fontBold,
    color: emeraldDark,
  });
  const bannerPred = `PREDIKAT GABUNGAN: ${combinedPredikat.toUpperCase()}`;
  const bannerPredW = embeddedFonts.fontBold.widthOfTextAtSize(bannerPred, 11.2);
  page.drawText(bannerPred, {
    x: W - marginX - bannerPredW - 14,
    y: H - resTop - 22,
    size: 11.2,
    font: embeddedFonts.fontBold,
    color: emeraldDark,
  });

  // Multi-assessor signature block (up to 3 columns per row, overflows cleanly to page 2 if many)
  let sigPage = page;
  let sigYTop = resTop + resH + 26;
  const colsPerRow = Math.min(3, k);
  const slotW = contentW / colsPerRow;
  const sigRowH = 104;

  const dateLine =
    completeAssessors.find((a) => a.tempatTanggal)?.tempatTanggal ||
    periodSnap.cityDateDefault ||
    "...................................., ........................";

  drawMixedText(sigPage, dateLine, {
    x: marginX,
    y: H - sigYTop,
    size: 9.4,
    color: textColor,
    fontLatin: embeddedFonts.fontRegular,
    fontArabic: embeddedFonts.fontArabic,
    bidi,
    align: "right",
    boxWidth: contentW,
  });
  sigYTop += 18;

  completeAssessors.forEach((a, idx) => {
    const colIdx = idx % colsPerRow;
    if (colIdx === 0 && idx > 0) {
      sigYTop += sigRowH;
    }
    if (colIdx === 0 && sigYTop + sigRowH > maxY) {
      sigPage = outDoc.addPage([W, H]);
      sigYTop = 54;
    }
    const sx = marginX + colIdx * slotW + 10;
    drawMixedText(sigPage, `Penilai / Asesor ${idx + 1},`, {
      x: sx,
      y: H - sigYTop,
      size: 9.2,
      color: textColor,
      fontLatin: embeddedFonts.fontRegular,
      fontArabic: embeddedFonts.fontArabic,
      bidi,
    });
    drawMixedText(sigPage, a.namaPenilai || a.displayName, {
      x: sx,
      y: H - sigYTop - 54,
      size: 9.5,
      color: textColor,
      fontLatin: embeddedFonts.fontBold,
      fontArabic: embeddedFonts.fontArabic,
      bidi,
    });
    drawMixedText(sigPage, `NIP. ${a.nip || "...................................."}`, {
      x: sx,
      y: H - sigYTop - 68,
      size: 8.8,
      color: textColor,
      fontLatin: embeddedFonts.fontRegular,
      fontArabic: embeddedFonts.fontArabic,
      bidi,
    });
  });

  // Footer on all pages
  const footerStr = buildFooterText(periodSnap);
  for (const pg of outDoc.getPages()) {
    drawMixedText(pg, footerStr, {
      x: marginX,
      y: 22,
      size: 7.8,
      color: slateMuted,
      fontLatin: embeddedFonts.fontRegular,
      fontArabic: embeddedFonts.fontArabic,
      bidi,
    });
  }

  const modeTitle = isFourYear ? "4 Tahunan" : "Tahunan";
  outDoc.setTitle(
    `Rekap Gabungan PKKM ${modeTitle} — ${periodSnap.madrasahName} (${periodSnap.label})`
  );
  outDoc.setSubject(`Rekapitulasi Rata-Rata Gabungan Antar-Asesor PKKM ${modeTitle}`);
  outDoc.setAuthor(periodSnap.madrasahName);
  outDoc.setCreator("PKKM SaaS");
  outDoc.setProducer("PKKM SaaS PDF Generator");

  return await outDoc.save();
}

// ---------------- Browser Integration (Cetak Hasil PKKM via window.PKKM_PORTAL_HOOKS) ----------------
function initBrowserPdfModule() {
  let cachedInstrumenBytes = null;
  let cachedFontsBundle = null;
  const cachedLogos = new Map();

  async function fetchBytes(url) {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`Gagal memuat aset (${res.status}): ${url}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async function loadInstrumenBytes() {
    if (!cachedInstrumenBytes) {
      cachedInstrumenBytes = await fetchBytes("/Instrumen%20PKKM.pdf");
    }
    return cachedInstrumenBytes;
  }

  async function loadFontsBundle() {
    if (!cachedFontsBundle) {
      const [regular, bold, arabic] = await Promise.all([
        fetchBytes("/vendor/fonts/NotoSans-Regular.ttf"),
        fetchBytes("/vendor/fonts/NotoSans-Bold.ttf"),
        fetchBytes("/vendor/fonts/NotoNaskhArabic-Regular.ttf"),
      ]);
      cachedFontsBundle = { regular, bold, arabic };
    }
    return cachedFontsBundle;
  }

  async function convertImageBytesToPng(bytes, mimeType) {
    if (typeof document === "undefined" || typeof Blob === "undefined") return null;
    const blob = new Blob([bytes], { type: mimeType || "image/webp" });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Gagal mendekode gambar logo."));
        el.src = objectUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || img.width || 128;
      canvas.height = img.naturalHeight || img.height || 128;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0);
      const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!pngBlob) return null;
      return { bytes: new Uint8Array(await pngBlob.arrayBuffer()), mimeType: "image/png" };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  function isCacheableLogoUrl(url) {
    if (typeof url !== "string" || !url) return false;
    return !url.endsWith("/school-logo") && !url.endsWith("/pkkm-logo");
  }

  async function fetchLogoForPdf(url) {
    if (!url) return null;
    const cacheable = isCacheableLogoUrl(url);
    if (cacheable && cachedLogos.has(url)) return cachedLogos.get(url);
    try {
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) {
        return null;
      }
      const mimeType = (res.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
      const rawBytes = new Uint8Array(await res.arrayBuffer());
      let result = null;
      if (sniffImageKind(rawBytes, mimeType)) {
        result = { bytes: rawBytes, mimeType };
      } else if (mimeType.startsWith("image/")) {
        result = await convertImageBytesToPng(rawBytes, mimeType);
      }
      if (cacheable && result) {
        cachedLogos.set(url, result);
      }
      return result;
    } catch {
      return null;
    }
  }

  async function resolvePeriodLogos(slug, period, tenant) {
    if (!slug) return { school: null, pkkm: null };
    const encodedSlug = encodeURIComponent(slug);
    const schoolAssetId = period?.school_logo_asset_id || tenant?.current_school_logo_asset_id;
    const pkkmAssetId = period?.pkkm_logo_asset_id || tenant?.current_pkkm_logo_asset_id;
    const schoolUrl = schoolAssetId
      ? `/api/m/${encodedSlug}/assets/${encodeURIComponent(schoolAssetId)}`
      : null;
    const pkkmUrl = pkkmAssetId
      ? `/api/m/${encodedSlug}/assets/${encodeURIComponent(pkkmAssetId)}`
      : null;
    const [school, pkkm] = await Promise.all([
      fetchLogoForPdf(schoolUrl),
      fetchLogoForPdf(pkkmUrl),
    ]);
    return { school, pkkm };
  }

  function buildIndicatorMetaMap(template) {
    const map = {};
    for (const part of template?.parts || []) {
      for (const grp of part.groups || []) {
        for (const ind of grp.indicators || []) {
          map[ind.code] = { text: ind.text || ind.tag || "" };
        }
      }
    }
    return map;
  }

  function triggerPdfDownload(pdfBytes, filename) {
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  let activePreviewBlobUrl = null;
  let previewModalListenersBound = false;

  function fallbackEsc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case "&":
          return "&amp;";
        case "<":
          return "&lt;";
        case ">":
          return "&gt;";
        case '"':
          return "&quot;";
        case "'":
          return "&#39;";
        default:
          return ch;
      }
    });
  }

  function formatPdfSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) {
      return `${(n / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
    }
    return `${Math.max(1, Math.round(n / 1024))} KB`;
  }

  function closePdfPreviewModal() {
    const modalEl = document.getElementById("pdf-preview-modal");
    if (modalEl) {
      const iframe = modalEl.querySelector("#pdf-preview-iframe");
      if (iframe) iframe.setAttribute("src", "about:blank");
      modalEl.innerHTML = "";
      modalEl.classList.add("hidden");
    }
    if (activePreviewBlobUrl) {
      const urlToRevoke = activePreviewBlobUrl;
      activePreviewBlobUrl = null;
      URL.revokeObjectURL(urlToRevoke);
    }
  }

  function openPdfPreviewModal({ pdfBytes, filename, title, subtitle, isDraft, esc, showToast }) {
    const safeEsc = typeof esc === "function" ? esc : fallbackEsc;
    const notify = typeof showToast === "function" ? showToast : () => {};

    closePdfPreviewModal();

    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const blobUrl = URL.createObjectURL(blob);
    activePreviewBlobUrl = blobUrl;

    const modalEl = document.getElementById("pdf-preview-modal");
    if (!modalEl) {
      window.open(blobUrl, "_blank", "noopener,noreferrer");
      return;
    }

    if (!previewModalListenersBound) {
      modalEl.addEventListener("click", (evt) => {
        if (evt.target === modalEl) closePdfPreviewModal();
      });
      document.addEventListener("keydown", (evt) => {
        if (evt.key === "Escape" && !modalEl.classList.contains("hidden")) {
          closePdfPreviewModal();
        }
      });
      previewModalListenersBound = true;
    }

    const draftBadge = isDraft
      ? `<span class="chip chip-amber" style="margin-left:8px;vertical-align:middle">DRAFT</span>`
      : "";
    const byteLen = pdfBytes?.byteLength ?? pdfBytes?.length ?? 0;

    modalEl.setAttribute("aria-label", title || "Pratinjau Dokumen PDF");
    modalEl.innerHTML = `
      <div class="modal-card modal-card-wide modal-card-preview">
        <div class="preview-modal-header">
          <div class="preview-header-info">
            <h2 class="modal-title">${safeEsc(title)}${draftBadge}</h2>
            <div class="field-hint">${safeEsc(subtitle)} &bull; ${safeEsc(filename)} &bull; ${safeEsc(formatPdfSize(byteLen))}</div>
          </div>
          <div class="preview-header-actions">
            <a class="preview-header-btn" href="${safeEsc(blobUrl)}" target="_blank" rel="noopener noreferrer">Buka Tab Baru</a>
            <button type="button" id="btn-pdf-preview-print" class="preview-header-btn">Cetak</button>
            <button type="button" id="btn-pdf-preview-download" class="preview-header-btn preview-btn-download">Unduh PDF</button>
            <button type="button" class="preview-header-btn preview-btn-close" data-pdf-preview-close aria-label="Tutup">&times; Tutup</button>
          </div>
        </div>
        <div class="pdf-preview-mobile-bar">
          Jika pratinjau PDF tidak muncul di browser HP, ketuk "Buka Tab Baru" atau "Unduh PDF".
        </div>
        <div class="preview-frame-wrap">
          <iframe
            id="pdf-preview-iframe"
            class="preview-iframe"
            src="${safeEsc(blobUrl)}"
            title="Pratinjau ${safeEsc(title)}"
          ></iframe>
        </div>
      </div>
    `;
    modalEl.classList.remove("hidden");

    modalEl.querySelectorAll("[data-pdf-preview-close]").forEach((btn) => {
      btn.addEventListener("click", closePdfPreviewModal);
    });

    modalEl.querySelector("#btn-pdf-preview-download")?.addEventListener("click", () => {
      triggerPdfDownload(pdfBytes, filename);
      notify({
        message: isDraft
          ? `DRAFT PDF berhasil diunduh: ${filename}`
          : `PDF resmi berhasil diunduh: ${filename}`,
        tone: "success",
      });
    });

    modalEl.querySelector("#btn-pdf-preview-print")?.addEventListener("click", () => {
      const iframe = modalEl.querySelector("#pdf-preview-iframe");
      try {
        iframe?.contentWindow?.focus();
        iframe?.contentWindow?.print();
      } catch {
        window.open(blobUrl, "_blank", "noopener,noreferrer");
        notify({
          message: "Pratinjau dibuka di tab baru untuk dicetak.",
          tone: "warning",
        });
      }
    });
  }

  function ensureVendorLibraries() {
    const PDFLib = window.PDFLib;
    const fontkit = window.fontkit;
    const bidi = getBidiInstance();
    if (!PDFLib?.PDFDocument) {
      throw new Error("Library pdf-lib (/vendor/pdf-lib.min.js) belum dimuat.");
    }
    if (!fontkit) {
      throw new Error("Library fontkit (/vendor/fontkit.umd.min.js) belum dimuat.");
    }
    return { PDFLib, fontkit, bidi };
  }

  function renderPdfExporterPanel(container, ctx) {
    const {
      slug,
      tenant,
      period,
      assessment,
      combined,
      isAdmin,
      template,
      showToast,
      openModal,
      closeModal,
      esc,
    } = ctx;
    const safeEsc = typeof esc === "function" ? esc : fallbackEsc;
    const summary = assessment?.summary || computeSummary(assessment?.scores || {}, period?.pkkm_mode);
    const notesMap = assessment?.notes || {};
    const mode = period?.pkkm_mode === "4_tahunan" ? "4_tahunan" : "tahunan";
    const noteCount = collectNoteEntries(notesMap, assessment?.scores || {}, null, mode).length;
    const completeCount = combined?.completeAssessors?.length || 0;
    const canExportCombined = Boolean(isAdmin && combined?.canExportCombined && completeCount >= 2);
    const unscoredCount = Math.max(0, summary.totalIndicators - summary.totalScored);
    const modeText = mode === "4_tahunan" ? "4 Tahunan (16 hal. + lampiran)" : "Tahunan (15 hal. + lampiran)";
    const periodLabel = period?.year_label || period?.label || "";

    container.innerHTML = `
      <div class="part-header" style="margin-bottom:12px">
        <div>
          <h2 style="margin:0;font-size:16px;color:var(--emerald-900)">Pratinjau &amp; Unduh Dokumen PDF Resmi</h2>
          <p class="field-hint" style="margin:3px 0 0">
            Mendukung Unicode &amp; teks Arab (BiDi), logo ganda tersimpan periode, serta mode ${safeEsc(modeText)}.
          </p>
        </div>
        <span class="chip ${summary.isComplete ? "chip-emerald" : "chip-amber"}">
          ${safeEsc(summary.isComplete ? "Siap Cetak Final" : `Mode DRAFT (${summary.totalScored}/${summary.totalIndicators})`)}
        </span>
      </div>

      <div class="field" style="margin-bottom:14px">
        <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:14.5px">
          <input type="checkbox" id="pdf-include-notes" ${noteCount > 0 ? "checked" : ""} ${noteCount === 0 ? "disabled" : ""}>
          <span>Sertakan Lampiran Catatan &amp; Rekomendasi Asesor (${noteCount} indikator bercatatan)</span>
        </label>
      </div>

      <div class="pdf-doc-list">
        <div class="pdf-doc-row">
          <div class="pdf-doc-info">
            <h3 class="pdf-doc-title">${summary.isComplete ? "Hasil PKKM PDF" : "DRAFT Hasil PKKM PDF"}</h3>
            <p class="pdf-doc-desc">${
              summary.isComplete
                ? `Dokumen hasil penilaian lengkap (${summary.totalScored}/${summary.totalIndicators} indikator) siap dicetak resmi.`
                : `Masih ${unscoredCount} indikator belum dinilai (${summary.totalScored}/${summary.totalIndicators}) — diberi tanda DRAFT tanpa predikat akhir.`
            }</p>
          </div>
          <div class="pdf-doc-actions">
            <button type="button" id="btn-pdf-hasil-preview" class="btn btn-secondary">Pratinjau PDF</button>
            <button type="button" id="btn-pdf-hasil" class="btn btn-primary">
              ${summary.isComplete ? "Unduh PDF" : "Unduh DRAFT PDF"}
            </button>
          </div>
        </div>

        <div class="pdf-doc-row">
          <div class="pdf-doc-info">
            <h3 class="pdf-doc-title">Catatan &amp; Rekomendasi Asesor PDF</h3>
            <p class="pdf-doc-desc">${
              noteCount > 0
                ? `Ringkasan terstruktur berisi ${noteCount} indikator yang memiliki catatan atau rekomendasi penilai.`
                : "Belum ada catatan asesor pada periode ini."
            }</p>
          </div>
          <div class="pdf-doc-actions">
            <button type="button" id="btn-pdf-catatan-preview" class="btn btn-secondary" ${noteCount === 0 ? "disabled" : ""}>Pratinjau PDF</button>
            <button type="button" id="btn-pdf-catatan" class="btn btn-secondary" ${noteCount === 0 ? "disabled" : ""}>
              Unduh PDF (${noteCount})
            </button>
          </div>
        </div>

        ${
          isAdmin
            ? `<div class="pdf-doc-row">
                 <div class="pdf-doc-info">
                   <h3 class="pdf-doc-title">Rekap Rata-Rata Gabungan PDF</h3>
                   <p class="pdf-doc-desc">${
                     canExportCombined
                       ? `Rekap rata-rata gabungan dari ${completeCount} asesor yang telah menilai lengkap.`
                       : `Aktif bila minimal 2 asesor telah menilai seluruh ${summary.totalIndicators} indikator (saat ini: ${completeCount}).`
                   }</p>
                 </div>
                 <div class="pdf-doc-actions">
                   <button type="button" id="btn-pdf-gabungan-preview" class="btn btn-secondary" ${canExportCombined ? "" : "disabled"}>Pratinjau PDF</button>
                   <button type="button" id="btn-pdf-gabungan" class="btn btn-amber" ${canExportCombined ? "" : "disabled"}>
                     Unduh PDF (${completeCount} Asesor)
                   </button>
                 </div>
               </div>`
            : ""
        }
      </div>
      <p id="pdf-export-status" class="field-hint hidden" style="margin:10px 0 0"></p>
    `;

    const statusEl = container.querySelector("#pdf-export-status");
    const btnHasilPreview = container.querySelector("#btn-pdf-hasil-preview");
    const btnHasil = container.querySelector("#btn-pdf-hasil");
    const btnCatatanPreview = container.querySelector("#btn-pdf-catatan-preview");
    const btnCatatan = container.querySelector("#btn-pdf-catatan");
    const btnGabunganPreview = container.querySelector("#btn-pdf-gabungan-preview");
    const btnGabungan = container.querySelector("#btn-pdf-gabungan");
    const chkNotes = container.querySelector("#pdf-include-notes");

    function setBusy(busy, label = "") {
      if (btnHasilPreview) btnHasilPreview.disabled = busy;
      if (btnHasil) btnHasil.disabled = busy;
      if (btnCatatanPreview) btnCatatanPreview.disabled = busy || noteCount === 0;
      if (btnCatatan) btnCatatan.disabled = busy || noteCount === 0;
      if (btnGabunganPreview) btnGabunganPreview.disabled = busy || !canExportCombined;
      if (btnGabungan) btnGabungan.disabled = busy || !canExportCombined;
      if (statusEl) {
        if (busy && label) {
          statusEl.textContent = label;
          statusEl.classList.remove("hidden");
        } else {
          statusEl.textContent = "";
          statusEl.classList.add("hidden");
        }
      }
    }

    async function buildHasilPdf() {
      const { PDFLib, fontkit, bidi } = ensureVendorLibraries();
      const [instrumenBytes, fontsBundle, logosBundle] = await Promise.all([
        loadInstrumenBytes(),
        loadFontsBundle(),
        resolvePeriodLogos(slug, period, tenant),
      ]);
      const includeNotes = Boolean(chkNotes?.checked && noteCount > 0);
      const indicatorMeta = buildIndicatorMetaMap(template);
      const pdfBytes = await generateHasilPkkmPdf(
        PDFLib,
        fontkit,
        instrumenBytes,
        fontsBundle,
        logosBundle,
        assessment.scores || {},
        period,
        assessment.assessorMeta || {},
        {
          includeNotes,
          notesMap,
          indicatorMeta,
          bidi,
        }
      );
      const filename = buildPdfFilename("hasil", slug, periodLabel);
      return { pdfBytes, filename };
    }

    async function buildCatatanPdf() {
      const { PDFLib, fontkit, bidi } = ensureVendorLibraries();
      const [fontsBundle, logosBundle] = await Promise.all([
        loadFontsBundle(),
        resolvePeriodLogos(slug, period, tenant),
      ]);
      const indicatorMeta = buildIndicatorMetaMap(template);
      const pdfBytes = await generateCatatanAsesorPdf(
        PDFLib,
        fontkit,
        fontsBundle,
        logosBundle,
        notesMap,
        assessment.scores || {},
        period,
        assessment.assessorMeta || {},
        { indicatorMeta, bidi }
      );
      const filename = buildPdfFilename("catatan", slug, periodLabel);
      return { pdfBytes, filename };
    }

    async function buildGabunganPdf() {
      const { PDFLib, fontkit, bidi } = ensureVendorLibraries();
      const [fontsBundle, logosBundle] = await Promise.all([
        loadFontsBundle(),
        resolvePeriodLogos(slug, period, tenant),
      ]);
      const pdfBytes = await generateRekapGabunganPdf(
        PDFLib,
        fontkit,
        fontsBundle,
        logosBundle,
        combined,
        period,
        { bidi }
      );
      const filename = buildPdfFilename("rekap_gabungan", slug, periodLabel);
      return { pdfBytes, filename };
    }

    async function runHasilExport() {
      setBusy(true, "Menyiapkan font Unicode/Arabic, logo periode, dan menyusun Hasil PKKM PDF...");
      try {
        const { pdfBytes, filename } = await buildHasilPdf();
        triggerPdfDownload(pdfBytes, filename);
        showToast({
          message: summary.isComplete
            ? `PDF resmi berhasil diunduh: ${filename}`
            : `DRAFT PDF berhasil diunduh: ${filename}`,
          tone: "success",
        });
      } catch (err) {
        showToast({ message: err?.message || "Gagal membuat Hasil PKKM PDF.", tone: "error" });
      } finally {
        setBusy(false);
      }
    }

    btnHasilPreview?.addEventListener("click", async () => {
      setBusy(true, "Menyiapkan pratinjau Hasil PKKM PDF...");
      try {
        const { pdfBytes, filename } = await buildHasilPdf();
        openPdfPreviewModal({
          pdfBytes,
          filename,
          title: summary.isComplete ? "Hasil PKKM PDF" : "DRAFT Hasil PKKM PDF",
          subtitle: summary.isComplete
            ? `Final — ${summary.totalScored}/${summary.totalIndicators} indikator`
            : `DRAFT — ${summary.totalScored}/${summary.totalIndicators} indikator`,
          isDraft: !summary.isComplete,
          esc: safeEsc,
          showToast,
        });
      } catch (err) {
        showToast({ message: err?.message || "Gagal membuat pratinjau Hasil PKKM PDF.", tone: "error" });
      } finally {
        setBusy(false);
      }
    });

    btnHasil?.addEventListener("click", () => {
      if (!summary.isComplete && typeof openModal === "function") {
        openModal({
          title: "Konfirmasi Unduh DRAFT PDF",
          bodyHtml: `
            <p style="margin:0 0 10px;font-size:13.5px;line-height:1.5">
              Masih ada <strong>${unscoredCount} indikator belum dinilai</strong>
              (${summary.totalScored}/${summary.totalIndicators}) — PDF akan ditandai
              <strong>DRAFT</strong> pada setiap halaman tanpa predikat akhir dan belum masuk Rekap Gabungan.
            </p>
            <p style="margin:0;font-size:13px;color:var(--text-muted)">
              Lanjutkan unduh DRAFT PDF sekarang?
            </p>
          `,
          confirmLabel: "Lanjutkan Unduh DRAFT",
          confirmClass: "btn-amber",
          onConfirm: async () => {
            if (typeof closeModal === "function") closeModal();
            await runHasilExport();
          },
        });
        return;
      }
      runHasilExport();
    });

    btnCatatanPreview?.addEventListener("click", async () => {
      if (noteCount === 0) return;
      setBusy(true, "Menyiapkan pratinjau Catatan & Rekomendasi Asesor PDF...");
      try {
        const { pdfBytes, filename } = await buildCatatanPdf();
        openPdfPreviewModal({
          pdfBytes,
          filename,
          title: "Catatan & Rekomendasi Asesor PDF",
          subtitle: `${noteCount} indikator bercatatan`,
          isDraft: false,
          esc: safeEsc,
          showToast,
        });
      } catch (err) {
        showToast({ message: err?.message || "Gagal membuat pratinjau Catatan Asesor PDF.", tone: "error" });
      } finally {
        setBusy(false);
      }
    });

    btnCatatan?.addEventListener("click", async () => {
      if (noteCount === 0) return;
      setBusy(true, "Menyusun Catatan & Rekomendasi Asesor PDF...");
      try {
        const { pdfBytes, filename } = await buildCatatanPdf();
        triggerPdfDownload(pdfBytes, filename);
        showToast({ message: `Catatan Asesor PDF berhasil diunduh: ${filename}`, tone: "success" });
      } catch (err) {
        showToast({ message: err?.message || "Gagal membuat Catatan Asesor PDF.", tone: "error" });
      } finally {
        setBusy(false);
      }
    });

    btnGabunganPreview?.addEventListener("click", async () => {
      if (!canExportCombined) return;
      setBusy(true, "Menyiapkan pratinjau Rekap Rata-Rata Gabungan PDF...");
      try {
        const { pdfBytes, filename } = await buildGabunganPdf();
        openPdfPreviewModal({
          pdfBytes,
          filename,
          title: "Rekap Rata-Rata Gabungan PDF",
          subtitle: `${completeCount} Asesor Lengkap`,
          isDraft: false,
          esc: safeEsc,
          showToast,
        });
      } catch (err) {
        showToast({ message: err?.message || "Gagal membuat pratinjau Rekap Gabungan PDF.", tone: "error" });
      } finally {
        setBusy(false);
      }
    });

    btnGabungan?.addEventListener("click", async () => {
      if (!canExportCombined) return;
      setBusy(true, "Menyusun Rekap Rata-Rata Gabungan Antar-Asesor PDF...");
      try {
        const { pdfBytes, filename } = await buildGabunganPdf();
        triggerPdfDownload(pdfBytes, filename);
        showToast({
          message: `Rekap Gabungan PDF berhasil diunduh: ${filename}`,
          tone: "success",
        });
      } catch (err) {
        showToast({ message: err?.message || "Gagal membuat Rekap Gabungan PDF.", tone: "error" });
      } finally {
        setBusy(false);
      }
    });
  }

  const hooks = (window.PKKM_PORTAL_HOOKS = window.PKKM_PORTAL_HOOKS || {});
  if (typeof hooks.registerPdfExporter === "function") {
    hooks.registerPdfExporter(renderPdfExporterPanel);
  } else {
    hooks.pdfExporter = renderPdfExporterPanel;
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  initBrowserPdfModule();
}
