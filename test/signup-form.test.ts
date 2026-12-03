import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSignupForm } from "../src/signup.ts";
import type { Invitee } from "../src/invitees.ts";

const invitees = new Map<string, Invitee>(
  [
    { key: "bob@x.com", name: "Robert Tan", email: "bob@x.com" },
    { key: "name:ann lee", name: "Ann Lee", email: null },
    { key: "cy@x.com", name: "Cy Ong", email: "cy@x.com" },
  ].map((i) => [i.key, i]),
);
const base = { name: "Ann Lee", email: " Ann@X.com ", selfKey: "", want: [], wantKeys: [], avoid: [], avoidKeys: [] };

test("picked names use the invitee's name and key; typed names are kept as typed", () => {
  const r = checkSignupForm({ ...base, selfKey: "name:ann lee", want: ["bob t", "  Zed   Quill "], wantKeys: ["bob@x.com", ""] }, invitees);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, {
    name: "Ann Lee",
    email: "ann@x.com",
    selfKey: "name:ann lee",
    want: [
      { typed: "Robert Tan", inviteeKey: "bob@x.com" },
      { typed: "Zed Quill", inviteeKey: null },
    ],
    avoid: [],
  });
});

test("unknown keys are treated as typed; blanks and repeats are dropped", () => {
  const r = checkSignupForm({ ...base, selfKey: "forged", want: ["Robert Tan", "", "Robert Tan", "zed", "Zed"], wantKeys: ["bob@x.com", "", "bob@x.com", "nope", ""] }, invitees);
  // A forged key is ignored; the typed name "Ann Lee" matches one invitee exactly, so that's who they are.
  assert.equal(r.value.selfKey, "name:ann lee");
  assert.deepEqual(r.value.want, [
    { typed: "Robert Tan", inviteeKey: "bob@x.com" },
    { typed: "zed", inviteeKey: null },
  ]);
});

test("name and email required; sit-with capped at 9", () => {
  const r = checkSignupForm({ want: Array.from({ length: 10 }, (_, i) => `P${i}`) }, invitees);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(r.errors.name && r.errors.email);
    assert.match(r.errors.want ?? "", /up to 9 people \(you named 10\)/);
  }
});

test("the same person in both lists is refused, by key or by name", () => {
  const byKey = checkSignupForm({ ...base, want: ["Robert Tan"], wantKeys: ["bob@x.com"], avoid: ["Robert Tan"], avoidKeys: ["bob@x.com"] }, invitees);
  assert.equal(byKey.ok, false);
  if (!byKey.ok) assert.match(byKey.errors.avoid ?? "", /Robert Tan is in both lists/);
  const byName = checkSignupForm({ ...base, want: ["zed"], avoid: ["ZED"] }, invitees);
  assert.equal(byName.ok, false);
});

test("errors keep what was entered so the form can be shown again", () => {
  const r = checkSignupForm({ ...base, email: "nope", want: ["Robert Tan"], wantKeys: ["bob@x.com"] }, invitees);
  assert.equal(r.ok, false);
  assert.equal(r.value.email, "nope");
  assert.deepEqual(r.value.want, [{ typed: "Robert Tan", inviteeKey: "bob@x.com" }]);
});

test("your own name must come from the invite list once there is one", () => {
  const notOnList = checkSignupForm({ ...base, name: "Zed Quill" }, invitees);
  assert.equal(notOnList.ok, false);
  if (!notOnList.ok) assert.match(notOnList.errors.name ?? "", /Pick your name from the invite list/);
  // Typed exactly as on the list (e.g. without JavaScript): counts as picking it.
  const typed = checkSignupForm({ ...base, name: " robert   TAN " }, invitees);
  assert.equal(typed.ok, true);
  assert.equal(typed.value.selfKey, "bob@x.com");
  assert.equal(typed.value.name, "Robert Tan");
  // No invite list yet: a typed name is fine.
  assert.equal(checkSignupForm({ ...base, name: "Zed Quill" }, new Map()).ok, true);
});

test("two invitees with the same name: you have to pick which one", () => {
  const twins = new Map(invitees);
  twins.set("ann2@x.com", { key: "ann2@x.com", name: "Ann Lee", email: "ann2@x.com" });
  const r = checkSignupForm({ ...base }, twins);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.name ?? "", /More than one Ann Lee/);
  assert.equal(checkSignupForm({ ...base, selfKey: "ann2@x.com" }, twins).value.selfKey, "ann2@x.com");
});
