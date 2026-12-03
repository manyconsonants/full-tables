import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteeKey, parseCsv, parseInviteList } from "../src/invitees.ts";

test("parseCsv handles quotes, escaped quotes, commas, line breaks, CRLF and BOM", () => {
  const text = '﻿Name,Email\r\n"Tan, Robert",bob@x.com\r\n"Ann ""Annie"" Lee",ann@x.com\r\n"Multi\nLine",\r\n\r\n';
  assert.deepEqual(parseCsv(text), [
    ["Name", "Email"],
    ["Tan, Robert", "bob@x.com"],
    ['Ann "Annie" Lee', "ann@x.com"],
    ["Multi\nLine", ""],
    [""], // the blank line is kept so row numbers stay right
  ]);
});

test("invite list with a header: finds name and email columns among others", () => {
  const r = parseInviteList("Staff ID,Full Name,Team,E-mail\n1, Robert  Tan ,Ops,Bob@X.com\n2,Ann Lee,HR,\n");
  assert.equal(r.error, null);
  assert.deepEqual(r.invitees, [
    { key: "bob@x.com", name: "Robert Tan", email: "bob@x.com" },
    { key: "name:ann lee", name: "Ann Lee", email: null },
  ]);
  assert.deepEqual(r.problems, []);
});

test("invite list with first and last name columns", () => {
  const r = parseInviteList("First name,Last name\nRobert,Tan\nAnn,Lee\n");
  assert.deepEqual(r.invitees.map((i) => i.name), ["Robert Tan", "Ann Lee"]);
});

test("invite list without a header: names first, emails second if they look like emails", () => {
  assert.deepEqual(parseInviteList("Robert Tan,bob@x.com\nAnn Lee,ann@x.com\n").invitees.map((i) => i.email), ["bob@x.com", "ann@x.com"]);
  assert.deepEqual(parseInviteList("Robert Tan,Ops\nAnn Lee,HR\n").invitees.map((i) => [i.name, i.email]), [["Robert Tan", null], ["Ann Lee", null]]);
  assert.deepEqual(parseInviteList("Robert Tan\nAnn Lee").invitees.map((i) => i.name), ["Robert Tan", "Ann Lee"]);
});

test("problems are reported but don't stop the upload", () => {
  const r = parseInviteList("Name,Email\nRobert Tan,bob@x.com\n,nobody@x.com\n\nRobert Tan,BOB@x.com\nAnn Lee,not-an-email\nAnn Lee,ann2@x.com\n");
  assert.equal(r.error, null);
  assert.deepEqual(r.invitees.map((i) => i.key), ["bob@x.com", "name:ann lee", "ann2@x.com"]);
  assert.equal(r.problems.length, 4);
  assert.match(r.problems.join("\n"), /Row 5: Robert Tan is listed twice \(also row 2\)/);
  assert.match(r.problems.join("\n"), /Row 6: "not-an-email" isn't a valid email/);
  assert.match(r.problems.join("\n"), /1 row had no name/);
  assert.match(r.problems.join("\n"), /2 people are called "Ann Lee"/);
});

test("unusable files give a clear error", () => {
  assert.match(parseInviteList("").error ?? "", /empty/);
  assert.match(parseInviteList("Email,Team\na@x.com,Ops\n").error ?? "", /Couldn't find a name column/);
  assert.match(parseInviteList("Name\n\n").error ?? "", /No names/);
});

test("inviteeKey prefers email, else the tidied name", () => {
  assert.equal(inviteeKey("Robert Tan", " Bob@X.com "), "bob@x.com");
  assert.equal(inviteeKey("  Robert   TAN ", null), "name:robert tan");
});
