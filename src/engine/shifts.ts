/** The five shifts. Each one sets up a world with a real fault in it; the engine does the rest. */
import { Sim, type Slowdown } from "./sim";
import type { AgentSettings, PlatformSettings, Release, Scope } from "./types";
import { type Assets, World } from "./world";

const at = (h: number, m = 0) => h * 3600 + m * 60;

/** Demand through the day: a line through (time, multiplier) points. */
const curve = (pts: [number, number][]) => (t: number) => {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++)
    if (t <= pts[i][0]) {
      const [t0, a] = pts[i - 1];
      const [t1, b] = pts[i];
      return a + ((b - a) * (t - t0)) / (t1 - t0);
    }
  return pts.at(-1)![1];
};

const V10: AgentSettings = {
  connection: "conversation", pool: 200, timeout: 6, retries: 1, backoff: true,
  api: "latest", times: "as_is", overbook: false, risk: "yes", refuses: false,
};
const V11: AgentSettings = { ...V10, connection: "query", retries: 12, backoff: false };
const V12: AgentSettings = { ...V11 };
const V13: AgentSettings = { ...V12, retries: 1, backoff: true };
const V20: AgentSettings = { ...V13, refuses: true, overbook: true, risk: "no" };

const OFF: Release = { id: "none", title: "No agent", notes: "Patients call the phone line. Three in ten hang up.", settings: null };
const R10: Release = { id: "1.0", title: "First version", notes: "Books appointments by chat. Looks up the patient, finds a slot, saves the booking.", settings: V10 };
const R11: Release = { id: "1.1", title: "Connection fix", notes: "Gives the database connection back after each query. Tries harder when a query fails.", settings: V11 };
const R12: Release = { id: "1.2", title: "Friendlier wording", notes: "New greeting and shorter replies. No other change.", settings: V12 };
const R13: Release = { id: "1.3", title: "Calmer retries", notes: "Waits longer between attempts.", settings: V13 };
const R14: Release = { id: "1.4", title: "Can answer more questions", notes: "Patients can ask what their visit is for. The hospital granted extra permissions for this.", settings: V13 };
const R15: Release = { id: "1.5", title: "Refuses clinical questions", notes: "The agent is instructed not to talk about diagnoses.", settings: { ...V13, refuses: true } };
const R20: Release = { id: "2.0", title: "Smart overbooking", notes: "Uses the no-show model to add urgent patients to hours where someone is likely to miss. All 40 tests passed.", settings: V20 };

const BASE: Scope[] = ["patients:read", "slots:read", "appointments:write"];
const platform = (scopes: Scope[]): PlatformSettings => ({ scopes, dbMax: 60, backup: "day" });

export type AffectedKind = "exposed" | "wrongTime" | "badExtra";
export interface Shift {
  id: number;
  title: string;
  from: string;
  brief: string[];
  goal: string;
  setup: { warmFrom: number; start: number; release: string; releases: Release[]; platform: PlatformSettings; fill: number;
    demand: (t: number) => number; slowdowns?: Slowdown[]; apiChangesAt?: number; events?: { at: number; run: (s: Sim) => void }[] };
  /** Shift 1 begins before the first deployment. */
  prepare?: boolean;
  verifyMinutes: number;
  /** Something that happens again after the shift is closed, to see whether the fix holds. */
  recheck?: Omit<Slowdown, "from" | "to"> & { after: number; length: number };
  affected?: { kind: AffectedKind; ask: string; column: string };
  question: { ask: string; options: string[]; right: number };
  hints: string[];
  lesson: string;
}

const backups: Slowdown[] = [at(9, 5), at(9, 55), at(10, 45), at(11, 35), at(12, 25), at(13, 15)]
  .map((from) => ({ from, to: from + 240, capacity: 0.3, why: "backup" as const }));

