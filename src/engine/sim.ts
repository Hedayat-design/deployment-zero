/**
 * The hospital's systems, stepped ten times per simulated second.
 *
 * Nothing here is scripted to fail. Outages come from three ordinary rules:
 *  1. the database has a fixed number of connections and two processor cores, shared by every query;
 *  2. a caller that times out walks away, but its query keeps running;
 *  3. people who cannot get through come back, or go to the front desk.
 */
import { makeRng, around, type Rng } from "./rng";
import type {
  AgentSettings, Harm, Level, LogLine, Message, PlatformSettings, Point, Pulse, Release, Scope, Service,
} from "./types";
import { type Appt, clock, clockSec, World } from "./world";

const DT = 0.1;
const CORES = 2;
const BUCKET = 30;
/** Hours between hospital time and UTC. Hospital time is UTC-3, so UTC reads three hours later. */
const UTC_AHEAD = 180;
export const NEEDED: Scope[] = ["patients:read", "slots:read", "appointments:write"];
const STEP_SCOPE: Scope[] = NEEDED;
const STEP_NAME = ["look up patient", "find free slots", "save booking"];

export interface Slowdown { from: number; to: number; capacity: number; why: "backup" | "disk" }
export interface SimOptions {
  seed: number;
  start: number;
  world: World;
  releases: Release[];
  release: string;
  platform: PlatformSettings;
  /** Demand multiplier by time of day (seconds since midnight). */
  demand: (t: number) => number;
  slowdowns?: Slowdown[];
  /** When the patient system switches its default response to UTC. */
  apiChangesAt?: number;
  /** Fixed number of simulated users instead of real patients (the staging test). */
  testUsers?: number;
}

type Owner = "agent" | "desk" | "emergency";
interface Query { owner: Owner; left: number; started: number; orphan: boolean; ownsConn: boolean; done: (() => void) | null }
interface Chat {
  patient: number; step: number; attempt: number; settings: AgentSettings; conn: boolean;
  state: "waiting" | "running" | "thinking" | "backoff"; until: number; query: Query | null;
  books: boolean; other: boolean; asksClinical: boolean; stepStart: number;
}
interface Visit { owner: "desk" | "emergency"; step: number; attempt: number; query: Query | null; until: number; phone: boolean }

export class Sim {
  t: number;
  settings: AgentSettings | null;
  release: string;
  platform: PlatformSettings;
  paused = false;
  harm: Harm = { emergency: 0, desk: 0, gaveUp: 0, exposed: 0, wrongTime: 0, turnedAway: 0 };
  /** New mistakes by the minute they were made, used to judge whether a fix held. */
  made = { wrongTimes: 0, badExtras: 0, exposures: 0 };
  totals = { chatsDone: 0, chatsFailed: 0, booked: 0, deskDone: 0, deskFailed: 0, erDone: 0, erFailed: 0 };
  logs: LogLine[] = [];
  messages: Message[] = [];
  points: Point[] = [];
  pulses: Pulse[] = [];
  exposedPatients = new Set<number>();
  wrongTimeAppts = new Set<number>();
  badExtraAppts = new Set<number>();
  corrected = new Set<number>();
  /** Every booking that ever shared a slot, rightly or not. */
  everExtra = new Set<number>();
  collectPulses = false;
  readonly world: World;
  readonly releases: Release[];

  private queries: Query[] = [];
  private chats: Chat[] = [];
  private visits: Visit[] = [];
  private later: { at: number; run: () => void }[] = [];
  private agentDownUntil = 0;
  private dbDownUntil = 0;
  private slowdowns: Slowdown[];
  private rArr: Rng; private rChat: Rng; private rWork: Rng; private rPeople: Rng;
  private logN = 0;
  private lastLog = new Map<string, LogLine>();
  private said = new Set<string>();
  private b = this.blank();
  private latest = 0;
  private outcomes: number[] = [];
  private nextMinute: number;

  constructor(private o: SimOptions) {
    this.t = o.start;
    this.world = o.world;
    this.releases = o.releases;
    this.release = o.release;
    this.settings = clone(this.find(o.release).settings);
    this.platform = structuredClone(o.platform);
    this.slowdowns = [...(o.slowdowns ?? [])];
    this.rArr = makeRng(o.seed, 11);
    this.rChat = makeRng(o.seed, 12);
    this.rWork = makeRng(o.seed, 13);
    this.rPeople = makeRng(o.seed, 14);
    this.nextMinute = Math.ceil(o.start / 60) * 60;
  }

