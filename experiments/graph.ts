// The attendee graph used by the experiments, and the metrics every planner is judged on.
// Request resolution copies makePlan in src/planner.ts, so all planners see the same links.
import { resolveInvitees, tableCapacities, type PlanPerson } from "../src/planner.ts";
import type { Invitee } from "../src/invitees.ts";
import type { NameMatch } from "../src/store.ts";

export type Graph = {
  n: number;
  tableSize: number;
  caps: number[];
  emails: string[];
  req: number[][]; // who each person asked for (resolved, distinct, not themselves)
  avo: number[][]; // who each person asked to avoid (resolved)
  rev: number[][]; // who asked for, or to avoid, each person
  adj: number[][]; // undirected request links, sorted
  weight: Map<number, number>[]; // request weight per link: 1 one-way, 2 mutual
  avoidAdj: Set<number>[]; // undirected avoid links
  askers: number; // typed at least one sit-with name (the brief's denominator)
  resolvableAskers: number; // asked for at least one person who signed up (a ceiling)
};

export function toGraph(people: PlanPerson[], tableSize: number, invitees: Invitee[] = []): Graph {
  const n = people.length;
  const idx = new Map(people.map((p, i) => [p.email, i]));
  const { emailOf } = resolveInvitees(people, invitees);
  const personFor = (m: NameMatch | undefined): number | undefined => {
    if (m?.status === "picked" && m.inviteeKey) {
      const e = emailOf.get(m.inviteeKey);
      return e ? idx.get(e) : undefined;
    }
    return m?.status === "matched" && m.matchedEmail ? idx.get(m.matchedEmail) : undefined;
  };
  const resolve = (p: PlanPerson, i: number, kind: "want" | "avoid") => {
    const out = new Set<number>();
    for (const t of kind === "want" ? p.wantWith : p.avoid) {
      const m = p.matches.find((x) => x.kind === kind && x.typed.toLowerCase() === t.toLowerCase());
      const j = personFor(m);
      if (j !== undefined && j !== i) out.add(j);
    }
    return [...out];
  };
  const req = people.map((p, i) => resolve(p, i, "want"));
  const avo = people.map((p, i) => resolve(p, i, "avoid"));
  const rev: number[][] = people.map(() => []);
  const adjSet: Set<number>[] = people.map(() => new Set());
  const weight: Map<number, number>[] = people.map(() => new Map());
  const avoidAdj: Set<number>[] = people.map(() => new Set());
  req.forEach((rs, i) => rs.forEach((j) => {
    rev[j].push(i);
    adjSet[i].add(j); adjSet[j].add(i);
    weight[i].set(j, (weight[i].get(j) ?? 0) + 1);
    weight[j].set(i, (weight[j].get(i) ?? 0) + 1);
  }));
  avo.forEach((as, i) => as.forEach((j) => { rev[j].push(i); avoidAdj[i].add(j); avoidAdj[j].add(i); }));
  return {
    n, tableSize, caps: tableCapacities(n, tableSize), emails: people.map((p) => p.email),
    req, avo, rev, adj: adjSet.map((s) => [...s].sort((a, b) => a - b)), weight, avoidAdj,
    askers: people.filter((p) => p.wantWith.length > 0).length,
    resolvableAskers: req.filter((r) => r.length > 0).length,
  };
}

/** Connected components of the undirected request graph, each in BFS order (as makePlan builds them). */
export function components(g: Graph): number[][] {
  const seen = new Array<boolean>(g.n).fill(false);
  const out: number[][] = [];
  for (let s = 0; s < g.n; s++) {
    if (seen[s]) continue;
    const c: number[] = [];
    const q = [s];
    seen[s] = true;
    for (let h = 0; h < q.length; h++) {
      const v = q[h];
      c.push(v);
      for (const w of g.adj[v]) if (!seen[w]) { seen[w] = true; q.push(w); }
    }
    out.push(c);
  }
  return out;
}

export type Metrics = {
  satisfied: number;
  met: number;
  mutualMet: number;
  mutualTotal: number;
  conflicts: number; // distinct pairs seated together despite an avoid
  splitGroups: number; // components spread over more than one table
  needlessSplits: number; // components of tableSize or fewer that were split anyway
  sizesOk: boolean; // tables are exactly the capacities
};

export function evaluate(g: Graph, tableOf: number[]): Metrics {
  let satisfied = 0, met = 0, mutualMet = 0, mutualTotal = 0;
  const pairs = new Set<string>();
  for (let v = 0; v < g.n; v++) {
    let m = 0;
    for (const j of g.req[v]) if (tableOf[j] === tableOf[v]) m++;
    met += m;
    if (m > 0) satisfied++;
    for (const j of g.avo[v]) if (tableOf[j] === tableOf[v]) pairs.add(v < j ? `${v}-${j}` : `${j}-${v}`);
    for (const [j, w] of g.weight[v]) if (w === 2 && v < j) { mutualTotal++; if (tableOf[j] === tableOf[v]) mutualMet++; }
  }
  let splitGroups = 0, needlessSplits = 0;
  for (const c of components(g)) {
    if (c.length < 2) continue;
    if (new Set(c.map((v) => tableOf[v])).size > 1) { splitGroups++; if (c.length <= g.tableSize) needlessSplits++; }
  }
  const counts = g.caps.map(() => 0);
  for (const t of tableOf) counts[t]++;
  const sizesOk = counts.every((c, t) => c === g.caps[t]);
  return { satisfied, met, mutualMet, mutualTotal, conflicts: pairs.size, splitGroups, needlessSplits, sizesOk };
}

/** Table index per person from a plan's seat lists. */
export function tableOfFromSeats(g: Graph, tables: { email: string }[][]): number[] {
  const idx = new Map(g.emails.map((e, i) => [e, i]));
  const out = new Array<number>(g.n).fill(-1);
  tables.forEach((ms, t) => ms.forEach((s) => (out[idx.get(s.email)!] = t)));
  return out;
}

/** A plan as a set of tables of emails, ignoring table numbering: for order-stability checks. */
export function canonical(g: Graph, tableOf: number[]): string {
  const tables: string[][] = g.caps.map(() => []);
  tableOf.forEach((t, v) => tables[t].push(g.emails[v]));
  return tables.map((t) => t.sort().join(",")).sort().join("|");
}

/** Small seeded PRNG (mulberry32), so every run is reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
