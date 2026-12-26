import { useEffect, useRef, useState } from "preact/hooks";
import { closing, type Report } from "../engine/judge";
import { type Shift, startShift } from "../engine/shifts";
import { type Assets, clock } from "../engine/world";
import { City } from "./City";
import { Controls, Inbox, Logs, Records, type Result } from "./panels";
import { Readings } from "./Readings";
import { ReportView } from "./Report";

export interface Step { t: number; what: string }
const SPEEDS: [number, string][] = [[0, "Pause"], [10, "Slow"], [30, "Normal"], [120, "Fast"]];
type Tab = "inbox" | "logs" | "records" | "controls";

export function Game({ shift, assets, onExit, onDone, onRetry, onNext }: { shift: Shift; assets: Assets; onExit: () => void; onDone: (r: Report, hints: number) => void; onRetry: () => void; onNext: (() => void) | null }) {
  const [sim] = useState(() => startShift(shift, assets, 7));
  const [, redraw] = useState(0);
  const [begun, setBegun] = useState(false);
  const [speed, setSpeed] = useState(0);
  const [tab, setTab] = useState<Tab>(shift.prepare ? "controls" : "inbox");
  const [seen, setSeen] = useState(sim.messages.length);
  const [hints, setHints] = useState(0);
  const [steps, setSteps] = useState<Step[]>([]);
  const [list, setList] = useState(new Set<number>());
  const [sql, setSql] = useState("SELECT status, COUNT(*) AS n FROM appointments GROUP BY status");
  const [result, setResult] = useState<Result | null>(null);
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [slowed, setSlowed] = useState(false);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const waiting = !!shift.prepare && sim.release === "none" && !steps.some((s) => s.what.startsWith("Deployed"));

  useEffect(() => () => sim.world.close(), [sim]);
  useEffect(() => {
    if (progress !== null || report) return;
    let count = sim.messages.length;
    const id = setInterval(() => {
      if (speedRef.current) sim.run(speedRef.current / 10);
      if (sim.messages.length > count) {
        // Something new went wrong: give the player time to read it.
        if (sim.messages.slice(count).some((m) => m.urgent) && speedRef.current > 10) { setSpeed(10); setSlowed(true); }
        count = sim.messages.length;
      }
      redraw((n) => n + 1);
    }, 100);
    return () => clearInterval(id);
  }, [sim, progress === null, !!report]);
  useEffect(() => { if (tab === "inbox") setSeen(sim.messages.length); }, [tab, sim.messages.length]);

  const act = (what: string, run: () => void) => {
    run();
    setSteps((s) => [...s, { t: sim.t, what }]);
    if (what.startsWith("Deployed") && waiting) setSpeed(30);
    redraw((n) => n + 1);
  };

  const close = (answer: number) => {
    setAsking(false);
    setSpeed(0);
    setProgress(0);
    const g = closing(sim, shift, answer, list, assets);
    const step = () => {
      const until = performance.now() + 24;
      while (performance.now() < until) {
        const s = g.next();
        if (s.done) { setProgress(null); setReport(s.value); onDone(s.value, hints); return; }
        setProgress(s.value);
      }
      setTimeout(step, 8);
    };
    setTimeout(step, 30);
  };

  if (report) return <ReportView report={report} shift={shift} steps={steps} hints={hints} onExit={onExit} onRetry={onRetry} onNext={onNext} />;

  const unread = sim.messages.length - seen;
  const early = shift.prepare && sim.t < 8.75 * 3600;
  const canClose = !waiting && !early && steps.length > 0;
  const tabs: [Tab, string][] = [["inbox", unread > 0 ? `Messages (${unread} new)` : "Messages"], ["logs", "Logs"], ["records", "Records"], ["controls", "Controls"]];

  return (
    <div class="game">
      <header class="bar">
        <button class="quiet" onClick={onExit}>Leave</button>
        <h1>Shift {shift.id}: {shift.title}</h1>
        <p class="clock" aria-label="Hospital time">{clock(sim.t)}</p>
        <div class="speed" role="group" aria-label="Speed of time">
          {SPEEDS.map(([v, n]) => <button key={v} class={speed === v ? "on" : ""} aria-pressed={speed === v} disabled={waiting && v > 0} onClick={() => { setSpeed(v); setSlowed(false); }}>{n}</button>)}
        </div>
        <p class="harm"><b>{sim.totalHarm.toLocaleString("en")}</b> patients let down</p>
        <button class="main" disabled={!canClose} title={early ? "Available from 08:45, once the rush has peaked" : ""} onClick={() => { setSpeed(0); setAsking(true); }}>Close the shift</button>
      </header>

      <main class="view">
        <City sim={sim} moving={speed > 0 || progress !== null} />
        <ul class="key">
          <li>Each window in the database is one connection:</li>
          <li><i class="run" /> running a query</li><li><i class="idle" /> open but idle</li><li><i class="free" /> free</li>
        </ul>
        {waiting && begun && <p class="notice">Time is standing still. It starts when you deploy the agent, under Controls.</p>}
        {slowed && <p class="notice">Someone reported a problem, so time has slowed down. Read Messages.</p>}
        <Readings sim={sim} />
      </main>

      <aside class="work">
        <nav role="tablist">{tabs.map(([id, n]) => <button key={id} role="tab" aria-selected={tab === id} class={id === "inbox" && unread > 0 ? "alert" : ""} onClick={() => setTab(id)}>{n}</button>)}</nav>
        <div class="panel" role="tabpanel">
          {tab === "inbox" && <Inbox sim={sim} shift={shift} hints={hints} onHint={() => setHints(hints + 1)} />}
          {tab === "logs" && <Logs sim={sim} />}
          {tab === "records" && <Records {...{ sim, shift, act, list, sql, setSql, result, setResult }} addToList={(ids) => setList((l) => new Set([...l, ...ids]))} />}
          {tab === "controls" && <Controls sim={sim} assets={assets} act={act} />}
        </div>
      </aside>

      {!begun && (
        <Modal label="Briefing">
          <p class="from">From {shift.from}, {clock(sim.t)}</p>
          <h2>{shift.title}</h2>
          {shift.brief.map((b) => <p key={b}>{b}</p>)}
          <p class="job"><b>Your job:</b> {shift.goal}</p>
          <p class="row"><button class="main" autofocus onClick={() => { setBegun(true); if (!shift.prepare) setSpeed(10); }}>Start the shift</button><button class="quiet" onClick={onExit}>Not now</button></p>
        </Modal>
      )}
      {asking && <CloseForm shift={shift} listed={list.size} onCancel={() => setAsking(false)} onClose={close} />}
      {progress !== null && (
        <Modal label="Running on">
          <h2>You've left. The hospital runs on.</h2>
          <p>Your changes now have to hold through the next busy period. It's {clock(sim.t)}.</p>
          <progress max={1} value={progress} />
        </Modal>
      )}
    </div>
  );
}

function Modal({ label, children }: { label: string; children: preact.ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} aria-label={label} onCancel={(e) => e.preventDefault()}>{children}</dialog>;
}

function CloseForm({ shift, listed, onCancel, onClose }: { shift: Shift; listed: number; onCancel: () => void; onClose: (a: number) => void }) {
  const [a, setA] = useState<number | null>(null);
  return (
    <Modal label="Close the shift">
      <h2>{shift.question.ask}</h2>
      {shift.question.options.map((o, i) => <label key={o} class="check"><input type="radio" name="cause" checked={a === i} onChange={() => setA(i)} /><span>{o}</span></label>)}
      {shift.affected && <p class={listed ? "note" : "error"}>{listed ? `${listed} people on your contact list.` : "You haven't sent a list of people to contact. You can do that under Records."}</p>}
      <p>After this you can't change anything. The hospital runs on for {Math.round(shift.verifyMinutes / 30) / 2} hours to see whether your fix holds.</p>
      <p class="row"><button class="main" disabled={a === null} onClick={() => onClose(a!)}>Close the shift</button><button class="quiet" onClick={onCancel}>Keep working</button></p>
    </Modal>
  );
}