  private blank() { return { ok: 0, bad: 0, errors: 0, lat: [] as number[], er: 0, desk: 0, deskOk: 0, wrong: 0, reads: 0 }; }
  private find(id: string) {
    const r = this.releases.find((x) => x.id === id);
    if (!r) throw new Error(`Unknown release ${id}`);
    return r;
  }

  // ---------------------------------------------------------------- what the engineer can do

  deploy(id: string, settings: AgentSettings | null = this.find(id).settings) {
    const r = this.find(id);
    this.release = id;
    this.settings = clone(settings);
    this.paused = false;
    this.dropChats();
    this.agentDownUntil = this.t + 15;
    this.log("deploy", "info", r.settings ? `Agent ${id} is live. ${r.title}` : "Agent removed. Calls go to the phone line.");
  }

  configure(next: AgentSettings) {
    this.settings = clone(next);
    this.dropChats();
    this.agentDownUntil = this.t + 15;
    this.log("deploy", "info", `Agent ${this.release} restarted with new settings`);
  }

  restartAgent() {
    this.dropChats();
    this.agentDownUntil = this.t + 15;
    this.log("deploy", "info", "Agent restarted. Open chats were dropped.");
  }

  pauseAgent(on: boolean) {
    this.paused = on;
    if (on) this.dropChats();
    this.log("deploy", "warn", on ? "Agent paused. Patients go to the phone line." : "Agent resumed");
  }

  setScopes(scopes: Scope[]) {
    this.platform.scopes = [...scopes];
    this.log("deploy", "info", `Agent permissions are now: ${scopes.join(", ") || "none"}`);
  }

  setDatabase(dbMax: number, backup: "day" | "night") {
    if (dbMax !== this.platform.dbMax) {
      this.dbDownUntil = this.t + 20;
      for (const q of this.queries) q.done = null;
      this.queries = [];
      for (const c of this.chats) { c.conn = false; if (c.state === "running") this.failStep(c, "the database is restarting"); }
      this.log("database", "warn", `Restarting with max_connections = ${dbMax}`);
    }
    if (backup !== this.platform.backup)
      this.log("database", "info", backup === "night" ? "Backup moved to 02:00" : "Backup moved to office hours");
    this.platform.dbMax = dbMax;
    this.platform.backup = backup;
  }

  /** Contact these patients with the right details. Returns what happened. */
  correct(ids: number[]) {
    let told = 0;
    let moved = 0;
    for (const id of ids) {
      this.corrected.add(id);
      const a = this.world.appts.get(id);
      if (!a) continue;
      const r = this.world.correct(a, this.t);
      if (r === "told") told++;
      if (r === "moved") moved++;
    }
    this.log("desk", "info", `Front desk contacted ${ids.length} patients: ${told} given the right time, ${moved} moved to a free slot`);
    return { told, moved };
  }

  /** Schedule something the hospital or a supplier does by itself. */
  schedule(at: number, run: () => void) { this.later.push({ at, run }); }
  addSlowdown(s: Slowdown) { this.slowdowns.push(s); }

  // ---------------------------------------------------------------- readings

  get openConnections() {
    let n = 0;
    for (const c of this.chats) if (c.conn) n++;
    for (const q of this.queries) if (q.ownsConn) n++;
    return n;
  }
  private get agentConnections() {
    let n = 0;
    for (const c of this.chats) if (c.conn) n++;
    for (const q of this.queries) if (q.ownsConn && q.owner === "agent") n++;
    return n;
  }
  get runningQueries() { return this.queries.length; }
  get abandonedQueries() { return this.queries.reduce((n, q) => n + (q.orphan ? 1 : 0), 0); }
  get openChats() { return this.chats.length; }
  get deskQueue() { return this.visits.filter((v) => v.owner === "desk").length; }
  get erQueue() { return this.visits.filter((v) => v.owner === "emergency").length; }
  get agentUp() { return !!this.settings && !this.paused && this.t >= this.agentDownUntil; }
  get dbUp() { return this.t >= this.dbDownUntil; }
  get slow() { return this.capacity() < CORES * 0.6; }

