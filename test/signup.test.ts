import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { openStore, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";
import { createSuggester } from "../src/suggest.ts";

let server: Server;
let store: Store;
let origin: string;
let clock = new Date("2027-01-05T12:00");
// What the fake AI replies, by prompt type. null = AI fails.
let checkReply: string | null = null;
let suggestReply: string | null = null;
let aiCalls = 0;

before(async () => {
  store = openStore(":memory:");
  const complete = async (system: string) => {
    aiCalls++;
    const reply = system.includes("invite list") ? suggestReply : checkReply;
    if (reply === null) throw new Error("no AI");
    return reply;
  };
  server = createServer(createApp(store, {
    checkSignup: createChecker(complete, () => {}),
    suggester: createSuggester(complete, () => {}),
    aiLookupsPerMinute: 1000,
    now: () => clock,
  }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
  checkReply = null;
  suggestReply = null;
  aiCalls = 0;
  clock = new Date("2027-01-05T12:00");
});

const post = (fields: [string, string][]) =>
  fetch(`${origin}/signup`, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
const suggest = (q: string, field = "want", email = "") =>
  fetch(`${origin}/signup/suggest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q, field, email }) });

test("before setup the form and suggestions are closed", async () => {
  assert.match(await (await fetch(`${origin}/signup`)).text(), /isn't open yet/);
  assert.equal((await suggest("Robert")).status, 403);
  assert.match(await (await post([["name", "A"], ["email", "a@x.com"]])).text(), /isn't open yet/);
  assert.equal(store.countResponses(), 0);
});

test("form has name boxes for self, sit-with and avoid", async () => {
  store.saveSettings({ tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" });
  store.replaceInvitees([
    { key: "bob@dept.x", name: "Robert Tan", email: "bob@dept.x" },
    { key: "ann@dept.x", name: "Ann Lee", email: "ann@dept.x" },
    { key: "name:ann ng", name: "Ann Ng", email: null },
    { key: "name:cy ong", name: "Cy Ong", email: null },
  ]);
  const html = await (await fetch(`${origin}/signup`)).text();
  assert.match(html, /data-field="self"/);
  assert.equal(html.match(/type="text" name="want"/g)?.length, 3);
  assert.equal(html.match(/type="text" name="avoid"/g)?.length, 1);
  assert.match(html, /suggest names from the invite list/);
});

test("suggestions: obvious ones instantly, others from the AI, never emails", async () => {
  let r = await (await suggest("rob")).json();
  assert.deepEqual(r, { suggestions: [{ key: "bob@dept.x", name: "Robert Tan" }] });
  assert.equal(aiCalls, 0);

  suggestReply = '{"matches": ["i2", "i3"]}';
  r = await (await suggest("Annie")).json();
  assert.deepEqual(r.suggestions.map((s: { name: string }) => s.name), ["Ann Lee", "Ann Ng"]);
  assert.equal(aiCalls, 1);
  assert.ok(r.suggestions.every((s: { email?: string }) => s.email === undefined), "emails never sent to the browser");
});

test("picked and typed names: saved straight away, no warning page; typed names quietly matched", async () => {
  checkReply = '{"possible_self": [], "names": []}';
  const html = await (await post([
    ["name", "Ann Lee"], ["selfKey", "ann@dept.x"], ["email", "ann.personal@x.com"],
    ["want", "Robert Tan"], ["wantKey", "bob@dept.x"],
    ["want", "Zed Quill"], ["wantKey", ""],
    ["want", ""], ["wantKey", ""],
    ["avoid", "Cy Ong"], ["avoidKey", "name:cy ong"],
  ])).text();
  assert.match(html, /You're signed up/);
  const ann = store.listResponses().find((r) => r.email === "ann.personal@x.com")!;
  assert.equal(ann.selfKey, "ann@dept.x");
  assert.deepEqual(ann.wantWith, ["Robert Tan", "Zed Quill"]);
  assert.deepEqual(ann.matches, [
    { typed: "Robert Tan", kind: "want", status: "picked", matchedEmail: null, inviteeKey: "bob@dept.x" },
    { typed: "Zed Quill", kind: "want", status: "not_found", matchedEmail: null },
    { typed: "Cy Ong", kind: "avoid", status: "picked", matchedEmail: null, inviteeKey: "name:cy ong" },
  ]);
});

test("picking yourself when that invitee already signed up with another email: told before submitting", async () => {
  let r = await (await suggest("Ann Lee", "self", "someone.else@x.com")).json();
  assert.equal(r.suggestions[0].alreadySignedUp, true);
  r = await (await suggest("Ann Lee", "self", "ANN.personal@x.com")).json();
  assert.equal(r.suggestions[0].alreadySignedUp, false, "not when it's their own earlier sign-up");
  r = await (await suggest("Ann Lee", "want")).json();
  assert.equal(r.suggestions[0].alreadySignedUp, undefined);
});

test("AI failure never blocks a sign-up", async () => {
  checkReply = null;
  const html = await (await post([["name", "Cy Ong"], ["email", "cy@x.com"], ["want", "Somebody"]])).text();
  assert.match(html, /You're signed up/);
  assert.equal(store.listResponses().find((r) => r.email === "cy@x.com")!.matches[0].status, "unchecked");
});

test("same email again updates the row", async () => {
  checkReply = '{"possible_self": [], "names": []}';
  assert.match(await (await post([["name", "Cy Ong"], ["email", "CY@x.com"]])).text(), /Answers updated/);
  assert.equal(store.listResponses().filter((r) => r.email === "cy@x.com").length, 1);
});

test("invalid input is refused with messages and kept in the form, picks included", async () => {
  const fields: [string, string][] = [["name", ""], ["email", "nope"], ["want", "Robert Tan"], ["wantKey", "bob@dept.x"]];
  for (let i = 0; i < 9; i++) fields.push(["want", `P${i}`], ["wantKey", ""]);
  const r = await post(fields);
  assert.equal(r.status, 400);
  const html = await r.text();
  assert.match(html, /Enter your name/);
  assert.match(html, /valid email/);
  assert.match(html, /up to 9 people/);
  assert.match(html, /value="nope"/);
  assert.match(html, /name="want" value="Robert Tan"[\s\S]*?name="wantKey" value="bob@dept.x"[\s\S]*?On the invite list/);
});

test("after the sign-up deadline the form and suggestions are closed", async () => {
  clock = new Date("2027-01-10T18:01");
  const before = store.countResponses();
  assert.match(await (await fetch(`${origin}/signup`)).text(), /Sign-up has closed/);
  assert.equal((await post([["name", "Late"], ["email", "late@x.com"]])).status, 410);
  assert.equal((await suggest("Robert")).status, 403);
  assert.equal(store.countResponses(), before);
});

test("names are escaped when the form is shown again", async () => {
  const html = await (await post([["name", "<img src=x onerror=alert(1)>"], ["email", "bad"]])).text();
  assert.ok(!html.includes("<img src=x"));
  assert.match(html, /&lt;img/);
});
