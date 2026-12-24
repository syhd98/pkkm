import {
  ANNUAL_CODES,
  FOUR_YEAR_CODES,
  PART_BY_CODE,
  TEMPLATE_VERSION,
} from "./templateIndex.js";

const ANNUAL_PARTS = ["1", "2", "3", "4"];
const FOUR_YEAR_PARTS = ["1", "2", "3", "4", "5"];
const MAX_NOTE_LENGTH = 4000;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function resolveModeConfig(pkkmMode) {
  if (pkkmMode === "4_tahunan") {
    return { mode: "4_tahunan", codes: FOUR_YEAR_CODES, parts: FOUR_YEAR_PARTS };
  }
  if (pkkmMode === "tahunan" || pkkmMode === undefined) {
    return { mode: "tahunan", codes: ANNUAL_CODES, parts: ANNUAL_PARTS };
  }
  throw new RangeError(`Invalid pkkmMode: ${String(pkkmMode)}`);
}

function predikatFromHundredths(hundredths) {
  if (hundredths > 9000) return "Amat Baik";
  if (hundredths > 7500) return "Baik";
  if (hundredths > 6000) return "Cukup";
  if (hundredths > 5000) return "Sedang";
  return "Kurang";
}

function readScore(scoresMap, code) {
  if (!scoresMap) return undefined;
  return scoresMap instanceof Map ? scoresMap.get(code) : scoresMap[code];
}

/**
 * Round a finite number half-up to 2 decimal places.
 */
export function round2(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n === 0) return 0;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.floor(Math.abs(n) * 100 + 0.5 + 1e-12)) / 100;
}

/**
 * Determine the official PKKM performance predicate from a decimal score (0..100).
 */
export function predikat(nilai) {
  const n = Number(nilai);
  const hundredths = Number.isFinite(n) ? Math.round(n * 100) : 0;
  return predikatFromHundredths(hundredths);
}

/**
 * Compute mode-scoped PKKM score totals, per-part breakdown, completeness, and predicate.
 */
export function computeSummary(scoresMap, pkkmMode = "tahunan") {
  const { mode, codes, parts } = resolveModeConfig(pkkmMode);

  const byPart = {};
  for (const part of parts) {
    byPart[part] = { scored: 0, total: 0, score: 0, maxScore: 0 };
  }

  let totalScored = 0;
  let totalScore = 0;
  const unscoredCodes = [];

  for (const code of codes) {
    const part = PART_BY_CODE.get(code);
    const partStats = byPart[part];
    partStats.total += 1;
    partStats.maxScore += 4;

    const raw = readScore(scoresMap, code);
    if (Number.isInteger(raw) && raw >= 1 && raw <= 4) {
      totalScored += 1;
      totalScore += raw;
      partStats.scored += 1;
      partStats.score += raw;
    } else {
      unscoredCodes.push(code);
    }
  }

  const totalIndicators = codes.size;
  const maxTotal = totalIndicators * 4;
  // Exact integer hundredths avoids IEEE-754 float drift on half-up boundaries.
  const nilaiHundredths = Math.floor((totalScore * 20000 + maxTotal) / (2 * maxTotal));
  const nilaiAkhir = nilaiHundredths / 100;
  const isComplete = totalScored === totalIndicators;

  return {
    pkkmMode: mode,
    totalIndicators,
    maxTotal,
    totalScored,
    totalScore,
    nilaiAkhir,
    nilaiHundredths,
    isComplete,
    statusLabel: isComplete ? "Lengkap" : `Belum lengkap (${totalScored}/${totalIndicators})`,
    predikat: isComplete ? predikatFromHundredths(nilaiHundredths) : null,
    unscoredCodes,
    byPart,
  };
}

/**
 * Aggregate multi-assessor evaluations, excluding incomplete assessors from combined averaging.
 */
export function computeCombinedSummary(assessorEntries, pkkmMode = "tahunan") {
  const entries = Array.isArray(assessorEntries) ? assessorEntries : [];
  const completeAssessors = [];
  const incompleteAssessors = [];

  for (const entry of entries) {
    const summary = computeSummary(entry?.scores, pkkmMode);
    const item = {
      userId: entry?.userId ?? "",
      displayName: entry?.displayName ?? "",
      nilaiAkhir: summary.nilaiAkhir,
      nilaiHundredths: summary.nilaiHundredths,
      totalScored: summary.totalScored,
      totalScore: summary.totalScore,
      byPart: summary.byPart,
      predikat: summary.predikat,
      statusLabel: summary.statusLabel,
      isComplete: summary.isComplete,
    };
    if (summary.isComplete) {
      completeAssessors.push(item);
    } else {
      incompleteAssessors.push(item);
    }
  }

  const k = completeAssessors.length;
  const canExportCombined = k >= 2;

  if (k === 0) {
    return {
      completeAssessors,
      incompleteAssessors,
      canExportCombined: false,
      averageNilaiAkhir: null,
      predikat: null,
    };
  }

  const sumHundredths = completeAssessors.reduce((acc, a) => acc + a.nilaiHundredths, 0);
  const avgHundredths = Math.floor((sumHundredths * 2 + k) / (2 * k));

  return {
    completeAssessors,
    incompleteAssessors,
    canExportCombined,
    averageNilaiAkhir: avgHundredths / 100,
    predikat: predikatFromHundredths(avgHundredths),
  };
}