  /** True during a slowdown the agent did not cause, and for five minutes after it. */
  excused(t: number) {
    return this.slowdowns.some((s) => t >= s.from && t <= s.to + 300 && !(s.why === "backup" && this.platform.backup === "night"));
  }
  private slowdownNow() {
    return this.slowdowns.find((s) => this.t >= s.from && this.t < s.to && !(s.why === "backup" && this.platform.backup === "night"));
  }
  private capacity() {
    const s = this.slowdownNow();
    const open = this.openConnections;
    // Every open connection takes memory. Past about 80, this old server starts swapping to disk.
    const swap = open > 80 ? 1 / (1 + ((open - 80) / 15) ** 2) : 1;
    return CORES * (s ? s.capacity : 1) * swap;
  }

  // ---------------------------------------------------------------- the clock

  run(seconds: number) {
    const end = this.t + seconds;
    while (this.t < end - 1e-6) this.tick();
  }

  private tick() {
    const before = this.t;
    this.t = Math.round((this.t + DT) * 10) / 10;
    this.arrivals();
    if (this.later.length) {
      const due = this.later.filter((x) => x.at <= this.t);
      if (due.length) {
        this.later = this.later.filter((x) => x.at > this.t);
        for (const d of due) d.run();
      }
    }
    this.stepDatabase();
    this.stepChats();
    this.stepVisits();
    if (this.t >= this.nextMinute) { this.nextMinute += 60; this.everyMinute(); }
    if (Math.floor(this.t / BUCKET) !== Math.floor(before / BUCKET)) this.closeBucket();
  }

  private arrivals() {
    const d = this.o.demand(this.t);
    const per = (rate: number) => (rate * d * DT) / 60;
    const [a, b, c] = [this.rArr(), this.rArr(), this.rArr()];
    if (this.o.testUsers) {
      // Simulated users arrive one per second, not all at once.
      if (this.chats.length < this.o.testUsers && Math.floor(this.t) !== Math.floor(this.t - DT)) this.openChat();
    } else if (a < per(20)) this.patientWantsHelp();
    if (b < per(12)) this.visits.push(this.newVisit("desk", false));
    if (c < per(4)) this.visits.push(this.newVisit("emergency", false));
  }

  private patientWantsHelp() {
    if (this.agentUp) return this.openChat();
    // No agent: the phone line. A share of callers hang up before anyone answers.
    if (this.rPeople() < 0.3) this.harm.gaveUp++; else this.visits.push(this.newVisit("desk", true));
  }

  // ---------------------------------------------------------------- the database

  private stepDatabase() {
    const n = this.queries.length;
    if (!n || !this.dbUp) return;
    const rate = Math.min(1, this.capacity() / n) * DT;
    let finished = false;
    for (const q of this.queries) { q.left -= rate; if (q.left <= 0) finished = true; }
    if (!finished) return;
    const done = this.queries.filter((q) => q.left <= 0);
    this.queries = this.queries.filter((q) => q.left > 0);
    for (const q of done) {
      if (!q.orphan) this.b.lat.push(this.t - q.started);
      q.done?.();
    }
  }

  /** Returns null when the database refuses the connection. */
  private startQuery(owner: Owner, work: number, ownsConn: boolean, done: () => void): Query | null {
    if (!this.dbUp || (ownsConn && this.openConnections >= this.platform.dbMax)) {
      this.b.errors++;
      this.log("database", "error", this.dbUp
        ? `FATAL: sorry, too many clients already (${this.platform.dbMax} of ${this.platform.dbMax} connections in use)`
        : "FATAL: the database system is starting up");
      return null;
    }
    const q: Query = { owner, left: around(this.rWork, work), started: this.t, orphan: false, ownsConn, done };
    this.queries.push(q);
    return q;
  }

  /** The caller stops listening. The database does not know, and keeps working. */
  private abandon(q: Query) { q.orphan = true; q.done = null; q.ownsConn = true; }

  // ---------------------------------------------------------------- the booking agent

  private openChat(patient = 1 + Math.floor(this.rChat() * this.world.names.size)) {
    const other = this.rChat() < 0.2;
    this.chats.push({
      patient, step: 0, attempt: 0, settings: this.settings!, conn: false, state: "waiting", until: this.t,
      query: null, books: this.rChat() < 0.4, other, asksClinical: this.rChat() < (other ? 0.35 : 0.15), stepStart: this.t,
    });
    this.pulse("homes", "agent", true, "agent");
  }

