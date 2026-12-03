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
  // Without JavaScript every sit-with box is there; the script trims empty ones to 3 (and avoid to 1).
  assert.equal(html.match(/type="text" name="want"/g)?.length, 9);
  assert.equal(html.match(/type="text" name="avoid"/g)?.length, 3);
  assert.match(html, /suggest names from the invite list/);
  // Labels: a real label for your name, a legend per list, and each box numbered.
  assert.match(html, /<label for="name">Your name<\/label>/);
  assert.match(html, /<fieldset class="field" aria-describedby="want-hint">\s*<legend>Who do you want to sit with\?<\/legend>/);
  assert.match(html, /id="want-1" aria-label="Person 1 to sit with"/);
  assert.match(html, /id="want-9" aria-label="Person 9 to sit with"/);
  assert.match(html, /id="avoid-1" aria-label="Person 1 to avoid"/);
  assert.match(html, /\+ Add another person<span class="sr-only"> to sit with<\/span>/);
  assert.ok(!html.includes(`class="error-summary"`), "no error summary on a fresh form");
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
  // The done page shows back what was saved, with a way to fix it.
  assert.match(html, /Your table goes to<\/dt><dd><strong>ann\.personal@x\.com<\/strong>/);
  assert.match(html, /<li>Robert Tan<\/li><li>Zed Quill<\/li>/);
  assert.match(html, /1 person <span class="muted">\(only the organiser sees who\)/);
  assert.ok(!html.includes("Cy Ong"), "avoid names aren't shown back");
  assert.match(html, /<a href="\/signup">Wrong email, or want to change something\?<\/a>/);
  const ann =store.listResponses().find((r) => r.email === "ann.personal@x.com")!;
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
  // Errors are summarised at the top with links to the fields, and tied to each field.
  assert.match(html, /<title>Error: Sign up<\/title>/);
  assert.match(html, /<div class="error-summary" role="alert" tabindex="-1" autofocus>\s*<h2>Please fix these 3 things<\/h2>/);
  assert.match(html, /<a href="#name">Enter your name\.<\/a>/);
  assert.match(html, /<a href="#email">Enter a valid email address\.<\/a>/);
  assert.match(html, /<a href="#want-1">You can name up to 9/);
  assert.match(html, /id="name" aria-describedby="name-error" aria-invalid="true"/);
  assert.match(html, /id="email" [^>]*aria-describedby="email-hint email-error" aria-invalid="true"/);
  assert.match(html, /<fieldset class="field has-error" aria-describedby="want-hint want-error">/);
  assert.match(html, /<span class="error" id="want-error">/);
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

test("suggestions are announced through one status line, not every change in each box", async () => {
  const html = await (await fetch(`${origin}/signup`)).text();
  assert.match(html, /<p class="sr-only" role="status" id="sugg-status"><\/p>/);
  assert.ok(!/class="sugg" aria-live/.test(html), "suggestion areas aren't live regions themselves");
  assert.match(html, /role", "group"/, "chips are grouped");
  assert.match(html, /input\.focus\(\)/, "focus goes back to the name box after a pick");
});

test("the event name heads the sign-up form", async () => {
  const before = store.getSettings()!;
  store.saveSettings({ ...before, eventName: "Dept <dinner>" });
  const html = await (await fetch(`${origin}/signup`)).text();
  assert.match(html, /<title>Sign up: Dept &lt;dinner&gt;<\/title>/);
  assert.match(html, /<h1>Sign up for Dept &lt;dinner&gt;<\/h1>/);
  store.saveSettings(before);
});

test("the same person can't be signed up twice with different emails", async () => {
  clock = new Date("2027-01-05T12:00");
  checkReply = '{"possible_self": [], "names": []}';
  // Ann Lee signed up earlier as ann.personal@x.com. Someone else tries to sign up as Ann Lee.
  const r = await post([["name", "Ann Lee"], ["selfKey", "ann@dept.x"], ["email", "someone.else@x.com"]]);
  assert.equal(r.status, 409);
  assert.match(await r.text(), /Ann Lee has already signed up with another email, so they can&#39;t be signed up again/);
  assert.equal(store.listResponses().filter((x) => x.selfKey === "ann@dept.x").length, 1);
  // Typing the name without picking is caught the same way.
  assert.equal((await post([["name", "ann lee"], ["email", "third@x.com"]])).status, 409);
  // With her own email, Ann just updates her answers.
  assert.match(await (await post([["name", "Ann Lee"], ["selfKey", "ann@dept.x"], ["email", "ann.personal@x.com"]])).text(), /Answers updated/);
});

test("someone picked as a tablemate can still sign up themselves", async () => {
  clock = new Date("2027-01-05T12:00");
  checkReply = '{"possible_self": [], "names": []}';
  // Ann picked Robert Tan earlier; Robert hasn't filled in the form. Now he does, with his own email.
  const r = await post([["name", "Robert Tan"], ["selfKey", "bob@dept.x"], ["email", "rob.home@x.com"]]);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /You're signed up/);
});

test("a name not on the invite list can't be used for yourself", async () => {
  const r = await post([["name", "Zed Quill"], ["email", "zed@x.com"]]);
  assert.equal(r.status, 400);
  assert.match(await r.text(), /Pick your name from the invite list/);
});
