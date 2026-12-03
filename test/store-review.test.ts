import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/store.ts";
import type { Plan } from "../src/planner.ts";

const t0 = new Date("2027-01-01T10:00:00Z");
const plan = (names: string[]): Plan => ({
  tableSize: 10,
  tables: [names.map((n) => ({ email: `${n}@x.com`, name: n }))],
  flags: [],
  stats: { people: names.length, tables: 1, askers: 0, satisfied: 0, avoidConflicts: 0 },
});

test("a sent plan is locked: it can't be sent twice or replaced", () => {
  const s = openStore(":memory:");
  assert.equal(s.markPlanSent(t0), false, "nothing to send yet");
  s.savePlan(plan(["ann"]), t0);
  assert.equal(s.getPlan()!.sentAt, null);
  assert.equal(s.markPlanSent(t0), true);
  assert.equal(s.getPlan()!.sentAt, t0.toISOString());
  assert.equal(s.markPlanSent(t0), false);
  assert.throws(() => s.savePlan(plan(["bo"])), /sent/);
  assert.equal(s.getPlan()!.plan.tables[0][0].name, "ann");
});

test("each person has one stable, unguessable token that leads back to them", () => {
  const s = openStore(":memory:");
  const a = s.tokenFor("ann@x.com");
  assert.equal(s.tokenFor("ann@x.com"), a);
  assert.notEqual(s.tokenFor("bo@x.com"), a);
  assert.ok(a.length >= 24);
  assert.equal(s.emailForToken(a), "ann@x.com");
  assert.equal(s.emailForToken("nope"), null);
});

test("change requests are kept in order, open, with blank text refused", () => {
  const s = openStore(":memory:");
  s.addChangeRequest("ann@x.com", "  Please seat me with Bo  ", t0);
  s.addChangeRequest("bo@x.com", "Near the door?", t0);
  assert.throws(() => s.addChangeRequest("bo@x.com", "   "));
  const list = s.listChangeRequests();
  assert.deepEqual(list.map((r) => [r.email, r.text, r.status]), [
    ["ann@x.com", "Please seat me with Bo", "open"],
    ["bo@x.com", "Near the door?", "open"],
  ]);
});

test("outbox keeps messages and their delivery status", () => {
  const s = openStore(":memory:");
  s.queueMessages([
    { kind: "first", email: "ann@x.com", subject: "S", body: "B" },
    { kind: "first", email: "bo@x.com", subject: "S", body: "B" },
  ], t0);
  const [a, b] = s.listOutbox();
  assert.equal(a.status, "queued");
  s.markMessage(a.id, "sent", null, t0);
  s.markMessage(b.id, "failed", "bounced");
  assert.deepEqual(s.listOutbox({ status: "failed" }).map((m) => [m.email, m.error]), [["bo@x.com", "bounced"]]);
  assert.equal(s.listOutbox({ status: "sent" })[0].sentAt, t0.toISOString());
});
