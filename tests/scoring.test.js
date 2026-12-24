import { describe, it, expect } from "vitest";
import {
  round2,
  predikat,
  computeSummary,
  computeCombinedSummary,
  formatEvidenceDisplayName,
  validateImportPayload,
} from "../public/js/shared/scoring.js";
import { ANNUAL_CODES, FOUR_YEAR_CODES } from "../public/js/shared/templateIndex.js";

describe("scoring & naming rules", () => {
  it("rounds half-up to 2 decimal places accurately", () => {
    expect(round2(32.895)).toBe(32.9);
    expect(round2(1.005)).toBe(1.01);
    expect(round2(1.004)).toBe(1);
    expect(round2(0)).toBe(0);
    expect(round2(100)).toBe(100);
  });

  it("applies exact gap-free predikat boundaries (>90, >75, >60, >50)", () => {
    expect(predikat(100)).toBe("Amat Baik");
    expect(predikat(90.01)).toBe("Amat Baik");
    expect(predikat(90.0)).toBe("Baik");
    expect(predikat(75.01)).toBe("Baik");
    expect(predikat(75.0)).toBe("Cukup");
    expect(predikat(60.01)).toBe("Cukup");
    expect(predikat(60.0)).toBe("Sedang");
    expect(predikat(50.01)).toBe("Sedang");
    expect(predikat(50.0)).toBe("Kurang");
    expect(predikat(0)).toBe("Kurang");
  });

  it("ignores hidden Bagian 5 scores in tahunan mode and suppresses final predicate until complete", () => {
    // 94 annual scores + 13 hidden Bagian 5 scores must still be incomplete (94/95)
    const scores = {};
    const annualArr = [...ANNUAL_CODES];
    annualArr.slice(0, 94).forEach((c) => { scores[c] = 4; });
    for (const c of FOUR_YEAR_CODES) {
      if (c.startsWith("5.")) scores[c] = 4;
    }
    const s = computeSummary(scores, "tahunan");
    expect(s.pkkmMode).toBe("tahunan");
    expect(s.totalIndicators).toBe(95);
    expect(s.maxTotal).toBe(380);
    expect(s.totalScored).toBe(94);
    expect(s.totalScore).toBe(376);
    expect(s.isComplete).toBe(false);
    expect(s.predikat).toBeNull();
    expect(s.statusLabel).toBe("Belum lengkap (94/95)");
    expect(s.unscoredCodes).toEqual([annualArr[94]]);
    expect(Object.keys(s.byPart)).toEqual(["1", "2", "3", "4"]);
    expect(s.byPart["1"]).toEqual({ scored: 25, total: 25, score: 100, maxScore: 100 });
    expect(s.byPart["4"]).toEqual({ scored: 10, total: 11, score: 40, maxScore: 44 });

    // Now complete 95th indicator
    scores[annualArr[94]] = 4;
    const full = computeSummary(scores, "tahunan");
    expect(full.isComplete).toBe(true);
    expect(full.nilaiAkhir).toBe(100);
    expect(full.predikat).toBe("Amat Baik");
    expect(full.statusLabel).toBe("Lengkap");
    expect(full.unscoredCodes).toEqual([]);
  });

  it("computes 4_tahunan summary including Bagian 5 breakdown (108 indicators, max 432)", () => {
    const scores = Object.fromEntries([...FOUR_YEAR_CODES].map((c) => [c, 3]));
    const full4 = computeSummary(scores, "4_tahunan");
    expect(full4.pkkmMode).toBe("4_tahunan");
    expect(full4.totalIndicators).toBe(108);
    expect(full4.maxTotal).toBe(432);
    expect(full4.totalScored).toBe(108);
    expect(full4.totalScore).toBe(324);
    expect(full4.nilaiAkhir).toBe(75);
    expect(full4.predikat).toBe("Cukup");
    expect(full4.isComplete).toBe(true);
    expect(Object.keys(full4.byPart)).toEqual(["1", "2", "3", "4", "5"]);
    expect(full4.byPart["5"]).toEqual({ scored: 13, total: 13, score: 39, maxScore: 52 });
  });

  it("excludes incomplete assessors from Rekap Gabungan and averages complete ones in exact integer hundredths", () => {
    const full4 = Object.fromEntries([...ANNUAL_CODES].map((c) => [c, 4]));
    const full3 = Object.fromEntries([...ANNUAL_CODES].map((c) => [c, 3]));
    const partial = { "1.1.1": 4 };
    const comb = computeCombinedSummary([
      { userId: "u1", displayName: "Asesor 1", scores: full4 },
      { userId: "u2", displayName: "Asesor 2", scores: full3 },
      { userId: "u3", displayName: "Asesor 3", scores: partial },
    ], "tahunan");
    expect(comb.completeAssessors).toHaveLength(2);
    expect(comb.incompleteAssessors).toHaveLength(1);
    expect(comb.canExportCombined).toBe(true);
    expect(comb.averageNilaiAkhir).toBe(87.5);
    expect(comb.predikat).toBe("Baik");
    expect(comb.completeAssessors[0]).toMatchObject({
      userId: "u1",
      displayName: "Asesor 1",
      nilaiAkhir: 100,
      nilaiHundredths: 10000,
      totalScored: 95,
      totalScore: 380,
      predikat: "Amat Baik",
      statusLabel: "Lengkap",
      isComplete: true,
    });
    expect(comb.incompleteAssessors[0]).toMatchObject({
      userId: "u3",
      displayName: "Asesor 3",
      totalScored: 1,
      totalScore: 4,
      predikat: null,
      statusLabel: "Belum lengkap (1/95)",
      isComplete: false,
    });

    // Requires >= 2 complete assessors to export combined
    const onlyOne = computeCombinedSummary([
      { userId: "u1", displayName: "Asesor 1", scores: full4 },
      { userId: "u3", displayName: "Asesor 3", scores: partial },
    ], "tahunan");
    expect(onlyOne.canExportCombined).toBe(false);
    expect(onlyOne.averageNilaiAkhir).toBe(100);
    expect(onlyOne.predikat).toBe("Amat Baik");

    const noneComplete = computeCombinedSummary([
      { userId: "u3", displayName: "Asesor 3", scores: partial },
    ], "tahunan");
    expect(noneComplete.canExportCombined).toBe(false);
    expect(noneComplete.averageNilaiAkhir).toBeNull();
    expect(noneComplete.predikat).toBeNull();

    // Exact integer-hundredths rounding check: 95/380 = 25.00%, 155/380 = 40.79% -> avg 32.895 MUST round to 32.90 (not 32.89!)
    const score95 = Object.fromEntries([...ANNUAL_CODES].map((c) => [c, 1])); // total 95 -> 25.00
    const score155 = Object.fromEntries([...ANNUAL_CODES].map((c, idx) => [c, idx < 60 ? 2 : 1])); // total 155 -> 40.79
    const edge = computeCombinedSummary([
      { userId: "e1", displayName: "A1", scores: score95 },
      { userId: "e2", displayName: "A2", scores: score155 },
    ], "tahunan");
    expect(edge.completeAssessors[0].nilaiAkhir).toBe(25);
    expect(edge.completeAssessors[1].nilaiAkhir).toBe(40.79);
    expect(edge.averageNilaiAkhir).toBe(32.9);
  });

  it("formats evidence display names preserving acronyms, numbering, and year ranges", () => {
    expect(formatEvidenceDisplayName("1_SK_Struktur_Organisasi_2026-2030.pdf"))
      .toBe("1 SK Struktur Organisasi 2026-2030");
    expect(formatEvidenceDisplayName("SOP-Standar-Isi__RKJM_2026-2027.docx"))
      .toBe("SOP Standar Isi RKJM 2026-2027");
    expect(formatEvidenceDisplayName("SK-2026.pdf"))
      .toBe("SK 2026");
    expect(formatEvidenceDisplayName("2026-SK.pdf"))
      .toBe("2026 SK");
    expect(formatEvidenceDisplayName("1.4.2_Dokumen_RPP_2026-2027.pdf"))
      .toBe("1.4.2 Dokumen RPP 2026-2027");
  });

  it("validates JSON import payloads (v2/v3, mode codes, score 1..4 integer bounds, note <= 4000 chars)", () => {
    // Rejects Bagian 5 codes in tahunan mode (scores or notes)
    expect(
      validateImportPayload({ version: 3, scores: { "1.1.1": 4, "5.1.1": 4 }, notes: {} }, "tahunan").ok
    ).toBe(false);
    expect(
      validateImportPayload({ version: 3, scores: { "1.1.1": 4 }, notes: { "5.1.1": "Catatan" } }, "tahunan").ok
    ).toBe(false);

    // Accepts Bagian 5 codes in 4_tahunan mode
    const valid4 = validateImportPayload({
      version: 3,
      templateVersion: "juknis_1111_2019_v1",
      pkkmMode: "4_tahunan",
      assessor: { namaPenilai: "Dr. Ahmad", nipPenilai: "1980", tempatTanggal: "Banyumas, 1 Des 2026" },
      scores: { "1.1.1": 4, "5.1.1": 3 },
      notes: { "5.1.1": "x".repeat(4000) },
    }, "4_tahunan");
    expect(valid4).toEqual({
      ok: true,
      scores: { "1.1.1": 4, "5.1.1": 3 },
      notes: { "5.1.1": "x".repeat(4000) },
      assessor: { namaPenilai: "Dr. Ahmad", nipPenilai: "1980", tempatTanggal: "Banyumas, 1 Des 2026" },
    });

    // Accepts legacy version: 2 without notes/templateVersion
    const valid2 = validateImportPayload({
      version: 2,
      scores: { "1.1.1": 1 },
    }, "tahunan");
    expect(valid2).toEqual({
      ok: true,
      scores: { "1.1.1": 1 },
      notes: {},
      assessor: { namaPenilai: "", nipPenilai: "", tempatTanggal: "" },
    });

    // Rejects unsupported version, out-of-range/float/string scores, unknown codes, and notes > 4000 chars
    expect(validateImportPayload({ version: 1, scores: { "1.1.1": 4 } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 4, scores: { "1.1.1": 4 } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, scores: { "1.1.1": 0 } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, scores: { "1.1.1": 5 } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, scores: { "1.1.1": 3.5 } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, scores: { "1.1.1": "4" } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, scores: { "9.9.9": 4 } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, scores: {}, notes: { "1.1.1": "x".repeat(4001) } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, scores: {}, notes: { "1.1.1": 123 } }, "tahunan").ok).toBe(false);
    expect(validateImportPayload({ version: 3, templateVersion: "old_v0", scores: {} }, "tahunan").ok).toBe(false);
  });
});
