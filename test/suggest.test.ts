import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter, createSuggester, fuzzyMatches, localMatches } from "../src/suggest.ts";
import type { Invitee } from "../src/invitees.ts";

const inv = (name: string, email: string | null = null): Invitee => ({ key: email ?? `name:${name.toLowerCase()}`, name, email });
const list = [
  inv("Robert Tan", "robert.tan@dept.example"),
  inv("Roberta Lim"),
  inv("Ann Lee"),
  inv("Ann Ng"),
  inv("Anne Koh"),
  inv("Annie Wong"),
  inv("Wei Ling Ng"),
  inv("Grace Koh"),
];
const names = (xs: Invitee[]) => xs.map((x) => x.name);

test("localMatches: each typed word starts a different word of the name", () => {
  assert.deepEqual(names(localMatches("rob t", list)), ["Robert Tan"]);
  assert.deepEqual(names(localMatches("rob", list)), ["Robert Tan", "Roberta Lim"]);
  assert.deepEqual(names(localMatches("ng wei", list)), ["Wei Ling Ng"]);
  assert.deepEqual(names(localMatches("ann", list)), ["Ann Lee", "Ann Ng", "Anne Koh", "Annie Wong"]);
  assert.deepEqual(localMatches("bob", list), []);
});

test("fuzzyMatches finds typos", () => {
  assert.deepEqual(names(fuzzyMatches("Wei Lng Ng", list)).slice(0, 1), ["Wei Ling Ng"]);
  assert.deepEqual(names(fuzzyMatches("Grcae Koh", list)).slice(0, 1), ["Grace Koh"]);
  assert.deepEqual(fuzzyMatches("zzzz", list), []);
});

test("too short or no list: nothing, and no AI call", async () => {
  let calls = 0;
  const s = createSuggester(async () => { calls++; return "{}"; });
  assert.deepEqual(await s.suggest("a", list), { suggestions: [], source: "none" });
  assert.deepEqual(await s.suggest("Robert", []), { suggestions: [], source: "none" });
  assert.equal(calls, 0);
});

test("exact and obvious matches skip the AI", async () => {
  let calls = 0;
  const s = createSuggester(async () => { calls++; return "{}"; });
  assert.deepEqual(await s.suggest("ann lee", list), { suggestions: [list[2]], source: "exact" });
  assert.deepEqual(names((await s.suggest("Rob", list)).suggestions), ["Robert Tan", "Roberta Lim"]);
  assert.equal(calls, 0);
});

test("otherwise the AI picks from the list; it sees names and ids only, and answers are cached", async () => {
  const seen: string[] = [];
  const s = createSuggester(async (_sys, user) => {
    seen.push(user);
    return '```json\n{"matches": ["i1", "i1", "i99", 3]}\n```';
  });
  const r = await s.suggest("Bob Tan", list);
  assert.deepEqual(r, { suggestions: [list[0]], source: "ai" });
  assert.ok(!seen[0].includes("@"), "no emails sent");
  assert.deepEqual(JSON.parse(seen[0]).invitees[0], { id: "i1", name: "Robert Tan" });
  await s.suggest("  bob   TAN ", list);
  assert.equal(seen.length, 1, "second lookup came from the cache");
  s.clear();
  await s.suggest("Bob Tan", list);
  assert.equal(seen.length, 2);
});

test("up to 6 names starting with what was typed are all shown, with no AI", async () => {
  let calls = 0;
  const s = createSuggester(async () => { calls++; return "{}"; });
  const r = await s.suggest("ann", list);
  assert.deepEqual(r, { suggestions: [list[2], list[3], list[4], list[5]], source: "local" });
  assert.equal(calls, 0);
});

test("more than 6: the AI ranks them, and the total is reported so the form can ask for a surname", async () => {
  const graces = ["Lee", "Tan", "Ng", "Wong", "Chan", "Goh", "Lim", "Ong"].map((s) => inv(`Grace ${s}`));
  const s = createSuggester(async () => '{"matches": ["i4", "i1"]}');
  const r = await s.suggest("grace", graces);
  assert.deepEqual(names(r.suggestions), ["Grace Wong", "Grace Lee"]);
  assert.equal(r.total, 8);
  const offline = await createSuggester(null).suggest("grace", graces);
  assert.equal(offline.suggestions.length, 3);
  assert.equal(offline.total, 8);
  assert.equal((await createSuggester(null).suggest("grace l", graces)).total, undefined, "no total when all are shown");
});

test("AI says nobody fits: no suggestions", async () => {
  const s = createSuggester(async () => '{"matches": []}');
  assert.deepEqual(await s.suggest("Zed Quill", list), { suggestions: [], source: "ai" });
});

test("AI failure, no AI, or AI not allowed: spelling-based fallback", async () => {
  const logs: string[] = [];
  const failing = createSuggester(async () => { throw new Error("HTTP 429"); }, (m) => logs.push(m));
  const r = await failing.suggest("Grcae Koh", list);
  assert.equal(r.source, "fallback");
  assert.equal(r.suggestions[0].name, "Grace Koh");
  assert.equal(logs.length, 1);

  assert.equal((await createSuggester(null).suggest("Grcae Koh", list)).suggestions[0].name, "Grace Koh");

  let calls = 0;
  const s = createSuggester(async () => { calls++; return "{}"; });
  const r2 = await s.suggest("Grcae Koh", list, { allowAi: false });
  assert.equal(calls, 0);
  assert.equal(r2.source, "fallback");
  assert.equal(r2.suggestions[0].name, "Grace Koh");
});

test("rate limiter allows N per minute per visitor", () => {
  let t = 0;
  const allow = createRateLimiter(2, () => t);
  assert.equal(allow("a"), true);
  assert.equal(allow("a"), true);
  assert.equal(allow("a"), false);
  assert.equal(allow("b"), true);
  t = 60_001;
  assert.equal(allow("a"), true);
});
