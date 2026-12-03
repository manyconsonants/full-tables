// The review round: sending the first plan, the change window, and (story 5) manual edits.
// Pure logic with no I/O, so it can be tested directly.
import type { EventSettings } from "./core.ts";
import { type Plan, type PlanPerson, resolveInvitees, type Seat } from "./planner.ts";
import type { Invitee } from "./invitees.ts";

/** Brief: the change window should be about 2 days; shorter only warns. */
export const AIM_WINDOW_HOURS = 48;

/** Organiser-entered local times ("YYYY-MM-DDTHH:MM") are read the same way as the sign-up deadline. */
const at = (local: string) => new Date(local).getTime();

/** Attendees can ask for a change from when the plan is sent until the review deadline. */
export function changeWindowOpen(settings: EventSettings | null, sentAt: string | null, now: Date): boolean {
  return !!settings && !!sentAt && now.getTime() <= at(settings.reviewDeadline);
}

export type SendCheck = { blockers: string[]; warnings: string[] };

/** What stops the first plan going out, and what the organiser should know first. */
export function firstSendCheck(m: { plan: Plan | null; settings: EventSettings | null; changedSince: number; now: Date }): SendCheck {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!m.settings) blockers.push("Set up the event first.");
  if (!m.plan) blockers.push("Make a plan first.");
  if (m.plan && m.plan.stats.avoidConflicts > 0) {
    blockers.push(`${m.plan.stats.avoidConflicts} avoid ${m.plan.stats.avoidConflicts === 1 ? "conflict" : "conflicts"}: nobody can be sent a table next to someone they asked to avoid.`);
  }
  if (m.settings) {
    const hoursLeft = (at(m.settings.reviewDeadline) - m.now.getTime()) / 3_600_000;
    if (hoursLeft <= 0) {
      blockers.push("The review deadline has passed, so nobody could ask for a change. Move it later in the event setup first.");
    } else if (hoursLeft < AIM_WINDOW_HOURS) {
      const h = Math.floor(hoursLeft);
      warnings.push(`Attendees will have only ${h < 1 ? "under an hour" : `${h} ${h === 1 ? "hour" : "hours"}`} to ask for a change (until the review deadline). The aim is about 2 days.`);
    }
  }
  if (m.changedSince > 0) {
    warnings.push(`${m.changedSince} sign-up${m.changedSince === 1 ? " was" : "s were"} added or changed since this plan was made, and what's sent won't reflect ${m.changedSince === 1 ? "it" : "them"}. Make the plan again first.`);
  }
  return { blockers, warnings };
}

/** Attendee change requests are short notes, and a few per person at most. */
export const MAX_REQUEST_CHARS = 1000;
export const MAX_REQUESTS_PER_PERSON = 5;

// ---------- Story 5: manual edits and the final plan ----------

/** The plan as the organiser is editing it after sending. Removed people are kept so they can be told. */
export type Working = { tables: Seat[][]; removed: Seat[] };

/** One change to where someone sits. Table numbers are 1-based; null means "not seated". */
export type SeatChange = { email: string; name: string; from: number | null; to: number | null };

/** Who each person asked to avoid, as emails of people who signed up. */
export function resolveAvoids(people: PlanPerson[], invitees: Invitee[]): Map<string, Set<string>> {
  const { emailOf } = resolveInvitees(people, invitees);
  const signedUp = new Set(people.map((p) => p.email));
  const out = new Map<string, Set<string>>();
  for (const p of people) {
    const set = new Set<string>();
    for (const typed of p.avoid) {
      const m = p.matches.find((x) => x.kind === "avoid" && x.typed.toLowerCase() === typed.toLowerCase());
      const e = m?.status === "picked" && m.inviteeKey ? emailOf.get(m.inviteeKey) : m?.status === "matched" ? m.matchedEmail : null;
      if (e && e !== p.email && signedUp.has(e)) set.add(e);
    }
    if (set.size) out.set(p.email, set);
  }
  return out;
}

export type TableCheck = {
  tables: { table: number; count: number; seats: number }[]; // seats: every table has tableSize seats
  conflicts: { table: number; a: Seat; b: Seat }[]; // a asked to avoid b (or both ways, listed once)
  unseated: Seat[]; // signed up, not removed, not at a table
  over: number; // tables with more people than seats
};

