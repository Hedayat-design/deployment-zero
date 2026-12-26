import { useMemo, useState } from "preact/hooks";
import { runStagingTest, type Shift, type TestResult } from "../engine/shifts";
import type { Sim } from "../engine/sim";
import type { AgentSettings, Level, Scope, Service } from "../engine/types";
import { type Assets, clock, clockSec } from "../engine/world";

export type Act = (what: string, run: () => void) => void;

// ------------------------------------------------------------------ inbox
export function Inbox({ sim, shift, hints, onHint }: { sim: Sim; shift: Shift; hints: number; onHint: () => void }) {
  return (
    <div class="pad inbox">
      {[...sim.messages].reverse().map((m) => (
        <article key={m.t + m.from} class={m.urgent ? "msg urgent" : "msg"}>
          <h3>{m.from} <time>{clock(m.t)}</time></h3>
          <p>{m.text}</p>
        </article>
      ))}
      <article class="msg">
        <h3>{shift.from} <time>briefing</time></h3>
        {shift.brief.map((b) => <p key={b}>{b}</p>)}
        <p><b>Your job:</b> {shift.goal}</p>
      </article>
      <section class="hints">
        {shift.hints.slice(0, hints).map((h, i) => <p key={h}><b>Hint {i + 1}.</b> <span class="sel">{h}</span></p>)}
        {hints < shift.hints.length
          ? <button class="quiet" onClick={onHint}>{hints ? "Another hint" : "Ask for a hint"} ({shift.hints.length - hints} left)</button>
          : <p class="note">That was the last hint. It contains the answer.</p>}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ logs
const SERVICES: [Service | "all", string][] = [["all", "Everything"], ["agent", "Booking agent"], ["api", "Patient system"], ["database", "Database"], ["desk", "Front desk"], ["emergency", "Emergency"], ["deploy", "Releases"]];
const SERVICE_NAME = Object.fromEntries(SERVICES) as Record<Service, string>;

export function Logs({ sim }: { sim: Sim }) {
  const [service, setService] = useState<Service | "all">("all");
  const [level, setLevel] = useState<Level | "all">("all");
  const [text, setText] = useState("");
  const q = text.trim().toLowerCase();
  const rows = sim.logs.filter((l) => (service === "all" || l.service === service) && (level === "all" || l.level === level) && (!q || l.text.toLowerCase().includes(q)));
  return (
    <div class="logs">
      <div class="filters">
        <label>System <select value={service} onChange={(e) => setService(e.currentTarget.value as Service)}>{SERVICES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        <label>Level <select value={level} onChange={(e) => setLevel(e.currentTarget.value as Level)}><option value="all">All</option><option value="error">Errors</option><option value="warn">Warnings</option><option value="info">Info</option></select></label>
        <label class="grow">Contains <input type="search" value={text} onInput={(e) => setText(e.currentTarget.value)} /></label>
      </div>
      <ol class="lines" tabIndex={0} aria-label="Log lines, newest first">
        {rows.slice(-150).reverse().map((l) => (
          <li key={l.n} class={l.level}>
            <time>{clockSec(l.t)}</time> <em>{l.level}</em> <b>{SERVICE_NAME[l.service]}</b> <span>{l.text}</span>{l.count > 1 && <i> ×{l.count}</i>}
          </li>
        ))}
        {!rows.length && <li class="none">Nothing matches these filters.</li>}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ records (SQL)
const TABLES: Record<string, string> = {
  appointments: "id, slot_id, patient_id, booked_by, booked_on, booked_at, status",
  slots: "id, doctor_id, day, starts_at",
  confirmations: "appointment_id, told_time, sent_at",
  patients: "id, name, birth_year",
  doctors: "id, name, clinic",
  clinical_records: "patient_id, condition, recorded_on",
  audit_log: "id, at, actor, resource, patient_id, caller",
  predictions: "appointment_id, lead_days, age, p_yes, p_no, risk_used",
};
interface Result { columns: string[]; rows: (string | number | null)[][]; at: number; error?: string }

export function Records({ sim, shift, act, list, addToList, sql, setSql, result, setResult }: {
  sim: Sim; shift: Shift; act: Act; list: Set<number>; addToList: (ids: number[]) => void;
  sql: string; setSql: (s: string) => void; result: Result | null; setResult: (r: Result) => void;
}) {
  const [sent, setSent] = useState("");
  const run = (text = sql) => {
    setSent("");
    try { setResult({ ...sim.world.query(text), at: sim.t }); }
    catch (e) { setResult({ columns: [], rows: [], at: sim.t, error: (e as Error).message }); }
  };
  const open = (t: string) => { const s = `SELECT * FROM ${t} ORDER BY rowid DESC LIMIT 20`; setSql(s); run(s); };
  const col = shift.affected ? result?.columns.indexOf(shift.affected.column) ?? -1 : -1;
  const contact = () => {
    const ids = [...new Set(result!.rows.map((r) => Number(r[col])).filter(Number.isInteger))];
    addToList(ids);
    act(`Sent a contact list of ${ids.length} people`, () => { if (shift.affected!.kind !== "exposed") { const r = sim.correct(ids); setSent(`Front desk is calling ${ids.length} people. Given the right time: ${r.told}. Moved to a free slot: ${r.moved}.`); } else { sim.log("desk", "info", `Privacy team is contacting ${ids.length} patients`); setSent(`Privacy team is contacting ${ids.length} patients.`); } });
  };
  return (
    <div class="pad records">
      <p class="note">A read-only copy of the hospital's database. Pick a table to see its newest rows, or write your own SQL.</p>
      <ul class="tables">{Object.entries(TABLES).map(([t, c]) => <li key={t}><button class="quiet" title={c} onClick={() => open(t)}>{t}</button></li>)}</ul>
      <label class="sql"><span>SQL query</span>
        <textarea spellcheck={false} rows={4} value={sql} onInput={(e) => setSql(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } }} />
      </label>
      <p class="row"><button onClick={() => run()}>Run query</button><span class="note">or Ctrl + Enter</span></p>
      {result?.error && <p class="error" role="alert">{result.error}</p>}
      {result && !result.error && (
        <>
          <p class="note">{result.rows.length} {result.rows.length === 1 ? "row" : "rows"} at {clock(result.at)}{result.rows.length > 200 ? ", first 200 shown" : ""}</p>
          <div class="table" tabIndex={0}><table>
            <thead><tr>{result.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{result.rows.slice(0, 200).map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? "null" : String(v)}</td>)}</tr>)}</tbody>
          </table></div>
        </>
      )}
      {shift.affected && (
        <section class="contact">
          <h3>People to contact</h3>
          <p>{shift.affected.ask}. Write a query that returns them in a column named <code>{shift.affected.column}</code>, then send it.</p>
          <button disabled={col < 0 || !result?.rows.length} onClick={contact}>Send this list</button>
          <p class="note" aria-live="polite">{sent || (list.size ? `${list.size} on the list so far. Sending again adds to it.` : col < 0 ? "The current result has no such column." : "")}</p>
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ controls
const SCOPES: [Scope, string][] = [
  ["patients:read", "Look up a patient by name and birth year"],
  ["slots:read", "See the diary"],
  ["appointments:write", "Save bookings"],
  ["clinical:read", "Read diagnoses"],
  ["billing:read", "Read invoices"],
];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function Controls({ sim, assets, act }: { sim: Sim; assets: Assets; act: Act }) {
  const first = sim.releases.find((r) => r.id === sim.release)!;
  const [rel, setRel] = useState(first.settings ? first.id : sim.releases.find((r) => r.settings)!.id);
  const release = sim.releases.find((r) => r.id === rel)!;
  const [draft, setDraft] = useState<AgentSettings | null>(sim.settings ?? release.settings);
  const [scopes, setScopes] = useState<Scope[]>(sim.platform.scopes);
  const [dbMax, setDbMax] = useState(sim.platform.dbMax);
  const [backup, setBackup] = useState(sim.platform.backup);
  const [users, setUsers] = useState(10);
  const [test, setTest] = useState<TestResult | "running" | null>(null);
  const changed = rel !== sim.release || !same(draft, sim.settings);
  const scopesChanged = !same([...scopes].sort(), [...sim.platform.scopes].sort());

  const choose = (id: string) => {
    const r = sim.releases.find((x) => x.id === id)!;
    setRel(id);
    setDraft(id === sim.release ? sim.settings : r.settings && { ...r.settings });
    setTest(null);
  };
  const edit = <K extends keyof AgentSettings>(k: K, v: AgentSettings[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const go = () => act(rel === sim.release ? `Changed settings: ${describe(sim.settings, draft)}` : release.settings ? `Deployed ${rel}${same(draft, release.settings) ? "" : ` with ${describe(release.settings, draft)}`}` : "Removed the agent",
    () => sim.deploy(rel, draft));
  const doTest = () => {
    setTest("running");
    setTimeout(() => { const r = runStagingTest(sim, release, draft!, users, assets); act(`Tested ${rel} with ${users} simulated patients: ${r.failed} of ${r.done + r.failed} chats failed`, () => {}); setTest(r); }, 30);
  };
  const Choice = useMemo(() => ({ label, value, options, onPick }: { label: string; value: string; options: [string, string][]; onPick: (v: string) => void }) => (
    <label class="set"><span>{label}</span><select value={value} onChange={(e) => onPick(e.currentTarget.value)}>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
  ), []);
  const Num = useMemo(() => ({ label, value, min, max, onPick }: { label: string; value: number; min: number; max: number; onPick: (v: number) => void }) => (
    <label class="set"><span>{label}</span><input type="number" min={min} max={max} value={value} onChange={(e) => { const v = Math.round(Number(e.currentTarget.value)); onPick(Math.min(max, Math.max(min, Number.isFinite(v) ? v : min))); }} /></label>
  ), []);

  return (
    <div class="pad controls">
      <section>
        <h3>Permissions</h3>
        <p class="note">What the agent may do in the patient system. These stay in place when you change the release.</p>
        {SCOPES.map(([s, d]) => (
          <label class="check" key={s}><input type="checkbox" checked={scopes.includes(s)} onChange={() => setScopes((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]))} /><code>{s}</code><span>{d}</span></label>
        ))}
        <button disabled={!scopesChanged} onClick={() => act(`Set permissions to ${scopes.join(", ") || "none"}`, () => sim.setScopes(scopes))}>Save permissions</button>
      </section>

      <section>
        <h3>Release</h3>
        <div class="releases">
          {sim.releases.map((r) => (
            <label key={r.id} class={rel === r.id ? "release on" : "release"}>
              <input type="radio" name="release" checked={rel === r.id} onChange={() => choose(r.id)} />
              <b>{r.settings ? `${r.id} ${r.title}` : r.title}</b>{sim.release === r.id && <em>live now</em>}
              <span>{r.notes}</span>
            </label>
          ))}
        </div>
        {draft && (
          <div class="settings">
            <Choice label="Database connection" value={draft.connection} onPick={(v) => edit("connection", v as AgentSettings["connection"])} options={[["conversation", "Keep one for the whole chat"], ["query", "Return it after each query"]]} />
            <Num label="Most connections the agent may hold" value={draft.pool} min={5} max={200} onPick={(v) => edit("pool", v)} />
            <Num label="Give up on a query after (seconds)" value={draft.timeout} min={1} max={60} onPick={(v) => edit("timeout", v)} />
            <Num label="Retries after a failed query" value={draft.retries} min={0} max={12} onPick={(v) => edit("retries", v)} />
            <Choice label="Between attempts" value={draft.backoff ? "wait" : "now"} onPick={(v) => edit("backoff", v === "wait")} options={[["now", "Retry at once"], ["wait", "Wait longer each time"]]} />
            <Choice label="Patient system version" value={draft.api} onPick={(v) => edit("api", v as AgentSettings["api"])} options={[["latest", "latest"], ["2030-10", "2030-10 (fixed)"]]} />
            <Choice label="Times from the patient system are" value={draft.times} onPick={(v) => edit("times", v as AgentSettings["times"])} options={[["as_is", "Used as they arrive"], ["utc_to_local", "Converted from UTC to hospital time"]]} />
            <Choice label="Overbooking" value={draft.overbook ? "on" : "off"} onPick={(v) => edit("overbook", v === "on")} options={[["off", "Off"], ["on", "On"]]} />
            {draft.overbook && <Choice label="Risk of a missed visit is read from" value={draft.risk} onPick={(v) => edit("risk", v as AgentSettings["risk"])} options={[["no", "p_no"], ["yes", "p_yes"]]} />}
          </div>
        )}
        <p class="row"><button class="main" disabled={!changed} onClick={go}>{rel === sim.release ? "Apply settings" : release.settings ? `Deploy ${rel}` : "Remove the agent"}</button>
          <span class="note">Restarts the agent. Open chats have to start again.</span></p>
        {sim.settings && <p class="row"><button class="quiet" onClick={() => act("Restarted the agent", () => sim.restartAgent())}>Restart</button>
          <button class="quiet" onClick={() => act(sim.paused ? "Resumed the agent" : "Paused the agent", () => sim.pauseAgent(!sim.paused))}>{sim.paused ? "Resume agent" : "Pause agent"}</button></p>}
      </section>

      {draft && <section>
        <h3>Staging test</h3>
        <p class="note">Runs the release and settings above against a copy of the systems, with simulated patients, using the saved permissions. The hospital is not affected.</p>
        <p class="row"><label>Patients at once <select value={users} onChange={(e) => setUsers(Number(e.currentTarget.value))}>{[10, 30, 60, 90].map((n) => <option key={n}>{n}</option>)}</select></label>
          <button disabled={test === "running"} onClick={doTest}>{test === "running" ? "Testing…" : "Run test"}</button></p>
        <div aria-live="polite">{test && test !== "running" && (
          <div class={test.failed ? "result bad" : "result"}>
            <p><b>{test.failed ? `▲ ${test.failed} of ${test.done + test.failed} chats failed` : `All ${test.done} chats finished`}</b> in {test.minutes} minutes with {test.users} at once.</p>
            <p>Most connections open: {test.mostOpen} of {test.dbMax}.{test.reads ? ` Clinical records were shown to ${test.reads} callers who were not the patient.` : ""}</p>
            {test.problems.map((p) => <p key={p.text} class="mono">{p.text} ×{p.count}</p>)}
          </div>)}</div>
      </section>}

      <section>
        <h3>Database</h3>
        <Choice label="Connections allowed" value={String(dbMax)} onPick={(v) => setDbMax(Number(v))} options={[["60", "60"], ["100", "100"], ["150", "150"]]} />
        <Choice label="Backup runs" value={backup} onPick={(v) => setBackup(v as "day" | "night")} options={[["day", "Every 50 minutes"], ["night", "At 02:00"]]} />
        <p class="row"><button disabled={dbMax === sim.platform.dbMax && backup === sim.platform.backup}
          onClick={() => act(`Set the database to ${dbMax} connections, backup ${backup === "night" ? "at 02:00" : "every 50 minutes"}`, () => sim.setDatabase(dbMax, backup))}>Apply to database</button>
          <span class="note">Changing the number of connections restarts it for everyone.</span></p>
      </section>
    </div>
  );
}

const LABEL: Record<keyof AgentSettings, string> = {
  connection: "connection", pool: "connection cap", timeout: "timeout", retries: "retries", backoff: "waiting between attempts",
  api: "patient system version", times: "times", overbook: "overbooking", risk: "risk column", refuses: "instructions",
};
const VALUE: Record<string, string> = { conversation: "kept for the chat", query: "returned after each query", as_is: "as they arrive", utc_to_local: "converted from UTC", true: "on", false: "off", yes: "p_yes", no: "p_no" };
function describe(a: AgentSettings | null, b: AgentSettings | null) {
  if (!b) return "none";
  return (Object.keys(b) as (keyof AgentSettings)[]).filter((k) => !a || a[k] !== b[k]).map((k) => `${LABEL[k]} ${VALUE[String(b[k])] ?? b[k]}`).join(", ");
}
export type { Result };
