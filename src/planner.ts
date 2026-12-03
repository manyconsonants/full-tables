// Seats everyone at full tables. Pure logic, no AI: the same sign-ups always give the same plan.
//
// Rules, from the brief:
// - Seats come first: everyone is seated; every table has exactly tableSize except one last
//   table that holds the remainder.
// - Priorities: (1) nobody sits with someone they asked to avoid, (2) as many people as possible
//   sit with at least one person they asked for, (3) as many requests as possible are met.
// - A request counts when it points to one person who has signed up: either a name picked from
//   the invite list (that invitee signed up), or a typed name the AI matched at sign-up.
// - A group is everyone linked by a request in either direction. Split groups and unmet
//   requests are flagged with the reason.
import type { Invitee } from "./invitees.ts";
import type { NameMatch } from "./store.ts";

export type PlanPerson = {
  email: string;
  name: string;
  selfKey?: string | null; // the invitee they picked as themselves
  wantWith: string[]; // as typed
  avoid: string[]; // as typed
  matches: NameMatch[];
};

export type Seat = { email: string; name: string };

export type Flag = {
  kind: "avoid_conflict" | "split" | "unmet" | "avoid_unmatched" | "duplicate";
  text: string;
  tables: number[]; // 1-based table numbers involved
};

export type Plan = {
  tableSize: number;
  tables: Seat[][];
  flags: Flag[];
  stats: {
    people: number;
    tables: number;
    askers: number; // people who typed at least one sit-with name
    satisfied: number; // askers seated with at least one person they asked for
    avoidConflicts: number; // pairs seated together despite an avoid request
  };
};

/** Every table is full except a last table that holds the remainder. */
export function tableCapacities(people: number, tableSize: number): number[] {
  if (people <= 0) return [];
  const t = Math.ceil(people / tableSize);
  return Array.from({ length: t }, (_, i) => (i < t - 1 ? tableSize : people - tableSize * (t - 1)));
}

const q = (s: string) => `“${s}”`;

function findMatch(p: PlanPerson, typed: string, kind: "want" | "avoid"): NameMatch | undefined {
  const t = typed.toLowerCase();
  return p.matches.find((m) => m.kind === kind && m.typed.toLowerCase() === t);
}

/**
 * Which signed-up person (by email) each invitee is: someone who picked them as themselves,
 * else someone who signed up with the invitee's email, else the one sign-up with exactly
 * their name that didn't pick anyone. Also lists invitees more than one person picked.
 */
export function resolveInvitees(
  people: Pick<PlanPerson, "email" | "name" | "selfKey">[],
  invitees: Invitee[],
): { emailOf: Map<string, string>; duplicates: { invitee: Invitee; emails: string[] }[] } {
  const emailOf = new Map<string, string>();
  const duplicates: { invitee: Invitee; emails: string[] }[] = [];
  const byEmail = new Map(people.map((p) => [p.email, p]));
  for (const inv of invitees) {
    const picked = people.filter((p) => p.selfKey === inv.key);
    if (picked.length > 1) duplicates.push({ invitee: inv, emails: picked.map((p) => p.email) });
    if (picked.length > 0) { emailOf.set(inv.key, picked[0].email); continue; }
    if (inv.email && byEmail.has(inv.email)) { emailOf.set(inv.key, inv.email); continue; }
    const sameName = people.filter((p) => !p.selfKey && p.name.toLowerCase() === inv.name.toLowerCase());
    if (sameName.length === 1) emailOf.set(inv.key, sameName[0].email);
  }
  return { emailOf, duplicates };
}

