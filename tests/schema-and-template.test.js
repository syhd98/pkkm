import { describe, it, expect } from "vitest";
import { env } from "cloudflare:workers";
import {
  TEMPLATE_VERSION, ANNUAL_CODES, FOUR_YEAR_CODES,
  PART_BY_CODE, SLOT_KEYS_BY_CODE
} from "../public/js/shared/templateIndex.js";
import { PKKM_TEMPLATE } from "../public/data/pkkm-template.js";

describe("Template & D1 Schema", () => {
  it("contains exact verified indicator counts (95 annual, 108 4-yearly) and immutable unique slot_keys", () => {
    expect(TEMPLATE_VERSION).toBe("juknis_1111_2019_v1");
    expect(ANNUAL_CODES.size).toBe(95);
    expect(FOUR_YEAR_CODES.size).toBe(108);

    const byPart = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
    for (const code of FOUR_YEAR_CODES) byPart[PART_BY_CODE.get(code)] += 1;
    expect(byPart).toEqual({ "1": 25, "2": 41, "3": 18, "4": 11, "5": 13 });

    // 1.4.2 had five duplicate "(2)" entries in PDF; slot_keys must be unique s1..sN + extra
    const s142 = SLOT_KEYS_BY_CODE.get("1.4.2");
    expect(s142.has("s1")).toBe(true);
    expect(s142.has("s6")).toBe(true);
    expect(s142.has("extra")).toBe(true);

    // Zero hardcoded MTs WI Kebarongan or local file paths anywhere in template
    const serialized = JSON.stringify(PKKM_TEMPLATE);
    expect(serialized).not.toMatch(/Kebarongan|20363427|\.pdf/i);
  });

  it("enforces SQLite foreign keys, partial unique active period, and blocks deleting referenced logo", async () => {
    await env.DB.exec("PRAGMA foreign_keys = ON;");
    const now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO tenants (id, slug, name, created_at, updated_at) VALUES ('t1','madrasah-a','MTs A',?,?)"
    ).bind(now, now).run();
    await env.DB.prepare(
      "INSERT INTO tenant_assets (id, tenant_id, asset_key, mime_type, data, created_at) VALUES ('a1','t1','school_logo','image/png',X'89504E47',?)"
    ).bind(now).run();
    await env.DB.prepare(
      "INSERT INTO assessment_periods (id, tenant_id, label, year_label, madrasah_name_snapshot, school_logo_asset_id, is_active, created_at, updated_at) VALUES ('p1','t1','PKKM 2026','2026','MTs A','a1',1,?,?)"
    ).bind(now, now).run();

    // Second active period for same tenant must fail partial unique index
    await expect(
      env.DB.prepare(
        "INSERT INTO assessment_periods (id, tenant_id, label, year_label, madrasah_name_snapshot, is_active, created_at, updated_at) VALUES ('p2','t1','PKKM 2027','2027','MTs A',1,?,?)"
      ).bind(now, now).run()
    ).rejects.toThrow();

    // Deleting a logo referenced by a period must fail with FK RESTRICT (NOT "NOT NULL constraint failed")
    await expect(
      env.DB.prepare("DELETE FROM tenant_assets WHERE id = 'a1'").run()
    ).rejects.toThrow(/FOREIGN KEY/i);
  });
});
