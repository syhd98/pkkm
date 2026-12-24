import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as PDFLib from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import bidiFactory from "bidi-js";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  ANNUAL_CODES,
  FOUR_YEAR_CODES,
} from "../public/js/shared/templateIndex.js";
import { computeCombinedSummary } from "../public/js/shared/scoring.js";
import {
  PKKM_PDF_MAP,
  buildPdfFilename,
  generateCatatanAsesorPdf,
  generateHasilPkkmPdf,
  generateRekapGabunganPdf,
} from "../public/js/pkkm-pdf-export.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const INSTRUMEN_BYTES = new Uint8Array(
  fs.readFileSync(path.join(ROOT, "public", "Instrumen PKKM.pdf"))
);
const FONTS = {
  regular: new Uint8Array(
    fs.readFileSync(path.join(ROOT, "public", "vendor", "fonts", "NotoSans-Regular.ttf"))
  ),
  bold: new Uint8Array(
    fs.readFileSync(path.join(ROOT, "public", "vendor", "fonts", "NotoSans-Bold.ttf"))
  ),
  arabic: new Uint8Array(
    fs.readFileSync(
      path.join(ROOT, "public", "vendor", "fonts", "NotoNaskhArabic-Regular.ttf")
    )
  ),
};

// Minimal valid 1x1 emerald PNG for dual-logo embedding verification
const TINY_PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
  )
);

const LOGOS = {
  school: { bytes: TINY_PNG, mimeType: "image/png" },
  pkkm: { bytes: TINY_PNG, mimeType: "image/png" },
};

const BIDI = bidiFactory();

function makeScores(codes, fillScore = 4, skipCodes = []) {
  const skip = new Set(skipCodes);
  const map = {};
  for (const code of codes) {
    if (!skip.has(code)) {
      map[code] = fillScore;
    }
  }
  return map;
}

function makeTargetTotalScores(codes, targetTotal) {
  const list = [...codes];
  const map = {};
  // Start everyone at 1, then increment up to 4 until targetTotal is reached
  let current = list.length;
  for (const code of list) {
    map[code] = 1;
  }
  for (const code of list) {
    if (current >= targetTotal) break;
    const add = Math.min(3, targetTotal - current);
    map[code] += add;
    current += add;
  }
  return map;
}

async function extractPdfPagesText(pdfBytes) {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;

  const metadata = await doc.getMetadata().catch(() => ({ info: {} }));
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str || "").join(" ");
    pages.push(text);
  }
  await loadingTask.destroy();
  return {
    numPages: pages.length,
    pages,
    fullText: pages.join("\n"),
    info: metadata?.info || {},
  };
}

const SAMPLE_PERIOD_TAHUNAN = {
  pkkm_mode: "tahunan",
  label: "PKKM Tahunan 2027",
  year_label: "2027",
  academic_year: "2026/2027",
  city_date_default: "Purwokerto, 15 Desember 2027",
  madrasah_name_snapshot: "MTs Al-Hidayah Nusantara",
  level_snapshot: "MTs",
  npsn_snapshot: "69912345",
  nsm_snapshot: "121233020099",
  headmaster_name_snapshot: "H. Muhammad Ridwan, M.Pd.",
  headmaster_nip_snapshot: "197504122005011004",
  accreditation_badge_snapshot: "A (Unggul)",
  address_footer_snapshot: "Jl. Pendidikan No. 10, Purwokerto",
};

const SAMPLE_PERIOD_4_TAHUNAN = {
  ...SAMPLE_PERIOD_TAHUNAN,
  pkkm_mode: "4_tahunan",
  label: "PKKM 4 Tahunan 2029",
  year_label: "2029",
  academic_year: "2028/2029",
  city_date_default: "Purwokerto, 20 Desember 2029",
};

const SAMPLE_ASSESSOR = {
  namaPenilai: "Dr. Hj. Nurul Hasanah, M.Ag.",
  nipPenilai: "197208151998032002",
  tempatTanggal: "Purwokerto, 18 Desember 2027",
};

