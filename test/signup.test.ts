import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { openStore, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";

let server: Server;
let store: Store;
let origin: string;
let clock = new Date("2027-01-05T12:00");
// What the fake AI replies; tests set it. null = AI not configured.
let aiReply: string | null = null;
// The JSON messages the fake AI received.
let aiCalls: { signed_up: { id: string; name: string }[] }[] = [];

before(async () => {
  store = openStore(":memory:");
  const checker = createChecker(async (_s, user) => {
    aiCalls.push(JSON.parse(user));
    if (aiReply === null) throw new Error("no AI");
    return aiReply;
  }, () => {});
  server = createServer(createApp(store, { checkSignup: checker, now: () => clock }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
  aiReply = null;
  aiCalls = [];
  clock = new Date("2027-01-05T12:00");
});

const post = (fields: Record<string, string>) =>
  fetch(`${origin}/signup`, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
const hidden = (html: string) => html.match(/name="token" value="([^"]+)"/)?.[1] ?? "";

test("before setup the form isn't open", async () => {
  const html = await (await fetch(`${origin}/signup`)).text();
  assert.match(html, /isn't open yet/);
  assert.match(await (await post({ name: "A", email: "a@x.com" })).text(), /isn't open yet/);
  assert.equal(store.countResponses(), 0);
});

test("setup opens the form", async () => {
  store.saveSettings({ tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" });
  const html = await (await fetch(`${origin}/signup`)).text();
  assert.match(html, /Who do you want to sit with\?/);
  assert.match(html, /name="email"/);
});

test("first sign-up: nobody to match, typed names flagged as not signed up yet", async () => {
  const r = await post({ name: "Robert Tan", email: "bob@example.com", wantWith: "Ann Lee" });
  const html = await r.text();
  assert.match(html, /Check before you sign up/);
  assert.match(html, /“Ann Lee” \(sit with\) hasn't signed up yet/);
  assert.equal(store.countResponses(), 0, "nothing saved before confirming");
  assert.equal(aiCalls.length, 0, "no AI call when nobody else has signed up");

  const done = await (await post({ action: "confirm", token: hidden(html) })).text();
  assert.match(done, /You're signed up/);
  assert.equal(store.countResponses(), 1);
  assert.equal(store.listResponses()[0].matches[0].status, "not_found");
});

test("clean sign-up with no flags saves straight away", async () => {
  aiReply = '{"possible_self": [], "names": [{"i": 0, "matches": ["p1"]}]}';
  const html = await (await post({ name: "Ann Lee", email: "ann@example.com", wantWith: "Bob Tan" })).text();
  assert.match(html, /You're signed up/);
  assert.equal(aiCalls.length, 1);
  assert.deepEqual(aiCalls[0].signed_up, [{ id: "p1", name: "Robert Tan" }]);
  const ann = store.listResponses().find((r) => r.email === "ann@example.com")!;
  assert.deepEqual(ann.matches, [{ typed: "Bob Tan", kind: "want", status: "matched", matchedEmail: "bob@example.com" }]);
});

test("possible duplicate and unclear names are shown to the signer, never other emails", async () => {
  // Same sign-up time, so rows are in sign-up order: p1 = Robert Tan, p2 = Ann Lee.
  aiReply = '{"possible_self": ["p2"], "names": [{"i": 0, "matches": ["p1", "p2"]}]}';
  const html = await (await post({ name: "Annie Lee", email: "annie.l@example.com", wantWith: "A" })).text();
  assert.match(html, /Someone named <strong>Ann Lee<\/strong> has already signed up/);
  assert.match(html, /“A” \(sit with\) could be Robert Tan or Ann Lee/);
  assert.ok(!html.includes("ann@example.com") && !html.includes("bob@example.com"));
  assert.equal(store.countResponses(), 2, "not saved yet");

  // Go back: form comes back filled in; the token is used up.
  const token = hidden(html);
  const back = await (await post({ action: "edit", token })).text();
  assert.match(back, /value="Annie Lee"/);
  assert.match(back, />A<\/textarea>/);
  const again = await (await post({ action: "confirm", token })).text();
  assert.match(again, /took too long/);
  assert.equal(store.countResponses(), 2);
});

test("AI failure never blocks a sign-up", async () => {
  aiReply = null; // checker throws
  const html = await (await post({ name: "Cy Ong", email: "cy@example.com", wantWith: "Nobody Known" })).text();
  assert.match(html, /You're signed up/);
  assert.equal(store.listResponses().find((r) => r.email === "cy@example.com")!.matches[0].status, "unchecked");
});

test("same email again updates the row and is excluded from its own duplicate check", async () => {
  aiReply = '{"possible_self": [], "names": []}';
  const html = await (await post({ name: "Cy Ong", email: "CY@example.com" })).text();
  assert.match(html, /Answers updated/);
  assert.ok(!JSON.stringify(aiCalls[0]).includes("Cy Ong\"}"), "own row not sent as someone else");
  assert.equal(store.listResponses().filter((r) => r.email === "cy@example.com").length, 1);
});

test("invalid input is refused with messages and kept in the form", async () => {
  const r = await post({ name: "", email: "nope", wantWith: Array.from({ length: 10 }, (_, i) => `P${i}`).join("\n") });
  assert.equal(r.status, 400);
  const html = await r.text();
  assert.match(html, /Enter your name/);
  assert.match(html, /valid email/);
  assert.match(html, /up to 9 people/);
  assert.match(html, /value="nope"/);
});

test("after the sign-up deadline the form is closed", async () => {
  clock = new Date("2027-01-10T18:01");
  const before = store.countResponses();
  assert.match(await (await fetch(`${origin}/signup`)).text(), /Sign-up has closed/);
  const r = await post({ name: "Late", email: "late@example.com" });
  assert.equal(r.status, 410);
  assert.equal(store.countResponses(), before);
});

test("names are escaped on the check page", async () => {
  aiReply = '{"possible_self": [], "names": [{"i": 0, "matches": []}]}';
  const html = await (await post({ name: "X", email: "x@example.com", wantWith: "<img src=x onerror=alert(1)>" })).text();
  assert.ok(!html.includes("<img src=x"));
  assert.match(html, /&lt;img/);
});

test("candidate lists read naturally", async () => {
  const { orList } = await import("../src/views.ts");
  assert.equal(orList(["A"]), "A");
  assert.equal(orList(["A", "B"]), "A or B");
  assert.equal(orList(["A", "B", "C"]), "A, B or C");
  assert.equal(orList(["<b>"]), "&lt;b&gt;");
});
