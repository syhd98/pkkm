/**
 * Generates the generic, immutable PKKM template (juknis_1111_2019_v1)
 * with all 108 indicators (Parts 1-4 from read-only @PKKM 2026/index.html,
 * Part 5/E from official Instrumen PKKM.pdf pages 14-15).
 *
 * Outputs:
 *   - public/data/pkkm-template.js
 *   - public/js/shared/templateIndex.js
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SOURCE_HTML =
  process.env.PKKM_SOURCE_HTML ||
  "H:\\Other computers\\Comp Madrasah\\@PKKM 2026\\index.html";
const TEMPLATE_OUT = path.join(ROOT, "public", "data", "pkkm-template.js");
const INDEX_OUT = path.join(ROOT, "public", "js", "shared", "templateIndex.js");
const TEMPLATE_VERSION = "juknis_1111_2019_v1";

const EXTRA_SLOT = Object.freeze({
  type: "slot",
  key: "extra",
  num: "+",
  label: "Bukti Pendukung / Tambahan",
  isExtra: true,
});

function extractSourceParts(htmlPath) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const start = html.indexOf("const PKKM_DATA = [");
  if (start === -1) {
    throw new Error(`Could not find "const PKKM_DATA = [" in ${htmlPath}`);
  }
  const end = html.indexOf("];", start);
  if (end === -1) {
    throw new Error(`Could not find closing "];" for PKKM_DATA in ${htmlPath}`);
  }
  const script = `${html.slice(start, end + 2)}\nPKKM_DATA;`;
  const rawParts = vm.runInNewContext(script, Object.create(null));
  if (!Array.isArray(rawParts) || rawParts.length !== 4) {
    throw new Error(`Expected 4 source parts in PKKM_DATA, got ${rawParts?.length}`);
  }
  return rawParts;
}

function buildSlots(rawEvidences) {
  const slots = [];
  let seq = 1;
  for (const ev of rawEvidences || []) {
    if (ev.isExtra) continue;
    const label = String(ev.label || "").trim();
    if (!label) continue;
    slots.push({
      type: "slot",
      key: `s${seq}`,
      num: String(seq),
      label,
      isExtra: false,
    });
    seq += 1;
  }
  slots.push({ ...EXTRA_SLOT });
  return slots;
}

function normalizePart(part) {
  return {
    id: String(part.id),
    code: String(part.code),
    shortTitle: String(part.shortTitle),
    title: String(part.title),
    subtitle: String(part.subtitle),
    groups: (part.groups || []).map((group) => ({
      code: String(group.code),
      shortTitle: String(group.shortTitle),
      title: String(group.title),
      indicators: (group.indicators || []).map((ind) => ({
        no: Number(ind.no),
        code: String(ind.code),
        tag: String(ind.tag).trim(),
        text: String(ind.text).trim(),
        expected: String(ind.expected).trim(),
        evidences: buildSlots(ind.evidences),
      })),
    })),
  };
}

/**
 * Official Komponen 5 (E): Hasil Kinerja Kepala Madrasah
 * Extracted directly from SK Dirjen Pendis No. 1111/2019 (Instrumen PKKM.pdf pp. 14-15).
 * Minor source typos ("prestai" -> "prestasi", "keunggulam" -> "keunggulan") normalized.
 */
