import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { openStore, type Store } from "../src/store.ts";
import { createChecker } from "../src/matcher.ts";
import type { Email, SendEmail } from "../src/mail.ts";

const settle = async (store: Store) => {
  for (let i = 0; i < 100 && store.listOutbox({ status: "queued" }).length > 0; i++) await new Promise((r) => setTimeout(r, 5));
};
const queueTwo = (store: Store) =>
  store.queueMessages(["a", "b"].map((n) => ({ kind: "first", email: `${n}@x.com`, subject: "S", body: "B" })));
const app = (store: Store, sendEmail: SendEmail | null) =>
  createApp(store, { checkSignup: createChecker(null), sendEmail, mailPauseMs: 0, now: () => new Date("2027-01-11T09:00") });

test("messages left queued when the app stopped are sent when it starts again, without a click", async () => {
  const store = openStore(":memory:");
  queueTwo(store); // as if the app stopped mid-send
  const sent: Email[] = [];
  app(store, async (e) => { sent.push(e); });
  await settle(store);
  assert.deepEqual(sent.map((e) => e.to), ["a@x.com", "b@x.com"]);
  assert.equal(store.listOutbox({ status: "sent" }).length, 2);
});

test("with no email key, leftover queued messages become kept", async () => {
  const store = openStore(":memory:");
  queueTwo(store);
  app(store, null);
  await settle(store);
  assert.deepEqual(store.listOutbox().map((m) => m.status), ["kept", "kept"]);
});

test("the review page offers Send remaining for unsent messages, and it sends them", async () => {
  const store = openStore(":memory:");
  store.saveSettings({ tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-14T18:00" });
  store.upsertResponse({ email: "a@x.com", name: "A" });
  const { makePlan } = await import("../src/planner.ts");
  store.savePlan(makePlan(store.listResponses(), 10));
  store.markPlanSent();
  let down = true;
  const handler = app(store, async () => { if (down) throw new Error("service down"); });
  queueTwo(store);
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/organiser/${store.organiserKey()}`;
  try {
    // Fake an unsent leftover alongside a failure.
    const [a, b] = store.listOutbox();
    store.markMessage(a.id, "failed", "service down");
    store.markMessage(b.id, "queued");
    let html = await (await fetch(`${base}/review`)).text();
    assert.match(html, /1 not sent yet/);
    assert.match(html, /<button type="submit">Send remaining<\/button>/);

    down = false;
    await fetch(`${base}/review/retry`, { method: "POST", redirect: "manual" });
    await settle(store);
    html = await (await fetch(`${base}/review`)).text();
    assert.match(html, /2 sent/);
    assert.doesNotMatch(html, /Send remaining/);
  } finally {
    server.close();
  }
});
