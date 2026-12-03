// The words of every message to attendees. Pure functions, so they can be tested directly.
import type { Plan } from "./planner.ts";
import type { OutgoingMessage } from "./store.ts";

/** "A", "A and B", "A, B and C". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A "YYYY-MM-DDTHH:MM" local time as e.g. "Tuesday 12 January at 18:00". */
export function deadlineWords(local: string): string {
  const d = new Date(local + ":00Z"); // read the digits as written, whatever the server's time zone
  const day = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return `${day} at ${local.slice(11, 16)}`;
}

export type Seating = { table: number; tablemates: string[] };

/** Where each person sits, by email. Tables are numbered from 1. */
export function seatingByEmail(tables: Plan["tables"]): Map<string, Seating> {
  const out = new Map<string, Seating>();
  tables.forEach((seats, i) => {
    for (const s of seats) out.set(s.email, { table: i + 1, tablemates: seats.filter((o) => o.email !== s.email).map((o) => o.name) });
  });
  return out;
}

function tableLine(s: Seating): string {
  return s.tablemates.length > 0
    ? `You're at table ${s.table} with ${listNames(s.tablemates)}.`
    : `You're at table ${s.table}.`;
}

/** The first plan: their table, tablemates, and the one link to ask for a change. */
export function firstPlanMessage(m: { email: string; name: string; seating: Seating; link: string; reviewDeadline: string }): OutgoingMessage {
  const body = [
    `Hi ${m.name},`,
    "",
    tableLine(m.seating),
    "",
    "If you're happy with that, there's nothing to do.",
    `If you'd like a change, ask here by ${deadlineWords(m.reviewDeadline)}:`,
    m.link,
    "",
    "We'll send everyone their final table after that.",
  ].join("\n");
  return { kind: "first", email: m.email, subject: `Your table: table ${m.seating.table}`, body };
}
