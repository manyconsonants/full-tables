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
    wantWith: [],
    avoid: ["Cy"],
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
