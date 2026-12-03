// Pure logic with no I/O, so it can be tested directly.

export const DEFAULT_TABLE_SIZE = 10;
/** Brief: aim for 90% of people who asked to sit with at least one of them (an aim, not a floor). */
export const PLAN_AIM = 0.9;

export type EventSettings = {
  /** Shown to attendees, e.g. "Department dinner, Fri 8 Jan". Optional. */
  eventName?: string;
  tableSize: number;
  signupDeadline: string; // "YYYY-MM-DDTHH:MM", local time, as entered by the organiser
  reviewDeadline: string;
};

export type SettingsInput = {
  eventName?: string;
  tableSize?: string;
  signupDeadline?: string;
  reviewDeadline?: string;
};

export type SettingsResult =
  | { ok: true; value: EventSettings }
  | { ok: false; errors: Partial<Record<keyof EventSettings, string>> };

/** Tables needed to seat everyone; the last table holds any remainder. */
export function tablesNeeded(signedUp: number, tableSize: number = DEFAULT_TABLE_SIZE): number {
  if (!Number.isInteger(tableSize) || tableSize < 1) throw new RangeError("tableSize must be a positive whole number");
  if (signedUp <= 0) return 0;
  return Math.ceil(signedUp / tableSize);
}

/** e.g. "187 signed up, 19 tables needed". */
export function countLine(signedUp: number, tableSize: number = DEFAULT_TABLE_SIZE, pickedByColleague = 0): string {
  const total = signedUp + pickedByColleague;
  const tables = tablesNeeded(total, tableSize);
  const tablesText = `${tables} ${tables === 1 ? "table" : "tables"} needed`;
  if (pickedByColleague === 0) return `${signedUp} signed up, ${tablesText}`;
  return `${signedUp} signed up + ${pickedByColleague} picked by a colleague = ${total} attending, ${tablesText}`;
}

/** Emails that differ only in case or surrounding spaces are the same person. */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normaliseEmail(email));
}

/** Each attendee may name up to one table's worth of people (decided in the brief). */
export const MAX_SIT_WITH = 9;
/** Not in the brief: a sanity limit only, so the form can't be stuffed. */
export const MAX_AVOID = 20;
/** Sign-up is open from setup until the sign-up deadline (organiser's local time). */
export function signupStatus(settings: EventSettings | null, now: Date): "not_set_up" | "open" | "closed" {
  if (!settings) return "not_set_up";
  return now.getTime() > new Date(settings.signupDeadline).getTime() ? "closed" : "open";
}

const DATETIME_LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function isValidDateTime(s: string): boolean {
  if (!DATETIME_LOCAL.test(s)) return false;
  // Parse as UTC so the round trip is exact; a date that rolls over (e.g. Feb 30) won't match.
  const d = new Date(s + ":00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 16) === s;
}

export function validateSettings(input: SettingsInput): SettingsResult {
  const errors: Partial<Record<keyof EventSettings, string>> = {};

  const sizeText = (input.tableSize ?? "").trim();
  const tableSize = Number(sizeText);
  if (sizeText === "" || !Number.isInteger(tableSize) || tableSize < 2) {
    errors.tableSize = "Table size must be a whole number of at least 2.";
  }

  const eventName = (input.eventName ?? "").trim().replace(/\s+/g, " ");
  if (eventName.length > 100) errors.eventName = "Keep the event name under 100 characters.";

  const signupDeadline = (input.signupDeadline ?? "").trim();
  const reviewDeadline = (input.reviewDeadline ?? "").trim();
  if (!isValidDateTime(signupDeadline)) errors.signupDeadline = "Enter a sign-up deadline date and time.";
  if (!isValidDateTime(reviewDeadline)) errors.reviewDeadline = "Enter a review deadline date and time.";
  if (!errors.signupDeadline && !errors.reviewDeadline && reviewDeadline <= signupDeadline) {
    errors.reviewDeadline = "The review deadline must be after the sign-up deadline.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { ...(eventName ? { eventName } : {}), tableSize, signupDeadline, reviewDeadline } };
}