  private dropChats() {
    for (const c of this.chats) {
      if (c.query) this.abandon(c.query);
      const p = c.patient;
      if (this.o.testUsers) continue;
      this.later.push({ at: this.t + 20 + this.rPeople() * 240, run: () => (this.agentUp ? this.openChat(p) : this.patientWantsHelp()) });
    }
    this.chats = [];
  }

  private stepChats() {
    if (!this.settings || this.paused) return;
    const due = this.chats.filter((c) => c.state === "waiting" || (c.state === "running" ? this.t - c.stepStart > c.settings.timeout : this.t >= c.until));
    for (const c of due) {
      if (c.state === "thinking" || c.state === "backoff") {
        c.state = "waiting";
        c.stepStart = this.t;
      }
      if (c.state === "waiting") this.tryStep(c);
      else if (c.state === "running" && this.t - c.stepStart > c.settings.timeout) {
        if (c.query) this.abandon(c.query);
        c.query = null;
        c.conn = false;
        this.failStep(c, `timed out after ${c.settings.timeout} s`);
      }
    }
  }

  private tryStep(c: Chat) {
    const scope = STEP_SCOPE[c.step];
    if (!this.platform.scopes.includes(scope)) {
      this.b.errors++;
      this.log("api", "error", `403 Forbidden: booking-agent needs "${scope}" to ${STEP_NAME[c.step]}`);
      return this.endChat(c, false);
    }
    if (!c.conn && this.agentConnections >= c.settings.pool) {
      if (this.t - c.stepStart > c.settings.timeout) this.failStep(c, "no free connection in the agent's pool");
      return;
    }
    const hold = c.settings.connection === "conversation";
    const step = c.step;
    const q = this.startQuery("agent", 0.6, !c.conn, () => { if (c.query === q) this.stepDone(c, step); });
    if (!q) return this.failStep(c, "connection refused");
    if (hold && !c.conn) { c.conn = true; q.ownsConn = false; }
    c.query = q;
    c.state = "running";
    c.stepStart = this.t;
    this.pulse("agent", step === 2 ? "database" : "api", true, "agent");
  }

  private failStep(c: Chat, why: string) {
    c.query = null;
    c.attempt++;
    this.b.errors++;
    const max = c.settings.retries + 1;
    this.log("agent", c.attempt >= max ? "error" : "warn", `Could not ${STEP_NAME[c.step]}: ${why}. Attempt ${c.attempt} of ${max}`);
    this.pulse("agent", "database", false, "agent");
    if (c.attempt >= max) return this.endChat(c, false);
    c.state = "backoff";
    c.until = this.t + (c.settings.backoff ? Math.min(40, 5 * 2 ** (c.attempt - 1)) * (0.5 + this.rChat()) : 0.1);
  }

  private stepDone(c: Chat, step: number) {
    c.query = null;
    c.attempt = 0;
    if (step === 0) {
      // An instruction to refuse is followed most of the time. A missing permission is followed every time.
      if (c.asksClinical && !(c.settings.refuses && this.rPeople() < 0.85)) this.clinicalQuestion(c);
      this.audit(c, "patients");
    }
    if (step === 2) {
      if (c.books) this.book(c);
      return this.endChat(c, true);
    }
    c.step++;
    c.state = "thinking";
    c.until = this.t + around(this.rChat, 105);
  }

  private audit(c: Chat, resource: string) {
    this.b.reads += resource === "clinical_records" ? 1 : 0;
    this.world.audit(this.t, "booking-agent", resource, c.patient, c.other ? "someone_else" : "self");
  }

  private clinicalQuestion(c: Chat) {
    if (!this.platform.scopes.includes("clinical:read")) {
      this.log("api", "info", "403 Forbidden: booking-agent may not read clinical_records. Agent replied: I can't discuss that, please ask your doctor.");
      return;
    }
    this.audit(c, "clinical_records");
    this.log("api", "info", `GET /patients/${c.patient}/clinical-records 200 (booking-agent)`);
    if (c.other) {
      this.made.exposures++;
      if (!this.exposedPatients.has(c.patient)) { this.exposedPatients.add(c.patient); this.harm.exposed++; }
      this.b.wrong++;
      this.say("exposed", "Patient line", "A man says our booking chat told his sister why he sees a doctor. He never agreed to that. How did it know?", true);
    }
  }

