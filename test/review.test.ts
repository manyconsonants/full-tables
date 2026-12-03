import { test } from "node:test";
import assert from "node:assert/strict";
import { changeWindowOpen, firstSendCheck } from "../src/review.ts";
import type { Plan } from "../src/planner.ts";

const settings = { tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-14T18:00" };
const plan = (avoidConflicts = 0): Plan => ({
  tableSize: 10, tables: [[{ email: "a@x.com", name: "Ann" }]], flags: [],
  stats: { people: 1, tables: 1, askers: 0, satisfied: 0, avoidConflicts },
});
const local = (s: string) => new Date(s); // same reading as the deadlines

test("change window: open from sending until the review deadline, closed before sending", () => {
  assert.equal(changeWindowOpen(settings, null, local("2027-01-12T10:00")), false);
  assert.equal(changeWindowOpen(settings, "x", local("2027-01-12T10:00")), true);
  assert.equal(changeWindowOpen(settings, "x", local("2027-01-14T18:00")), true);
  assert.equal(changeWindowOpen(settings, "x", local("2027-01-14T18:01")), false);
  assert.equal(changeWindowOpen(null, "x", local("2027-01-12T10:00")), false);
});

test("first send: clear when there's a plan, no conflicts, and 2+ days to the review deadline", () => {
  assert.deepEqual(firstSendCheck({ plan: plan(), settings, changedSince: 0, now: local("2027-01-11T09:00") }), { blockers: [], warnings: [] });
});

test("first send is blocked with no plan, no setup, or avoid conflicts", () => {
  const now = local("2027-01-11T09:00");
  assert.match(firstSendCheck({ plan: null, settings, changedSince: 0, now }).blockers.join(), /Make a plan first/);
  assert.match(firstSendCheck({ plan: plan(), settings: null, changedSince: 0, now }).blockers.join(), /Set up the event/);
  assert.match(firstSendCheck({ plan: plan(2), settings, changedSince: 0, now }).blockers.join(), /2 avoid conflicts/);
});

test("first send is blocked once the review deadline has passed", () => {
  const c = firstSendCheck({ plan: plan(), settings, changedSince: 0, now: local("2027-01-15T09:00") });
  assert.match(c.blockers.join(), /review deadline has passed/);
});

test("a window shorter than 2 days, or sign-ups since the plan, only warn", () => {
  const c = firstSendCheck({ plan: plan(), settings, changedSince: 3, now: local("2027-01-13T18:00") });
  assert.deepEqual(c.blockers, []);
  assert.match(c.warnings[0], /only 24 hours to ask for a change/);
  assert.match(c.warnings[1], /3 sign-ups were added or changed/);
});
