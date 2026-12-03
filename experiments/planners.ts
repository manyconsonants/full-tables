// Candidate planners for the comparison. Each returns a table index per person and keeps the
// seating rule: tables of exactly tableSize, plus one last table holding the remainder.
//
// Building blocks:
//   items:   how people are cut into pieces before packing
//            - components: whole groups, as makePlan does (too-big groups cut as a BFS prefix)
//            - communities: groups bigger than a table split by weighted label propagation
//            - clusters: size-capped agglomeration (merge the most-linked pieces, up to a table)
//   pack:    the packer makePlan uses: largest first, best fit, cut what fits nowhere
//   search:  - swap: makePlan's pairwise swap hill-climb (lexicographic score)
//            - anneal: simulated annealing with single and pair swaps, fixed seed, fixed steps
//            - kl: Kernighan-Lin style swaps maximising weighted links kept (mutual = 2)
import { components, rng, type Graph } from "./graph.ts";

type TableOf = number[];

// ---------- Items ----------

/** Connected pieces of a set of people (request links only), each in BFS order. */
function pieces(g: Graph, members: number[]): number[][] {
  const inSet = new Set(members);
  const seen = new Set<number>();
  const out: number[][] = [];
  for (const s of members) {
    if (seen.has(s)) continue;
    const piece: number[] = [];
    const queue = [s];
    seen.add(s);
    for (let h = 0; h < queue.length; h++) {
      const v = queue[h];
      piece.push(v);
      for (const w of g.adj[v]) if (inSet.has(w) && !seen.has(w)) { seen.add(w); queue.push(w); }
    }
    out.push(piece);
  }
  return out;
}

/** Groups bigger than a table are split into communities by weighted label propagation. */
export function communityItems(g: Graph): number[][] {
  const out: number[][] = [];
  for (const c of components(g)) {
    if (c.length <= g.tableSize) { out.push(c); continue; }
    const inC = new Set(c);
    const label = new Map(c.map((v) => [v, v]));
    const order = [...c].sort((a, b) => a - b);
    for (let round = 0, changed = true; changed && round < 50; round++) {
      changed = false;
      for (const v of order) {
        const tally = new Map<number, number>();
        for (const [w, wt] of g.weight[v]) if (inC.has(w)) tally.set(label.get(w)!, (tally.get(label.get(w)!) ?? 0) + wt);
        for (const w of g.avoidAdj[v]) if (inC.has(w)) tally.set(label.get(w)!, (tally.get(label.get(w)!) ?? 0) - 5);
        const cur = label.get(v)!;
        let best = cur, bestScore = tally.get(cur) ?? 0;
        for (const [l, s] of [...tally.entries()].sort((x, y) => x[0] - y[0])) if (s > bestScore) { best = l; bestScore = s; }
        if (best !== cur) { label.set(v, best); changed = true; }
      }
    }
    const byLabel = new Map<number, number[]>();
    for (const v of c) byLabel.set(label.get(v)!, [...(byLabel.get(label.get(v)!) ?? []), v]);
    for (const members of byLabel.values()) out.push(...pieces(g, members));
  }
  return out;
}

/**
 * Size-capped agglomeration (the coarsening step of a multilevel partitioner): repeatedly merge the
 * two linked clusters with the highest link weight per pair of people, if together they fit a table
 * and nobody in one avoids anybody in the other.
 */
export function clusterItems(g: Graph): number[][] {
  const members = new Map<number, number[]>();
  const cid = Array.from({ length: g.n }, (_, v) => v);
  const links = new Map<number, Map<number, number>>();
  const avoids = new Map<number, Set<number>>();
  for (let v = 0; v < g.n; v++) {
    members.set(v, [v]);
    links.set(v, new Map(g.weight[v]));
    avoids.set(v, new Set(g.avoidAdj[v]));
  }
  for (;;) {
    let bestA = -1, bestB = -1, bestScore = 0, bestW = 0;
    for (const [a, ls] of links) {
      const sa = members.get(a)!.length;
      for (const [b, w] of ls) {
        if (b <= a) continue;
        const sb = members.get(b)!.length;
        if (sa + sb > g.tableSize || avoids.get(a)!.has(b)) continue;
        const score = w / (sa * sb);
        if (score > bestScore || (score === bestScore && w > bestW)) { bestA = a; bestB = b; bestScore = score; bestW = w; }
      }
    }
    if (bestA === -1) break;
    // Merge b into a.
    const [a, b] = [bestA, bestB];
    members.get(a)!.push(...members.get(b)!);
    for (const v of members.get(b)!) cid[v] = a;
    members.delete(b);
    const la = links.get(a)!, lb = links.get(b)!;
    la.delete(b);
    for (const [c, w] of lb) {
      if (c === a) continue;
      la.set(c, (la.get(c) ?? 0) + w);
      const lc = links.get(c)!;
      lc.delete(b);
      lc.set(a, (lc.get(a) ?? 0) + w);
    }
    links.delete(b);
    const aa = avoids.get(a)!;
    for (const c of avoids.get(b)!) {
      aa.add(c);
      avoids.get(c)!.delete(b);
      avoids.get(c)!.add(a);
    }
    avoids.delete(b);
    aa.delete(a);
  }
  const out: number[][] = [];
  for (const ms of members.values()) out.push(...pieces(g, ms.sort((x, y) => x - y)));
  return out;
}

