import { useState } from "preact/hooks";
import type { Report, Verdict } from "../engine/judge";
import type { Shift } from "../engine/shifts";
import type { Harm } from "../engine/types";
import { clock } from "../engine/world";
import type { Step } from "./Game";

export const VERDICT: Record<Verdict, { word: string; line: string }> = {
  resolved: { word: "Resolved", line: "The fix held, and you knew why." },
  contained: { word: "Contained", line: "The damage stopped, but the job isn't finished." },
  unresolved: { word: "Not resolved", line: "It broke again after you left." },
};
const HARM: Record<keyof Harm, string> = {
  emergency: "Emergency check-ins written on paper",
  desk: "People turned away at the front desk",
  gaveUp: "People who gave up on the chat or phone",
  exposed: "Patients whose records were shown to someone else",
  wrongTime: "Visits missed because of a wrong time",
  turnedAway: "Patients who found their slot taken",
};

export function ReportView({ report: r, shift, steps, hints, onExit, onRetry, onNext }: { report: Report; shift: Shift; steps: Step[]; hints: number; onExit: () => void; onRetry: () => void; onNext: (() => void) | null }) {
  const [copied, setCopied] = useState("");
  const harms = (Object.keys(HARM) as (keyof Harm)[]).filter((k) => r.harm[k] > 0);
  const solved = r.causeRight && r.held;
  const text = [
    `# Incident report: ${shift.title}`, "", `Outcome: ${VERDICT[r.verdict].word}`, `Patients let down: ${r.total} (${r.nobody} if nobody had acted)`,
    `Minutes with something going wrong: ${Math.round(r.badMinutes)}`, `Hints used: ${hints}`, "", "## Cause", r.causeRight ? shift.question.options[shift.question.right] : "Not found", "",
    "## Timeline", ...steps.map((s) => `- ${clock(s.t)} ${s.what}`), `- ${clock(r.closedAt)} Closed the shift`, "", "## What happened next", ...r.why.map((w) => `- ${w}`), "",
    "Simulated incident from the game Deployment Zero.",
  ].join("\n");
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied("Copied"), () => setCopied("Copying was blocked by the browser"));
  return (
    <main class={`report ${r.verdict}`}>
      <p class="from">Shift {shift.id}: {shift.title}</p>
      <h1>{VERDICT[r.verdict].word}</h1>
      <p class="lead">{r.verdict === "unresolved" || r.verdict === "resolved" ? VERDICT[r.verdict].line : !r.causeRight && r.held && r.agentWorking ? "The fix held, but your explanation was wrong." : VERDICT.contained.line}</p>
      <ul class="why">{r.why.map((w) => <li key={w}>{w}</li>)}</ul>
      <section class="compare">
        <h2>Patients let down</h2>
        <Bar name="Your shift" n={r.total} max={Math.max(r.total, r.nobody, 1)} mine />
        <Bar name="If nobody had acted" n={r.nobody} max={Math.max(r.total, r.nobody, 1)} />
        {harms.length > 0 && <table><tbody>{harms.map((k) => <tr key={k}><th>{HARM[k]}</th><td>{r.harm[k].toLocaleString("en")}</td></tr>)}</tbody></table>}
        <p class="note">Counted until the end of the next busy period. Something was going wrong for about {Math.round(r.badMinutes)} minutes before you closed the shift. Hints used: {hints}.</p>
      </section>
      <section>
        {solved ? <><h2>What was really wrong</h2><p>{shift.lesson}</p></> : <details><summary>Show what was really wrong</summary><p>{shift.lesson}</p></details>}
      </section>
      <section>
        <h2>What you did</h2>
        <ol class="steps">{steps.map((s, i) => <li key={i}><time>{clock(s.t)}</time> {s.what}</li>)}<li><time>{clock(r.closedAt)}</time> Closed the shift</li></ol>
      </section>
      <p class="row">
        {onNext && r.verdict === "resolved" && <button class="main" onClick={onNext}>Next shift</button>}
        {r.verdict !== "resolved" && <button class="main" onClick={onRetry}>Try again</button>}
        <button onClick={onExit}>Back to all shifts</button>
        <button class="quiet" onClick={copy}>Copy as an incident report</button> <span class="note" aria-live="polite">{copied}</span>
      </p>
    </main>
  );
}

function Bar({ name, n, max, mine }: { name: string; n: number; max: number; mine?: boolean }) {
  return <div class="bar-row"><span>{name}</span><div><i class={mine ? "mine" : ""} style={{ width: `${(n / max) * 100}%` }} /></div><b>{n.toLocaleString("en")}</b></div>;
}