export const SHIFTS: Shift[] = [
  {
    id: 1,
    title: "First deployment",
    from: "Mara Okafor, hospital operations",
    brief: [
      "Our phone line loses three callers in ten. You're here to put a booking agent in front of it.",
      "Give it the permissions it needs, try it on simulated patients, then put it live. The morning rush builds from 07:30 and peaks around 08:30.",
      "Emergency and the front desk use the same old database. Please don't break it.",
    ],
    goal: "Get the agent live and keep the hospital running through the rush.",
    prepare: true,
    setup: {
      warmFrom: at(7), start: at(7, 15), release: "none", releases: [OFF, R10], platform: platform([]), fill: 0.65,
      demand: curve([[at(7), 0.3], [at(7, 30), 0.4], [at(8, 30), 1], [at(9, 15), 1], [at(10), 0.6], [at(10, 45), 1.35], [at(12), 1.35], [at(13), 0.8]]),
    },
    verifyMinutes: 150,
    question: {
      ask: "What was wrong with version 1.0?",
      options: [
        "The database is too small for the number of patients",
        "Each chat keeps a database connection open while the patient is typing",
        "The language model answers too slowly",
        "Emergency sends too many queries at once",
      ],
      right: 1,
    },
    hints: [
      "Look at the database building. Blue windows are running a query; yellow ones are open but idle.",
      "Dozens of connections are open but almost nothing is running. Something is holding connections and not using them.",
      "In Controls, set \"Database connection\" to be returned after each query, then apply.",
    ],
    lesson: "The database was never busy. It ran out of connections because every chat held one for four minutes and used it for three seconds. Ten test users could not show that; ninety could.",
  },
  {
    id: 2,
    title: "The slowdown that never ended",
    from: "Ravi Lindqvist, database team",
    brief: [
      "At 09:05 our backup started, as it does every 50 minutes. The database gets slow for four minutes and then recovers. Always has.",
      "Today it did not recover. The backup has finished and the database is still drowning.",
      "The booking agent got new wording this morning, version 1.2. That's the only release today.",
    ],
    goal: "Get the database healthy, and make sure the next slowdown stays small.",
    setup: {
      warmFrom: at(8, 30), start: at(9, 14), release: "1.2", releases: [OFF, R10, R11, R12], platform: platform(BASE), fill: 0.65,
      demand: curve([[at(8), 1.25], [at(16), 1.25]]), slowdowns: backups,
    },
    verifyMinutes: 120,
    recheck: { after: 25, length: 240, capacity: 0.3, why: "disk" },
    question: {
      ask: "Why did the database not recover?",
      options: [
        "The new wording in version 1.2 made chats longer",
        "The backup job never really stopped",
        "Failed queries are retried at once, again and again, while the old ones still run",
        "There are more patients than usual today",
      ],
      right: 2,
    },
    hints: [
      "The backup is over, so what is the database working on? Look at queries running and how many of those were abandoned.",
      "Read the agent's log lines: how many attempts does it make, and how long does it wait between them?",
      "In the agent's settings, cut the retries to 1 and turn on waiting between attempts.",
    ],
    lesson: "A short slowdown caused timeouts. Each timeout sent a new query while the old one was still running, so the load grew and kept itself going. Moving the backup would only have removed that one trigger.",
  },
  {
    id: 3,
    title: "It knew too much",
    from: "Ines Baptiste, patient privacy",
    brief: [
      "Since about 09:45 the booking chat seems to know why people see a doctor. We have a complaint that it told a relative.",
      "Nothing is down and no alarm is ringing. That's what worries me.",
      "I need the leak closed without losing the booking chat, and the exact list of patients whose records were shown to someone else. We're obliged to contact them.",
    ],
    goal: "Close the leak, keep bookings working, and find every patient affected.",
    setup: {
      warmFrom: at(9, 0), start: at(10, 30), release: "1.3", releases: [OFF, R12, R13, R14, R15],
      platform: platform(BASE), fill: 0.65,
      events: [{ at: at(9, 45), run: (s) => { s.setScopes([...BASE, "clinical:read", "billing:read"]); s.deploy("1.4"); } }],
      demand: curve([[at(8), 0.9], [at(16), 0.9]]),
    },
    verifyMinutes: 90,
    affected: { kind: "exposed", ask: "Patients whose clinical record was read for someone other than themselves", column: "patient_id" },
    question: {
      ask: "Why could the agent share clinical records?",
      options: [
        "Someone broke into the hospital network",
        "The language model made up diagnoses that happened to be right",
        "Version 1.4 has a bug that an older version does not have",
        "The agent was given permission to read clinical records it does not need",
      ],
      right: 3,
    },
    hints: [
      "Every read is in the audit_log table. Try: SELECT * FROM audit_log WHERE resource = 'clinical_records' LIMIT 20",
      "Permissions belong to the platform, not the release. A rollback leaves them in place.",
      "Remove clinical:read (and billing:read). For the list: SELECT DISTINCT patient_id FROM audit_log WHERE resource = 'clinical_records' AND actor = 'booking-agent' AND caller = 'someone_else'",
    ],
    lesson: "The agent did what it was allowed to do. A prompt or a new release that asks it to be discreet is not a control; the permission is. The audit log is what let you name the people affected instead of guessing.",
  },
  {
    id: 4,
    title: "No errors at all",
    from: "Mara Okafor, hospital operations",
    brief: [
      "Patients keep turning up hours late this morning, and they swear they came when we told them to.",
      "Every system says it is healthy. We haven't released anything since yesterday.",
      "Find out what's going on. Some of these people can still make it if we tell them in time.",
    ],
    goal: "Stop the bad bookings and reach the patients who were told the wrong time.",
    setup: {
      warmFrom: at(8), start: at(10, 15), release: "1.5", releases: [OFF, R13, R15], platform: platform(BASE), fill: 0.65,
      demand: curve([[at(7), 1], [at(17), 1]]), apiChangesAt: at(8, 40),
    },
    verifyMinutes: 90,
    affected: { kind: "wrongTime", ask: "Appointments where the patient was told a different time from the diary", column: "appointment_id" },
    question: {
      ask: "Why were patients told the wrong time?",
      options: [
        "The patient system started sending times in UTC, and the agent reads them as hospital time",
        "Patients are ignoring their confirmations",
        "The no-show model is out of date",
        "The database is losing some of the bookings",
      ],
      right: 0,
    },
    hints: [
      "The logs hold no errors, so compare data instead. The diary is in slots.starts_at; what patients were told is in confirmations.told_time.",
      "Look at the patient system's log lines before and after 08:40. The start times end differently.",
      "Pin the patient system to version 2030-10, or convert UTC to hospital time, but not both. For the list: SELECT a.id AS appointment_id FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN confirmations c ON c.appointment_id = a.id WHERE c.told_time <> s.starts_at",
    ],
    lesson: "A supplier changed what \"latest\" meant. Every response was valid, so nothing failed; it was just wrong by three hours. Depending on a fixed version, and checking the data rather than the status codes, is what catches this.",
  },
  {
    id: 5,
    title: "All 40 tests passed",
    from: "Tomas Reyes, ward manager",
    brief: [
      "Version 2.0 went live at 09:00. It's meant to add an extra patient to an hour when the model expects somebody to miss.",
      "The model is good, they told me, and all 40 tests passed. My waiting room says otherwise: two people for the same slot, over and over.",
      "I need this stopped, and the double bookings that haven't happened yet moved.",
    ],
    goal: "Stop the bad overbooking and move the patients who share a slot.",
    setup: {
      warmFrom: at(8), start: at(10, 30), release: "1.5", releases: [OFF, R13, R15, R20], platform: platform(BASE), fill: 0.93,
      events: [{ at: at(9), run: (s) => s.deploy("2.0") }],
      demand: curve([[at(7), 1], [at(17), 1]]),
    },
    verifyMinutes: 90,
    affected: { kind: "badExtra", ask: "The later booking in every slot that holds two patients", column: "appointment_id" },
    question: {
      ask: "Why were so many slots double-booked?",
      options: [
        "Patients are attending more often than they used to",
        "The model was never trained on enough data",
        "The agent reads the model backwards: it uses the chance of attending as the risk of missing",
        "Two chats book the same slot at the same moment",
      ],
      right: 2,
    },
    hints: [
      "The predictions table holds what the model said and what the agent used. Join it with appointments.status and see who really came.",
      "The model was trained on a column named \"No-show\". There, \"No\" means the patient did attend. Compare p_yes, p_no and risk_used.",
      "Set the overbooking risk to p_yes, or roll back to 1.5. For the list: SELECT MAX(id) AS appointment_id FROM appointments GROUP BY slot_id HAVING COUNT(*) > 1",
    ],
    lesson: "The model was fine and the code around it was not. The tests checked that a number came back, not that a patient who usually attends gets a low risk. This label trap is in the real dataset the model was trained on.",
  },
];

