import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openStore } from "../src/store.ts";

const t0 = new Date("2027-01-01T10:00:00Z");
const t1 = new Date("2027-01-02T10:00:00Z");

test("a second sign-up with the same email updates the row, not adds one", () => {
  const s = openStore(":memory:");
  assert.equal(s.upsertResponse({ email: "ann@example.com", name: "Ann", wantWith: ["Bo"] }, t0), "added");
  assert.equal(s.upsertResponse({ email: "  ANN@Example.com ", name: "Ann Lee", avoid: ["Cy"] }, t1), "updated");
  assert.equal(s.countResponses(), 1);
  const [row] = s.listResponses();
  assert.deepEqual(row, {
    email: "ann@example.com",
    name: "Ann Lee",
    selfKey: null,
    wantWith: [],
    avoid: ["Cy"],
    matches: [],
    createdAt: t0.toISOString(),
    updatedAt: t1.toISOString(),
  });
});

test("different emails are different people, listed in sign-up order", () => {
  const s = openStore(":memory:");
  s.upsertResponse({ email: "b@example.com", name: "Bo" }, t1);
  s.upsertResponse({ email: "a@example.com", name: "Ann" }, t0);
  assert.equal(s.countResponses(), 2);
  assert.deepEqual(s.listResponses().map((r) => r.name), ["Ann", "Bo"]);
});

test("bad email or blank name is refused and nothing is stored", () => {
  const s = openStore(":memory:");
  assert.throws(() => s.upsertResponse({ email: "nope", name: "X" }));
  assert.throws(() => s.upsertResponse({ email: "x@example.com", name: "   " }));
  assert.equal(s.countResponses(), 0);
});

test("settings are empty until saved, then read back", () => {
  const s = openStore(":memory:");
  assert.equal(s.getSettings(), null);
  const settings = { tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" };
  s.saveSettings(settings);
  assert.deepEqual(s.getSettings(), settings);
  s.saveSettings({ ...settings, tableSize: 8 });
  assert.equal(s.getSettings()?.tableSize, 8);
});

test("name matches are stored with the row and replaced on update", () => {
  const s = openStore(":memory:");
  const matches = [{ typed: "Bo T", kind: "want" as const, status: "matched" as const, matchedEmail: "bo@example.com" }];
  s.upsertResponse({ email: "ann@example.com", name: "Ann", wantWith: ["Bo T"], matches });
  assert.deepEqual(s.listResponses()[0].matches, matches);
  s.upsertResponse({ email: "ann@example.com", name: "Ann" });
  assert.deepEqual(s.listResponses()[0].matches, []);
});

test("a database from before story 2 gains the matches column and keeps its rows", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = mkdtempSync(join(tmpdir(), "full-tables-"));
  const path = join(dir, "old.db");
  try {
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE responses (email TEXT PRIMARY KEY, name TEXT NOT NULL, want_with TEXT NOT NULL DEFAULT '[]',
      avoid TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO responses VALUES ('ann@example.com', 'Ann', '[]', '[]', '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z');`);
    old.close();
    const s = openStore(path);
    assert.deepEqual(s.listResponses()[0].matches, []);
    s.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the organiser key is random, stable, and survives a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "full-tables-"));
  const path = join(dir, "test.db");
  try {
    const a = openStore(path);
    const key = a.organiserKey();
    assert.ok(key.length >= 20);
    assert.equal(a.organiserKey(), key);
    a.upsertResponse({ email: "ann@example.com", name: "Ann" });
    a.close();

    const b = openStore(path);
    assert.equal(b.organiserKey(), key);
    assert.equal(b.countResponses(), 1);
    b.close();

    assert.notEqual(openStore(":memory:").organiserKey(), key);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the plan is saved, read back, and replaced by a new one", async () => {
  const { makePlan } = await import("../src/planner.ts");
  const s = openStore(":memory:");
  assert.equal(s.getPlan(), null);
  const people = [{ email: "a@x.com", name: "A", wantWith: [], avoid: [], matches: [] }];
  const first = makePlan(people, 10);
  s.savePlan(first, t0);
  assert.deepEqual(s.getPlan(), { createdAt: t0.toISOString(), plan: first, sentAt: null, finalAt: null });
  const second = makePlan([...people, { email: "b@x.com", name: "B", wantWith: [], avoid: [], matches: [] }], 10);
  s.savePlan(second, t1);
  assert.equal(s.getPlan()?.createdAt, t1.toISOString());
  assert.equal(s.getPlan()?.plan.stats.people, 2);
});

test("invite list is stored in order and replaced by a new upload", () => {
  const s = openStore(":memory:");
  assert.deepEqual(s.listInvitees(), []);
  s.replaceInvitees([
    { key: "b@x.com", name: "Bo", email: "b@x.com" },
    { key: "name:ann", name: "Ann", email: null },
  ]);
  assert.deepEqual(s.listInvitees().map((i) => i.name), ["Bo", "Ann"]);
  s.replaceInvitees([{ key: "name:cy", name: "Cy", email: null }]);
  assert.deepEqual(s.listInvitees(), [{ key: "name:cy", name: "Cy", email: null }]);
});

test("the invitee a person picked as themselves is stored", () => {
  const s = openStore(":memory:");
  s.upsertResponse({ email: "bob@x.com", name: "Robert Tan", selfKey: "bob@x.com" });
  assert.equal(s.listResponses()[0].selfKey, "bob@x.com");
});

test("the event name is stored with the settings when given", () => {
  const s = openStore(":memory:");
  const settings = { eventName: "Department dinner", tableSize: 10, signupDeadline: "2027-01-10T18:00", reviewDeadline: "2027-01-12T18:00" };
  s.saveSettings(settings);
  assert.deepEqual(s.getSettings(), settings);
  const { eventName: _, ...noName } = settings;
  s.saveSettings(noName);
  assert.deepEqual(s.getSettings(), noName, "clearing the name removes it");
});
