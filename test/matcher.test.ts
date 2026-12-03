import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUserMessage, createChecker, extractJson, hasFlags, interpretReply, type SignupCheckInput } from "../src/matcher.ts";
import { aiConfigFromEnv, createCompleter } from "../src/ai.ts";

const others = [
  { email: "bob.tan@example.com", name: "Robert Tan" },
  { email: "ann.lee@example.com", name: "Ann Lee" },
  { email: "ann.ng@example.com", name: "Ann Ng" },
];
const input: SignupCheckInput = { signerName: "Annie Lee", wantWith: ["Bob T", "Ann", "Zed"], avoid: ["Cy"], others };

test("the AI sees names and ids only, never emails", () => {
  const msg = buildUserMessage(input);
  assert.ok(!msg.includes("@"));
  assert.deepEqual(JSON.parse(msg).signed_up, [
    { id: "p1", name: "Robert Tan" },
    { id: "p2", name: "Ann Lee" },
    { id: "p3", name: "Ann Ng" },
  ]);
  assert.deepEqual(JSON.parse(msg).typed_names.map((t: { i: number; kind: string }) => [t.i, t.kind]), [
    [0, "sit with"], [1, "sit with"], [2, "sit with"], [3, "avoid"],
  ]);
});

test("extractJson copes with code fences and chatter", () => {
  assert.deepEqual(extractJson('```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Sure! {"a": {"b": 2}} hope that helps'), { a: { b: 2 } });
  assert.throws(() => extractJson("no json here"));
});

test("interpretReply turns ids into matched / ambiguous / not found", () => {
  const c = interpretReply(input, {
    possible_self: ["p2"],
    names: [
      { i: 0, matches: ["p1"] },
      { i: 1, matches: ["p2", "p3"] },
      { i: 2, matches: [] },
      { i: 3, matches: [] },
    ],
  });
  assert.equal(c.checked, true);
  assert.deepEqual(c.possiblySelf, ["Ann Lee"]);
  assert.deepEqual(
    c.names.map((n) => [n.typed, n.kind, n.status, n.matchedEmail, n.candidates]),
    [
      ["Bob T", "want", "matched", "bob.tan@example.com", ["Robert Tan"]],
      ["Ann", "want", "ambiguous", null, ["Ann Lee", "Ann Ng"]],
      ["Zed", "want", "not_found", null, []],
      ["Cy", "avoid", "not_found", null, []],
    ],
  );
  assert.ok(hasFlags(c));
});

test("interpretReply ignores made-up ids, duplicates and junk, and leaves skipped names unchecked", () => {
  const c = interpretReply(input, {
    possible_self: ["p99", 7, null],
    names: [{ i: 0, matches: ["p1", "p1", "p42"] }, { i: "1", matches: ["p2"] }, "junk"],
  });
  assert.deepEqual(c.possiblySelf, []);
  assert.equal(c.names[0].status, "matched");
  assert.equal(c.names[1].status, "unchecked"); // i was a string, so ignored
  assert.equal(c.names[3].status, "unchecked");
  assert.deepEqual(interpretReply(input, "nonsense").names.map((n) => n.status), ["unchecked", "unchecked", "unchecked", "unchecked"]);
});

test("a clean reply has no flags", () => {
  const c = interpretReply({ ...input, wantWith: ["Bob T"], avoid: [] }, { possible_self: [], names: [{ i: 0, matches: ["p1"] }] });
  assert.equal(hasFlags(c), false);
});

test("checker: AI error or bad reply means unchecked, never a failure", async () => {
  const logs: string[] = [];
  for (const complete of [async () => { throw new Error("HTTP 429"); }, async () => "I can't help with that"]) {
    const c = await createChecker(complete, (m) => logs.push(m))(input);
    assert.equal(c.checked, false);
    assert.equal(hasFlags(c), false);
  }
  assert.equal(logs.length, 2);
});

test("checker: no AI configured means unchecked", async () => {
  const c = await createChecker(null)(input);
  assert.equal(c.checked, false);
  assert.ok(c.names.every((n) => n.status === "unchecked"));
});

test("checker: first sign-up skips the AI and marks typed names as not signed up yet", async () => {
  let called = false;
  const c = await createChecker(async () => { called = true; return "{}"; })({ ...input, others: [] });
  assert.equal(called, false);
  assert.ok(c.names.every((n) => n.status === "not_found"));
});

test("checker: passes the prompt to the AI and reads its answer", async () => {
  let seen = "";
  const c = await createChecker(async (_sys, user) => {
    seen = user;
    return '{"possible_self": [], "names": [{"i": 0, "matches": ["p1"]}]}';
  })({ ...input, wantWith: ["Bob T"], avoid: [] });
  assert.match(seen, /Robert Tan/);
  assert.equal(c.names[0].matchedEmail, "bob.tan@example.com");
});

test("AI client posts to chat completions with the key and model", async () => {
  let call: { url: string; init: RequestInit } | undefined;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    call = { url, init };
    return new Response(JSON.stringify({ choices: [{ message: { content: "hello" } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const complete = createCompleter({ apiKey: "k", baseUrl: "https://example.test/go", model: "m1", fetchImpl: fakeFetch });
  assert.equal(await complete("sys", "usr"), "hello");
  assert.equal(call!.url, "https://example.test/go/v1/chat/completions");
  const h = call!.init.headers as Record<string, string>;
  assert.equal(h.Authorization, "Bearer k");
  assert.ok(h["x-opencode-session"]);
  const body = JSON.parse(call!.init.body as string);
  assert.equal(body.model, "m1");
  assert.deepEqual(body.messages.map((m: { role: string }) => m.role), ["system", "user"]);
});

test("AI client turns an HTTP error into a thrown error", async () => {
  const fakeFetch = (async () => new Response("Endpoint is unavailable", { status: 429 })) as unknown as typeof fetch;
  const complete = createCompleter({ apiKey: "k", baseUrl: "https://example.test", model: "m", fetchImpl: fakeFetch });
  await assert.rejects(complete("s", "u"), /429/);
});

test("aiConfigFromEnv: no key means no AI; defaults otherwise", () => {
  assert.equal(aiConfigFromEnv({}), null);
  assert.deepEqual(aiConfigFromEnv({ OPENCODE_API_KEY: " k " }), {
    apiKey: "k",
    baseUrl: "https://opencode.ai/inference/go",
    model: "deepseek-v4.1-flash",
  });
  assert.equal(aiConfigFromEnv({ OPENCODE_API_KEY: "k", OPENCODE_BASE_URL: "https://x.test/go/" })?.baseUrl, "https://x.test/go");
});