/**
 * The live check while editing: each table's count against its seats (every table has tableSize
 * seats; fewer people is fine, more isn't), every avoid pair at the same table, and anyone signed
 * up who has no seat and wasn't removed on purpose.
 */
export function checkTables(w: Working, tableSize: number, avoids: Map<string, Set<string>>, signedUp: Seat[]): TableCheck {
  const seated = new Set(w.tables.flat().map((s) => s.email));
  const removed = new Set(w.removed.map((s) => s.email));
  const unseated = signedUp.filter((s) => !seated.has(s.email) && !removed.has(s.email));
  const tables = w.tables.map((seats, i) => ({ table: i + 1, count: seats.length, seats: tableSize }));
  const conflicts: TableCheck["conflicts"] = [];
  w.tables.forEach((seats, i) => {
    for (let x = 0; x < seats.length; x++) {
      for (let y = x + 1; y < seats.length; y++) {
        const a = seats[x], b = seats[y];
        if (avoids.get(a.email)?.has(b.email)) conflicts.push({ table: i + 1, a, b });
        else if (avoids.get(b.email)?.has(a.email)) conflicts.push({ table: i + 1, a: b, b: a });
      }
    }
  });
  return { tables, conflicts, unseated, over: tables.filter((t) => t.count > t.seats).length };
}

/** Where someone is now: a 1-based table number, "removed", or null if they have no seat. */
export function whereIs(w: Working, email: string): number | "removed" | null {
  const t = w.tables.findIndex((seats) => seats.some((s) => s.email === email));
  if (t !== -1) return t + 1;
  return w.removed.some((s) => s.email === email) ? "removed" : null;
}

/**
 * Moves one person to a table (1-based) or off the plan ("remove"). Works for someone not yet
 * seated too. Returns the new plan and what changed, or null if nothing would change.
 */
export function movePerson(w: Working, person: Seat, to: number | "remove"): { working: Working; change: SeatChange } | null {
  if (to !== "remove" && (!Number.isInteger(to) || to < 1 || to > w.tables.length)) throw new RangeError(`No table ${to}`);
  const now = whereIs(w, person.email);
  if (now === to || (to === "remove" && now === "removed")) return null;
  const tables = w.tables.map((seats) => seats.filter((s) => s.email !== person.email));
  const removed = w.removed.filter((s) => s.email !== person.email);
  if (to === "remove") removed.push(person);
  else tables[to - 1].push(person);
  return {
    working: { tables, removed },
    change: { email: person.email, name: person.name, from: typeof now === "number" ? now : null, to: to === "remove" ? null : to },
  };
}

/**
 * Each person's overall change from the move log: where they started and where they ended up.
 * Moves that cancel out (19 → 1, then 1 → 19) leave nothing; 19 → 1 then 1 → 2 is just 19 → 2.
 * Most recently moved first.
 */
export function netChanges(log: SeatChange[]): SeatChange[] {
  const byPerson = new Map<string, SeatChange>();
  for (const c of log) {
    const prev = byPerson.get(c.email);
    byPerson.delete(c.email); // re-insert so the most recently moved ends up last
    byPerson.set(c.email, { email: c.email, name: c.name, from: prev ? prev.from : c.from, to: c.to });
  }
  return [...byPerson.values()].filter((c) => c.from !== c.to).reverse();
}

/** What stops the final plan going out, and what the organiser should know first. */
export function finalSendCheck(c: TableCheck, m: { openRequests: number; windowOpenUntil: string | null }): SendCheck {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (c.conflicts.length > 0) blockers.push(`${c.conflicts.length} avoid ${c.conflicts.length === 1 ? "conflict" : "conflicts"}: move someone first.`);
  if (c.unseated.length > 0) blockers.push(`${c.unseated.length} signed-up ${c.unseated.length === 1 ? "person has" : "people have"} no table: seat or remove them first.`);
  if (c.over > 0) blockers.push(`${c.over} ${c.over === 1 ? "table has" : "tables have"} more people than seats: move someone first.`);
  if (m.openRequests > 0) warnings.push(`${m.openRequests} change ${m.openRequests === 1 ? "request is" : "requests are"} still open. Mark each one done or not possible so people are told.`);
  if (m.windowOpenUntil) warnings.push(`Attendees can still ask for a change until ${m.windowOpenUntil}. Sending the final plan closes that.`);
  return { blockers, warnings };
}
