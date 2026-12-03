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

test("manual edits are saved with a log entry, and refused before sending or after the final plan", () => {
  const s = openStore(":memory:");
  s.savePlan(plan(["ann", "bo"]), t0);
  const moved = { tables: [[{ email: "ann@x.com", name: "ann" }]], removed: [{ email: "bo@x.com", name: "bo" }] };
  const change = { email: "bo@x.com", name: "bo", from: 1, to: null };
  assert.throws(() => s.applySeatChange(moved, change), /hasn't been sent/);
  assert.deepEqual(s.getWorking(), { tables: plan(["ann", "bo"]).tables, removed: [] }, "the sent plan until the first edit");

  s.markPlanSent(t0);
  s.applySeatChange(moved, change, t0);
  assert.deepEqual(s.getWorking(), moved);
  assert.deepEqual(s.listSeatLog(), [{ id: 1, at: t0.toISOString(), email: "bo@x.com", name: "bo", from: 1, to: null }]);
  assert.equal(s.getPlan()!.plan.tables[0].length, 2, "the sent plan itself is kept as it was");

  assert.equal(s.markFinalSent(t0), true);
  assert.equal(s.markFinalSent(t0), false);
  assert.equal(s.getPlan()!.finalAt, t0.toISOString());
  assert.throws(() => s.applySeatChange(moved, change), /final plan has been sent/);
});

test("a request marked not possible needs a reason; it can be reopened", () => {
  const s = openStore(":memory:");
  const id = s.addChangeRequest("ann@x.com", "Table 4?", t0);
  assert.throws(() => s.setRequestStatus(id, "not_possible", "  "), /Say why/);
  s.setRequestStatus(id, "not_possible", " Table 4 is full ", t0);
  assert.deepEqual(
    (({ status, reason, resolvedAt }) => ({ status, reason, resolvedAt }))(s.listChangeRequests()[0]),
    { status: "not_possible", reason: "Table 4 is full", resolvedAt: t0.toISOString() },
  );
  s.setRequestStatus(id, "open");
  assert.deepEqual([s.listChangeRequests()[0].status, s.listChangeRequests()[0].reason], ["open", null]);
  s.setRequestStatus(id, "done", "ignored");
  assert.deepEqual([s.listChangeRequests()[0].status, s.listChangeRequests()[0].reason], ["done", null]);
  assert.equal(s.setRequestStatus(999, "done"), false);
});
