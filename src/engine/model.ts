/** Runs the trained no-show model (gradient-boosted trees exported by pipeline/train_noshow.py). */
type Node = [feature: number, threshold: number, left: number, right: number, value: number];
export interface ModelFile {
  features: string[];
  base: number;
  rate: number;
  trees: Node[][];
  lead_quantiles: number[];
}

/** Chance that the patient misses the appointment. Input order: lead_days, age, weekday, booked_hour. */
export function chanceOfMissing(m: ModelFile, x: [number, number, number, number]): number {
  let s = m.base;
  for (const tree of m.trees) {
    let i = 0;
    while (tree[i][2] !== -1) i = x[tree[i][0]] <= tree[i][1] ? tree[i][2] : tree[i][3];
    s += m.rate * tree[i][4];
  }
  return 1 / (1 + Math.exp(-s));
}
