// Pure logic with no I/O, so it can be tested directly.

export const DEFAULT_TABLE_SIZE = 10;
/** Brief: aim for 90% of people who asked to sit with at least one of them (an aim, not a floor). */
export const PLAN_AIM = 0.9;

export type EventSettings = {
  tableSize: number;
  signupDeadline: string; // "YYYY-MM-DDTHH:MM", local time, as entered by the organiser
  reviewDeadline: string;
};

export type SettingsInput = {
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
export function countLine(signedUp: number, tableSize: number = DEFAULT_TABLE_SIZE): string {
  const tables = tablesNeeded(signedUp, tableSize);
  return `${signedUp} signed up, ${tables} ${tables === 1 ? "table" : "tables"} needed`;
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
const MAX_NAME_LENGTH = 100;

/** One name per line; trims, collapses spaces, drops blanks and case-insensitive repeats. */
export function parseNames(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.trim().replace(/\s+/g, " ");
    if (name === "" || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

export type SignupInput = { name?: string; email?: string; wantWith?: string; avoid?: string };
export type Signup = { name: string; email: string; wantWith: string[]; avoid: string[] };
export type SignupResult = { ok: true; value: Signup } | { ok: false; errors: Partial<Record<keyof Signup, string>> };

export function validateSignup(input: SignupInput): SignupResult {
  const errors: Partial<Record<keyof Signup, string>> = {};
  const name = (input.name ?? "").trim().replace(/\s+/g, " ");
  const email = (input.email ?? "").trim();
  const wantWith = parseNames(input.wantWith ?? "");
  const avoid = parseNames(input.avoid ?? "");

  if (name === "") errors.name = "Enter your name.";
  else if (name.length > MAX_NAME_LENGTH) errors.name = "That name is too long.";
  if (!isValidEmail(email)) errors.email = "Enter a valid email address.";
  if (wantWith.length > MAX_SIT_WITH) errors.wantWith = `You can name up to ${MAX_SIT_WITH} people (you named ${wantWith.length}).`;
  else if (wantWith.some((n) => n.length > MAX_NAME_LENGTH)) errors.wantWith = "One of these names is too long.";
  if (avoid.length > MAX_AVOID) errors.avoid = `You can name up to ${MAX_AVOID} people to avoid.`;
  else if (avoid.some((n) => n.length > MAX_NAME_LENGTH)) errors.avoid = "One of these names is too long.";
  const inBoth = wantWith.filter((w) => avoid.some((a) => a.toLowerCase() === w.toLowerCase()));
  if (inBoth.length > 0 && !errors.avoid) errors.avoid = `${inBoth.join(", ")} is in both lists. Pick one.`;

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { name, email: normaliseEmail(email), wantWith, avoid } };
}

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

  const signupDeadline = (input.signupDeadline ?? "").trim();
  const reviewDeadline = (input.reviewDeadline ?? "").trim();
  if (!isValidDateTime(signupDeadline)) errors.signupDeadline = "Enter a sign-up deadline date and time.";
  if (!isValidDateTime(reviewDeadline)) errors.reviewDeadline = "Enter a review deadline date and time.";
  if (!errors.signupDeadline && !errors.reviewDeadline && reviewDeadline <= signupDeadline) {
    errors.reviewDeadline = "The review deadline must be after the sign-up deadline.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { tableSize, signupDeadline, reviewDeadline } };
}
