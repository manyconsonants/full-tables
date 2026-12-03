// SQLite storage for the one event: its settings, invite list, sign-up responses and seating plan.
// Responses are kept in their own table, apart from any seating.
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { type EventSettings, isValidEmail, normaliseEmail } from "./core.ts";
import type { Invitee } from "./invitees.ts";
import type { Plan } from "./planner.ts";

/**
 * What one sit-with or avoid name refers to.
 * - "picked": chosen from the invite list's recommendations; inviteeKey says who.
 * - otherwise the name was kept as typed, and the AI matched it at sign-up against people
 *   already signed up: "matched" (matchedEmail says who), "ambiguous", "not_found", "unchecked".
 */
export type NameMatch = {
  typed: string;
  kind: "want" | "avoid";
  status: "picked" | "matched" | "ambiguous" | "not_found" | "unchecked";
  matchedEmail: string | null;
  inviteeKey?: string | null;
};

export type Response = {
  email: string; // normalised; one row per email
  name: string;
  selfKey: string | null; // the invitee they picked as themselves, if any
  wantWith: string[]; // names as entered
  avoid: string[]; // names as entered
  matches: NameMatch[];
  createdAt: string;
  updatedAt: string;
};

export type ResponseInput = {
  email: string;
  name: string;
  selfKey?: string | null;
  wantWith?: string[];
  avoid?: string[];
  matches?: NameMatch[];
};

type ResponseRow = {
  email: string;
  name: string;
  self_key: string | null;
  want_with: string;
  avoid: string;
  matches: string;
  created_at: string;
  updated_at: string;
};

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS event (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      organiser_key TEXT NOT NULL,
      table_size INTEGER,
      signup_deadline TEXT,
      review_deadline TEXT
    );
    CREATE TABLE IF NOT EXISTS responses (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      self_key TEXT,
      want_with TEXT NOT NULL DEFAULT '[]',
      avoid TEXT NOT NULL DEFAULT '[]',
      matches TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    -- The one seating plan. Making it again replaces it.
    CREATE TABLE IF NOT EXISTS plan (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      created_at TEXT NOT NULL,
      data TEXT NOT NULL
    );
    -- Everyone in the department who is invited. Uploading again replaces it.
    CREATE TABLE IF NOT EXISTS invitees (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      position INTEGER NOT NULL
    );
  `);
  // Older databases lack newer columns.
  const cols = (db.prepare("PRAGMA table_info(responses)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("matches")) db.exec("ALTER TABLE responses ADD COLUMN matches TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("self_key")) db.exec("ALTER TABLE responses ADD COLUMN self_key TEXT");
  const eventCols = (db.prepare("PRAGMA table_info(event)").all() as { name: string }[]).map((c) => c.name);
  if (!eventCols.includes("event_name")) db.exec("ALTER TABLE event ADD COLUMN event_name TEXT");

  /** The secret in the organiser link. Created once, on first use. */
  function organiserKey(): string {
    const row = db.prepare("SELECT organiser_key FROM event WHERE id = 1").get() as { organiser_key: string } | undefined;
    if (row) return row.organiser_key;
    const key = randomBytes(18).toString("base64url");
    db.prepare("INSERT INTO event (id, organiser_key) VALUES (1, ?)").run(key);
    return key;
  }

  function getSettings(): EventSettings | null {
    const row = db.prepare("SELECT event_name, table_size, signup_deadline, review_deadline FROM event WHERE id = 1").get() as
      | { event_name: string | null; table_size: number | null; signup_deadline: string | null; review_deadline: string | null }
      | undefined;
    if (!row || row.table_size === null || row.signup_deadline === null || row.review_deadline === null) return null;
    return {
      ...(row.event_name ? { eventName: row.event_name } : {}),
      tableSize: row.table_size,
      signupDeadline: row.signup_deadline,
      reviewDeadline: row.review_deadline,
    };
  }

  /** Expects settings already checked by validateSettings. */
  function saveSettings(s: EventSettings): void {
    organiserKey(); // make sure the event row exists
    db.prepare("UPDATE event SET event_name = ?, table_size = ?, signup_deadline = ?, review_deadline = ? WHERE id = 1").run(
      s.eventName ?? null,
      s.tableSize,
      s.signupDeadline,
      s.reviewDeadline,
    );
  }

  /** A second sign-up with the same email updates that person's row instead of adding one. */
  function upsertResponse(input: ResponseInput, now: Date = new Date()): "added" | "updated" {
    if (!isValidEmail(input.email)) throw new Error(`Not a valid email: ${input.email}`);
    const name = input.name.trim();
    if (name === "") throw new Error("Name is required");
    const email = normaliseEmail(input.email);
    const existed = db.prepare("SELECT 1 FROM responses WHERE email = ?").get(email) !== undefined;
    const ts = now.toISOString();
    db.prepare(
      `INSERT INTO responses (email, name, self_key, want_with, avoid, matches, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         name = excluded.name, self_key = excluded.self_key, want_with = excluded.want_with,
         avoid = excluded.avoid, matches = excluded.matches, updated_at = excluded.updated_at`,
    ).run(
      email,
      name,
      input.selfKey ?? null,
      JSON.stringify(input.wantWith ?? []),
      JSON.stringify(input.avoid ?? []),
      JSON.stringify(input.matches ?? []),
      ts,
      ts,
    );
    return existed ? "updated" : "added";
  }

  function listResponses(): Response[] {
    const rows = db.prepare("SELECT * FROM responses ORDER BY created_at, rowid").all() as ResponseRow[];
    return rows.map((r) => ({
      email: r.email,
      name: r.name,
      selfKey: r.self_key,
      wantWith: JSON.parse(r.want_with),
      avoid: JSON.parse(r.avoid),
      matches: JSON.parse(r.matches),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  function countResponses(): number {
    return (db.prepare("SELECT COUNT(*) AS n FROM responses").get() as { n: number }).n;
  }

  function replaceInvitees(list: Invitee[]): void {
    db.exec("BEGIN");
    try {
      db.exec("DELETE FROM invitees");
      const ins = db.prepare("INSERT INTO invitees (key, name, email, position) VALUES (?, ?, ?, ?)");
      list.forEach((inv, i) => ins.run(inv.key, inv.name, inv.email, i));
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  function listInvitees(): Invitee[] {
    const rows = db.prepare("SELECT key, name, email FROM invitees ORDER BY position").all() as Invitee[];
    return rows.map((r) => ({ key: r.key, name: r.name, email: r.email }));
  }

  function savePlan(plan: Plan, now: Date = new Date()): void {
    db.prepare(
      `INSERT INTO plan (id, created_at, data) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at, data = excluded.data`,
    ).run(now.toISOString(), JSON.stringify(plan));
  }

  function getPlan(): { createdAt: string; plan: Plan } | null {
    const row = db.prepare("SELECT created_at, data FROM plan WHERE id = 1").get() as { created_at: string; data: string } | undefined;
    return row ? { createdAt: row.created_at, plan: JSON.parse(row.data) } : null;
  }

  return {
    organiserKey,
    getSettings,
    saveSettings,
    upsertResponse,
    listResponses,
    countResponses,
    replaceInvitees,
    listInvitees,
    savePlan,
    getPlan,
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
