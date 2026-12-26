/** Draws the hospital district as a model on a table. The map is the system diagram: roads carry real requests. */
import type { Sim } from "../engine/sim";
import type { Pulse } from "../engine/types";

type P = [number, number];
type Hue = { top: string; left: string; right: string };
interface Block { id: string; x: number; y: number; w: number; d: number; h: number; hue: Hue }

const hue = (top: string, left: string, right: string): Hue => ({ top, left, right });
const PLAIN = hue("#ffffff", "#dfe7e9", "#cbd6d9");
const C = { ink: "#17223b", road: "#b3c2c5", plate: "#d2dcdc", edge: "#b9c7c8", bad: "#c93a17", idle: "#f2c230", run: "#3448c5", free: "#9fb0b5", agent: "#3448c5", desk: "#c27a00", emergency: "#b0307a" };

const BLOCKS: Block[] = [
  { id: "emergency", x: 4, y: 1.4, w: 2.2, d: 1.5, h: 1.2, hue: hue("#f3d9e7", "#dfe7e9", "#cbd6d9") },
  { id: "agent", x: 4.2, y: 4.6, w: 1.5, d: 1.5, h: 3.3, hue: hue("#dfe3fa", "#dfe7e9", "#cbd6d9") },
  { id: "desk", x: 4, y: 7.1, w: 2.3, d: 1.3, h: 0.9, hue: hue("#f7e3bd", "#dfe7e9", "#cbd6d9") },
  { id: "api", x: 7.3, y: 4.7, w: 1.4, d: 1.3, h: 1.1, hue: PLAIN },
  { id: "database", x: 9.6, y: 2.1, w: 2.4, d: 2.4, h: 2.3, hue: PLAIN },
];
const HOUSES: P[] = [[0.2, 2.9], [1.4, 3.3], [0.3, 4.2], [1.5, 4.5], [0.2, 5.6], [1.4, 6], [0.3, 6.9], [1.5, 7.3]];

const ROUTES: Record<string, P[]> = {
  "homes>agent": [[2.6, 5.3], [4.2, 5.3]],
  "agent>homes": [[4.2, 5.3], [2.6, 5.3]],
  "homes>desk": [[2.6, 5.3], [3.2, 5.3], [3.2, 7.7], [4, 7.7]],
  "homes>emergency": [[2.6, 5.3], [3.2, 5.3], [3.2, 2.2], [4, 2.2]],
  "agent>api": [[5.7, 5.3], [7.3, 5.3], [8.7, 5.3], [10.8, 5.3], [10.8, 4.5]],
  "agent>database": [[5.7, 5.3], [6.5, 5.3], [6.5, 6.7], [10.8, 6.7], [10.8, 4.5]],
  "desk>database": [[6.3, 7.7], [10.8, 7.7], [10.8, 4.5]],
  "emergency>database": [[6.2, 2.5], [9.6, 2.5]],
};

interface Dot { path: P[]; at: number; color: string; ok: boolean }

export class CityView {
  private dots: Dot[] = [];
  private last = 0;
  private tags: { left: number; top: number; w: number; h: number }[] = [];
  private u = 30;
  private ox = 0;
  private oy = 0;
  private still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(private canvas: HTMLCanvasElement) {}

  private at(x: number, y: number, z = 0): P {
    return [this.ox + (x - y) * this.u, this.oy + ((x + y) * this.u) / 2 - z * this.u];
  }

  private poly(g: CanvasRenderingContext2D, pts: P[], fill: string) {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  }

  private box(g: CanvasRenderingContext2D, x: number, y: number, w: number, d: number, h: number, c: Hue) {
    this.poly(g, [this.at(x, y + d), this.at(x + w, y + d), this.at(x + w, y + d, h), this.at(x, y + d, h)], c.left);
    this.poly(g, [this.at(x + w, y + d), this.at(x + w, y), this.at(x + w, y, h), this.at(x + w, y + d, h)], c.right);
    this.poly(g, [this.at(x, y, h), this.at(x + w, y, h), this.at(x + w, y + d, h), this.at(x, y + d, h)], c.top);
  }

