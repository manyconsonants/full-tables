import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { openStore, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";
import type { Email } from "../src/mail.ts";

// Tables of 2 keep it small: ann, bo, cy, di. Ann asked to avoid Bo.
let server: Server;
let store: Store;
let origin: string;
let base: string;
const clock = new Date("2027-01-11T09:00");
const sent: Email[] = [];

before(async () => {
  store = openStore(":memory:");
  server = createServer(createApp(store, {
    checkSignup: createChecker(null), now: () => clock, publicUrl: "https://t.example", mailPauseMs: 0,
    sendEmail: async (e) => { sent.push(e); },
  }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${origin}/organiser/${store.organiserKey()}`;
  store.saveSettings({ tableSize: 2, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-14T18:00" });
  store.upsertResponse({ email: "ann@x.com", name: "Ann", avoid: ["Bo"], matches: [{ typed: "Bo", kind: "avoid", status: "matched", matchedEmail: "bo@x.com" }] });
  for (const n of ["Bo", "Cy", "Di"]) store.upsertResponse({ email: `${n.toLowerCase()}@x.com`, name: n });
  await post(`${base}/plan`);
  await post(`${base}/plan/send`);
  await settle();
});
after(() => server.close());

const post = (url: string, form: Record<string, string> = {}) => fetch(url, { method: "POST", redirect: "manual", body: new URLSearchParams(form) });
const get = async (url: string) => (await fetch(url)).text();
const settle = async () => {
  for (let i = 0; i < 50 && store.listOutbox({ status: "queued" }).length > 0; i++) await new Promise((r) => setTimeout(r, 5));
};
const tableOf = (email: string) => store.getWorking()!.tables.findIndex((t) => t.some((s) => s.email === email)) + 1;
const move = (email: string, to: string) => post(`${base}/review/move`, { email, to, back: "table-1" });

test("the first plan kept Ann and Bo apart, and went out", () => {
  assert.notEqual(tableOf("ann@x.com"), tableOf("bo@x.com"));
  assert.equal(sent.filter((e) => e.subject.startsWith("Your table")).length, 4);
});

test("moving Bo to Ann's table shows the avoid conflict live and blocks the final plan", async () => {
  store.addChangeRequest("bo@x.com", "Can I sit with Ann?", clock);
  const annTable = tableOf("ann@x.com");
  const r = await move("bo@x.com", String(annTable));
  assert.equal(r.status, 303);
  assert.match(r.headers.get("location")!, /\/review#table-1$/);
  assert.equal(tableOf("bo@x.com"), annTable);

  const html = await get(`${base}/review`);
  assert.match(html, /Avoid conflicts: <strong class="bad">1<\/strong>/);
  assert.match(html, new RegExp(`Table ${annTable}: Ann asked not to sit with Bo`));
  assert.match(html, /1 avoid conflict: move someone first/);
  assert.match(html, /<button type="submit" disabled>Send final plan<\/button>/);
  assert.match(html, new RegExp(`Table ${annTable} <span class="bad">· 3 of 2`), "counts show live");
  assert.match(html, /1 table has more people than seats: move someone first/);

  await post(`${base}/review/final`);
  assert.equal(store.getPlan()!.finalAt, null, "blocked");
});

test("a request that can't be met is marked not possible, with a reason required", async () => {
  // Undo: Bo goes back to the table he came from.
  const first = store.getPlan()!.plan.tables.findIndex((t) => t.some((s) => s.email === "bo@x.com")) + 1;
  await move("bo@x.com", String(first));
  assert.match(await get(`${base}/review`), /Avoid conflicts: <strong class="good">0<\/strong>/);

  const [req] = store.listChangeRequests();
  const r = await post(`${base}/review/request`, { id: String(req.id), status: "not_possible", reason: " " });
  assert.match(r.headers.get("location")!, new RegExp(`\\?reason=${req.id}#request-${req.id}$`));
  const withError = await get(base + r.headers.get("location")!.replace(/^.*\/review/, "/review"));
  assert.match(withError, new RegExp(`<span class="error" id="reason-${req.id}-error">Say why: the final message tells them`));
  assert.match(withError, new RegExp(`aria-invalid="true" aria-describedby="reason-${req.id}-error" autofocus`), "the reason box is tied to its error");
  assert.equal(store.listChangeRequests()[0].status, "open");

  await post(`${base}/review/request`, { id: String(req.id), status: "not_possible", reason: "Ann asked not to sit with you" });
  assert.deepEqual([store.listChangeRequests()[0].status, store.listChangeRequests()[0].reason], ["not_possible", "Ann asked not to sit with you"]);
});

test("a late sign-up must be seated before the final plan; removing someone is logged", async () => {
  store.upsertResponse({ email: "eve@x.com", name: "Eve" });
  let html = await get(`${base}/review`);
  assert.match(html, /Without a table: <strong class="bad">1<\/strong>/);
  assert.match(html, /1 signed-up person has no table/);
  assert.match(html, /disabled>Send final plan/);

  const cyTable = tableOf("cy@x.com");
  await move("cy@x.com", "remove");
  await move("eve@x.com", String(cyTable));
  html = await get(`${base}/review`);
  assert.match(html, /Without a table: <strong class="good">0<\/strong>/);
  assert.match(html, /Removed from the plan/);
  assert.match(html, /Changes made by hand/);
  assert.match(html, /Cy: table \d → removed/);
  assert.match(html, /Eve: no table → table \d/);
  assert.doesNotMatch(html, /Bo: table/, "Bo was moved there and back, so no change is shown");
  assert.doesNotMatch(html, /<span class="muted when">/, "no timestamps in the changes list");
  assert.doesNotMatch(html, /disabled>Send final plan/);
  assert.equal(store.listSeatLog().length, 4, "Bo there and back, Cy removed, Eve seated");
});

test("Send final plan: everyone gets their final table; moved, refused and removed people are told why", async () => {
  sent.length = 0;
  const r = await post(`${base}/review/final`);
  assert.match(r.headers.get("location")!, /\/review$/);
  assert.ok(store.getPlan()!.finalAt);
  await settle();

  const to = (e: string) => sent.find((m) => m.to === e)!;
  assert.deepEqual(sent.map((m) => m.to).sort(), ["ann@x.com", "bo@x.com", "cy@x.com", "di@x.com", "eve@x.com"]);
  assert.match(to("bo@x.com").text, /Sorry, we couldn't do that: Ann asked not to sit with you\./);
  assert.match(to("eve@x.com").text, /Here's your final table\. You're at table \d with (Ann|Bo|Di)\./);
  assert.doesNotMatch(to("eve@x.com").text, /changed/);
  assert.match(to("cy@x.com").text, /no longer on the seating plan/);
  assert.equal(to("cy@x.com").subject, "You're not on the final seating plan");

  // Nothing more can change.
  const html = await get(`${base}/review`);
  assert.match(html, /Final plan sent/);
  assert.doesNotMatch(html, /review\/move/);
  await move("ann@x.com", "remove");
  assert.notEqual(tableOf("ann@x.com"), 0);
  await post(`${base}/review/final`);
  await settle();
  assert.equal(sent.length, 5, "no second round");
});

test("after the final plan the attendee link shows the final table and takes no requests", async () => {
  let html = await get(`${origin}/me/${store.tokenFor("eve@x.com")}`);
  assert.match(html, /Your final table/);
  assert.match(html, /You're sitting with (Ann|Bo|Di)\./);
  assert.doesNotMatch(html, /<textarea/);
  assert.equal((await post(`${origin}/me/${store.tokenFor("eve@x.com")}`, { text: "more" })).status, 410);

  html = await get(`${origin}/me/${store.tokenFor("bo@x.com")}`);
  assert.match(html, /Not possible: Ann asked not to sit with you/);
  html = await get(`${origin}/me/${store.tokenFor("cy@x.com")}`);
  assert.match(html, /no longer on the seating plan/);
});
