/**
 * Hungarian algorithm (Kuhn–Munkres with potentials, O(n²·m)) for rectangular
 * cost matrices with rows ≤ columns. Returns for every row the assigned column.
 * Large finite values model forbidden pairs (DECISIONS D-11).
 */
export function hungarian(cost: number[][]): number[] {
  const n = cost.length;
  if (n === 0) return [];
  const m = (cost[0] as number[]).length;
  if (m < n) throw new Error(`hungarian: needs rows (${n}) ≤ columns (${m})`);
  const INF = Number.POSITIVE_INFINITY;
  // 1-based arrays as in the classic formulation
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1); // p[j] = row matched to column j
  const way = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(m + 1).fill(INF);
    const used = new Uint8Array(m + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0] as number;
      let delta = INF;
      let j1 = 0;
      const row = cost[i0 - 1] as number[];
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = (row[j - 1] as number) - (u[i0] as number) - (v[j] as number);
        if (cur < (minv[j] as number)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if ((minv[j] as number) < delta) {
          delta = minv[j] as number;
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j] as number] = (u[p[j] as number] as number) + delta;
          v[j] = (v[j] as number) - delta;
        } else {
          minv[j] = (minv[j] as number) - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0] as number;
      p[j0] = p[j1] as number;
      j0 = j1;
    } while (j0 !== 0);
  }
  const result = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) if ((p[j] as number) > 0) result[(p[j] as number) - 1] = j - 1;
  return result;
}

export function assignmentCost(cost: number[][], assignment: number[]): number {
  return assignment.reduce((s, j, i) => s + ((cost[i] as number[])[j] as number), 0);
}
