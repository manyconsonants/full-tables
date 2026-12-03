// Generated sign-ups for the planner comparison. Every generator is seeded, so a dataset can be
// rebuilt exactly. People are shuffled after the groups are made, so sign-up order isn't group order.
import { inviteeKey, type Invitee } from "../src/invitees.ts";
import type { PlanPerson } from "../src/planner.ts";
import type { NameMatch } from "../src/store.ts";
import { samplePeople } from "../scripts/sample-people.ts";
import { rng } from "./graph.ts";

export type Dataset = { name: string; people: PlanPerson[]; invitees: Invitee[] };

const email = (i: number) => `p${i}@x`;

/** Turns index-based requests into sign-ups (names matched at sign-up, like the AI would). */
function build(n: number, wants: number[][], avoids: number[][], unresolved: boolean[], rand: () => number): PlanPerson[] {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order.map((i) => {
    const m = (j: number, kind: "want" | "avoid"): NameMatch => ({ typed: `P${j}`, kind, status: "matched", matchedEmail: email(j) });
    const want = wants[i].slice(0, 9).map((j) => m(j, "want"));
    if (unresolved[i]) want.push({ typed: `Someone${i}`, kind: "want", status: "ambiguous", matchedEmail: null });
    const avoid = avoids[i].map((j) => m(j, "avoid"));
    return { email: email(i), name: `P${i}`, wantWith: want.map((x) => x.typed), avoid: avoid.map((x) => x.typed), matches: [...want, ...avoid] };
  });
}

type Shape = { tree: boolean; extra: number; mutual: number };

/** Splits n people into groups and links each group: a random tree (or a chain), extra links, mutual asks. */
function grouped(n: number, seed: number, nextSize: (r: () => number) => number, shape: Shape, avoidShare = 0, unresolvedShare = 0.04) {
  const r = rng(seed);
  const wants: Set<number>[] = Array.from({ length: n }, () => new Set());
  const avoids: number[][] = Array.from({ length: n }, () => []);
  const groupOf: number[] = [];
  const groups: number[][] = [];
  for (let at = 0; at < n;) {
    const size = Math.min(nextSize(r), n - at);
    const g = Array.from({ length: size }, (_, k) => at + k);
    g.forEach((v) => (groupOf[v] = groups.length));
    groups.push(g);
    at += size;
    for (let k = 1; k < size; k++) {
      const parent = shape.tree ? g[Math.floor(r() * k)] : g[k - 1];
      wants[g[k]].add(parent);
      if (r() < shape.mutual) wants[parent].add(g[k]);
      if (size > 2 && r() < shape.extra) {
        const other = g[Math.floor(r() * size)];
        if (other !== g[k]) wants[g[k]].add(other);
      }
    }
  }
  for (let v = 0; v < n; v++) {
    if (r() >= avoidShare) continue;
    const k = 1 + Math.floor(r() * 3);
    for (let a = 0; a < k; a++) {
      const own = groups[groupOf[v]];
      const j = own.length > 1 && r() < 0.5 ? own[Math.floor(r() * own.length)] : Math.floor(r() * n);
      if (j !== v && !avoids[v].includes(j)) avoids[v].push(j);
    }
  }
  const unresolved = wants.map((w) => w.size > 0 && r() < unresolvedShare);
  return build(n, wants.map((w) => [...w]), avoids, unresolved, r);
}

const between = (lo: number, hi: number) => (r: () => number) => lo + Math.floor(r() * (hi - lo + 1));
const SEED_SIZES = [4, 2, 6, 1, 3, 5, 2, 1, 8, 3, 4, 1, 2, 13, 5, 3, 1, 6, 2, 4, 1, 3, 7, 2, 1];
const fromList = (list: number[]) => (r: () => number) => list[Math.floor(r() * list.length)];

