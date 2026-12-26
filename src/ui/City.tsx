import { useEffect, useRef } from "preact/hooks";
import type { Sim } from "../engine/sim";
import { CityView } from "./drawCity";

export function City({ sim, moving }: { sim: Sim; moving: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const m = useRef(moving);
  m.current = moving;
  useEffect(() => {
    const view = new CityView(ref.current!);
    sim.collectPulses = true;
    let id = 0;
    const loop = (t: number) => { view.draw(sim, t, m.current); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(id); sim.collectPulses = false; };
  }, [sim]);
  return <canvas ref={ref} class="city" role="img" />;
}
