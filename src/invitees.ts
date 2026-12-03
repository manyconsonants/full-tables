// The department's invite list: reading it from CSV, and identifying invitees.
import { isValidEmail, normaliseEmail } from "./core.ts";

export type Invitee = { key: string; name: string; email: string | null };

/** Stable id for an invitee: their email if the list has one, otherwise their name. */
export function inviteeKey(name: string, email: string | null): string {
  return email ? normaliseEmail(email) : `name:${tidyName(name).toLowerCase()}`;
}

export function tidyName(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

/** Minimal RFC 4180 CSV: commas, quoted fields with "" escapes and line breaks, CRLF or LF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

export type InviteListResult = {
  invitees: Invitee[];
  problems: string[]; // shown to the organiser; none of them stop the upload
  error: string | null; // set when nothing usable was found
};

const isHeaderCell = (c: string) => /^(full\s*)?name$|^(first|given)\s*name$|^(last|family)\s*name$|^surname$|^e-?mail(\s*address)?$/i.test(c.trim());

export function parseInviteList(text: string): InviteListResult {
  const rows = parseCsv(text);
  if (!rows.some((r) => r.some((f) => f.trim() !== ""))) return { invitees: [], problems: [], error: "The file is empty." };

  const header = rows[0].some(isHeaderCell) ? rows[0].map((c) => c.trim().toLowerCase()) : null;
  const find = (re: RegExp) => (header ? header.findIndex((h) => re.test(h)) : -1);
  let nameCol = -1, firstCol = -1, lastCol = -1, emailCol = -1;
  if (header) {
    nameCol = find(/^(full\s*)?name$/);
    firstCol = find(/^(first|given)\s*name$/);
    lastCol = find(/^(last|family)\s*name$|^surname$/);
    emailCol = find(/^e-?mail/);
    if (nameCol === -1 && firstCol === -1) {
      return { invitees: [], problems: [], error: "Couldn't find a name column. Name the column \"Name\" (or \"First name\" and \"Last name\")." };
    }
  } else {
    // No header: names in the first column; emails in the second column if it looks like emails.
    nameCol = 0;
    const second = rows.map((r) => r[1] ?? "").filter((v) => v.trim() !== "");
    if (second.length > 0 && second.filter((v) => isValidEmail(v)).length >= second.length / 2) emailCol = 1;
  }

  const body = header ? rows.slice(1) : rows;
  const invitees: Invitee[] = [];
  const seen = new Map<string, number>(); // key -> row number
  const problems: string[] = [];
  let blank = 0;

  body.forEach((r, i) => {
    const line = i + (header ? 2 : 1);
    if (!r.some((f) => f.trim() !== "")) return; // empty row
    const name = tidyName(nameCol >= 0 ? (r[nameCol] ?? "") : `${r[firstCol] ?? ""} ${lastCol >= 0 ? (r[lastCol] ?? "") : ""}`);
    if (name === "") { blank++; return; }
    let email: string | null = emailCol >= 0 ? (r[emailCol] ?? "").trim() || null : null;
    if (email && !isValidEmail(email)) {
      problems.push(`Row ${line}: "${email}" isn't a valid email, so ${name} was added without one.`);
      email = null;
    }
    const key = inviteeKey(name, email);
    if (seen.has(key)) {
      problems.push(`Row ${line}: ${name} is listed twice (also row ${seen.get(key)}), so the repeat was skipped.`);
      return;
    }
    seen.set(key, line);
    invitees.push({ key, name, email: email ? normaliseEmail(email) : null });
  });

  if (blank > 0) problems.push(`${blank} ${blank === 1 ? "row had" : "rows had"} no name and ${blank === 1 ? "was" : "were"} skipped.`);
  // Same name, different emails: allowed (two different people), but worth knowing.
  const byName = new Map<string, number>();
  for (const inv of invitees) byName.set(inv.name.toLowerCase(), (byName.get(inv.name.toLowerCase()) ?? 0) + 1);
  for (const [name, n] of byName) {
    if (n > 1) problems.push(`${n} people are called "${invitees.find((x) => x.name.toLowerCase() === name)!.name}". Attendees will see the name twice when picking.`);
  }

  if (invitees.length === 0) return { invitees, problems, error: "No names found in the file." };
  return { invitees, problems, error: null };
}
