import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { openStore, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";

let server: Server;
let store: Store;
let origin: string;
let page: string;

before(async () => {
  store = openStore(":memory:");
  server = createServer(createApp(store, { checkSignup: createChecker(null), now: () => new Date("2027-01-05T12:00") }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  page = `${origin}/organiser/${store.organiserKey()}`;
});
after(() => server.close());

const post = (url: string, fields: Record<string, string>) =>
  fetch(url, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });

test("wrong or missing key gets 404 and no data", async () => {
  for (const path of ["/organiser", "/organiser/wrong", `/organiser/${store.organiserKey()}x`]) {
    const r = await fetch(origin + path);
    assert.equal(r.status, 404, path);
  }
  const r = await post(`${origin}/organiser/wrong/settings`, { tableSize: "10" });
  assert.equal(r.status, 404);
});

test("fresh event shows defaults and an empty count", async () => {
  const html = await (await fetch(page)).text();
  assert.match(html, /Not set up yet/);
  assert.match(html, /name="tableSize" type="number" value="10"/);
  assert.match(html, /0 signed up, 0 tables needed/);
});

test("bad settings are refused with messages and not saved", async () => {
  const r = await post(`${page}/settings`, { tableSize: "1", signupDeadline: "2027-01-12T18:00", reviewDeadline: "2027-01-10T18:00" });
  assert.equal(r.status, 400);
  const html = await r.text();
  assert.match(html, /at least 2/);
  assert.match(html, /after the sign-up deadline/);
  assert.equal(store.getSettings(), null);
});

test("good settings are saved and shown back", async () => {
  const r = await post(`${page}/settings`, { tableSize: "10", signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" });
  assert.equal(r.status, 303);
  const html = await (await fetch(origin + r.headers.get("location"))).text();
  assert.match(html, /Saved\./);
  assert.match(html, /value="2027-01-10T18:00"/);
  assert.match(html, /value="2027-01-12T18:00"/);
});

test("responses list has one row per email and a live count", async () => {
  for (let i = 1; i <= 187; i++) store.upsertResponse({ email: `p${i}@example.com`, name: `Person ${i}` });
  store.upsertResponse({ email: "P1@Example.com", name: "Person One" }); // duplicate by email
  const html = await (await fetch(`${page}/responses`)).text();
  assert.match(html, /187 signed up, 19 tables needed/);
  assert.equal(html.match(/<tr><td class="num">/g)?.length, 187);
  assert.match(html, /Person One/);
});

test("names are escaped", async () => {
  store.upsertResponse({ email: "x@example.com", name: "<script>alert(1)</script>" });
  const html = await (await fetch(`${page}/responses`)).text();
  assert.ok(!html.includes("<script>alert"));
  assert.match(html, /&lt;script&gt;/);
});

test("responses list shows each person's typed names and what they matched", async () => {
  store.upsertResponse({ email: "rt@example.com", name: "Robert Tan" });
  store.upsertResponse({
    email: "al@example.com",
    name: "Ann Lee",
    wantWith: ["Bob T", "Robert Tan", "Grace", "Zed"],
    avoid: ["Cy"],
    matches: [
      { typed: "Bob T", kind: "want", status: "matched", matchedEmail: "rt@example.com" },
      { typed: "Robert Tan", kind: "want", status: "matched", matchedEmail: "rt@example.com" },
      { typed: "Grace", kind: "want", status: "ambiguous", matchedEmail: null },
      { typed: "Zed", kind: "want", status: "not_found", matchedEmail: null },
    ],
  });
  const html = await (await fetch(`${page}/responses`)).text();
  assert.match(html, /Bob T → Robert Tan<br>Robert Tan<br><span class="amber">Grace \(could be several\)<\/span><br><span class="amber">Zed \(not signed up then\)<\/span>/);
  assert.match(html, /<span class="muted">Cy \(not checked\)<\/span>/);
  assert.match(html, /<th>Sit with<\/th><th>Avoid<\/th>/);
});
