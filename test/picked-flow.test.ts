// People picked as a tablemate are attending: counted, seated, sent their table, and listed for the
// organiser when the invite list has no email for them.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { createApp } from "../src/app.ts";
import { openStore, type NameMatch, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";
import type { Email } from "../src/mail.ts";

let server: Server;
let store: Store;
let origin: string;
let base: string;
const sent: Email[] = [];
const clock = new Date("2027-01-05T12:00");

before(async () => {
  store = openStore(":memory:");
  server = createServer(createApp(store, {
    checkSignup: createChecker(null),
    now: () => clock,
    publicUrl: "http://tables.test",
    sendEmail: async (e) => { sent.push(e); },
    mailPauseMs: 0,
  }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${origin}/organiser/${store.organiserKey()}`;

  store.saveSettings({ tableSize: 10, signupDeadline: "2027-01-06T18:00", reviewDeadline: "2027-01-09T18:00" });
  store.replaceInvitees([
    { key: "marcus@dept.x", name: "Marcus Wong", email: "marcus@dept.x" },
    { key: "vince@dept.x", name: "Vincent Kumar", email: "vince@dept.x" },
    { key: "name:cy ong", name: "Cy Ong", email: null },
  ]);
  const pick = (name: string, key: string): NameMatch => ({ typed: name, kind: "want", status: "picked", matchedEmail: null, inviteeKey: key });
  store.upsertResponse({
    email: "marcus@dept.x", name: "Marcus Wong", selfKey: "marcus@dept.x",
    wantWith: ["Vincent Kumar", "Cy Ong"], matches: [pick("Vincent Kumar", "vince@dept.x"), pick("Cy Ong", "name:cy ong")],
  }, new Date("2027-01-04T10:00:00Z"));
});
after(() => server.close());

test("the organiser's count includes people picked by a colleague", async () => {
  const html = await (await fetch(`${base}/responses`)).text();
  assert.match(html, /1 signed up \+ 2 picked by a colleague = 3 attending, 1 table needed/);
});

test("Make plan seats them with the person who picked them", async () => {
  await fetch(`${base}/plan`, { method: "POST", redirect: "manual" });
  const plan = store.getPlan()!.plan;
  assert.deepEqual(plan.tables.map((t) => t.map((s) => s.name).sort()), [["Cy Ong", "Marcus Wong", "Vincent Kumar"]]);
  assert.equal(plan.stats.satisfied, 1);
  assert.ok(!plan.flags.some((f) => f.kind === "unmet"));
});

test("Send plan emails picked people with an email; those without are kept and listed", async () => {
  const r = await fetch(`${base}/plan/send`, { method: "POST", redirect: "manual" });
  assert.equal(r.status, 303);
  for (let i = 0; i < 100 && store.listOutbox({ status: "queued" }).length > 0; i++) await sleep(10);
  assert.deepEqual(sent.map((e) => e.to).sort(), ["marcus@dept.x", "vince@dept.x"]);
  const vince = sent.find((e) => e.to === "vince@dept.x")!;
  assert.match(vince.text, /Hi Vincent Kumar,/);
  assert.match(vince.text, /table 1 with/);
  assert.match(vince.text, /http:\/\/tables\.test\/me\//);
  assert.deepEqual(store.listOutbox({ status: "kept" }).map((m) => m.email), ["name:cy ong"]);

  const review = await (await fetch(`${base}/review`)).text();
  assert.match(review, /No email: tell these people yourself/);
  assert.match(review, /Cy Ong: <a href="\/me\/[A-Za-z0-9_-]+">their personal page<\/a>/);
});

test("a picked person's personal link shows their table", async () => {
  const link = sent.find((e) => e.to === "vince@dept.x")!.text.match(/\/me\/[A-Za-z0-9_-]+/)![0];
  const html = await (await fetch(origin + link)).text();
  assert.match(html, /Vincent Kumar/);
  assert.match(html, /Marcus Wong/);
});