function buildPart5() {
  return {
    id: "5",
    code: "Bagian 5",
    shortTitle: "Hasil Kinerja",
    title: "Hasil Kinerja Kepala Madrasah",
    subtitle: "Komponen 5 (E): Hasil Kinerja Kepala Madrasah (Unsur 5.1 – 5.4 — PKKM 4 Tahunan)",
    groups: [
      {
        code: "5.1",
        shortTitle: "5.1 Prestasi Siswa",
        title: "Prestasi peserta didik",
        indicators: [
          {
            no: 1,
            code: "5.1.1",
            tag: "5.1.1 Prestasi Akademik Peserta Didik",
            text: "Prestasi akademik peserta didik",
            expected: "Terdapat prestasi akademik peserta didik pada berbagai tingkat",
            evidences: buildSlots([
              { label: "Melalui studi piagam dan piala prestasi akademik" },
            ]),
          },
          {
            no: 2,
            code: "5.1.2",
            tag: "5.1.2 Prestasi Non Akademik Peserta Didik",
            text: "Prestasi non akademik peserta didik",
            expected: "Terdapat prestasi non akademik peserta didik pada berbagai tingkat",
            evidences: buildSlots([
              { label: "Melalui studi piagam dan piala prestasi non akademik" },
            ]),
          },
        ],
      },
      {
        code: "5.2",
        shortTitle: "5.2 Prestasi GTK",
        title: "Prestasi Pendidik dan Tenaga Kependidikan",
        indicators: [
          {
            no: 3,
            code: "5.2.1",
            tag: "5.2.1 Prestasi Akademik GTK",
            text: "Prestasi akademik pendidik dan tenaga kependidikan",
            expected: "Terdapat prestasi akademik pendidik dan tenaga kependidikan pada berbagai tingkat",
            evidences: buildSlots([
              {
                label:
                  "Melalui studi piagam dan piala prestasi akademik pendidik dan tenaga kependidikan",
              },
            ]),
          },
          {
            no: 4,
            code: "5.2.2",
            tag: "5.2.2 Prestasi Non Akademik GTK",
            text: "Prestasi non akademik pendidik dan tenaga kependidikan",
            expected:
              "Terdapat prestasi non akademik pendidik dan tenaga kependidikan pada berbagai tingkat",
            evidences: buildSlots([
              {
                label:
                  "Melalui studi piagam dan piala prestasi non akademik pendidik dan tenaga kependidikan",
              },
            ]),
          },
        ],
      },
      {
        code: "5.3",
        shortTitle: "5.3 Prestasi Madrasah",
        title: "Prestasi Madrasah",
        indicators: [
          {
            no: 5,
            code: "5.3.1",
            tag: "5.3.1 Kelebihan Prestasi Akademik",
            text: "Kelebihan prestasi akademik dari madrasah/sekolah lainnya",
            expected: "Terdapat bukti keunggulan prestasi akademik madrasah",
            evidences: buildSlots([
              {
                label:
                  "Melalui studi piagam, piala, dan laporan kegiatan lomba akademik yang diikuti",
              },
            ]),
          },
          {
            no: 6,
            code: "5.3.2",
            tag: "5.3.2 Kelebihan Prestasi Non Akademik",
            text: "Kelebihan prestasi non akademik dari madrasah/sekolah lainnya",
            expected: "Terdapat bukti keunggulan prestasi non akademik madrasah",
            evidences: buildSlots([
              {
                label:
                  "Melalui studi piagam, piala, dan laporan kegiatan lomba non akademik yang diikuti",
              },
            ]),
          },
        ],
      },
      {
        code: "5.4",
        shortTitle: "5.4 Prestasi Kamad",
        title: "Prestasi Kepala Madrasah",
        indicators: [
          {
            no: 7,
            code: "5.4.1",
            tag: "5.4.1 Ijazah Kepala Madrasah",
            text: "Ijazah yang dimiliki kepala madrasah",
            expected: "Terdapat bukti ijazah kepala madrasah",
            evidences: buildSlots([{ label: "Bukti dokumen ijazah kepala madrasah" }]),
          },
          {
            no: 8,
            code: "5.4.2",
            tag: "5.4.2 Pendidikan dan Pelatihan",
            text: "Pendidikan dan pelatihan yang pernah diikuti oleh kepala madrasah",
            expected: "Terdapat bukti keikutsertaan dalam diklat",
            evidences: buildSlots([{ label: "Bukti dokumen sertifikat diklat" }]),
          },
          {
            no: 9,
            code: "5.4.3",
            tag: "5.4.3 Penguasaan ICT",
            text: "Penguasaan ICT kepala madrasah",
            expected: "Terdapat bukti penguasaan ICT",
            evidences: buildSlots([{ label: "Praktik penggunaan ICT" }]),
          },
          {
            no: 10,
            code: "5.4.4",
            tag: "5.4.4 Prestasi Kepala Madrasah",
            text: "Prestasi yang diraih oleh kepala madrasah",
            expected: "Terdapat bukti prestasi kepala madrasah",
            evidences: buildSlots([{ label: "Bukti piagam, medali, piala" }]),
          },
          {
            no: 11,
            code: "5.4.5",
            tag: "5.4.5 Penelitian Kependidikan",
            text: "Kegiatan penelitian kependidikan yang telah dilakukan oleh kepala madrasah",
            expected: "Terdapat bukti karya penelitian kependidikan",
            evidences: buildSlots([
              { label: "Bukti karya ilmiah hasil penelitian bidang pendidikan" },
            ]),
          },
          {
            no: 12,
            code: "5.4.6",
            tag: "5.4.6 Pelibatan Komite",
            text: "Kegiatan pelibatan komite dalam mendukung program madrasah",
            expected:
              "Terdapat bukti pelibatan komite madrasah dalam mendukung program madrasah",
            evidences: buildSlots([
              {
                label:
                  "Bukti dokumen program kegiatan, laporan rapat-rapat dengan komite madrasah",
              },
            ]),
          },
          {
            no: 13,
            code: "5.4.7",
            tag: "5.4.7 Kemitraan Stakeholder",
            text: "Kegiatan kemitraan dengan stakeholder pendidikan dalam meningkatkan kompetensi guru madrasah",
            expected:
              "Terdapat bukti kerjasama kemitraan untuk peningkatan kompetensi guru madrasah",
            evidences: buildSlots([
              {
                label:
                  "Bukti dokumen program kegiatan, perjanjian kerjasama kemitraan",
              },
            ]),
          },
        ],
      },
    ],
  };
}