export const generators: Record<string, (n: number, seed: number) => PlanPerson[]> = {
  "larger groups (8-25)": (n, s) => grouped(n, s, between(8, 25), { tree: true, extra: 0.3, mutual: 0.3 }),
  "many mutual pairs": (n, s) => {
    // Mostly mutual pairs; about a third of pairs hang off another pair by a one-way ask.
    const r = rng(s);
    const wants: number[][] = Array.from({ length: n }, () => []);
    const pairStarts: number[] = [];
    let v = 0;
    for (; v + 1 < Math.floor(n * 0.7); v += 2) {
      wants[v].push(v + 1); wants[v + 1].push(v);
      if (pairStarts.length && r() < 0.35) wants[v].push(pairStarts[Math.floor(r() * pairStarts.length)]);
      pairStarts.push(v);
    }
    for (; v < n;) {
      const size = Math.min(between(1, 6)(r), n - v);
      for (let k = 1; k < size; k++) wants[v + k].push(v + Math.floor(r() * k));
      v += size;
    }
    return build(n, wants, wants.map(() => []), wants.map((w) => w.length > 0 && r() < 0.04), r);
  },
  "long chains (15-40)": (n, s) => grouped(n, s, between(15, 40), { tree: false, extra: 0, mutual: 0.3 }),
  "dense cliques (6-14)": (n, s) => {
    const r = rng(s);
    const wants: number[][] = Array.from({ length: n }, () => []);
    for (let at = 0; at < n;) {
      const size = Math.min(between(6, 14)(r), n - at);
      for (let k = 0; k < size; k++) {
        const others = Array.from({ length: size }, (_, j) => at + j).filter((j) => j !== at + k);
        for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
        wants[at + k] = others.slice(0, 9);
      }
      at += size;
    }
    return build(n, wants, wants.map(() => []), wants.map(() => false), r);
  },
  "heavy avoids (15%)": (n, s) => grouped(n, s, between(1, 12), { tree: true, extra: 0.25, mutual: 0.3 }, 0.15),
  "random mix": (n, s) => grouped(n, s, fromList(SEED_SIZES), { tree: true, extra: 0.2, mutual: 0.3 }, 0.05, 0.08),
};

/** The 187 sign-ups `npm run seed` makes (scripts/seed.ts), rebuilt in memory without a database. */
export function seedReplica(): Dataset {
  const dept = samplePeople();
  const invitees = dept.map((p) => ({ key: inviteeKey(p.name, p.email), name: p.name, email: p.email }));
  const nick: Record<string, string> = { Robert: "Bob", Daniel: "Dan", Jonathan: "Jon", Kenneth: "Ken", Samuel: "Sam", Vincent: "Vince" };
  const groupStart: number[] = [];
  for (let g = 0, at = 0; at < dept.length; g++) {
    const size = SEED_SIZES[g % SEED_SIZES.length];
    for (let k = 0; k < size && at + k < dept.length; k++) groupStart[at + k] = at;
    at += size;
  }
  const nameFor = (n: number, j: number, kind: "want" | "avoid"): NameMatch => {
    const f = dept[j];
    switch ((n + j) % 7) {
      case 3: return { typed: `${nick[f.first] ?? f.first} ${nick[f.first] ? f.last : f.last[0] + "."}`, kind, status: "matched", matchedEmail: f.email };
      case 5: return { typed: f.first, kind, status: "ambiguous", matchedEmail: null };
      default: return { typed: f.name, kind, status: "picked", matchedEmail: null, inviteeKey: invitees[j].key };
    }
  };
  const people: PlanPerson[] = [];
  for (let n = 0; n < 187; n++) {
    const start = groupStart[n];
    const friends = n > start ? [n - 1, ...(n - 2 >= start && n % 3 === 0 ? [n - 2] : [])] : [];
    const matches = friends.map((j) => nameFor(n, j, "want"));
    if (n % 17 === 9) matches.push({ typed: dept[230 + (n % 10)].name, kind: "want", status: "picked", matchedEmail: null, inviteeKey: invitees[230 + (n % 10)].key });
    if (n % 25 === 20) matches.push({ ...nameFor(n, n - 15, "avoid"), status: "picked", typed: dept[n - 15].name, inviteeKey: invitees[n - 15].key });
    people.push({
      email: dept[n].email,
      name: dept[n].name,
      selfKey: n % 9 === 4 ? null : invitees[n].key,
      wantWith: matches.filter((m) => m.kind === "want").map((m) => m.typed),
      avoid: matches.filter((m) => m.kind === "avoid").map((m) => m.typed),
      matches,
    });
  }
  return { name: "seed data (187)", people, invitees };
}

export function datasets(sizes: number[], seeds: number[]): { name: string; size: number; runs: Dataset[] }[] {
  const out = [{ name: "seed data", size: 187, runs: [seedReplica()] }];
  for (const [name, gen] of Object.entries(generators)) {
    for (const size of sizes) {
      out.push({ name, size, runs: seeds.map((s) => ({ name: `${name} ${size} #${s}`, people: gen(size, s * 7919 + size), invitees: [] })) });
    }
  }
  return out;
}
