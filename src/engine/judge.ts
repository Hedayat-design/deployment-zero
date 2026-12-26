/** Decides whether a fix held, by running the hospital on through the next busy period. */
import { startShift, type Shift } from "./shifts";
import type { Sim } from "./sim";
import type { Harm } from "./types";
import type { Assets } from "./world";

export type Verdict = "resolved" | "contained" | "unresolved";
export interface Report {
  verdict: Verdict;
  held: boolean;
  agentWorking: boolean;
  causeRight: boolean;
  list: { found: number; missed: number; wrong: number; total: number } | null;
  harm: Harm;
  total: number;
  badMinutes: number;
  /** The same shift with nobody acting, to the same moment. */
  nobody: number;
  why: string[];
  closedAt: number;
}

const truth = (sim: Sim, shift: Shift): Set<number> =>
  shift.affected?.kind === "exposed" ? sim.exposedPatients
    : shift.affected?.kind === "wrongTime" ? sim.wrongTimeAppts : sim.badExtraAppts;

export function closeShift(...args: Parameters<typeof closing>): Report {
  const g = closing(...args);
  for (;;) { const s = g.next(); if (s.done) return s.value; }
}

/** Same as closeShift, but pauses every few minutes of hospital time so the page can draw. */
export function* closing(sim: Sim, shift: Shift, answer: number, list: Set<number>, assets: Assets): Generator<number, Report> {
  const closedAt = sim.t;
  // Grace period: a fix made a moment ago needs a few minutes to show.
  const total = 6 + shift.verifyMinutes;
  sim.run(6 * 60);
  yield 6 / total / 2;
  const from = sim.points.length;
  const made = { ...sim.made };
  if (shift.recheck) {
    const { after, length, capacity, why } = shift.recheck;
    sim.addSlowdown({ from: sim.t + after * 60, to: sim.t + after * 60 + length, capacity, why });
  }
  for (let m = 0; m < shift.verifyMinutes; m += 3) { sim.run(180); yield (6 + m) / total / 2; }

  // The database may be slow for a few minutes; that is not the player's doing. Staying slow is.
  const later = sim.points.slice(from).filter((p) => !sim.excused(p.t));
  const breached = later.filter((p) => p.breached).length / Math.max(1, later.length);
  const newMistakes = sim.made.wrongTimes - made.wrongTimes + sim.made.badExtras - made.badExtras + sim.made.exposures - made.exposures;
  const done = later.reduce((n, p) => n + p.ok, 0);
  const failed = later.reduce((n, p) => n + p.bad, 0);
  const erFailed = later.reduce((n, p) => n + p.er, 0);
  const agentWorking = done > 50 && failed / (done + failed) < 0.2;
  const held = breached < 0.08 && newMistakes === 0 && erFailed <= 3;

  const why: string[] = [];
  if (!sim.settings || sim.paused) why.push("The agent is still off, so patients are back on the phone line and three in ten hang up.");
  else if (!agentWorking) why.push(`After you left, ${failed} of ${done + failed} chats failed.`);
  if (erFailed > 3) why.push(`Emergency lost ${erFailed} more check-ins during the next busy period.`);
  if (newMistakes) why.push(`The same mistake was made ${newMistakes} more times after you closed the shift.`);
  if (held && agentWorking) why.push("The next busy period passed without trouble.");
  else if (!why.length) why.push("The trouble came back during the next busy period.");

  let score: Report["list"] = null;
  if (shift.affected) {
    const t = truth(sim, shift);
    const found = [...t].filter((id) => list.has(id)).length;
    const wrong = [...list].filter((id) => !t.has(id) && !(shift.affected!.kind === "badExtra" && sim.everExtra.has(id))).length;
    score = { found, missed: t.size - found, wrong, total: t.size };
  }
  const listGood = !score || (score.total > 0 && score.found / score.total >= 0.95 && score.wrong <= Math.max(2, score.total * 0.05));
  if (score) {
    if (!list.size) why.push("You did not send a contact list, so nobody contacted the patients affected.");
    else if (score.missed > score.total * 0.05) why.push(`Your list missed ${score.missed} of ${score.total} patients affected.`);
    else if (!listGood) why.push(`Your list included ${score.wrong} patients who were not affected.`);
    else why.push("Your list reached the patients affected.");
  }
  const causeRight = answer === shift.question.right;
  if (!causeRight) why.push("The cause you gave does not match what happened.");

  const idle = startShift(shift, { ...assets, sql: null }, sim.seed);
  if (shift.prepare) { idle.setScopes(["patients:read", "slots:read", "appointments:write"]); idle.deploy("1.0"); }
  if (shift.recheck) {
    const f = closedAt + (6 + shift.recheck.after) * 60;
    idle.addSlowdown({ from: f, to: f + shift.recheck.length, capacity: shift.recheck.capacity, why: shift.recheck.why });
  }
  const length = sim.t - idle.t;
  while (idle.t < sim.t - 0.05) { idle.run(Math.min(180, sim.t - idle.t)); yield 0.5 + (1 - (sim.t - idle.t) / length) / 2; }

  return {
    verdict: held && agentWorking ? (causeRight && listGood ? "resolved" : "contained") : held ? "contained" : "unresolved",
    held, agentWorking, causeRight, list: score, harm: { ...sim.harm }, total: sim.totalHarm,
    badMinutes: sim.points.filter((p) => p.breached && p.t <= closedAt).length / 2, nobody: idle.totalHarm, why, closedAt,
  };
}