function assertTemplateIntegrity(template) {
  const serialized = JSON.stringify(template);
  const forbidden = /Kebarongan|20363427|\.pdf/i;
  const match = serialized.match(forbidden);
  if (match) {
    throw new Error(`Forbidden madrasah/local reference detected in template: "${match[0]}"`);
  }

  const byPart = {};
  const seenCodes = new Set();
  for (const part of template.parts) {
    byPart[part.id] = 0;
    for (const group of part.groups) {
      for (const ind of group.indicators) {
        if (seenCodes.has(ind.code)) {
          throw new Error(`Duplicate indicator code: ${ind.code}`);
        }
        seenCodes.add(ind.code);
        byPart[part.id] += 1;
        const slotKeys = new Set();
        for (const ev of ind.evidences) {
          if (slotKeys.has(ev.key)) {
            throw new Error(`Duplicate slot key "${ev.key}" on indicator ${ind.code}`);
          }
          slotKeys.add(ev.key);
        }
        if (!slotKeys.has("extra")) {
          throw new Error(`Missing "extra" slot on indicator ${ind.code}`);
        }
      }
    }
  }

  const expectedCounts = { "1": 25, "2": 41, "3": 18, "4": 11, "5": 13 };
  for (const [partId, expected] of Object.entries(expectedCounts)) {
    if (byPart[partId] !== expected) {
      throw new Error(`Part ${partId} indicator count mismatch: expected ${expected}, got ${byPart[partId]}`);
    }
  }
}

function emitTemplateFile(template) {
  const content = `// Auto-generated by scripts/extract-template.mjs — do not edit manually.
// Official indicator template: SK Dirjen Pendis No. 1111/2019 (${template.version})
export const PKKM_TEMPLATE = ${JSON.stringify(template, null, 2)};

if (typeof window !== "undefined") {
  window.PKKM_TEMPLATE = PKKM_TEMPLATE;
}
`;
  fs.mkdirSync(path.dirname(TEMPLATE_OUT), { recursive: true });
  fs.writeFileSync(TEMPLATE_OUT, content, "utf8");
}

function emitIndexFile(template) {
  const annualCodes = [];
  const fourYearCodes = [];
  const partEntries = [];
  const slotEntries = [];
  const tagEntries = [];

  for (const part of template.parts) {
    for (const group of part.groups) {
      for (const ind of group.indicators) {
        fourYearCodes.push(ind.code);
        if (part.id !== "5") {
          annualCodes.push(ind.code);
        }
        partEntries.push([ind.code, part.id]);
        slotEntries.push([ind.code, ind.evidences.map((ev) => ev.key)]);
        tagEntries.push([ind.code, ind.tag]);
      }
    }
  }

  const content = `// Auto-generated by scripts/extract-template.mjs — do not edit manually.
export const TEMPLATE_VERSION = ${JSON.stringify(template.version)};

export const ANNUAL_CODES = new Set(${JSON.stringify(annualCodes)});

export const FOUR_YEAR_CODES = new Set(${JSON.stringify(fourYearCodes)});

export const PART_BY_CODE = new Map(${JSON.stringify(partEntries)});

export const SLOT_KEYS_BY_CODE = new Map(
  ${JSON.stringify(slotEntries)}.map(([code, keys]) => [code, new Set(keys)])
);

export const INDICATOR_TAG_BY_CODE = new Map(${JSON.stringify(tagEntries)});
`;
  fs.mkdirSync(path.dirname(INDEX_OUT), { recursive: true });
  fs.writeFileSync(INDEX_OUT, content, "utf8");
}

function main() {
  const parts1To4 = extractSourceParts(SOURCE_HTML).map(normalizePart);
  const template = {
    version: TEMPLATE_VERSION,
    parts: [...parts1To4, buildPart5()],
  };
  assertTemplateIntegrity(template);
  emitTemplateFile(template);
  emitIndexFile(template);

  console.log(
    `Generated ${path.relative(ROOT, TEMPLATE_OUT)} and ${path.relative(ROOT, INDEX_OUT)} (${template.version}, 108 indicators).`
  );
}

main();
