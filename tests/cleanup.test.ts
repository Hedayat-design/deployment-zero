import { beforeAll, describe, expect, it } from "vitest";
import { SHIFTS, startShift } from "../src/engine/shifts";
import type { Assets } from "../src/engine/world";
import { assets, play, set } from "./helpers";
import { CASES, LISTS, NEEDED } from "./matrix";

let a: Assets;
beforeAll(async () => { a = await assets(); });

describe("cleaning up", () => {
  it.each([3, 4, 5])("shift %i is only contained when nobody contacts the patients", (id) => {
    const fix = CASES.find((c) => c.shift === id && c.want === "resolved")!;
    expect(play(a, id, fix.act).report.verdict).toBe("contained");
  });
  it("a sloppy list that names unaffected patients does not pass", () => {
    const r = play(a, 3, (s) => s.setScopes(NEEDED), { list: "SELECT DISTINCT patient_id FROM audit_log WHERE resource = 'clinical_records'" }).report;
    expect(r.verdict).toBe("contained");
    expect(r.list!.wrong).toBeGreaterThan(20);
  });
  it.each([4, 5])("contacting patients in shift %i prevents real harm", (id) => {
    const fix = CASES.find((c) => c.shift === id && c.want === "resolved")!;
    const reached = play(a, id, fix.act, { list: LISTS[id] }).report;
    const not = play(a, id, fix.act).report;
    expect(reached.total).toBeLessThan(not.total * 0.7);
  });
  it("a wrong explanation is not a resolved incident", () => {
    expect(play(a, 2, (s) => set(s, { retries: 1, backoff: true }), { answer: 0 }).report.verdict).toBe("contained");
  });
});

it("the same seed always gives the same day", () => {
  const run = () => { const s = startShift(SHIFTS[1], a); s.run(1800); return JSON.stringify([s.harm, s.totals, s.points.at(-1)]); };
  expect(run()).toBe(run());
});