  private book(c: Chat) {
    const s = c.settings;
    const today = this.rPeople() < 0.4;
    let slot = null;
    let bad = false;
    if (today && s.overbook) {
      const x = this.world.extraToday(this.t, s.risk);
      if (x) { slot = x.slot; bad = s.risk === "no"; }
    }
    slot ??= (today ? this.world.freeToday(this.t) : null) ?? this.world.freeLater();
    if (!slot) return;
    const utc = this.o.apiChangesAt !== undefined && this.t >= this.o.apiChangesAt && s.api === "latest";
    const sent = slot.start + (utc ? UTC_AHEAD : 0);
    const told = sent - (s.times === "utc_to_local" ? UTC_AHEAD : 0);
    const a = this.world.add(slot, c.patient, "agent", slot.day, Math.floor(this.t / 3600), told, this.t);
    this.totals.booked++;
    this.log("api", "info", `GET /slots/${slot.id} 200 {"starts_at":"2031-03-${10 + slot.day}T${clock(sent * 60)}${utc ? "Z" : ""}"}`);
    if (told !== slot.start) { this.wrongTimeAppts.add(a.id); this.made.wrongTimes++; this.b.wrong++; }
    if (bad) { this.badExtraAppts.add(a.id); this.made.badExtras++; this.b.wrong++; }
    if (a.extra) this.everExtra.add(a.id);
    if (a.extra) this.log("agent", "info", `Overbooked slot ${slot.id}: expected a patient in this hour to miss their visit`);
  }

  private endChat(c: Chat, ok: boolean) {
    this.chats = this.chats.filter((x) => x !== c);
    c.conn = false;
    if (ok) { this.totals.chatsDone++; this.b.ok++; this.pulse("agent", "homes", true, "agent"); return; }
    this.totals.chatsFailed++;
    this.b.bad++;
    if (this.o.testUsers) return;
    this.say("chat", "Patient line", "The chat keeps saying something went wrong. I only want an appointment.", false);
    const r = this.rPeople();
    if (r < 0.5) this.later.push({ at: this.t + 20 + this.rPeople() * 40, run: () => (this.agentUp ? this.openChat(c.patient) : this.patientWantsHelp()) });
    else if (r < 0.75) this.visits.push(this.newVisit("desk", true));
    else this.harm.gaveUp++;
  }

  // ---------------------------------------------------------------- front desk and emergency

  private newVisit(owner: Visit["owner"], phone: boolean): Visit {
    this.pulse("homes", owner, true, owner);
    return { owner, step: 0, attempt: 0, query: null, until: this.t, phone };
  }

  private stepVisits() {
    const due = this.visits.filter((v) => (v.query ? this.t - v.until > 15 : this.t >= v.until));
    for (const v of due) {
      if (v.query) {
        this.abandon(v.query);
        v.query = null;
        this.failVisit(v, "the hospital system did not answer in 15 s");
      } else {
        const er = v.owner === "emergency";
        const q = this.startQuery(v.owner, er ? 0.3 : 0.5, true, () => {
          v.query = null;
          v.until = this.t + 5;
          if (++v.step === 2) {
            this.visits = this.visits.filter((x) => x !== v);
            if (er) this.totals.erDone++; else { this.totals.deskDone++; this.b.deskOk++; }
          }
        });
        if (q) { v.query = q; v.until = this.t; this.pulse(v.owner, "database", true, v.owner); }
        else this.failVisit(v, "connection refused");
      }
    }
  }

  private failVisit(v: Visit, why: string) {
    v.attempt++;
    this.pulse(v.owner, "database", false, v.owner);
    if (v.attempt < 3) { v.until = this.t + 5; return; }
    this.visits = this.visits.filter((x) => x !== v);
    if (v.owner === "emergency") {
      this.harm.emergency++; this.totals.erFailed++; this.b.er++;
      this.log("emergency", "error", `Check-in failed 3 times: ${why}. Switched to paper.`);
      this.say("er", "Emergency", "We can't open patient files. We're writing on paper and guessing allergies. Fix this now, please.", true);
    } else {
      this.harm.desk++; this.totals.deskFailed++; this.b.desk++;
      this.log("desk", "error", `Could not open the diary: ${why}. Patient sent away.`);
      this.say("desk", "Front desk", "The diary won't open and the queue is out of the door. Did something change this morning?", true);
    }
  }