  /** Windows over the two visible walls, filled in order. */
  private windows(g: CanvasRenderingContext2D, b: Block, n: number, rows: number, color: (i: number) => string) {
    const cols = Math.ceil(n / rows / 2);
    for (let i = 0; i < n; i++) {
      const wall = i < rows * cols ? 0 : 1;
      const k = wall ? i - rows * cols : i;
      const c = Math.floor(k / rows);
      const r = k % rows;
      const len = wall ? b.d : b.w;
      const cw = (len - 0.2) / cols;
      const ch = (b.h - 0.25) / rows;
      const a = 0.1 + c * cw + cw * 0.15;
      const e = a + cw * 0.7;
      const z = 0.12 + r * ch + ch * 0.15;
      const t = z + ch * 0.68;
      const q = (s: number, zz: number): P => (wall ? this.at(b.x + b.w, b.y + b.d - s, zz) : this.at(b.x + s, b.y + b.d, zz));
      this.poly(g, [q(a, z), q(e, z), q(e, t), q(a, t)], color(i));
    }
  }

  private tag(g: CanvasRenderingContext2D, b: Block, name: string, detail: string, bad: boolean, small: boolean) {
    const [x, y] = this.at(b.x + b.w / 2, b.y + b.d / 2, b.h);
    const f1 = small ? 12 : 14;
    const f2 = small ? 11 : 13;
    g.font = `600 ${f1}px "Barlow Condensed", sans-serif`;
    const head = bad ? `▲ ${name}` : name;
    const w1 = g.measureText(head).width;
    g.font = `400 ${f2}px "Barlow Condensed", sans-serif`;
    const w = Math.max(w1, g.measureText(detail).width) + 14;
    const h = f1 + f2 + 9;
    const left = Math.min(Math.max(4, x - w / 2), this.canvas.clientWidth - w - 4);
    let top = Math.max(4, y - h - 14);
    for (const o of this.tags) if (left < o.left + o.w + 3 && o.left < left + w + 3 && top < o.top + o.h + 3 && o.top < top + h + 3) top = Math.max(4, o.top - h - 4);
    this.tags.push({ left, top, w, h });
    g.strokeStyle = bad ? C.bad : C.ink;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, top + h); g.lineTo(x, y - 2); g.stroke();
    g.fillStyle = bad ? C.bad : "#ffffff";
    g.beginPath(); g.roundRect(left, top, w, h, 3); g.fill();
    g.fillStyle = bad ? "#ffffff" : C.ink;
    g.textBaseline = "top";
    g.font = `600 ${f1}px "Barlow Condensed", sans-serif`;
    g.fillText(head, left + 7, top + 4);
    g.font = `400 ${f2}px "Barlow Condensed", sans-serif`;
    g.fillText(detail, left + 7, top + 5 + f1);
  }

  private crowd(g: CanvasRenderingContext2D, n: number, x: number, y: number, color: string) {
    for (let i = 0; i < Math.min(n, 24); i++) {
      const [px, py] = this.at(x - 0.22 * (i % 8), y + 0.24 * Math.floor(i / 8));
      g.fillStyle = color;
      g.beginPath(); g.ellipse(px, py - 4, 2.6, 4.2, 0, 0, 7); g.fill();
    }
  }

  draw(sim: Sim, now: number, moving: boolean) {
    const cv = this.canvas;
    const g = cv.getContext("2d")!;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (!W || !H) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const small = W < 560;
    this.u = Math.min(W / 21.6, H / 12.4);
    this.ox = W / 2 - 1.6 * this.u;
    this.oy = H / 2 - 4.4 * this.u;

    // table model: plate, then roads
    this.box(g, -0.3, 0.6, 12.9, 8.4, 0, hue(C.plate, C.edge, C.edge));
    const [a, b, c] = [this.at(-0.3, 9), this.at(12.6, 9), this.at(12.6, 0.6)];
    this.poly(g, [a, b, [b[0], b[1] + 9], [a[0], a[1] + 9]], "#aebdbf");
    this.poly(g, [b, c, [c[0], c[1] + 9], [b[0], b[1] + 9]], "#9fb0b3");
    g.strokeStyle = C.road; g.lineWidth = this.u * 0.34; g.lineJoin = "round";
    for (const r of Object.values(ROUTES)) {
      g.beginPath();
      r.forEach((p, i) => { const [x, y] = this.at(...p); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.stroke();
    }

    // traffic
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const fresh: Pulse[] = sim.pulses.splice(0);
    if (moving && !this.still)
      for (const p of fresh) {
        const path = ROUTES[`${p.from}>${p.to}`];
        if (path && this.dots.length < 160) this.dots.push({ path, at: 0, ok: p.ok, color: p.ok ? C[p.kind] : C.bad });
      }
    for (const d of this.dots) {
      if (moving) d.at += dt * 1.3;
      const [x, y] = this.along(d.path, d.at);
      g.fillStyle = d.color;
      g.beginPath();
      if (d.ok) g.arc(x, y - 2, Math.max(2.4, this.u * 0.1), 0, 7);
      else { const s = Math.max(3, this.u * 0.13); g.moveTo(x, y - 2 - s); g.lineTo(x + s, y + s - 2); g.lineTo(x - s, y + s - 2); }
      g.fill();
    }
    this.dots = this.dots.filter((d) => d.at < 1);

    // buildings, back to front
    const recent = sim.points.slice(-4);
    const p = sim.points.at(-1);
    const open = sim.openConnections;
    const running = sim.runningQueries;
    const state: Record<string, { name: string; detail: string; bad: boolean }> = {
      emergency: { name: "Emergency", detail: sim.erQueue ? `${sim.erQueue} checking in` : "quiet", bad: recent.some((q) => q.er > 0) },
      desk: { name: "Front desk", detail: `${sim.deskQueue} being helped`, bad: recent.reduce((n, q) => n + q.desk, 0) > 2 },
      agent: {
        name: sim.settings ? `Booking agent ${sim.release}` : "Booking agent",
        detail: !sim.settings ? "not deployed" : sim.paused ? "paused" : !sim.agentUp ? "restarting" : `${sim.openChats} chats open`,
        bad: !!sim.settings && (p?.chatOk ?? 1) < 0.75,
      },
      api: { name: "Patient system", detail: "answering", bad: false },
      database: {
        name: "Database", detail: !sim.dbUp ? "restarting" : `${open} of ${sim.platform.dbMax} connections`,
        bad: open >= sim.platform.dbMax - 1 || !sim.dbUp || (p?.latency ?? 0) > 6,
      },
    };
    const things = [
      ...HOUSES.map(([x, y]) => ({ k: x + y, f: () => this.box(g, x, y, 0.8, 0.75, 0.55, hue("#c9836a", "#f4f7f7", "#dbe3e4")) })),
      ...BLOCKS.map((bl) => ({
        k: bl.x + bl.w / 2 + bl.y + bl.d / 2,
        f: () => {
          this.box(g, bl.x, bl.y, bl.w, bl.d, bl.h, bl.hue);
          if (bl.id === "database") {
            const max = sim.platform.dbMax;
            this.windows(g, bl, max, max > 60 ? 10 : 6, (i) => (i < running ? C.run : i < open ? C.idle : C.free));
          } else if (bl.id === "agent") this.windows(g, bl, 96, 12, (i) => (i < sim.openChats ? C.agent : "#b9c6ca"));
          else this.windows(g, bl, 12, 2, () => "#a9b9be");
        },
      })),
    ].sort((m, n) => m.k - n.k);
    for (const t of things) t.f();
    this.crowd(g, sim.erQueue, 3.8, 3.2, C.emergency);
    this.crowd(g, sim.deskQueue, 5.9, 8.65, C.desk);
    this.tags = [];
    for (const bl of BLOCKS) this.tag(g, bl, state[bl.id].name, state[bl.id].detail, state[bl.id].bad, small);
    cv.setAttribute("aria-label", "Hospital map. " + BLOCKS.map((q) => `${state[q.id].name}: ${state[q.id].detail}${state[q.id].bad ? ", in trouble" : ""}`).join(". "));
  }

  private along(path: P[], t: number): P {
    const seg = path.slice(1).map((p, i) => Math.abs(p[0] - path[i][0]) + Math.abs(p[1] - path[i][1]));
    let d = Math.min(1, t) * seg.reduce((a, b) => a + b, 0);
    for (let i = 0; i < seg.length; i++) {
      if (d <= seg[i]) { const f = d / seg[i]; return this.at(path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f); }
      d -= seg[i];
    }
    return this.at(...path.at(-1)!);
  }
}
