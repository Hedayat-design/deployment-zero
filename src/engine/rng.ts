/** Small seeded generator (mulberry32). Each concern gets its own stream so runs can be compared. */
export type Rng = () => number;

export function makeRng(seed: number, stream: number): Rng {
  let a = (seed * 2654435761 + stream * 40503) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T,>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
/** Spread around a mean: 0.5x to 1.5x. */
export const around = (r: Rng, mean: number) => mean * (0.5 + r());
