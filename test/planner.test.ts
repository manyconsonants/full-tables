import { test } from "node:test";
import assert from "node:assert/strict";
import { makePlan, type PlanPerson, tableCapacities } from "../src/planner.ts";
import type { NameMatch } from "../src/store.ts";

// Helpers: people are named P0, P1, ...; email p0@x, p1@x, ...
const email = (i: number) => `p${i}@x`;
function person(i: number, want: number[] = [], avoid: number[] = [], extra: NameMatch[] = []): PlanPerson {
  const m = (j: number, kind: "want" | "avoid"): NameMatch => ({ typed: `P${j}`, kind, status: "matched", matchedEmail: email(j) });
  return {
    email: email(i),
    name: `P${i}`,
    wantWith: [...want.map((j) => `P${j}`), ...extra.filter((e) => e.kind === "want").map((e) => e.typed)],
    avoid: [...avoid.map((j) => `P${j}`), ...extra.filter((e) => e.kind === "avoid").map((e) => e.typed)],
    matches: [...want.map((j) => m(j, "want")), ...avoid.map((j) => m(j, "avoid")), ...extra],
  };
}
const loners = (from: number, count: number) => Array.from({ length: count }, (_, k) => person(from + k));
const tableOf = (plan: ReturnType<typeof makePlan>, i: number) => plan.tables.findIndex((t) => t.some((s) => s.email === email(i)));
const together = (plan: ReturnType<typeof makePlan>, ...is: number[]) => new Set(is.map((i) => tableOf(plan, i))).size === 1;

test("table capacities: full tables plus one remainder table", () => {
  assert.deepEqual(tableCapacities(0, 10), []);
  assert.deepEqual(tableCapacities(7, 10), [7]);
  assert.deepEqual(tableCapacities(20, 10), [10, 10]);
  assert.deepEqual(tableCapacities(187, 10), [...Array(18).fill(10), 7]);
});

test("everyone is seated exactly once and tables are full except the last", () => {
  const people = loners(0, 187);
  const plan = makePlan(people, 10);
  assert.equal(plan.tables.length, 19);
  assert.deepEqual(plan.tables.map((t) => t.length), [...Array(18).fill(10), 7]);
  const seated = plan.tables.flat().map((s) => s.email).sort();
  assert.deepEqual(seated, people.map((p) => p.email).sort());
  assert.equal(plan.stats.people, 187);
});

test("small groups stay together", () => {
  // Group A: 0-1-2-3 (chain), group B: 4<->5, plus 14 loners.
  const people = [person(0), person(1, [0]), person(2, [1]), person(3, [2]), person(4, [5]), person(5, [4]), ...loners(6, 14)];
  const plan = makePlan(people, 10);
  assert.ok(together(plan, 0, 1, 2, 3));
  assert.ok(together(plan, 4, 5));
  assert.equal(plan.flags.filter((f) => f.kind === "split").length, 0);
  assert.equal(plan.stats.askers, 5);
  assert.equal(plan.stats.satisfied, 5);
});

test("a group of 13 is split, everyone still seated, split flagged", () => {
  // Each of 1..12 asks for the previous person: one linked group of 13.
  const group = [person(0), ...Array.from({ length: 12 }, (_, k) => person(k + 1, [k]))];
  const plan = makePlan([...group, ...loners(13, 7)], 10);
  assert.deepEqual(plan.tables.map((t) => t.length), [10, 10]);
  const split = plan.flags.filter((f) => f.kind === "split");
  assert.equal(split.length, 1);
  assert.match(split[0].text, /^Group of 13 split \d+\/\d+ across tables/);
  // Everyone in the chain who asked for someone still sits with at least one of them where possible:
  // a chain of 13 cut once loses exactly one link.
  assert.equal(plan.stats.askers, 12);
  assert.equal(plan.stats.satisfied, 11);
  assert.ok(plan.flags.some((f) => f.kind === "unmet" && /is at table/.test(f.text)));
});

