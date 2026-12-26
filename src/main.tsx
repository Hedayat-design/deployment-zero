import "@fontsource/barlow/400.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/400.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "./styles.css";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Verdict } from "./engine/judge";
import { loadAssets } from "./engine/load";
import { SHIFTS, startShift } from "./engine/shifts";
import type { Assets } from "./engine/world";
import { City } from "./ui/City";
import { Game } from "./ui/Game";
import { VERDICT } from "./ui/Report";

const KEY = "deployment-zero";
type Best = Record<number, { verdict: Verdict; total: number; hints: number }>;
const rank: Verdict[] = ["unresolved", "contained", "resolved"];
const load = (): Best => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };

function Home({ assets, best, onPlay }: { assets: Assets; best: Best; onPlay: (id: number) => void }) {
  // The district behind the title is a real run: a quiet morning with a healthy agent.
  const [sim] = useState(() => startShift(SHIFTS[2], { ...assets, sql: null }, 3));
  useEffect(() => { const id = setInterval(() => sim.run(2), 100); return () => clearInterval(id); }, [sim]);
  const next = SHIFTS.find((s) => best[s.id]?.verdict !== "resolved")?.id ?? 1;
  return (
    <main class="home">
      <div class="hero">
        <div>
          <h1>Deployment Zero</h1>
          <p class="lead">The city's systems are failing. You're the engineer they sent to the hospital.</p>
          <p>Put an AI booking agent live. When it breaks something, read the logs, query the records, find the cause and fix it. Then leave, and see if the fix holds.</p>
          <p class="row"><button class="main" onClick={() => onPlay(next)}>{!Object.keys(best).length ? "Start the first shift" : SHIFTS.every((s) => best[s.id]?.verdict === "resolved") ? "Play again from shift 1" : `Continue with shift ${next}`}</button><span class="note">About ten minutes a shift. Best on a computer.</span></p>
        </div>
        <City sim={sim} moving />
      </div>
      <h2>Five shifts</h2>
      <ol class="shifts">
        {SHIFTS.map((s) => {
          const b = best[s.id];
          return (
            <li key={s.id}><button onClick={() => onPlay(s.id)}>
              <span class="num">{s.id}</span><b>{s.title}</b>
              <span>{s.goal}</span>
              <em class={b?.verdict ?? ""}>{b ? `${VERDICT[b.verdict].word}, ${b.total.toLocaleString("en")} let down${b.hints ? `, ${b.hints} ${b.hints === 1 ? "hint" : "hints"}` : ""}` : "Not played"}</em>
            </button></li>
          );
        })}
      </ol>
      <section class="about">
        <h2>What's real here</h2>
        <p><b>The failures are real behaviour, not a script.</b> The hospital runs as a simulation of queues, database connections and retries, ten steps a second. Nothing is told to break; it breaks because of what you deploy.</p>
        <p><b>The no-show model is real.</b> It was trained on 110,527 medical appointments from Brazil and tested on a later week it had not seen. It ranks a missed visit above a kept one 72% of the time; guessing would give 50%. Most of that comes from knowing which visits were booked the same day.</p>
        <p><b>The people are not.</b> All patients come from Synthea, which generates artificial records. The booking agent follows rules inside the simulation and does not call a language model.</p>
        <p class="note">Appointment data: Medical Appointment No Shows by Joni Hoppen, CC BY-NC-SA 4.0. Patient data: Synthea by The MITRE Corporation, Apache 2.0.</p>
      </section>
    </main>
  );
}

function App({ assets }: { assets: Assets }) {
  const [best, setBest] = useState(load);
  const [play, setPlay] = useState<{ id: number; n: number } | null>(null);
  const start = (id: number) => { scrollTo(0, 0); setPlay((p) => ({ id, n: (p?.n ?? 0) + 1 })); };
  if (!play) return <Home assets={assets} best={best} onPlay={start} />;
  const shift = SHIFTS[play.id - 1];
  return <Game key={play.n} shift={shift} assets={assets} onExit={() => { scrollTo(0, 0); setPlay(null); }}
    onRetry={() => start(play.id)}
    onNext={play.id < SHIFTS.length ? () => start(play.id + 1) : null}
    onDone={(r, hints) => {
      const old = best[play.id];
      const [a, b] = [rank.indexOf(r.verdict), old ? rank.indexOf(old.verdict) : -1];
      if (a < b || (a === b && r.total >= old!.total)) return;
      const nextBest = { ...best, [play.id]: { verdict: r.verdict, total: r.total, hints } };
      setBest(nextBest);
      try { localStorage.setItem(KEY, JSON.stringify(nextBest)); } catch { /* private mode: progress lasts until the tab closes */ }
    }} />;
}

const root = document.getElementById("app")!;
loadAssets().then(
  (assets) => { root.replaceChildren(); render(<App assets={assets} />, root); },
  (e) => { root.textContent = `The hospital could not be loaded: ${(e as Error).message}. Check your connection and reload the page.`; },
);
