import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { chanceOfMissing } from "../src/engine/model";
import { runStagingTest, SHIFTS, startShift } from "../src/engine/shifts";
import type { Assets } from "../src/engine/world";
import { assets } from "./helpers";

let a: Assets;
beforeAll(async () => { a = await assets(); });

it("the browser model gives the same answers as scikit-learn", () => {
  const { x, p } = JSON.parse(readFileSync(new URL("./model_parity.json", import.meta.url), "utf8"));
  x.forEach((row: [number, number, number, number], i: number) => expect(chanceOfMissing(a.model, row)).toBeCloseTo(p[i], 6));
});

describe("staging test in shift 1", () => {
  const test = (users: number, connection: "conversation" | "query", scopes: any) => {
    const s = startShift(SHIFTS[0], a);
    s.setScopes(scopes);
    const r = s.releases[1];
    return runStagingTest(s, r, { ...r.settings!, connection }, users, a);
  };
  const ok = ["patients:read", "slots:read", "appointments:write"];
  it("passes with 10 users, which hides the fault", () => expect(test(10, "conversation", ok).failed).toBe(0));
  it("fails with 90 users, which shows it", () => {
    const r = test(90, "conversation", ok);
    expect(r.failed).toBeGreaterThan(50);
    expect(r.problems.some((p) => p.text.includes("too many clients"))).toBe(true);
  });
  it("passes with 90 users once connections are returned", () => expect(test(90, "query", ok).failed).toBe(0));
  it("names the missing permission", () => expect(test(10, "query", ["patients:read"]).problems[0].text).toContain('"slots:read"'));
});

describe("the SQL console", () => {
  it("answers questions", () => {
    const s = startShift(SHIFTS[2], a);
    const r = s.world.query("SELECT COUNT(*) AS n FROM audit_log WHERE resource = 'clinical_records'");
    expect(r.columns).toEqual(["n"]);
    expect(r.rows[0][0]).toBeGreaterThan(50);
  });
  it.each(["DELETE FROM patients", "UPDATE slots SET day = 'x'", "DROP TABLE patients", "PRAGMA query_only=OFF; DELETE FROM patients", "/* x */ PRAGMA query_only = OFF; DELETE FROM patients"])(
    "refuses to change data: %s", (sql) => {
      const s = startShift(SHIFTS[0], a);
      expect(() => s.world.query(sql)).toThrow();
      expect(s.world.query("SELECT COUNT(*) FROM patients").rows[0][0]).toBe(1000);
      s.run(60);
    });
  it("the database and the simulation agree about every appointment", () => {
    const s = startShift(SHIFTS[4], a);
    for (const [id, status, slot] of s.world.query("SELECT id, status, slot_id FROM appointments").rows) {
      const x = s.world.appts.get(id as number)!;
      expect([x.status, x.slot.id]).toEqual([status, slot]);
    }
  });
});

it("hospital data carries no identity numbers or addresses", () => {
  const raw = readFileSync(new URL("../public/data/hospital.json", import.meta.url), "utf8");
  expect(raw).not.toMatch(/\d{3}-\d{2}-\d{4}/);
  expect(Object.keys(JSON.parse(raw))).toEqual(["patients", "records", "doctors"]);
});