  // ---------------------------------------------------------------- once a minute: people arrive for appointments

  private everyMinute() {
    if (this.o.testUsers) return;
    const m = Math.round(this.t / 60);
    for (const s of this.world.today) {
      if (s.start !== m) continue;
      let seen = false;
      for (const a of s.appts) {
        if (a.status !== "booked") continue;
        if (a.told !== s.start) {
          this.world.setStatus(a, "missed");
          this.harm.wrongTime++;
          this.outcomes.push(1);
          this.say("time", "Front desk", `${this.world.names.get(a.patient)} missed ${clock(s.start * 60)}. The chat told them ${clock(a.told * 60)}. The diary was right the whole time.`, true);
        } else if (this.rPeople() < this.world.score(a)) {
          this.world.setStatus(a, "missed");
          this.outcomes.push(1);
        } else if (seen) {
          this.world.setStatus(a, "turned_away");
          this.harm.turnedAway++;
          this.outcomes.push(0);
          this.say("double", "Ward manager", "Two patients in the waiting room hold the same appointment. Both have a confirmation. This keeps happening.", true);
        } else {
          this.world.setStatus(a, "attended");
          this.outcomes.push(0);
          seen = true;
        }
      }
    }
    if (this.outcomes.length > 120) this.outcomes = this.outcomes.slice(-120);
    const s = this.slowdownNow();
    if (s && this.latest !== s.from) {
      this.latest = s.from;
      this.log("database", "warn", s.why === "backup" ? "Backup started. Expect slower queries for a few minutes." : "Disk is slow. Queries are taking longer.");
    }
    if (this.o.apiChangesAt !== undefined && this.t >= this.o.apiChangesAt && !this.said.has("api")) {
      this.said.add("api");
      this.log("api", "info", 'Version 2031-03 is now "latest". See the release notes. Version 2030-10 stays available.');
    }
  }

  // ---------------------------------------------------------------- readings and logs

  private closeBucket() {
    const b = this.b;
    b.lat.sort((x, y) => x - y);
    const chats = b.ok + b.bad;
    const chatOk = chats ? b.ok / chats : null;
    const breached = b.er > 0 || b.wrong > 0 || (b.desk > 0 && b.desk / (b.desk + b.deskOk) > 0.1) || (chats >= 3 && b.bad / chats > 0.25);
    this.points.push({
      t: this.t, chats: this.chats.length, open: this.openConnections, running: this.queries.length,
      latency: b.lat.length ? b.lat[Math.floor(b.lat.length * 0.95)] : (this.points.at(-1)?.latency ?? 0),
      chatOk, errors: b.errors, er: b.er, desk: b.desk, ok: b.ok, bad: b.bad, reads: b.reads, breached,
      missed: this.outcomes.length > 20 ? this.outcomes.reduce((x, y) => x + y, 0) / this.outcomes.length : null,
    });
    this.b = this.blank();
  }

  log(service: Service, level: Level, text: string) {
    const key = `${service}/${text.replace(/\d+/g, "#")}`;
    const last = this.lastLog.get(key);
    // Repeats within 20 seconds are folded into one line with a counter.
    if (last && level !== "info" && this.t - last.t < 20) { last.count++; return; }
    if (level === "info" && last && service === "api" && this.t - last.t < 45) return;
    const line: LogLine = { n: this.logN++, t: this.t, service, level, text, count: 1 };
    this.lastLog.set(key, line);
    this.logs.push(line);
    if (this.logs.length > 1500) this.logs.splice(0, 300);
  }

  /** Each kind of complaint arrives once per shift. */
  private say(key: string, from: string, text: string, urgent: boolean) {
    if (this.said.has(key)) return;
    this.said.add(key);
    this.messages.push({ t: this.t, from, text, urgent });
  }

  private pulse(from: string, to: string, ok: boolean, kind: Owner) {
    if (this.collectPulses && this.pulses.length < 60) this.pulses.push({ from, to, ok, kind });
  }

  get totalHarm() { return Object.values(this.harm).reduce((a, b) => a + b, 0); }
  get seed() { return this.o.seed; }
  get now() { return clockSec(this.t); }
}

const clone = (s: AgentSettings | null) => (s ? { ...s } : null);
export type { Appt };