/**
 * Format an uploaded evidence filename into a clean display title while preserving year ranges.
 */
export function formatEvidenceDisplayName(filename) {
  if (typeof filename !== "string") return "";
  return filename
    .trim()
    .replace(/\.[a-z][a-z0-9]{0,9}$/i, "")
    .replace(/_/g, " ")
    .replace(/(?<!\d{4})-|-(?!\d{4})/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeAssessor(rawAssessor) {
  if (rawAssessor === undefined || rawAssessor === null) {
    return { ok: true, assessor: { namaPenilai: "", nipPenilai: "", tempatTanggal: "" } };
  }
  if (!isPlainObject(rawAssessor)) {
    return { ok: false, error: "Field 'assessor' harus berupa objek." };
  }

  const fields = {
    namaPenilai: rawAssessor.namaPenilai ?? rawAssessor.nama_penilai ?? "",
    nipPenilai: rawAssessor.nipPenilai ?? rawAssessor.nip ?? "",
    tempatTanggal: rawAssessor.tempatTanggal ?? rawAssessor.tempat_tanggal ?? "",
  };

  for (const [key, val] of Object.entries(fields)) {
    if (typeof val !== "string") {
      return { ok: false, error: `Field assessor.${key} harus berupa teks.` };
    }
  }
  return { ok: true, assessor: fields };
}

/**
 * Validate a versioned (v2/v3) JSON assessment import payload against the target period mode.
 */
export function validateImportPayload(payload, pkkmMode = "tahunan") {
  let modeConfig;
  try {
    modeConfig = resolveModeConfig(pkkmMode);
  } catch {
    return { ok: false, error: "Mode PKKM target tidak valid." };
  }

  if (!isPlainObject(payload)) {
    return { ok: false, error: "Format JSON import tidak valid." };
  }
  if (payload.version !== 3 && payload.version !== 2) {
    return { ok: false, error: "Versi file import tidak didukung (harus versi 2 atau 3)." };
  }
  if (
    payload.templateVersion !== undefined &&
    payload.templateVersion !== null &&
    payload.templateVersion !== "" &&
    payload.templateVersion !== TEMPLATE_VERSION
  ) {
    return { ok: false, error: `Versi template tidak cocok (${String(payload.templateVersion)}).` };
  }
  if (
    payload.pkkmMode !== undefined &&
    payload.pkkmMode !== "tahunan" &&
    payload.pkkmMode !== "4_tahunan"
  ) {
    return { ok: false, error: "Nilai pkkmMode pada file import tidak valid." };
  }
  if (!isPlainObject(payload.scores)) {
    return { ok: false, error: "Field 'scores' wajib berupa objek." };
  }
  if (payload.notes !== undefined && !isPlainObject(payload.notes)) {
    return { ok: false, error: "Field 'notes' harus berupa objek." };
  }

  const assessorCheck = normalizeAssessor(payload.assessor);
  if (!assessorCheck.ok) {
    return assessorCheck;
  }

  const allowedCodes = modeConfig.codes;
  const scores = {};
  for (const [code, val] of Object.entries(payload.scores)) {
    if (!allowedCodes.has(code)) {
      if (modeConfig.mode === "tahunan" && FOUR_YEAR_CODES.has(code)) {
        return {
          ok: false,
          error: `Kode indikator Bagian 5 (${code}) tidak dapat diimpor ke periode mode tahunan.`,
        };
      }
      return { ok: false, error: `Kode indikator tidak dikenal: ${code}.` };
    }
    if (!Number.isInteger(val) || val < 1 || val > 4) {
      return {
        ok: false,
        error: `Skor untuk indikator ${code} harus bilangan bulat 1 sampai 4.`,
      };
    }
    scores[code] = val;
  }

  const notes = {};
  if (payload.notes !== undefined) {
    for (const [code, text] of Object.entries(payload.notes)) {
      if (!allowedCodes.has(code)) {
        if (modeConfig.mode === "tahunan" && FOUR_YEAR_CODES.has(code)) {
          return {
            ok: false,
            error: `Catatan indikator Bagian 5 (${code}) tidak dapat diimpor ke periode mode tahunan.`,
          };
        }
        return { ok: false, error: `Kode indikator catatan tidak dikenal: ${code}.` };
      }
      if (typeof text !== "string") {
        return { ok: false, error: `Catatan untuk indikator ${code} harus berupa teks.` };
      }
      if (text.length > MAX_NOTE_LENGTH) {
        return {
          ok: false,
          error: `Catatan untuk indikator ${code} melebihi batas maksimal ${MAX_NOTE_LENGTH} karakter.`,
        };
      }
      notes[code] = text;
    }
  }

  return {
    ok: true,
    scores,
    notes,
    assessor: assessorCheck.assessor,
  };
}
