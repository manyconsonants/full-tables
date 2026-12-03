import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { openStore, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";
import type { Email } from "../src/mail.ts";

let server: Server;
let store: Store;
let origin: string;
let base: string;
let clock = new Date("2027-01-11T09:00");
const sent: Email[] = [];
let failFor = new Set<string>();

before(async () => {
  store = openStore(":memory:");
  const app = createApp(store, {
    checkSignup: createChecker(null),
    now: () => clock,
    publicUrl: "https://tables.example.org/",
    mailPauseMs: 0,
    sendEmail: async (e) => {
      if (failFor.has(e.to)) throw new Error("mailbox full");
      sent.push(e);
    },
  });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${origin}/organiser/${store.organiserKey()}`;
});
after(() => server.close());

const post = (url: string, form: Record<string, string> = {}) =>
  fetch(url, { method: "POST", redirect: "manual", body: new URLSearchParams(form) });
const get = async (url: string) => (await fetch(url)).text();
const settle = async () => {
  for (let i = 0; i < 50 && store.listOutbox({ status: "queued" }).length > 0; i++) await new Promise((r) => setTimeout(r, 5));
};
const avoid = (typed: string, email: string) => ({ typed, kind: "avoid" as const, status: "matched" as const, matchedEmail: email });

test("review pages need the organiser key, and wait for the plan to be sent", async () => {
  assert.equal((await fetch(`${origin}/organiser/wrong/review`)).status, 404);
  assert.equal((await post(`${origin}/organiser/wrong/plan/send`)).status, 404);
  const r = await fetch(`${base}/review`, { redirect: "manual" });
  assert.equal(r.status, 303);
  assert.match(r.headers.get("location")!, /\/plan$/);
});

test("an avoid conflict in the plan blocks sending", async () => {
  store.saveSettings({ tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-14T18:00" });
  // Only two people, so they must share the one table.
  store.upsertResponse({ email: "ann@x.com", name: "Ann Lee", avoid: ["Bo"], matches: [avoid("Bo", "bo@x.com")] });
  store.upsertResponse({ email: "bo@x.com", name: "Bo Tan" });
  await post(`${base}/plan`);
  const html = await get(`${base}/plan`);
  assert.match(html, /1 avoid conflict: nobody can be sent/);
  assert.match(html, /<button type="submit" disabled>Send plan to 2 people<\/button>/);
  const r = await post(`${base}/plan/send`);
  assert.match(r.headers.get("location")!, /\/plan#send$/);
  assert.equal(store.getPlan()!.sentAt, null);
  assert.equal(sent.length, 0);
});

test("sending locks the plan, emails everyone their table, tablemates and personal link", async () => {
  store.upsertResponse({ email: "ann@x.com", name: "Ann Lee" }); // no longer avoids Bo
  store.upsertResponse({ email: "cy@x.com", name: "Cy Ong" });
  failFor = new Set(["cy@x.com"]);
  await post(`${base}/plan`);
  assert.match(await get(`${base}/plan`), /Send plan to 3 people<\/button>/);

  const r = await post(`${base}/plan/send`);
  assert.match(r.headers.get("location")!, /\/review$/);
  assert.ok(store.getPlan()!.sentAt);
  await settle();

  const ann = sent.find((e) => e.to === "ann@x.com")!;
  assert.equal(ann.subject, "Your table: table 1");
  assert.match(ann.text, /You're at table 1 with Bo Tan and Cy Ong\./);
  const link = ann.text.match(/https:\/\/tables\.example\.org\/me\/([\w-]+)/);
  assert.ok(link, "personal link uses the public address");
  assert.equal(store.emailForToken(link![1]), "ann@x.com");

  // Making the plan again or sending twice does nothing now.
  assert.match((await post(`${base}/plan`)).headers.get("location")!, /\/review$/);
  await post(`${base}/plan/send`);
  await settle();
  assert.equal(store.listOutbox().length, 3);

  // A failure shows on the review page and can be retried.
  let html = await get(`${base}/review`);
  assert.match(html, /2 sent/);
  assert.match(html, /1 failed/);
  assert.match(html, /cy@x\.com: <span class="bad">mailbox full/);
  failFor = new Set();
  await post(`${base}/review/retry`);
  await settle();
  html = await get(`${base}/review`);
  assert.match(html, /3 sent/);
  assert.doesNotMatch(html, /failed/);
});

test("the attendee link shows their table and takes change requests into the organiser's list", async () => {
  const token = store.tokenFor("bo@x.com");
  let html = await get(`${origin}/me/${token}`);
  assert.match(html, /Hi Bo Tan/);
  assert.match(html, /Table 1/);
  assert.match(html, /You're sitting with Ann Lee and Cy Ong\./);
  assert.match(html, /Request a change/);

  const empty = await post(`${origin}/me/${token}`, { text: "   " });
  assert.equal(empty.status, 400);
  const emptyHtml = await empty.text();
  assert.match(emptyHtml, /<title>Error: Your table<\/title>/);
  assert.match(emptyHtml, /<label for="request-text">What would you like changed\?<\/label>/);
  assert.match(emptyHtml, /aria-describedby="request-hint request-error" aria-invalid="true" autofocus/);
  const r = await post(`${origin}/me/${token}`, { text: "Could I sit with Grace?" });
  assert.equal(r.status, 303);
  html = await get(origin + r.headers.get("location"));
  assert.match(html, /your request has been sent/);
  assert.match(html, /Could I sit with Grace\?/);

  const list = await get(`${base}/review/requests`);
  assert.match(list, /Bo Tan/);
  assert.match(list, /Could I sit with Grace\?/);
  assert.match(await get(`${base}/review`), /Could I sit with Grace\?/);
});

test("an unknown token shows nothing about anyone", async () => {
  const r = await fetch(`${origin}/me/not-a-real-token`);
  assert.equal(r.status, 404);
  assert.doesNotMatch(await r.text(), /Table/);
});

test("after the review deadline the link still shows the table but takes no requests", async () => {
  clock = new Date("2027-01-14T18:30");
  const token = store.tokenFor("cy@x.com");
  const html = await get(`${origin}/me/${token}`);
  assert.match(html, /Change requests closed/);
  assert.doesNotMatch(html, /<textarea/);
  assert.equal((await post(`${origin}/me/${token}`, { text: "late" })).status, 410);
  assert.equal(store.listChangeRequests().filter((c) => c.email === "cy@x.com").length, 0);
});
