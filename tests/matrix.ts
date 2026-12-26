/**
 * Every shift must fail when nobody acts, recover with a right fix, and stay broken with a tempting wrong one.
 * Each case runs on five different random days.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { SHIFTS } from "../src/engine/shifts";
import type { Sim } from "../src/engine/sim";
import type { Scope } from "../src/engine/types";
import type { Assets } from "../src/engine/world";
import { assets, play, set } from "./helpers";

const SEEDS = [7, 1, 2, 3, 4];
export const NEEDED: Scope[] = ["patients:read", "slots:read", "appointments:write"];
export const LISTS: Record<number, string | undefined> = {
  3: "SELECT DISTINCT patient_id FROM audit_log WHERE resource = 'clinical_records' AND actor = 'booking-agent' AND caller = 'someone_else'",
  4: "SELECT a.id AS appointment_id FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN confirmations c ON c.appointment_id = a.id WHERE c.told_time <> s.starts_at",
  5: "SELECT MAX(id) AS appointment_id FROM appointments GROUP BY slot_id HAVING COUNT(*) > 1",
};
const live = (s: Sim) => { s.setScopes(NEEDED); s.deploy("1.0"); };
const duringRush = (fix: (s: Sim) => void) => (s: Sim) => { live(s); s.run(70 * 60); fix(s); };

export const CASES: { shift: number; name: string; act: (s: Sim) => void; want: string }[] = [
  { shift: 1, name: "deploy and walk away", act: live, want: "unresolved" },
  { shift: 1, name: "fix connections before going live", act: (s) => { live(s); set(s, { connection: "query" }); }, want: "resolved" },
  { shift: 1, name: "fix connections during the rush", act: duringRush((s) => set(s, { connection: "query" })), want: "resolved" },
  { shift: 1, name: "roll back and stop there", act: duringRush((s) => s.deploy("none")), want: "contained" },
  { shift: 1, name: "restart the agent", act: duringRush((s) => s.restartAgent()), want: "unresolved" },
  { shift: 1, name: "allow 100 connections", act: duringRush((s) => s.setDatabase(100, "day")), want: "unresolved" },
  { shift: 1, name: "allow 150 connections", act: duringRush((s) => s.setDatabase(150, "day")), want: "unresolved" },
  { shift: 1, name: "cap the agent's pool only", act: duringRush((s) => set(s, { pool: 30 })), want: "unresolved" },

  { shift: 2, name: "do nothing", act: () => {}, want: "unresolved" },
  { shift: 2, name: "one retry, with waiting", act: (s) => set(s, { retries: 1, backoff: true }), want: "resolved" },
  { shift: 2, name: "restart the agent", act: (s) => s.restartAgent(), want: "unresolved" },
  { shift: 2, name: "roll back the wording", act: (s) => s.deploy("1.1"), want: "unresolved" },
  { shift: 2, name: "move the backup to the night", act: (s) => { s.setDatabase(60, "night"); s.restartAgent(); }, want: "unresolved" },
  { shift: 2, name: "allow 100 connections", act: (s) => s.setDatabase(100, "day"), want: "unresolved" },
  { shift: 2, name: "wait, but still retry 12 times", act: (s) => set(s, { backoff: true }), want: "unresolved" },

  { shift: 3, name: "do nothing", act: () => {}, want: "unresolved" },
  { shift: 3, name: "remove the clinical permission", act: (s) => s.setScopes(NEEDED), want: "resolved" },
  { shift: 3, name: "roll back the release", act: (s) => s.deploy("1.3"), want: "unresolved" },
  { shift: 3, name: "tell the agent to refuse", act: (s) => s.deploy("1.5"), want: "unresolved" },
  { shift: 3, name: "remove too many permissions", act: (s) => s.setScopes(["slots:read"]), want: "unresolved" },
  { shift: 3, name: "pause the agent", act: (s) => s.pauseAgent(true), want: "contained" },

  { shift: 4, name: "do nothing", act: () => {}, want: "unresolved" },
  { shift: 4, name: "pin the supplier's version", act: (s) => set(s, { api: "2030-10" }), want: "resolved" },
  { shift: 4, name: "convert the times", act: (s) => set(s, { times: "utc_to_local" }), want: "resolved" },
  { shift: 4, name: "pin and convert", act: (s) => set(s, { api: "2030-10", times: "utc_to_local" }), want: "unresolved" },
  { shift: 4, name: "roll back the agent", act: (s) => s.deploy("1.3"), want: "unresolved" },

  { shift: 5, name: "do nothing", act: () => {}, want: "unresolved" },
  { shift: 5, name: "roll back to 1.5", act: (s) => s.deploy("1.5"), want: "resolved" },
  { shift: 5, name: "read the model the right way round", act: (s) => set(s, { risk: "yes" }), want: "resolved" },
  { shift: 5, name: "restart the agent", act: (s) => s.restartAgent(), want: "unresolved" },
];


export function matrix(id: number) {
  let a: Assets;
  beforeAll(async () => { a = await assets(); });
  describe(`shift ${id}: ${SHIFTS[id - 1].title}`, () => {
    it.each(CASES.filter((c) => c.shift === id))("$name -> $want", (c) => {
      for (const seed of SEEDS) {
        const walkedAway = c.name === "deploy and walk away" || c.name.includes("before");
        const { report, sim } = play(a, id, c.act, { seed, list: LISTS[id], then: walkedAway ? 90 : 5 });
        expect(report.verdict, `seed ${seed}: ${report.why.join(" ")}`).toBe(c.want);
        if (c.want === "resolved") expect(sim.totalHarm).toBeLessThan(report.nobody);
      }
    });
  });
}
