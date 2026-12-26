/** The hospital: its people, its diary, and the SQL database the player can query. */
import type { Database, SqlJsStatic, Statement } from "sql.js";
import { chanceOfMissing, type ModelFile } from "./model";
import { makeRng, pick, type Rng } from "./rng";

export interface HospitalFile {
  patients: [number, string, number][];
  records: [number, string, string][];
  doctors: [number, string, string][];
}
export interface Assets { hospital: HospitalFile; model: ModelFile; sql: SqlJsStatic | null }

export const TODAY = "2031-03-10"; // a Monday
const DAYS = ["2031-03-10", "2031-03-11", "2031-03-12", "2031-03-13", "2031-03-14"];
const YEAR = 2031;
const OPEN = 8 * 60;
const CLOSE = 17 * 60;
const SLOT = 15;

export const clock = (sec: number) => {
  const m = Math.floor(sec / 60);
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
export const clockSec = (sec: number) => `${clock(sec)}:${String(Math.floor(sec) % 60).padStart(2, "0")}`;

export interface Slot { id: number; doctor: number; day: number; start: number; appts: Appt[] }
export interface Appt {
  id: number; slot: Slot; patient: number; by: "agent" | "front_desk";
  lead: number; bookedHour: number; status: string;
  told: number; extra: boolean; badExtra: boolean; scored: boolean;
}

const SCHEMA = `
CREATE TABLE patients(id INTEGER PRIMARY KEY, name TEXT, birth_year INTEGER);
CREATE TABLE clinical_records(patient_id INTEGER, condition TEXT, recorded_on TEXT);
CREATE TABLE doctors(id INTEGER PRIMARY KEY, name TEXT, clinic TEXT);
CREATE TABLE slots(id INTEGER PRIMARY KEY, doctor_id INTEGER, day TEXT, starts_at TEXT);
CREATE TABLE appointments(id INTEGER PRIMARY KEY, slot_id INTEGER, patient_id INTEGER, booked_by TEXT,
  booked_on TEXT, booked_at TEXT, status TEXT);
CREATE TABLE confirmations(appointment_id INTEGER, told_time TEXT, sent_at TEXT);
CREATE TABLE audit_log(id INTEGER PRIMARY KEY, at TEXT, actor TEXT, resource TEXT, patient_id INTEGER, caller TEXT);
CREATE TABLE predictions(appointment_id INTEGER, lead_days INTEGER, age INTEGER, p_yes REAL, p_no REAL, risk_used REAL);
CREATE INDEX a_slot ON appointments(slot_id);
CREATE INDEX c_appt ON confirmations(appointment_id);
CREATE INDEX p_appt ON predictions(appointment_id);
`;

const daysBefore = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

export class World {
  readonly db: Database | null;
  readonly slots: Slot[] = [];
  readonly today: Slot[] = [];
  private byDoctorHour = new Map<string, Slot[]>();
  private stmts: Record<string, Statement> = {};
  private nextAppt = 1;
  private nextAudit = 1;
  private r: Rng;
  readonly appts = new Map<number, Appt>();
  readonly names: Map<number, string>;
  private born: Map<number, number>;

  constructor(private assets: Assets, seed: number, fill: number) {
    this.r = makeRng(seed, 1);
    const h = assets.hospital;
    this.names = new Map(h.patients.map((p) => [p[0], p[1]]));
    this.born = new Map(h.patients.map((p) => [p[0], p[2]]));
    this.db = assets.sql ? new assets.sql.Database() : null;
    if (this.db) {
      this.db.run(SCHEMA);
      const q = {
        patient: "INSERT INTO patients VALUES(?,?,?)",
        record: "INSERT INTO clinical_records VALUES(?,?,?)",
        doctor: "INSERT INTO doctors VALUES(?,?,?)",
        slot: "INSERT INTO slots VALUES(?,?,?,?)",
        appt: "INSERT INTO appointments VALUES(?,?,?,?,?,?,?)",
        confirm: "INSERT INTO confirmations VALUES(?,?,?)",
        reconfirm: "UPDATE confirmations SET told_time=?, sent_at=? WHERE appointment_id=?",
        audit: "INSERT INTO audit_log VALUES(?,?,?,?,?,?)",
        predict: "INSERT INTO predictions VALUES(?,?,?,?,?,?)",
        status: "UPDATE appointments SET status=? WHERE id=?",
        move: "UPDATE appointments SET slot_id=? WHERE id=?",
      };
      for (const [k, sql] of Object.entries(q)) this.stmts[k] = this.db.prepare(sql);
      this.db.run("BEGIN");
    }
    for (const p of h.patients) this.run("patient", p);
    for (const c of h.records) this.run("record", c);
    for (const d of h.doctors) this.run("doctor", d);
    let id = 1;
    DAYS.forEach((name, day) => {
      for (const [doctor] of h.doctors)
        for (let m = OPEN; m < CLOSE; m += SLOT) {
          const s: Slot = { id: id++, doctor, day, start: m, appts: [] };
          this.slots.push(s);
          if (day === 0) {
            this.today.push(s);
            const k = `${doctor}/${Math.floor(m / 60)}`;
            (this.byDoctorHour.get(k) ?? this.byDoctorHour.set(k, []).get(k)!).push(s);
          }
          this.run("slot", [s.id, doctor, name, clock(m * 60)]);
          if (this.r() < (day === 0 ? fill : 0.45)) {
            const q = assets.model.lead_quantiles;
            const lead = this.r() < 0.12 ? 1 : Math.max(1, pick(this.r, q));
            this.add(s, 1 + Math.floor(this.r() * h.patients.length), "front_desk", lead,
              8 + Math.floor(this.r() * 9), null, 0);
          }
        }
    });
    this.db?.run("COMMIT");
  }

  private run(k: string, args: (string | number)[]) { this.stmts[k]?.run(args); }

  add(slot: Slot, patient: number, by: Appt["by"], lead: number, hour: number, told: number | null, at: number): Appt {
    const a: Appt = {
      id: this.nextAppt++, slot, patient, by, lead, bookedHour: hour, status: "booked",
      told: told ?? slot.start, extra: slot.appts.length > 0, badExtra: false, scored: false,
    };
    slot.appts.push(a);
    this.appts.set(a.id, a);
    const now = at ? clock(at) : `${String(hour).padStart(2, "0")}:00`;
    const on = daysBefore(at ? 0 : Math.max(0, lead - slot.day));
    this.run("appt", [a.id, slot.id, patient, by, on, now, a.status]);
    this.run("confirm", [a.id, clock(a.told * 60), at ? now : "-"]);
    return a;
  }

  score(a: Appt): number {
    return chanceOfMissing(this.assets.model,
      [a.lead, YEAR - (this.born.get(a.patient) ?? 1990), a.slot.day % 5, a.bookedHour]);
  }

  /** A same-day slot starting 20 to 150 minutes from now, or null when the day is full. */
  freeToday(sec: number): Slot | null {
    const m = sec / 60;
    const free = this.today.filter((s) => s.start >= m + 20 && s.start <= m + 150 && s.appts.length === 0);
    return free.length ? pick(this.r, free) : null;
  }

  freeLater(): Slot | null {
    for (let i = 0; i < 200; i++) {
      const s = pick(this.r, this.slots);
      if (s.day > 0 && s.appts.length === 0) return s;
    }
    return null;
  }

  /**
   * Overbooking: add as many extra patients to a doctor's hour as the model expects to miss it.
   * `risk` says which model output the release reads as "will miss".
   */
  extraToday(sec: number, risk: "no" | "yes"): { slot: Slot; wrong: boolean } | null {
    const m = sec / 60;
    const hours = [...this.byDoctorHour.values()].filter((g) => g[0].start >= m + 20 && g[0].start <= m + 150);
    while (hours.length) {
      const g = hours.splice(Math.floor(this.r() * hours.length), 1)[0];
      const first = g.flatMap((s) => s.appts.filter((a) => !a.extra && a.status === "booked"));
      const used = g.reduce((n, s) => n + s.appts.filter((a) => a.extra).length, 0);
      let expected = 0;
      let truth = 0;
      for (const a of first) {
        const p = this.score(a);
        truth += p;
        const v = risk === "yes" ? p : 1 - p;
        expected += v;
        if (!a.scored) {
          a.scored = true;
          this.run("predict", [a.id, a.lead, YEAR - (this.born.get(a.patient) ?? 1990),
            +p.toFixed(3), +(1 - p).toFixed(3), +v.toFixed(3)]);
        }
      }
      if (Math.floor(expected) <= used) continue;
      const open = g.filter((s) => s.appts.length === 1);
      if (!open.length) continue;
      return { slot: pick(this.r, open), wrong: Math.floor(truth) <= used };
    }
    return null;
  }

  audit(sec: number, actor: string, resource: string, patient: number, caller: string) {
    this.run("audit", [this.nextAudit++, clock(sec), actor, resource, patient, caller]);
  }

  setStatus(a: Appt, status: string) {
    a.status = status;
    this.run("status", [status, a.id]);
  }

  /** Tell the patient the right time, or move the later of two patients sharing a slot. */
  correct(a: Appt, sec: number): "told" | "moved" | "nothing" {
    if (a.status !== "booked") return "nothing";
    if (a.told !== a.slot.start) {
      a.told = a.slot.start;
      this.run("reconfirm", [clock(a.told * 60), clock(sec), a.id]);
      return "told";
    }
    if (a.extra && a.slot.appts.length > 1) {
      const to = this.freeLater();
      if (!to) return "nothing";
      a.slot.appts = a.slot.appts.filter((x) => x !== a);
      a.slot = to;
      a.told = to.start;
      a.extra = false;
      to.appts.push(a);
      this.run("move", [to.id, a.id]);
      this.run("reconfirm", [clock(a.told * 60), clock(sec), a.id]);
      return "moved";
    }
    return "nothing";
  }

  /** Read-only, like a replica handed to a visiting engineer. */
  query(sql: string): { columns: string[]; rows: (string | number | null)[][] } {
    if (!this.db) throw new Error("No database in this run");
    if (/\bpragma\b/i.test(sql)) throw new Error("This connection is read-only: PRAGMA is not allowed");
    this.db.run("PRAGMA query_only=ON");
    try {
      const res = this.db.exec(sql);
      const last = res.at(-1);
      return last ? { columns: last.columns, rows: last.values as (string | number | null)[][] } : { columns: [], rows: [] };
    } finally {
      this.db.run("PRAGMA query_only=OFF");
    }
  }

  close() {
    for (const s of Object.values(this.stmts)) s.free();
    this.db?.close();
  }
}
