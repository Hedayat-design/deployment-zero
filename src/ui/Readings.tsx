/** Three small charts, one measure each, sharing the same half hour and the same crosshair. */
import { useState } from "preact/hooks";
import type { Sim } from "../engine/sim";
import type { Point } from "../engine/types";
import { clock } from "../engine/world";

const W = 240;
const H = 64;
interface Series { name: string; color: string; get: (p: Point) => number | null }

function Chart({ title, unit, pts, series, max, limit, hover, setHover, from, to }: {
  title: string; unit: (v: number) => string; pts: Point[]; series: Series[]; max: number; limit?: { at: number; name: string };
  hover: number | null; setHover: (i: number | null) => void; from: number; to: number;
}) {
  const x = (t: number) => ((t - from) / (to - from)) * W;
  const y = (v: number) => H - (Math.min(v, max) / max) * (H - 4);
  const at = hover === null ? pts.at(-1) : pts[hover];
  const move = (e: PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const t = from + ((e.clientX - r.left) / r.width) * (to - from);
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(pts[best].t - t)) best = i; });
    if (pts.length) setHover(best);
  };
  return (
    <figure class="chart">
      <figcaption>{title}</figcaption>
      <p class="now">
        {series.map((s) => {
          const v = at ? s.get(at) : null;
          return <span key={s.name}><i style={{ background: s.color }} /><b>{v === null || v === undefined ? "–" : unit(v)}</b> {s.name}</span>;
        })}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerMove={move} onPointerLeave={() => setHover(null)} aria-hidden="true">
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} class="axis" />
        {limit && <line x1="0" x2={W} y1={y(limit.at)} y2={y(limit.at)} class="limit" />}
        {series.map((s) => {
          let pen = false;
          const d = pts.map((p) => { const v = s.get(p); if (v === null) { pen = false; return ""; } const c = `${pen ? "L" : "M"}${x(p.t).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; return c; }).join("");
          return <path key={s.name} d={d} stroke={s.color} class="line" />;
        })}
        {hover !== null && at && <line x1={x(at.t)} x2={x(at.t)} y1="0" y2={H} class="cross" />}
      </svg>
      <p class="range"><span>{clock(from)}</span>{limit && <span>dashed: {limit.name}</span>}<span>{hover !== null && at ? `at ${clock(at.t)}` : clock(to)}</span></p>
    </figure>
  );
}

export function Readings({ sim }: { sim: Sim }) {
  const [hover, setHover] = useState<number | null>(null);
  const to = sim.t;
  const from = to - 45 * 60;
  const pts = sim.points.filter((p) => p.t >= from);
  const share = { pts, hover: hover !== null && hover < pts.length ? hover : null, setHover, from, to };
  const max = sim.platform.dbMax;
  return (
    <section class="readings" aria-label="Readings, last 45 minutes">
      <Chart {...share} title="Database connections" unit={(v) => String(Math.round(v))} max={max * 1.15} limit={{ at: max, name: `limit ${max}` }}
        series={[{ name: "open", color: "#c27a00", get: (p) => p.open }, { name: "running a query", color: "#3448c5", get: (p) => p.running }]} />
      <Chart {...share} title="Slowest queries" unit={(v) => `${v.toFixed(1)} s`} max={Math.max(8, ...pts.map((p) => p.latency))}
        series={[{ name: "for the slowest 1 in 20", color: "#17223b", get: (p) => p.latency }]} />
      <Chart {...share} title="Chats finished without an error" unit={(v) => `${Math.round(v * 100)}%`} max={1}
        series={[{ name: "of chats", color: "#17223b", get: (p) => p.chatOk }]} />
    </section>
  );
}