// ---------- Packing (same as makePlan) ----------

export function pack(g: Graph, start: number[][]): TableOf {
  const tables: number[][] = g.caps.map(() => []);
  const free = (t: number) => g.caps[t] - tables[t].length;
  const bySizeDesc = (a: number[], b: number[]) => b.length - a.length || a[0] - b[0];
  const items = start.slice().sort(bySizeDesc);
  while (items.length) {
    const item = items.shift()!;
    let best = -1;
    for (let t = 0; t < tables.length; t++) if (free(t) >= item.length && (best === -1 || free(t) < free(best))) best = t;
    if (best !== -1) { tables[best].push(...item); continue; }
    let roomiest = 0;
    for (let t = 1; t < tables.length; t++) if (free(t) > free(roomiest)) roomiest = t;
    const chunk = item.slice(0, free(roomiest));
    tables[roomiest].push(...chunk);
    const chunkSet = new Set(chunk);
    items.push(...pieces(g, item.filter((v) => !chunkSet.has(v))));
    items.sort(bySizeDesc);
  }
  const tableOf = new Array<number>(g.n);
  tables.forEach((ms, t) => ms.forEach((v) => (tableOf[v] = t)));
  return tableOf;
}

// ---------- Searches ----------

/** makePlan's pairwise swap hill-climb: conflicts down, then satisfied up, then requests met up. */
export function swapSearch(g: Graph, tableOf: TableOf, maxPasses = 30): TableOf {
  const scoreOf = (vs: Iterable<number>) => {
    let conflicts = 0, satisfied = 0, met = 0;
    for (const v of vs) {
      let m = 0;
      for (const j of g.req[v]) if (tableOf[j] === tableOf[v]) m++;
      for (const j of g.avo[v]) if (tableOf[j] === tableOf[v]) conflicts++;
      met += m;
      if (m > 0) satisfied++;
    }
    return { conflicts, satisfied, met };
  };
  for (let pass = 0, improved = true; improved && pass < maxPasses; pass++) {
    improved = false;
    for (let a = 0; a < g.n; a++) {
      for (let b = a + 1; b < g.n; b++) {
        if (tableOf[a] === tableOf[b]) continue;
        const affected = new Set<number>([a, b, ...g.rev[a], ...g.rev[b]]);
        const before = scoreOf(affected);
        [tableOf[a], tableOf[b]] = [tableOf[b], tableOf[a]];
        const after = scoreOf(affected);
        const dc = after.conflicts - before.conflicts;
        const ds = after.satisfied - before.satisfied;
        const dm = after.met - before.met;
        if (dc < 0 || (dc === 0 && (ds > 0 || (ds === 0 && dm > 0)))) improved = true;
        else [tableOf[a], tableOf[b]] = [tableOf[b], tableOf[a]];
      }
    }
  }
  return tableOf;
}

// Scalar version of the same priorities, for annealing. A person's satisfied bit outweighs any
// number of requests met, and an avoid conflict outweighs everything.
const W_CONFLICT = 1e7, W_SATISFIED = 1e4, W_MET = 1;

/**
 * Simulated annealing over swaps (one person for one, or a linked pair for a pair), from a fixed
 * seed and for a fixed number of steps, so the same input always gives the same plan.
 */
