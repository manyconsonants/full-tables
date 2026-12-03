import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTables, finalSendCheck, movePerson, resolveAvoids, whereIs, type Working } from "../src/review.ts";
import { finalPlanMessage, removedMessage } from "../src/messages.ts";
import type { PlanPerson } from "../src/planner.ts";

const seat = (n: string) => ({ email: `${n}@x.com`, name: n });
const person = (n: string, avoid: { typed: string; email?: string; key?: string }[] = []): PlanPerson => ({
  email: `${n}@x.com`, name: n, wantWith: [], avoid: avoid.map((a) => a.typed),
  matches: avoid.map((a) => a.key
    ? { typed: a.typed, kind: "avoid" as const, status: "picked" as const, matchedEmail: null, inviteeKey: a.key }
    : { typed: a.typed, kind: "avoid" as const, status: a.email ? "matched" as const : "not_found" as const, matchedEmail: a.email ?? null }),
});

test("resolveAvoids follows matched and picked names to people who signed up, and skips the rest", () => {
  const people = [
    person("ann", [{ typed: "Bo", email: "bo@x.com" }, { typed: "Zed" }, { typed: "Gone", email: "gone@x.com" }]),
    person("bo"),
    person("cy", [{ typed: "Ann Lee", key: "inv-ann" }]),
  ];
  const av = resolveAvoids(people, [{ key: "inv-ann", name: "ann", email: "ann@x.com" }]);
  assert.deepEqual([...av.get("ann@x.com")!], ["bo@x.com"]);
  assert.deepEqual([...av.get("cy@x.com")!], ["ann@x.com"]);
  assert.equal(av.has("bo@x.com"), false);
});

const avoids = new Map([["ann@x.com", new Set(["bo@x.com"])]]);
const start = (): Working => ({ tables: [[seat("ann"), seat("cy")], [seat("bo"), seat("di")]], removed: [] });
const everyone = ["ann", "bo", "cy", "di"].map(seat);

test("live check: counts against each table's seats, no conflicts, nobody unseated", () => {
  const c = checkTables(start(), 2, avoids, everyone);
  assert.deepEqual(c.tables, [{ table: 1, count: 2, seats: 2 }, { table: 2, count: 2, seats: 2 }]);
  assert.deepEqual(c.conflicts, []);
  assert.deepEqual(c.unseated, []);
  assert.equal(c.over, 0);
});

test("a table with fewer people than seats is fine; one with more blocks the final send", () => {
  const w: Working = { tables: [[seat("ann"), seat("cy"), seat("bo")], [seat("di")]], removed: [] };
  const c = checkTables(w, 2, new Map(), everyone);
  assert.equal(c.over, 1, "3 at a 2-seat table");
  const check = finalSendCheck(c, { openRequests: 0, windowOpenUntil: null });
  assert.deepEqual(check.blockers, ["1 table has more people than seats: move someone first."]);
  assert.deepEqual(check.warnings, [], "the short table isn't mentioned");
  const fine = checkTables({ tables: [[seat("ann"), seat("cy")], [seat("di")]], removed: [seat("bo")] }, 2, new Map(), everyone);
  assert.equal(fine.over, 0);
  assert.deepEqual(finalSendCheck(fine, { openRequests: 0, windowOpenUntil: null }).blockers, []);
});

test("a manual move updates counts and shows an avoid conflict straight away", () => {
  const r = movePerson(start(), seat("bo"), 1)!;
  assert.deepEqual(r.change, { email: "bo@x.com", name: "bo", from: 2, to: 1 });
  const c = checkTables(r.working, 2, avoids, everyone);
  assert.deepEqual(c.tables.map((t) => t.count), [3, 1]);
  assert.equal(c.over, 1);
  assert.deepEqual(c.conflicts.map((x) => [x.table, x.a.name, x.b.name]), [[1, "ann", "bo"]]);
  // Moving back clears it.
  const back = movePerson(r.working, seat("bo"), 2)!;
  assert.deepEqual(checkTables(back.working, 2, avoids, everyone).conflicts, []);
});

test("the conflict is found whichever of the two asked", () => {
  const w: Working = { tables: [[seat("bo"), seat("ann")]], removed: [] };
  assert.deepEqual(checkTables(w, 2, avoids, [seat("ann"), seat("bo")]).conflicts.map((x) => [x.a.name, x.b.name]), [["ann", "bo"]]);
});

test("moving to the same table changes nothing; a table that doesn't exist is refused", () => {
  assert.equal(movePerson(start(), seat("ann"), 1), null);
  assert.throws(() => movePerson(start(), seat("ann"), 3), RangeError);
  assert.throws(() => movePerson(start(), seat("ann"), 0), RangeError);
});

