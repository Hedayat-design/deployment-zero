import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { closeShift } from "../src/engine/judge";
import { SHIFTS, startShift } from "../src/engine/shifts";
import type { Sim } from "../src/engine/sim";
import type { AgentSettings } from "../src/engine/types";
import type { Assets } from "../src/engine/world";

const json = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
export const assets = async (withSql = true): Promise<Assets> => ({
  hospital: json("../public/data/hospital.json"), model: json("../public/data/model.json"),
  sql: withSql ? await initSqlJs() : null,
});
export const set = (sim: Sim, change: Partial<AgentSettings>) => sim.configure({ ...sim.settings!, ...change });

/** Play a shift: wait a few minutes, act, wait again, optionally send a list, close with an answer. */
export function play(a: Assets, id: number, act: (s: Sim) => void, o: { seed?: number; list?: string; answer?: number; wait?: number; then?: number } = {}) {
  const shift = SHIFTS[id - 1];
  const sim = startShift(shift, a, o.seed ?? 7);
  sim.run((o.wait ?? 5) * 60);
  act(sim);
  sim.run((o.then ?? 5) * 60);
  const list = new Set<number>();
  if (o.list) for (const row of sim.world.query(o.list).rows) list.add(row[0] as number);
  if (list.size && shift.affected?.kind !== "exposed") sim.correct([...list]);
  const report = closeShift(sim, shift, o.answer ?? shift.question.right, list, a);
  sim.world.close();
  return { sim, report };
}