test("people who asked to avoid each other are never seated together", () => {
  // 0 and 1 are in one linked group, so packing seats them together; the swap step must separate them.
  const people = [
    person(0, [2, 3], [1]),
    person(1, [2, 3]),
    person(2, [0, 1]),
    person(3, [0, 1]),
    ...loners(4, 6),
  ];
  // 10 people, one table of 10 would force them together, so use tables of 5.
  const plan = makePlan(people, 5);
  assert.notEqual(tableOf(plan, 0), tableOf(plan, 1));
  assert.equal(plan.stats.avoidConflicts, 0);
  assert.equal(plan.flags.filter((f) => f.kind === "avoid_conflict").length, 0);
});

test("an avoid that can't be met is counted and flagged, not hidden", () => {
  // Only one table, so 0 and 1 must share it.
  const plan = makePlan([person(0, [], [1]), person(1)], 10);
  assert.equal(plan.stats.avoidConflicts, 1);
  assert.match(plan.flags.find((f) => f.kind === "avoid_conflict")!.text, /P0 asked not to sit with P1, but both are at table 1/);
});

test("unmatched names are unmet with the reason; unmatched avoids are flagged", () => {
  const extra: NameMatch[] = [
    { typed: "Grace", kind: "want", status: "ambiguous", matchedEmail: null },
    { typed: "Zed", kind: "want", status: "not_found", matchedEmail: null },
    { typed: "Old", kind: "want", status: "matched", matchedEmail: "gone@x" },
    { typed: "Cy", kind: "avoid", status: "not_found", matchedEmail: null },
  ];
  const p0 = person(0, [], [], extra);
  p0.wantWith.push("Unchecked Name"); // no match entry at all, e.g. AI was down
  const plan = makePlan([p0, ...loners(1, 4)], 10);
  const unmet = plan.flags.find((f) => f.kind === "unmet")!.text;
  assert.match(unmet, /P0 \(table 1\) isn't seated with anyone they asked for/);
  assert.match(unmet, /“Grace” could be several people/);
  assert.match(unmet, /“Zed” hadn't signed up when they asked/);
  assert.match(unmet, /“Old” is no longer signed up/);
  assert.match(unmet, /“Unchecked Name” wasn't checked/);
  assert.match(plan.flags.find((f) => f.kind === "avoid_unmatched")!.text, /asked to avoid “Cy”/);
  assert.equal(plan.stats.askers, 1);
  assert.equal(plan.stats.satisfied, 0);
});

test("pairs all stay together at small tables", () => {
  // Five pairs and ten loners into tables of 4: every asker should be satisfied.
  const pairs = Array.from({ length: 5 }, (_, k) => [person(2 * k, [2 * k + 1]), person(2 * k + 1, [2 * k])]).flat();
  const plan = makePlan([...pairs, ...loners(10, 10)], 4);
  assert.equal(plan.stats.satisfied, 10);
  for (let k = 0; k < 5; k++) assert.ok(together(plan, 2 * k, 2 * k + 1));
});

test("same input gives the same plan", () => {
  const people = Array.from({ length: 60 }, (_, i) => person(i, i % 4 ? [i - 1] : [], i % 13 === 5 ? [i + 7 < 60 ? i + 7 : 0] : []));
  assert.deepEqual(makePlan(people, 10), makePlan(people, 10));
});

test("200 people with requests plan quickly and keep the aim", () => {
  // Groups of varied size, chained by requests to the previous member.
  const sizes = [4, 2, 6, 1, 3, 5, 2, 1, 8, 3, 4, 1, 2, 13, 5, 3, 1, 6, 2, 4, 1, 3, 7, 2, 1];
  const people: PlanPerson[] = [];
  for (let g = 0; people.length < 200; g++) {
    const size = Math.min(sizes[g % sizes.length], 200 - people.length);
    const start = people.length;
    for (let k = 0; k < size; k++) people.push(person(start + k, k > 0 ? [start + k - 1] : []));
  }
  const t0 = performance.now();
  const plan = makePlan(people, 10);
  const ms = performance.now() - t0;
  assert.ok(ms < 1000, `took ${ms.toFixed(0)}ms`);
  assert.equal(plan.tables.flat().length, 200);
  assert.ok(plan.stats.satisfied / plan.stats.askers >= 0.9, `${plan.stats.satisfied}/${plan.stats.askers}`);
});

test("picked names link through the invite list, even when the friend signed up later", () => {
  const invitees = [
    { key: "bob@dept.x", name: "Robert Tan", email: "bob@dept.x" },
    { key: "name:cy ong", name: "Cy Ong", email: null },
    { key: "name:dee lim", name: "Dee Lim", email: null },
    { key: "name:no show", name: "No Show", email: null },
  ];
  const picked = (typed: string, key: string, kind: "want" | "avoid" = "want"): NameMatch => ({ typed, kind, status: "picked", matchedEmail: null, inviteeKey: key });
  const people: PlanPerson[] = [
    // Ann picked Robert before he signed up, Cy, and someone who never signed up.
    { email: "ann@x", name: "Ann Lee", wantWith: ["Robert Tan", "Cy Ong", "No Show"], avoid: ["Dee Lim"],
      matches: [picked("Robert Tan", "bob@dept.x"), picked("Cy Ong", "name:cy ong"), picked("No Show", "name:no show"), picked("Dee Lim", "name:dee lim", "avoid")] },
    // Robert signed up with his department email but typed his own name: linked by email.
    { email: "bob@dept.x", name: "Bob", wantWith: [], avoid: [], matches: [] },
    // Cy picked themselves.
    { email: "cy.home@x", name: "Cy Ong", selfKey: "name:cy ong", wantWith: [], avoid: [], matches: [] },
    // Dee didn't pick, but is the only sign-up with exactly that name.
    { email: "dee@x", name: "Dee Lim", wantWith: [], avoid: [], matches: [] },
    ...loners(10, 6),
  ];
  const plan = makePlan(people, 5, { invitees });
  const t = (e: string) => plan.tables.findIndex((tb) => tb.some((s) => s.email === e));
  assert.equal(t("ann@x"), t("bob@dept.x"));
  assert.equal(t("ann@x"), t("cy.home@x"));
  assert.notEqual(t("ann@x"), t("dee@x"), "avoid via the invite list is respected");
  assert.equal(plan.stats.satisfied, 1);
  const unmet = plan.flags.find((f) => f.kind === "unmet")!.text;
  assert.match(unmet, /“No Show” hasn't signed up/);
  assert.ok(!plan.flags.some((f) => f.kind === "avoid_unmatched"), "picked avoids need no flag");
});

test("two sign-ups picking the same invitee as themselves are flagged", () => {
  const invitees = [{ key: "name:ann lee", name: "Ann Lee", email: null }];
  const people: PlanPerson[] = [
    { email: "ann1@x", name: "Ann Lee", selfKey: "name:ann lee", wantWith: [], avoid: [], matches: [] },
    { email: "ann2@x", name: "Ann Lee", selfKey: "name:ann lee", wantWith: [], avoid: [], matches: [] },
  ];
  const f = makePlan(people, 10, { invitees }).flags.find((x) => x.kind === "duplicate")!;
  assert.match(f.text, /Ann Lee <ann1@x> \(table 1\) and Ann Lee <ann2@x> \(table 1\) both signed up as Ann Lee/);
});

test("annealing seats people a swap-by-swap search gets stuck on", () => {
  // Four chains (7, 6, 4 and 5 people) into tables of 10, 10 and 2. Swapping one person at a
  // time stops at 16 of 18 askers satisfied; moving several people at once reaches 17.
  const wants = [[], [0], [1], [2], [0], [4], [5], [], [7], [8], [9], [8], [11], [], [13], [14], [15], [], [17], [18], [19], [20]];
  const plan = makePlan(wants.map((w, i) => person(i, w)), 10);
  assert.deepEqual(plan.tables.map((t) => t.length), [10, 10, 2]);
  assert.equal(plan.stats.askers, 18);
  assert.equal(plan.stats.satisfied, 17);
});

test("many avoids, including inside groups: never seated together, tables stay full", () => {
  // 120 people in chains of 6, each avoiding someone two places back in their own chain
  // and someone in the next chain.
  const people = Array.from({ length: 120 }, (_, i) => {
    const k = i % 6;
    return person(i, k > 0 ? [i - 1] : [], [...(k >= 2 ? [i - 2] : []), (i + 6) % 120]);
  });
  const plan = makePlan(people, 10);
  assert.deepEqual(plan.tables.map((t) => t.length), Array(12).fill(10));
  assert.equal(plan.stats.avoidConflicts, 0);
  assert.deepEqual(makePlan(people, 10), plan);
});