describe("PKKM Dynamic Unicode/Arabic Dual-Logo PDF Export", () => {
  it("exports 108-indicator coordinates in PKKM_PDF_MAP (95 Bagian 1-4 + 13 Bagian 5)", () => {
    expect(PKKM_PDF_MAP.rows).toHaveLength(108);
    const part5 = PKKM_PDF_MAP.rows.filter((r) => r[1] === "5");
    expect(part5).toHaveLength(13);
    expect(PKKM_PDF_MAP.subtotals["5"]).toBeDefined();
    expect(PKKM_PDF_MAP.grandTotal).toBeDefined();
  });

  it("Review Focus #4: 4_tahunan 107/108 with multi-word Arabic + emoji note does not throw, outputs 17+ pages, and stamps DRAFT on EVERY page (1..pageCount including Page 15)", async () => {
    const scores107 = makeScores(FOUR_YEAR_CODES, 4, ["5.4.7"]);
    const notesMap = {
      "1.1.1": "Program التحفيظ القرآن الكريم sangat baik ✅",
      "5.4.1": "Kepala madrasah memiliki kualifikasi ممتاز dan sertifikat lengkap ✅",
    };
    const indicatorMeta = {
      "1.1.1": { text: "Mengembangkan madrasah sesuai dengan kebutuhan." },
      "5.4.1": { text: "Ijazah yang dimiliki kepala madrasah." },
    };

    const pdfBytes = await generateHasilPkkmPdf(
      PDFLib,
      fontkit,
      INSTRUMEN_BYTES,
      FONTS,
      LOGOS,
      scores107,
      SAMPLE_PERIOD_4_TAHUNAN,
      SAMPLE_ASSESSOR,
      { includeNotes: true, notesMap, indicatorMeta, bidi: BIDI }
    );

    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect(pdfBytes.byteLength).toBeGreaterThan(20_000);

    const extracted = await extractPdfPagesText(pdfBytes);
    expect(extracted.numPages).toBeGreaterThanOrEqual(17);

    // Every single page (1..pageCount, explicitly including Page 15) MUST carry DRAFT
    for (let i = 0; i < extracted.numPages; i++) {
      expect(
        extracted.pages[i],
        `Page ${i + 1} of ${extracted.numPages} must contain DRAFT stamp`
      ).toMatch(/DRAFT/i);
    }

    // Page 16 Recap must show incomplete status instead of final predicate
    const recapText = extracted.pages[15];
    expect(recapText).toMatch(/Belum Lengkap\s*\(107\/108\)/i);
    expect(recapText).not.toMatch(/PREDIKAT KINERJA\s*:\s*AMAT BAIK/i);

    // Page 17+ Catatan must include the Latin parts of the mixed Arabic+Latin note cleanly
    const notesPagesText = extracted.pages.slice(16).join("\n");
    expect(notesPagesText).toContain("Program");
    expect(notesPagesText).toContain("sangat baik");
    // Arabic characters present in extracted text (glyphs embedded via NotoNaskhArabic)
    expect(notesPagesText).toMatch(/[\u0600-\u06FF]/);
  });

  it("complete tahunan (95/95, score 4 each): 15 pages, zero DRAFT, zero Kebarongan/20363427, dynamic snapshots & Assessor signature on Page 15", async () => {
    const scores95 = makeScores(ANNUAL_CODES, 4);

    const pdfBytes = await generateHasilPkkmPdf(
      PDFLib,
      fontkit,
      INSTRUMEN_BYTES,
      FONTS,
      LOGOS,
      scores95,
      SAMPLE_PERIOD_TAHUNAN,
      SAMPLE_ASSESSOR,
      { includeNotes: false, bidi: BIDI }
    );

    const extracted = await extractPdfPagesText(pdfBytes);
    expect(extracted.numPages).toBe(15);

    // Zero DRAFT anywhere
    for (let i = 0; i < extracted.numPages; i++) {
      expect(extracted.pages[i]).not.toMatch(/\bDRAFT\b/i);
    }

    // Zero hardcoded MTs WI Kebarongan or NPSN 20363427 in text OR PDF metadata
    expect(extracted.fullText).not.toMatch(/Kebarongan/i);
    expect(extracted.fullText).not.toContain("20363427");
    const metaDump = JSON.stringify(extracted.info);
    expect(metaDump).not.toMatch(/Kebarongan/i);
    expect(metaDump).not.toContain("20363427");

    // Page 15 Rekapitulasi Tahunan checks
    const p15 = extracted.pages[14];
    expect(p15).toContain(SAMPLE_PERIOD_TAHUNAN.madrasah_name_snapshot);
    expect(p15).toContain(SAMPLE_PERIOD_TAHUNAN.headmaster_name_snapshot);
    expect(p15).toContain(SAMPLE_ASSESSOR.namaPenilai);
    expect(p15).toContain(SAMPLE_ASSESSOR.nipPenilai);
    expect(p15).toContain(SAMPLE_ASSESSOR.tempatTanggal);
    expect(p15).toContain("380");
    expect(p15).toContain("100,00");
    expect(p15).toMatch(/AMAT BAIK/i);
  });

  it("complete 4_tahunan (108/108): 16 pages, Bagian E unmasked, / 432 total verified via pdfjs-dist", async () => {
    const scores108 = makeScores(FOUR_YEAR_CODES, 4);

    const pdfBytes = await generateHasilPkkmPdf(
      PDFLib,
      fontkit,
      INSTRUMEN_BYTES,
      FONTS,
      LOGOS,
      scores108,
      SAMPLE_PERIOD_4_TAHUNAN,
      SAMPLE_ASSESSOR,
      { includeNotes: false, bidi: BIDI }
    );

    const extracted = await extractPdfPagesText(pdfBytes);
    expect(extracted.numPages).toBe(16);

    for (let i = 0; i < extracted.numPages; i++) {
      expect(extracted.pages[i]).not.toMatch(/\bDRAFT\b/i);
    }

    // Page 14 should NOT have annual masking message
    expect(extracted.pages[13]).not.toMatch(/Bagian E .* dilewati/i);

    // Page 15 should have Bagian E subtotal 52, Grand Total 432, and Assessor signature
    const p15 = extracted.pages[14];
    expect(p15).toContain("52");
    expect(p15).toContain("432");
    expect(p15).toContain(SAMPLE_ASSESSOR.namaPenilai);

    // Page 16 Rekapitulasi 4 Tahunan should show / 432 and dynamic snapshots
    const p16 = extracted.pages[15];
    expect(p16).toMatch(/\/\s*432/);
    expect(p16).toContain(SAMPLE_PERIOD_4_TAHUNAN.madrasah_name_snapshot);
    expect(p16).toContain(SAMPLE_PERIOD_4_TAHUNAN.headmaster_name_snapshot);
    expect(p16).toContain(SAMPLE_ASSESSOR.namaPenilai);
    expect(p16).toContain("100,00");
    expect(p16).toMatch(/AMAT BAIK/i);
  });

  it("generateRekapGabunganPdf: includes only 2 complete assessors (excludes 1 incomplete) and uses exact integer-hundredths rounding", async () => {
    // 95/380 = 25.00% (2500 hundredths), 155/380 = 40.79% (4079 hundredths)
    // Exact half-up average = (2500 + 4079) / 2 = 3289.5 -> 3290 -> 32,90 (not 32,89!)
    const assessor1Scores = makeTargetTotalScores(ANNUAL_CODES, 95);
    const assessor2Scores = makeTargetTotalScores(ANNUAL_CODES, 155);
    const incompleteScores = makeScores(ANNUAL_CODES, 4, ["1.1.1", "2.1.1"]);

    const baseCombined = computeCombinedSummary(
      [
        { userId: "u1", displayName: "Drs. Ahmad Fauzi", scores: assessor1Scores },
        { userId: "u2", displayName: "Hj. Siti Aminah, M.Pd.", scores: assessor2Scores },
        { userId: "u3", displayName: "Asesor Belum Selesai", scores: incompleteScores },
      ],
      "tahunan"
    );

    // Enrich assessor meta just like /api/m/:slug/assessment/combined does
    const combinedSummary = {
      ...baseCombined,
      pkkmMode: "tahunan",
      totalIndicators: 95,
      maxTotal: 380,
      completeAssessors: baseCombined.completeAssessors.map((a, idx) => ({
        ...a,
        namaPenilai: a.displayName,
        nip: idx === 0 ? "197001011995011001" : "197805052003122003",
        tempatTanggal: "Purwokerto, 18 Desember 2027",
      })),
      incompleteAssessors: baseCombined.incompleteAssessors.map((a) => ({
        ...a,
        namaPenilai: a.displayName,
        nip: "198001012008011009",
        tempatTanggal: "Purwokerto, 18 Desember 2027",
      })),
    };

    const pdfBytes = await generateRekapGabunganPdf(
      PDFLib,
      fontkit,
      FONTS,
      LOGOS,
      combinedSummary,
      SAMPLE_PERIOD_TAHUNAN,
      { bidi: BIDI }
    );

    const extracted = await extractPdfPagesText(pdfBytes);
    expect(extracted.numPages).toBeGreaterThanOrEqual(1);

    // Only the 2 complete assessors appear
    expect(extracted.fullText).toContain("Drs. Ahmad Fauzi");
    expect(extracted.fullText).toContain("Hj. Siti Aminah, M.Pd.");
    expect(extracted.fullText).not.toContain("Asesor Belum Selesai");

    // Exact integer-hundredths half-up average: 32,90 (NOT 32,89)
    expect(extracted.fullText).toContain("25,00");
    expect(extracted.fullText).toContain("40,79");
    expect(extracted.fullText).toContain("32,90");
    expect(extracted.fullText).not.toContain("32,89");

    // Zero hardcoded school strings
    expect(extracted.fullText).not.toMatch(/Kebarongan/i);
    expect(extracted.fullText).not.toContain("20363427");
  });

  it("generateRekapGabunganPdf rejects assessor whose totalScored mismatches expectedTotal even if isComplete is true", async () => {
    const mismatchedCombined = {
      pkkmMode: "tahunan",
      totalIndicators: 95,
      maxTotal: 380,
      completeAssessors: [
        {
          userId: "u1",
          displayName: "Asesor Valid",
          namaPenilai: "Asesor Valid",
          isComplete: true,
          totalScored: 95,
          totalScore: 300,
          nilaiHundredths: 7895,
          nilaiAkhir: 78.95,
        },
        {
          userId: "u2",
          displayName: "Asesor Mismatched",
          namaPenilai: "Asesor Mismatched",
          isComplete: true,
          totalScored: 94,
          totalScore: 296,
          nilaiHundredths: 7789,
          nilaiAkhir: 77.89,
        },
      ],
    };

    await expect(
      generateRekapGabunganPdf(
        PDFLib,
        fontkit,
        FONTS,
        LOGOS,
        mismatchedCombined,
        SAMPLE_PERIOD_TAHUNAN,
        { bidi: BIDI }
      )
    ).rejects.toThrow(/minimal 2 asesor/i);
  });

  it("generateCatatanAsesorPdf and buildPdfFilename handle Arabic/Unicode notes, DRAFT header when incomplete, and dynamic filenames", async () => {
    expect(buildPdfFilename("hasil", "mts-al-hidayah", "2027")).toBe(
      "Hasil_PKKM_mts-al-hidayah_2027.pdf"
    );
    expect(buildPdfFilename("rekap_gabungan", "mts-al-hidayah", "2027")).toBe(
      "Rekap_Gabungan_PKKM_mts-al-hidayah_2027.pdf"
    );
    expect(buildPdfFilename("catatan", "mts-al-hidayah", "2027")).toBe(
      "Catatan_Asesor_mts-al-hidayah_2027.pdf"
    );

    const partialScores = { "1.1.1": 4 };
    const notesMap = {
      "1.1.1": "Program التحفيظ القرآن الكريم sangat baik ✅\nPerlu penguatan dokumentasi.",
    };
    const pdfBytes = await generateCatatanAsesorPdf(
      PDFLib,
      fontkit,
      FONTS,
      LOGOS,
      notesMap,
      partialScores,
      SAMPLE_PERIOD_TAHUNAN,
      SAMPLE_ASSESSOR,
      {
        indicatorMeta: { "1.1.1": { text: "Struktur organisasi madrasah." } },
        bidi: BIDI,
      }
    );

    const extracted = await extractPdfPagesText(pdfBytes);
    expect(extracted.numPages).toBeGreaterThanOrEqual(1);
    expect(extracted.fullText).toMatch(/DRAFT/i);
    expect(extracted.fullText).toContain(SAMPLE_PERIOD_TAHUNAN.madrasah_name_snapshot);
    expect(extracted.fullText).toContain("Program");
    expect(extracted.fullText).toContain("sangat baik");
    expect(extracted.fullText).toMatch(/[\u0600-\u06FF]/);
    expect(extracted.fullText).not.toMatch(/Kebarongan/i);
  });
});
