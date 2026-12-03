import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/store.ts";
import { createDelivery, createResendSender, mailConfigFromEnv, RESEND_URL, type Email } from "../src/mail.ts";
import { deadlineWords, firstPlanMessage, listNames, seatingByEmail } from "../src/messages.ts";

test("listNames reads naturally", () => {
  assert.equal(listNames([]), "");
  assert.equal(listNames(["A"]), "A");
  assert.equal(listNames(["A", "B"]), "A and B");
  assert.equal(listNames(["A", "B", "C"]), "A, B and C");
});

test("deadlineWords keeps the organiser's local time as written", () => {
  assert.equal(deadlineWords("2027-01-12T18:00"), "Tuesday 12 January at 18:00");
});

test("seatingByEmail gives each person their table number and the others at it", () => {
  const s = seatingByEmail([[{ email: "a", name: "Ann" }, { email: "b", name: "Bo" }], [{ email: "c", name: "Cy" }]]);
  assert.deepEqual(s.get("a"), { table: 1, tablemates: ["Bo"] });
  assert.deepEqual(s.get("c"), { table: 2, tablemates: [] });
});

test("first plan message: table, tablemates, link and deadline; nothing to do if happy", () => {
  const m = firstPlanMessage({
    email: "ann@x.com", name: "Ann", seating: { table: 3, tablemates: ["Bo", "Cy"] }, link: "http://h/me/TOKEN", reviewDeadline: "2027-01-12T18:00",
  });
  assert.equal(m.kind, "first");
  assert.equal(m.email, "ann@x.com");
  assert.equal(m.subject, "Your table: table 3");
  assert.match(m.body, /You're at table 3 with Bo and Cy\./);
  assert.match(m.body, /nothing to do/);
  assert.match(m.body, /by Tuesday 12 January at 18:00:\nhttp:\/\/h\/me\/TOKEN/);
});

test("mail config needs both a key and a sender", () => {
  assert.equal(mailConfigFromEnv({}), null);
  assert.equal(mailConfigFromEnv({ RESEND_API_KEY: "k" }), null);
  assert.deepEqual(mailConfigFromEnv({ RESEND_API_KEY: " k ", EMAIL_FROM: "a@b.c", EMAIL_REDIRECT_TO: "" }), {
    apiKey: "k", from: "a@b.c", replyTo: undefined, redirectTo: undefined,
  });
});

function fakeFetch(status = 200, body: unknown = { id: "1" }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

test("Resend sender posts the message with the key, sender and an idempotency key", async () => {
  const { f, calls } = fakeFetch();
  const send = createResendSender({ apiKey: "KEY", from: "Events <e@d.org>", replyTo: "me@d.org", fetchImpl: f });
  await send({ to: "ann@x.com", subject: "S", text: "T", idempotencyKey: "full-tables-7" });
  assert.equal(calls[0].url, RESEND_URL);
  const h = calls[0].init.headers as Record<string, string>;
  assert.equal(h.Authorization, "Bearer KEY");
  assert.equal(h["Idempotency-Key"], "full-tables-7");
  assert.deepEqual(JSON.parse(calls[0].init.body as string), { from: "Events <e@d.org>", to: ["ann@x.com"], subject: "S", text: "T", reply_to: "me@d.org" });
});

test("redirect sends everything to one address, saying who it was for", async () => {
  const { f, calls } = fakeFetch();
  await createResendSender({ apiKey: "K", from: "e@d.org", redirectTo: "me@d.org", fetchImpl: f })({ to: "ann@x.com", subject: "S", text: "T" });
  const body = JSON.parse(calls[0].init.body as string);
  assert.deepEqual(body.to, ["me@d.org"]);
  assert.equal(body.subject, "[for ann@x.com] S");
});

test("an error from the email service is reported with its message", async () => {
  const { f } = fakeFetch(422, { message: "Invalid `from` field" });
  await assert.rejects(createResendSender({ apiKey: "K", from: "x", fetchImpl: f })({ to: "a@x.com", subject: "S", text: "T" }), /422: Invalid `from` field/);
});

test("delivery sends queued messages, records failures, and retries only those", async () => {
  const store = openStore(":memory:");
  store.queueMessages(["a", "b", "c"].map((n) => ({ kind: "first", email: `${n}@x.com`, subject: "S", body: "B" })));
  const sent: Email[] = [];
  let failB = true;
  const d = createDelivery(store, async (e) => {
    if (e.to === "b@x.com" && failB) throw new Error("bounced");
    sent.push(e);
  }, { pauseMs: 0 });
  await d.deliver();
  assert.deepEqual(sent.map((e) => e.to), ["a@x.com", "c@x.com"]);
  assert.deepEqual(store.listOutbox({ status: "failed" }).map((m) => [m.email, m.error]), [["b@x.com", "bounced"]]);
  failB = false;
  await d.retryFailed();
  assert.deepEqual(sent.map((e) => e.to), ["a@x.com", "c@x.com", "b@x.com"]);
  assert.equal(store.listOutbox({ status: "sent" }).length, 3);
  assert.ok(sent.every((e) => /^full-tables-\d+$/.test(e.idempotencyKey!)));
});

test("without an email key, messages are kept, not sent", async () => {
  const store = openStore(":memory:");
  store.queueMessages([{ kind: "first", email: "a@x.com", subject: "S", body: "B" }]);
  const d = createDelivery(store, null, { pauseMs: 0 });
  assert.equal(d.enabled, false);
  await d.deliver();
  assert.equal(store.listOutbox()[0].status, "kept");
});