test("late sign-ups show as unseated until seated; removing someone keeps them for telling", () => {
  const late = [...everyone, seat("eve")];
  let w = start();
  assert.deepEqual(checkTables(w, 2, avoids, late).unseated.map((s) => s.name), ["eve"]);
  const seated = movePerson(w, seat("eve"), 2)!;
  assert.deepEqual(seated.change, { email: "eve@x.com", name: "eve", from: null, to: 2 });
  w = seated.working;
  assert.deepEqual(checkTables(w, 2, avoids, late).unseated, []);
  // Every table has 2 seats; eve made table 2 one over.
  assert.deepEqual(checkTables(w, 2, avoids, late).tables.map((t) => [t.count, t.seats]), [[2, 2], [3, 2]]);

  const gone = movePerson(w, seat("cy"), "remove")!;
  assert.deepEqual(gone.change, { email: "cy@x.com", name: "cy", from: 1, to: null });
  assert.equal(whereIs(gone.working, "cy@x.com"), "removed");
  assert.deepEqual(checkTables(gone.working, 2, avoids, late).unseated, [], "removed on purpose isn't unseated");
  assert.equal(movePerson(gone.working, seat("cy"), "remove"), null);
  // Putting them back.
  assert.equal(whereIs(movePerson(gone.working, seat("cy"), 1)!.working, "cy@x.com"), 1);
});

test("final send is blocked by avoid conflicts, anyone without a table, or a table over its seats; other things only warn", () => {
  const ok = checkTables(start(), 2, avoids, everyone);
  assert.deepEqual(finalSendCheck(ok, { openRequests: 0, windowOpenUntil: null }), { blockers: [], warnings: [] });

  const clash = checkTables(movePerson(start(), seat("bo"), 1)!.working, 2, avoids, everyone);
  const c1 = finalSendCheck(clash, { openRequests: 2, windowOpenUntil: "Sunday 6 December at 18:00" });
  assert.deepEqual(c1.blockers, ["1 avoid conflict: move someone first.", "1 table has more people than seats: move someone first."]);
  assert.match(c1.warnings.join("|"), /2 change requests are still open/);
  assert.match(c1.warnings.join("|"), /until Sunday 6 December at 18:00/);

  const late = checkTables(start(), 2, avoids, [...everyone, seat("eve")]);
  assert.deepEqual(finalSendCheck(late, { openRequests: 0, windowOpenUntil: null }).blockers, ["1 signed-up person has no table: seat or remove them first."]);
});

test("final message: table and tablemates; a changed table is pointed out", () => {
  const same = finalPlanMessage({ email: "a", name: "Ann", seating: { table: 2, tablemates: ["Bo"] }, firstTable: 2, requests: [] });
  assert.equal(same.kind, "final");
  assert.equal(same.subject, "Your final table: table 2");
  assert.match(same.body, /Here's your final table\. You're at table 2 with Bo\./);
  assert.doesNotMatch(same.body, /changed/);
  const moved = finalPlanMessage({ email: "a", name: "Ann", seating: { table: 5, tablemates: [] }, firstTable: 2, requests: [] });
  assert.match(moved.body, /changed from table 2 to table 5/);
});

test("final message answers each request: done, or not possible with the reason", () => {
  const m = finalPlanMessage({
    email: "a", name: "Ann", seating: { table: 2, tablemates: ["Bo"] }, firstTable: 2,
    requests: [
      { status: "not_possible", reason: "table 4 is full and moving someone out would split their group", text: "Table 4 please" },
      { status: "done", reason: null, text: "Away from the speakers" },
      { status: "open", reason: null, text: "ignored" },
    ],
  });
  assert.match(m.body, /You asked: "Table 4 please"\. Sorry, we couldn't do that: table 4 is full and moving someone out would split their group\. Your table is as above\./);
  assert.match(m.body, /"Away from the speakers"\. We've made that change\./);
  assert.doesNotMatch(m.body, /ignored/);
});

test("someone removed is told, not dropped silently", () => {
  const m = removedMessage({ email: "cy@x.com", name: "Cy" });
  assert.equal(m.email, "cy@x.com");
  assert.match(m.body, /no longer on the seating plan/);
  assert.match(m.body, /If that's a mistake, reply/);
});

test("final message punctuation reads cleanly, and a change they asked for isn't questioned", () => {
  const m = finalPlanMessage({
    email: "a", name: "Ann", seating: { table: 5, tablemates: [] }, firstTable: 2,
    requests: [{ status: "done", reason: null, text: "Could I sit with Grace?" }, { status: "not_possible", reason: "No room.", text: "Table 1" }],
  });
  assert.match(m.body, /changed from table 2 to table 5\.\n/);
  assert.doesNotMatch(m.body, /didn't expect/);
  assert.match(m.body, /You asked: "Could I sit with Grace\?" We've made that change\./);
  assert.match(m.body, /You asked: "Table 1"\. Sorry, we couldn't do that: No room\. Your table/);
});

test("net changes: moves that cancel out disappear, chains collapse to start and end", async () => {
  const { netChanges } = await import("../src/review.ts");
  const c = (name: string, from: number | null, to: number | null) => ({ email: `${name}@x.com`, name, from, to });
  assert.deepEqual(netChanges([c("Daniel", 19, 1), c("Daniel", 1, 19)]), [], "there and back");
  assert.deepEqual(netChanges([c("Daniel", 19, 1), c("Daniel", 1, 2)]), [c("Daniel", 19, 2)]);
  assert.deepEqual(
    netChanges([c("Ann", 3, 4), c("Eve", null, 5), c("Cy", 2, null), c("Ann", 4, 6), c("Cy", null, 2)]),
    [c("Ann", 3, 6), c("Eve", null, 5)],
    "Cy removed then put back is no change; most recently moved first",
  );
});
