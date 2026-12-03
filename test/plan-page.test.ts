import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { openStore, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";

let server: Server;
let store: Store;
let page: string;
let origin: string;
let clock = new Date("2027-01-05T12:00");

before(async () => {
  store = openStore(":memory:");
  server = createServer(createApp(store, { checkSignup: createChecker(null), now: () => clock }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  page = `${origin}/organiser/${store.organiserKey()}/plan`;
});
after(() => server.close());

const makePlan = () => fetch(page, { method: "POST", redirect: "manual" });
const matched = (typed: string, email: string) => ({ typed, kind: "want" as const, status: "matched" as const, matchedEmail: email });

test("plan page needs the organiser key", async () => {
  assert.equal((await fetch(`${origin}/organiser/wrong/plan`)).status, 404);
  assert.equal((await fetch(`${origin}/organiser/wrong/plan`, { method: "POST" })).status, 404);
});

test("before setup there's nothing to plan", async () => {
  const html = await (await fetch(page)).text();
  assert.match(html, /Set up the event first/);
  assert.equal((await makePlan()).status, 303);
  assert.equal(store.getPlan(), null);
});

test("make plan while sign-up is open: warning, tables, stats, flags", async () => {
  store.saveSettings({ tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" });
  store.upsertResponse({ email: "ann@x.com", name: "Ann Lee", wantWith: ["Bob"], matches: [matched("Bob", "bob@x.com")] });
  store.upsertResponse({ email: "bob@x.com", name: "Bob Tan" });
  store.upsertResponse({ email: "cy@x.com", name: "Cy Ong", wantWith: ["Grace"], matches: [{ typed: "Grace", kind: "want", status: "ambiguous", matchedEmail: null }] });
  for (let i = 0; i < 9; i++) store.upsertResponse({ email: `g${i}@x.com`, name: `Guest ${i}` });

  assert.match(await (await fetch(page)).text(), /Sign-up is still open until/);
  const r = await makePlan();
  assert.equal(r.status, 303);
  const html = await (await fetch(origin + r.headers.get("location"))).text();
  assert.match(html, /<strong>12<\/strong> seated at <strong>2<\/strong> tables of 10 \(last table 2\)/);
  assert.match(html, /<strong>50%<\/strong> of the 2 people who asked for someone sit with at least one of them/);
  assert.match(html, /Below the aim/);
  assert.match(html, /Avoid conflicts: <strong class="good">0<\/strong>/);
  assert.match(html, /Table 1/);
  assert.match(html, /Table 2/);
  assert.match(html, /Cy Ong \(table \d\) isn&#39;t seated with anyone they asked for: “Grace” could be several people/);
  assert.match(html, /Make plan again/);
  // Flagged tables are listed near the top with links, and their cards say how many flags they have.
  assert.match(html, /<h2 id="flags-title">Flags: \d+ flags? at \d+ tables?<\/h2>/);
  assert.match(html, /<a href="#table-\d">Table \d<\/a>/);
  assert.match(html, /<span class="badge">\d flags?<\/span>/);
  // Each table is drawn as its seats (decorative; the text says the same), and flags are grouped by kind.
  assert.match(html, /<svg class="table-drawing"[^>]*aria-hidden="true"/);
  assert.match(html, /2 people · 8 empty seats/);
  assert.match(html, /<summary><strong>Not seated with anyone they asked for<\/strong> <span class="count-pill">\d+<\/span><\/summary>/);
  assert.match(html, /<li class="flagged">Cy Ong<span class="sr-only"> \(flagged\)<\/span><\/li>/);
});

test("new sign-ups after the plan are pointed out, and making it again includes them", async () => {
  clock = new Date("2027-01-06T12:00");
  store.upsertResponse({ email: "late@x.com", name: "Late Comer" }, clock);
  assert.match(await (await fetch(page)).text(), /1 sign-up was added or changed since this plan was made/);
  await makePlan();
  const html = await (await fetch(page)).text();
  assert.doesNotMatch(html, /added or changed since/);
  assert.match(html, /<strong>13<\/strong> seated/);
});

test("after the deadline there's no open-sign-up warning", async () => {
  clock = new Date("2027-01-11T09:00");
  assert.doesNotMatch(await (await fetch(page)).text(), /still open/);
});
