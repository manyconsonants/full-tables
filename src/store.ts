// SQLite storage for the one event: its settings, invite list, sign-up responses and seating plan.
// Responses are kept in their own table, apart from any seating.
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { type EventSettings, isValidEmail, normaliseEmail } from "./core.ts";
import type { Invitee } from "./invitees.ts";
import type { Plan } from "./planner.ts";
import type { SeatChange, Working } from "./review.ts";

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

export type ChangeRequest = {
  id: number;
  email: string;
  text: string;
  createdAt: string;
  status: "open" | "done" | "not_possible";
  reason: string | null; // why it's not possible; goes in the final message
  resolvedAt: string | null;
};

export type OutgoingMessage = { kind: string; email: string; subject: string; body: string };

export type OutboxMessage = OutgoingMessage & {
  id: number;
  createdAt: string;
  status: "queued" | "sent" | "failed" | "kept";
  error: string | null;
  sentAt: string | null;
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
  db.exec(`
    -- Each attendee's personal link token, made when the first plan is sent.
    CREATE TABLE IF NOT EXISTS tokens (
      email TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE
    );
    -- What attendees ask for through their link. status: open, done, not_possible.
    CREATE TABLE IF NOT EXISTS change_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      reason TEXT,
      resolved_at TEXT
    );
    -- Every message to an attendee. status: queued, sent, failed, kept (no email key, so not sent).
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      error TEXT,
      sent_at TEXT
    );
  `);
  db.exec(`
    -- Every manual change to where someone sits after the plan is sent. Table null: not seated.
    CREATE TABLE IF NOT EXISTS seat_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      from_table INTEGER,
      to_table INTEGER
    );
  `);
  const planCols = (db.prepare("PRAGMA table_info(plan)").all() as { name: string }[]).map((c) => c.name);
  if (!planCols.includes("sent_at")) db.exec("ALTER TABLE plan ADD COLUMN sent_at TEXT");
  // The plan as edited by hand after sending (null until the first edit), and when the final plan went out.
  if (!planCols.includes("working")) db.exec("ALTER TABLE plan ADD COLUMN working TEXT");
  if (!planCols.includes("final_at")) db.exec("ALTER TABLE plan ADD COLUMN final_at TEXT");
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

  /** Once the first plan is sent it is locked: making it again would change what attendees were told. */
  function savePlan(plan: Plan, now: Date = new Date()): void {
    if (getPlan()?.sentAt) throw new Error("The plan has been sent and can't be replaced");
    db.prepare(
      `INSERT INTO plan (id, created_at, data) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at, data = excluded.data`,
    ).run(now.toISOString(), JSON.stringify(plan));
  }

  function getPlan(): { createdAt: string; plan: Plan; sentAt: string | null; finalAt: string | null } | null {
    const row = db.prepare("SELECT created_at, data, sent_at, final_at FROM plan WHERE id = 1").get() as
      | { created_at: string; data: string; sent_at: string | null; final_at: string | null }
      | undefined;
    return row ? { createdAt: row.created_at, plan: JSON.parse(row.data), sentAt: row.sent_at, finalAt: row.final_at } : null;
  }

  /** The plan as it stands after manual edits; the sent plan until the first edit. */
  function getWorking(): Working | null {
    const row = db.prepare("SELECT data, working FROM plan WHERE id = 1").get() as { data: string; working: string | null } | undefined;
    if (!row) return null;
    return row.working ? JSON.parse(row.working) : { tables: (JSON.parse(row.data) as Plan).tables, removed: [] };
  }

  /** Saves a manual edit and logs it in one step, so no change goes unrecorded. Refused once the final plan is sent. */
  function applySeatChange(working: Working, change: SeatChange, now: Date = new Date()): void {
    const p = getPlan();
    if (!p?.sentAt) throw new Error("The plan hasn't been sent yet");
    if (p.finalAt) throw new Error("The final plan has been sent");
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE plan SET working = ? WHERE id = 1").run(JSON.stringify(working));
      db.prepare("INSERT INTO seat_log (at, email, name, from_table, to_table) VALUES (?, ?, ?, ?, ?)").run(
        now.toISOString(), change.email, change.name, change.from, change.to,
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  function listSeatLog(): (SeatChange & { id: number; at: string })[] {
    const rows = db.prepare("SELECT * FROM seat_log ORDER BY id").all() as {
      id: number; at: string; email: string; name: string; from_table: number | null; to_table: number | null;
    }[];
    return rows.map((r) => ({ id: r.id, at: r.at, email: r.email, name: r.name, from: r.from_table, to: r.to_table }));
  }

  /** Locks everything: no more edits or requests. Returns false if already sent or not ready. */
  function markFinalSent(now: Date = new Date()): boolean {
    return db.prepare("UPDATE plan SET final_at = ? WHERE id = 1 AND sent_at IS NOT NULL AND final_at IS NULL").run(now.toISOString()).changes === 1;
  }

  /** Marks a change request done, not possible (with the reason the person will be told), or open again. */
  function setRequestStatus(id: number, status: ChangeRequest["status"], reason: string | null = null, now: Date = new Date()): boolean {
    const r = status === "not_possible" ? (reason ?? "").trim() : "";
    if (status === "not_possible" && r === "") throw new Error("Say why it's not possible; the person will be told");
    return db.prepare("UPDATE change_requests SET status = ?, reason = ?, resolved_at = ? WHERE id = ?").run(
      status, r || null, status === "open" ? null : now.toISOString(), id,
    ).changes === 1;
  }

  /** Locks the plan as sent. Returns false if there is no plan or it was already sent. */
  function markPlanSent(now: Date = new Date()): boolean {
    return db.prepare("UPDATE plan SET sent_at = ? WHERE id = 1 AND sent_at IS NULL").run(now.toISOString()).changes === 1;
  }

  /** The person's link token, made on first use. */
  function tokenFor(email: string): string {
    const row = db.prepare("SELECT token FROM tokens WHERE email = ?").get(email) as { token: string } | undefined;
    if (row) return row.token;
    const token = randomBytes(18).toString("base64url");
    db.prepare("INSERT INTO tokens (email, token) VALUES (?, ?)").run(email, token);
    return token;
  }

  function emailForToken(token: string): string | null {
    const row = db.prepare("SELECT email FROM tokens WHERE token = ?").get(token) as { email: string } | undefined;
    return row?.email ?? null;
  }

  function addChangeRequest(email: string, text: string, now: Date = new Date()): number {
    const t = text.trim();
    if (t === "") throw new Error("A change request needs some text");
    return Number(db.prepare("INSERT INTO change_requests (email, text, created_at) VALUES (?, ?, ?)").run(email, t, now.toISOString()).lastInsertRowid);
  }

  function listChangeRequests(): ChangeRequest[] {
    const rows = db.prepare("SELECT * FROM change_requests ORDER BY id").all() as {
      id: number; email: string; text: string; created_at: string; status: ChangeRequest["status"]; reason: string | null; resolved_at: string | null;
    }[];
    return rows.map((r) => ({ id: r.id, email: r.email, text: r.text, createdAt: r.created_at, status: r.status, reason: r.reason, resolvedAt: r.resolved_at }));
  }

  function queueMessages(msgs: OutgoingMessage[], now: Date = new Date()): void {
    const ins = db.prepare("INSERT INTO outbox (kind, email, subject, body, created_at) VALUES (?, ?, ?, ?, ?)");
    db.exec("BEGIN");
    try {
      for (const m of msgs) ins.run(m.kind, m.email, m.subject, m.body, now.toISOString());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  function listOutbox(filter: { status?: OutboxMessage["status"]; kind?: string } = {}): OutboxMessage[] {
    const rows = db.prepare("SELECT * FROM outbox ORDER BY id").all() as {
      id: number; kind: string; email: string; subject: string; body: string; created_at: string; status: OutboxMessage["status"]; error: string | null; sent_at: string | null;
    }[];
    return rows
      .map((r) => ({ id: r.id, kind: r.kind, email: r.email, subject: r.subject, body: r.body, createdAt: r.created_at, status: r.status, error: r.error, sentAt: r.sent_at }))
      .filter((m) => (!filter.status || m.status === filter.status) && (!filter.kind || m.kind === filter.kind));
  }

  function markMessage(id: number, status: OutboxMessage["status"], error: string | null = null, now: Date = new Date()): void {
    db.prepare("UPDATE outbox SET status = ?, error = ?, sent_at = ? WHERE id = ?").run(status, error, status === "sent" ? now.toISOString() : null, id);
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
    markPlanSent,
    getWorking,
    applySeatChange,
    listSeatLog,
    markFinalSent,
    setRequestStatus,
    tokenFor,
    emailForToken,
    addChangeRequest,
    listChangeRequests,
    queueMessages,
    listOutbox,
    markMessage,
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof openStore>;