export function anneal(g: Graph, tableOf: TableOf, opts: { stepsPerPerson?: number; seed?: number; t0?: number; t1?: number } = {}): TableOf {
  const { stepsPerPerson = 2000, seed = 12345, t0 = 2000, t1 = 0.05 } = opts;
  const r = rng(seed);
  const n = g.n;
  if (n < 2 || g.caps.length < 2) return tableOf;
  const members: number[][] = g.caps.map(() => []);
  const pos = new Array<number>(n);
  tableOf.forEach((t, v) => { pos[v] = members[t].length; members[t].push(v); });
  const stamp = new Int32Array(n);
  let tick = 0;
  const f = (v: number) => {
    let m = 0, c = 0;
    for (const j of g.req[v]) if (tableOf[j] === tableOf[v]) m++;
    for (const j of g.avo[v]) if (tableOf[j] === tableOf[v]) c++;
    return (m > 0 ? W_SATISFIED : 0) + m * W_MET - c * W_CONFLICT;
  };
  let cur = 0;
  for (let v = 0; v < n; v++) cur += f(v);
  let best = cur;
  let bestTableOf = tableOf.slice();
  const affected: number[] = [];
  const movers: number[] = [];
  const steps = stepsPerPerson * n;
  const ratio = t1 / t0;
  for (let step = 0; step < steps; step++) {
    const T = t0 * Math.pow(ratio, step / steps);
    const v = Math.floor(r() * n);
    const A = tableOf[v];
    let B: number;
    if (g.adj[v].length > 0 && r() < 0.5) B = tableOf[g.adj[v][Math.floor(r() * g.adj[v].length)]];
    else B = Math.floor(r() * g.caps.length);
    if (B === A || members[B].length === 0) continue;
    movers.length = 0;
    movers.push(v, members[B][Math.floor(r() * members[B].length)]);
    if (r() < 0.3 && members[B].length >= 2) {
      const mates = g.adj[v].filter((w) => tableOf[w] === A);
      if (mates.length > 0) {
        let x = members[B][Math.floor(r() * members[B].length)];
        if (x === movers[1]) x = members[B][(members[B].indexOf(x) + 1) % members[B].length];
        movers.push(mates[Math.floor(r() * mates.length)], x);
      }
    }
    tick++;
    affected.length = 0;
    for (const m of movers) {
      if (stamp[m] !== tick) { stamp[m] = tick; affected.push(m); }
      for (const w of g.rev[m]) if (stamp[w] !== tick) { stamp[w] = tick; affected.push(w); }
    }
    let before = 0;
    for (const w of affected) before += f(w);
    // movers come in (from A, from B) pairs; swap each pair's tables.
    for (let k = 0; k < movers.length; k += 2) { tableOf[movers[k]] = B; tableOf[movers[k + 1]] = A; }
    let after = 0;
    for (const w of affected) after += f(w);
    const delta = after - before;
    if (delta >= 0 || r() < Math.exp(delta / T)) {
      for (let k = 0; k < movers.length; k += 2) {
        const p = movers[k], q = movers[k + 1];
        const pp = pos[p], pq = pos[q];
        members[A][pp] = q; pos[q] = pp;
        members[B][pq] = p; pos[p] = pq;
      }
      cur += delta;
      if (cur > best) { best = cur; bestTableOf = tableOf.slice(); }
    } else {
      for (let k = 0; k < movers.length; k += 2) { tableOf[movers[k]] = A; tableOf[movers[k + 1]] = B; }
    }
  }
  return bestTableOf;
}

/** Kernighan-Lin style swaps maximising the weighted links kept (mutual 2, one-way 1, avoid -1000). */
export function klRefine(g: Graph, tableOf: TableOf, maxPasses = 30): TableOf {
  /** a's link weight to table t, leaving out `skip` (the person a swaps with). */
  const pull = (a: number, t: number, skip: number) => {
    let s = 0;
    for (const [w, wt] of g.weight[a]) if (w !== skip && tableOf[w] === t) s += wt;
    for (const w of g.avoidAdj[a]) if (w !== skip && tableOf[w] === t) s -= 1000;
    return s;
  };
  for (let pass = 0, improved = true; improved && pass < maxPasses; pass++) {
    improved = false;
    for (let a = 0; a < g.n; a++) {
      for (let b = a + 1; b < g.n; b++) {
        const A = tableOf[a], B = tableOf[b];
        if (A === B) continue;
        const gain = pull(a, B, b) - pull(a, A, -1) + pull(b, A, a) - pull(b, B, -1);
        if (gain > 0) { tableOf[a] = B; tableOf[b] = A; improved = true; }
      }
    }
  }
  return tableOf;
}

// ---------- The candidates ----------

const polishAnneal = (g: Graph, t: TableOf) => swapSearch(g, anneal(g, swapSearch(g, t)));

export const candidates: Record<string, (g: Graph) => TableOf> = {
  "A. before annealing (groups + swap)": (g) => swapSearch(g, pack(g, components(g))),
  "B. groups + swap + annealing": (g) => polishAnneal(g, pack(g, components(g))),
  "C. communities + swap": (g) => swapSearch(g, pack(g, communityItems(g))),
  "C+. communities + swap + annealing": (g) => polishAnneal(g, pack(g, communityItems(g))),
  "D. clusters + KL (weighted links)": (g) => klRefine(g, pack(g, clusterItems(g))),
  "D2. clusters + swap": (g) => swapSearch(g, pack(g, clusterItems(g))),
  "E. clusters + swap + annealing": (g) => polishAnneal(g, pack(g, clusterItems(g))),
};
