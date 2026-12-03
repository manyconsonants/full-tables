import { test } from "node:test";
import assert from "node:assert/strict";
import { countLine, isValidEmail, normaliseEmail, tablesNeeded, validateSettings } from "../src/core.ts";

test("tablesNeeded rounds up so the remainder gets its own table", () => {
  assert.equal(tablesNeeded(0), 0);
  assert.equal(tablesNeeded(1), 1);
  assert.equal(tablesNeeded(10), 1);
  assert.equal(tablesNeeded(11), 2);
  assert.equal(tablesNeeded(187), 19);
  assert.equal(tablesNeeded(200), 20);
  assert.equal(tablesNeeded(13, 6), 3);
});

test("tablesNeeded rejects a nonsense table size", () => {
  assert.throws(() => tablesNeeded(5, 0), RangeError);
  assert.throws(() => tablesNeeded(5, 2.5), RangeError);
});

test("countLine matches the brief's wording", () => {
  assert.equal(countLine(187), "187 signed up, 19 tables needed");
  assert.equal(countLine(0), "0 signed up, 0 tables needed");
  assert.equal(countLine(7), "7 signed up, 1 table needed");
});

test("normaliseEmail treats case and surrounding spaces as the same person", () => {
  assert.equal(normaliseEmail("  Ann.Lee@Example.COM "), "ann.lee@example.com");
  assert.equal(normaliseEmail("ann@x.com"), normaliseEmail("ANN@X.COM"));
});

test("isValidEmail", () => {
  assert.ok(isValidEmail("ann@example.com"));
  assert.ok(isValidEmail(" ann@example.com "));
  assert.ok(!isValidEmail("ann"));
  assert.ok(!isValidEmail("ann@example"));
  assert.ok(!isValidEmail("a nn@example.com"));
});

const good = { tableSize: "10", signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" };

test("validateSettings accepts good input", () => {
  assert.deepEqual(validateSettings(good), {
    ok: true,
    value: { tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" },
  });
});

test("validateSettings rejects bad table sizes", () => {
  for (const tableSize of ["", "1", "0", "-3", "9.5", "ten"]) {
    const r = validateSettings({ ...good, tableSize });
    assert.equal(r.ok, false, `tableSize ${JSON.stringify(tableSize)}`);
    if (!r.ok) assert.ok(r.errors.tableSize);
  }
});

test("validateSettings requires both deadlines as real dates", () => {
  const r = validateSettings({ tableSize: "10" });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(r.errors.signupDeadline);
    assert.ok(r.errors.reviewDeadline);
  }
  const bad = validateSettings({ ...good, signupDeadline: "2027-02-30T18:00" });
  assert.equal(bad.ok, false);
});

test("validateSettings requires the review deadline after the sign-up deadline", () => {
  for (const reviewDeadline of ["2027-01-10T18:00", "2027-01-09T09:00"]) {
    const r = validateSettings({ ...good, reviewDeadline });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.errors.reviewDeadline ?? "", /after the sign-up deadline/);
  }
});

import { MAX_SIT_WITH, parseNames, signupStatus, validateSignup } from "../src/core.ts";

test("parseNames: one per line, tidied, no blanks or repeats", () => {
  assert.deepEqual(parseNames("  Bob  Tan \n\nann lee\r\nAnn Lee\n  \nCy"), ["Bob Tan", "ann lee", "Cy"]);
  assert.deepEqual(parseNames(""), []);
});

test("validateSignup accepts a good sign-up and normalises the email", () => {
  const r = validateSignup({ name: " Ann  Lee ", email: " Ann@Example.com ", wantWith: "Bob\nCy", avoid: "" });
  assert.deepEqual(r, { ok: true, value: { name: "Ann Lee", email: "ann@example.com", wantWith: ["Bob", "Cy"], avoid: [] } });
});

test("validateSignup: name and email are required, tablemates are optional", () => {
  const r = validateSignup({});
  assert.equal(r.ok, false);
  if (!r.ok) assert.deepEqual(Object.keys(r.errors).sort(), ["email", "name"]);
});

test("validateSignup caps sit-with names at 9", () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `Person ${i}`).join("\n");
  assert.equal(validateSignup({ name: "A", email: "a@x.com", wantWith: names(MAX_SIT_WITH) }).ok, true);
  const r = validateSignup({ name: "A", email: "a@x.com", wantWith: names(MAX_SIT_WITH + 1) });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.wantWith ?? "", /up to 9/);
});

test("validateSignup refuses the same name in both lists", () => {
  const r = validateSignup({ name: "A", email: "a@x.com", wantWith: "Bob Tan", avoid: "bob tan" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.avoid ?? "", /both lists/);
});

test("signupStatus: closed after the sign-up deadline", () => {
  const s = { tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" };
  assert.equal(signupStatus(null, new Date()), "not_set_up");
  assert.equal(signupStatus(s, new Date("2027-01-10T17:59")), "open");
  assert.equal(signupStatus(s, new Date("2027-01-10T18:00")), "open");
  assert.equal(signupStatus(s, new Date("2027-01-10T18:01")), "closed");
});
