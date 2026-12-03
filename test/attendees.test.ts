import { test } from "node:test";
import assert from "node:assert/strict";
import { attendingPeople } from "../src/attendees.ts";
import type { Invitee } from "../src/invitees.ts";
import type { NameMatch, Response } from "../src/store.ts";
import { makePlan } from "../src/planner.ts";

const invitees: Invitee[] = [
  { key: "ann@dept.x", name: "Ann Lee", email: "ann@dept.x" },
  { key: "vince@dept.x", name: "Vincent Kumar", email: "vince@dept.x" },
  { key: "name:cy ong", name: "Cy Ong", email: null },
  { key: "dee@dept.x", name: "Dee Lim", email: "dee@dept.x" },
];
const pick = (inv: Invitee, kind: "want" | "avoid" = "want"): NameMatch => ({ typed: inv.name, kind, status: "picked", matchedEmail: null, inviteeKey: inv.key });
function resp(email: string, name: string, matches: NameMatch[] = [], selfKey: string | null = null, at = "2027-01-01T10:00:00.000Z"): Response {
  return {
    email, name, selfKey, matches, createdAt: at, updatedAt: at,
    wantWith: matches.filter((m) => m.kind === "want").map((m) => m.typed),
    avoid: matches.filter((m) => m.kind === "avoid").map((m) => m.typed),
  };
}

test("someone picked as a tablemate is attending, with who picked them", () => {
  const marcus = resp("marcus@x", "Marcus Wong", [pick(invitees[1]), pick(invitees[2])], null, "2027-01-02T10:00:00.000Z");
  const ann = resp("ann.home@x", "Ann Lee", [pick(invitees[1])], "ann@dept.x", "2027-01-03T10:00:00.000Z");
  const { people, picked } = attendingPeople([marcus, ann], invitees);
  assert.deepEqual(people.map((p) => p.name), ["Marcus Wong", "Ann Lee", "Vincent Kumar", "Cy Ong"]);
  assert.deepEqual(picked.map((p) => [p.email, p.selfKey, p.pickedBy, p.hasEmail]), [
    ["vince@dept.x", "vince@dept.x", ["Marcus Wong", "Ann Lee"], true],
    ["name:cy ong", "name:cy ong", ["Marcus Wong"], false],
  ]);
  assert.equal(picked[0].createdAt, "2027-01-02T10:00:00.000Z", "attending since first picked");
  assert.equal(picked[0].updatedAt, "2027-01-03T10:00:00.000Z", "changes when a picker changes");
});

test("a picked person who fills in the form themselves is counted once", () => {
  const marcus = resp("marcus@x", "Marcus Wong", [pick(invitees[1])]);
  // By picking themselves:
  const vince1 = resp("v.home@x", "Vincent Kumar", [], "vince@dept.x");
  assert.deepEqual(attendingPeople([marcus, vince1], invitees).people.map((p) => p.email), ["marcus@x", "v.home@x"]);
  // By signing up with their invite-list email, without picking:
  const vince2 = resp("vince@dept.x", "Vince", []);
  assert.deepEqual(attendingPeople([marcus, vince2], invitees).people.map((p) => p.email), ["marcus@x", "vince@dept.x"]);
});

test("picking someone to avoid doesn't sign them up, and nobody picked means nobody added", () => {
  const marcus = resp("marcus@x", "Marcus Wong", [pick(invitees[3], "avoid")]);
  assert.deepEqual(attendingPeople([marcus], invitees).picked, []);
  // The picker changes their answers: the picked person drops off.
  assert.deepEqual(attendingPeople([resp("marcus@x", "Marcus Wong")], invitees).picked, []);
});

test("picks of people no longer on the invite list are ignored", () => {
  const marcus = resp("marcus@x", "Marcus Wong", [{ typed: "Gone", kind: "want", status: "picked", matchedEmail: null, inviteeKey: "gone@dept.x" }]);
  assert.deepEqual(attendingPeople([marcus], invitees).picked, []);
});

test("the plan seats picked people with whoever picked them", () => {
  const marcus = resp("marcus@x", "Marcus Wong", [pick(invitees[1])]);
  const others = Array.from({ length: 12 }, (_, i) => resp(`p${i}@x`, `P${i}`));
  const { people } = attendingPeople([marcus, ...others], invitees);
  const plan = makePlan(people, 7, { invitees });
  assert.equal(plan.stats.people, 14);
  const t = (e: string) => plan.tables.findIndex((tb) => tb.some((s) => s.email === e));
  assert.equal(t("marcus@x"), t("vince@dept.x"));
  assert.equal(plan.stats.satisfied, 1);
  assert.ok(!plan.flags.some((f) => /hasn't signed up/.test(f.text)));
});