export function makePlan(people: PlanPerson[], tableSize: number, opts: { invitees?: Invitee[] } = {}): Plan {
  const n = people.length;
  const idx = new Map(people.map((p, i) => [p.email, i]));
  const { emailOf, duplicates } = resolveInvitees(people, opts.invitees ?? []);

  /** The signed-up person a name points to, if any. */
  const personFor = (m: NameMatch | undefined): number | undefined => {
    if (m?.status === "picked" && m.inviteeKey) {
      const e = emailOf.get(m.inviteeKey);
      return e ? idx.get(e) : undefined;
    }
    return m?.status === "matched" && m.matchedEmail ? idx.get(m.matchedEmail) : undefined;
  };

  // Resolved requests and avoids, as indexes.
  const resolve = (p: PlanPerson, i: number, kind: "want" | "avoid") => {
    const typed = kind === "want" ? p.wantWith : p.avoid;
    const out = new Set<number>();
    for (const t of typed) {
      const j = personFor(findMatch(p, t, kind));
      if (j !== undefined && j !== i) out.add(j);
    }
    return [...out];
  };
  const req = people.map((p, i) => resolve(p, i, "want"));
  const avo = people.map((p, i) => resolve(p, i, "avoid"));

  // Undirected links for groups; reverse index for scoring.
  const adj: Set<number>[] = people.map(() => new Set());
  const rev: Set<number>[] = people.map(() => new Set());
  req.forEach((rs, i) => rs.forEach((j) => (adj[i].add(j), adj[j].add(i), rev[j].add(i))));
  avo.forEach((as, i) => as.forEach((j) => rev[j].add(i)));

  // Groups (connected components), each in BFS order so neighbours stay close.
  const groupOf = new Array<number>(n).fill(-1);
  const groups: number[][] = [];
  for (let s = 0; s < n; s++) {
    if (groupOf[s] !== -1) continue;
    const g: number[] = [];
    const queue = [s];
    groupOf[s] = groups.length;
    while (queue.length) {
      const v = queue.shift()!;
      g.push(v);
      for (const w of [...adj[v]].sort((a, b) => a - b)) {
        if (groupOf[w] === -1) {
          groupOf[w] = groups.length;
          queue.push(w);
        }
      }
    }
    groups.push(g);
  }

  // --- Initial packing: whole groups where they fit (largest first, best fit); split the rest. ---
  const caps = tableCapacities(n, tableSize);
  const tables: number[][] = caps.map(() => []);
  const free = (t: number) => caps[t] - tables[t].length;

  /** Connected pieces of a set of people, each in BFS order. */
  const pieces = (members: number[]): number[][] => {
    const inSet = new Set(members);
    const seen = new Set<number>();
    const out: number[][] = [];
    for (const s of members) {
      if (seen.has(s)) continue;
      const piece: number[] = [];
      const queue = [s];
      seen.add(s);
      while (queue.length) {
        const v = queue.shift()!;
        piece.push(v);
        for (const w of [...adj[v]].sort((a, b) => a - b)) {
          if (inSet.has(w) && !seen.has(w)) {
            seen.add(w);
            queue.push(w);
          }
        }
      }
      out.push(piece);
    }
    return out;
  };

  const bySizeDesc = (a: number[], b: number[]) => b.length - a.length || a[0] - b[0];
  const items = groups.slice().sort(bySizeDesc);
  while (items.length) {
    const item = items.shift()!;
    let best = -1;
    for (let t = 0; t < tables.length; t++) {
      if (free(t) >= item.length && (best === -1 || free(t) < free(best))) best = t;
    }
    if (best !== -1) {
      tables[best].push(...item);
      continue;
    }
    // Too big for any gap: fill the roomiest table with a connected chunk, requeue the rest.
    let roomiest = 0;
    for (let t = 1; t < tables.length; t++) if (free(t) > free(roomiest)) roomiest = t;
    const chunk = item.slice(0, free(roomiest)); // item is in BFS order, so a prefix is connected
    tables[roomiest].push(...chunk);
    const chunkSet = new Set(chunk);
    items.push(...pieces(item.filter((v) => !chunkSet.has(v))));
    items.sort(bySizeDesc);
  }

  // --- Improve by swapping two people at different tables (sizes never change). ---
  const tableOf = new Array<number>(n);
  tables.forEach((ms, t) => ms.forEach((v) => (tableOf[v] = t)));

  const scoreOf = (vs: Iterable<number>) => {
    let conflicts = 0, satisfied = 0, met = 0;
    for (const v of vs) {
      let m = 0;
      for (const j of req[v]) if (tableOf[j] === tableOf[v]) m++;
      for (const j of avo[v]) if (tableOf[j] === tableOf[v]) conflicts++;
      met += m;
      if (m > 0) satisfied++;
    }
    return { conflicts, satisfied, met };
  };

  const MAX_PASSES = 30;
  for (let pass = 0, improved = true; improved && pass < MAX_PASSES; pass++) {
    improved = false;
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        if (tableOf[a] === tableOf[b]) continue;
        const affected = new Set<number>([a, b, ...rev[a], ...rev[b]]);
        const before = scoreOf(affected);
        [tableOf[a], tableOf[b]] = [tableOf[b], tableOf[a]];
        const after = scoreOf(affected);
        const dc = after.conflicts - before.conflicts;
        const ds = after.satisfied - before.satisfied;
        const dm = after.met - before.met;
        if (dc < 0 || (dc === 0 && (ds > 0 || (ds === 0 && dm > 0)))) {
          improved = true;
        } else {
          [tableOf[a], tableOf[b]] = [tableOf[b], tableOf[a]];
        }
      }
    }
  }

  // --- Result, flags and stats. ---
  const seatTables: number[][] = caps.map(() => []);
  for (let v = 0; v < n; v++) seatTables[tableOf[v]].push(v);
  const tno = (v: number) => tableOf[v] + 1;
  const flags: Flag[] = [];

  // Avoid conflicts (should never happen unless unavoidable).
  for (let v = 0; v < n; v++) {
    for (const j of avo[v]) {
      if (tableOf[j] === tableOf[v]) {
        flags.push({
          kind: "avoid_conflict",
          text: `${people[v].name} asked not to sit with ${people[j].name}, but both are at table ${tno(v)}.`,
          tables: [tno(v)],
        });
      }
    }
  }

  // Split groups.
  for (const g of groups) {
    if (g.length < 2) continue;
    const counts = new Map<number, number>();
    for (const v of g) counts.set(tableOf[v], (counts.get(tableOf[v]) ?? 0) + 1);
    if (counts.size < 2) continue;
    const parts = [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0]);
    const who = g.slice(0, 3).map((v) => people[v].name).join(", ") + (g.length > 3 ? ` and ${g.length - 3} more` : "");
    flags.push({
      kind: "split",
      text: `Group of ${g.length} split ${parts.map((p) => p[1]).join("/")} across tables ${parts.map((p) => p[0] + 1).join(", ")} (${who}).`,
      tables: parts.map((p) => p[0] + 1),
    });
  }

  // Unmet requests, per person, with the reason for each.
  let askers = 0, satisfied = 0;
  people.forEach((p, v) => {
    if (p.wantWith.length > 0) askers++;
    if (req[v].some((j) => tableOf[j] === tableOf[v])) satisfied++;
    const reasons: string[] = [];
    for (const typed of p.wantWith) {
      const m = findMatch(p, typed, "want");
      if (!m || m.status === "unchecked") reasons.push(`${q(typed)} wasn't checked, so couldn't be matched`);
      else if (m.status === "not_found") reasons.push(`${q(typed)} hadn't signed up when they asked`);
      else if (m.status === "ambiguous") reasons.push(`${q(typed)} could be several people`);
      else {
        const j = personFor(m);
        if (j === undefined) reasons.push(m.status === "picked" ? `${q(typed)} hasn't signed up` : `${q(typed)} is no longer signed up`);
        else if (j !== v && tableOf[j] !== tableOf[v]) reasons.push(`${q(typed)} (${people[j].name}) is at table ${tno(j)}`);
      }
    }
    if (reasons.length > 0) {
      const none = !req[v].some((j) => tableOf[j] === tableOf[v]);
      flags.push({
        kind: "unmet",
        text: `${p.name} (table ${tno(v)})${none ? " isn't seated with anyone they asked for" : ""}: ${reasons.join("; ")}.`,
        tables: [tno(v)],
      });
    }
    for (const typed of p.avoid) {
      const m = findMatch(p, typed, "avoid");
      // A picked or matched person who isn't attending needs no check; an unclear name does.
      if (!m || m.status === "ambiguous" || m.status === "not_found" || m.status === "unchecked") {
        flags.push({
          kind: "avoid_unmatched",
          text: `${p.name} (table ${tno(v)}) asked to avoid ${q(typed)}, but that name couldn't be matched to one person, so it can't be checked.`,
          tables: [tno(v)],
        });
      }
    }
  });

  // Two sign-ups that both picked the same invitee as themselves: probably a repeat sign-up.
  for (const d of duplicates) {
    const vs = d.emails.map((e) => idx.get(e)!).filter((v) => v !== undefined);
    flags.push({
      kind: "duplicate",
      text: `${vs.map((v) => `${people[v].name} <${people[v].email}> (table ${tno(v)})`).join(" and ")} both signed up as ${d.invitee.name}. One may be a repeat sign-up.`,
      tables: [...new Set(vs.map(tno))],
    });
  }

  return {
    tableSize,
    tables: seatTables.map((ms) => ms.map((v) => ({ email: people[v].email, name: people[v].name }))),
    flags,
    stats: { people: n, tables: caps.length, askers, satisfied, avoidConflicts: countAvoidPairs(avo, tableOf) },
  };
}

/** Distinct pairs seated together where at least one asked to avoid the other. */
function countAvoidPairs(avo: number[][], tableOf: number[]): number {
  const pairs = new Set<string>();
  avo.forEach((as, v) => as.forEach((j) => {
    if (tableOf[j] === tableOf[v]) pairs.add(v < j ? `${v}-${j}` : `${j}-${v}`);
  }));
  return pairs.size;
}