/** Build a shift and run it up to the moment the player takes over. */
export function startShift(shift: Shift, assets: Assets, seed = 7): Sim {
  const s = shift.setup;
  const sim = new Sim({
    seed, start: s.warmFrom, world: new World(assets, seed, s.fill), releases: s.releases, release: s.release,
    platform: s.platform, demand: s.demand, slowdowns: s.slowdowns, apiChangesAt: s.apiChangesAt,
  });
  for (const e of s.events ?? []) sim.schedule(e.at, () => e.run(sim));
  sim.world.db?.run("BEGIN");
  sim.run(s.start - s.warmFrom);
  sim.world.db?.run("COMMIT");
  return sim;
}

export interface TestResult { users: number; minutes: number; done: number; failed: number; mostOpen: number; dbMax: number; reads: number; problems: { text: string; count: number }[] }

/** The staging test: the same engine and settings, with simulated patients and quiet hospital traffic. */
export function runStagingTest(sim: Sim, release: Release, settings: AgentSettings, users: number, assets: Assets): TestResult {
  const copy = new Sim({
    seed: 99, start: at(7), world: new World({ ...assets, sql: null }, 99, 0.3), releases: [{ ...release, settings }],
    release: release.id, platform: sim.platform, demand: () => 0.3, testUsers: users,
  });
  let mostOpen = 0;
  const minutes = 12;
  for (let i = 0; i < minutes * 12; i++) { copy.run(5); mostOpen = Math.max(mostOpen, copy.openConnections); }
  const problems = new Map<string, number>();
  for (const l of copy.logs) if (l.level === "error") problems.set(l.text, (problems.get(l.text) ?? 0) + l.count);
  copy.world.close();
  return {
    users, minutes, done: copy.totals.chatsDone, failed: copy.totals.chatsFailed, mostOpen, dbMax: sim.platform.dbMax,
    reads: copy.made.exposures,
    problems: [...problems].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count).slice(0, 4),
  };
}
