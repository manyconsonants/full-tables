// Adds made-up sign-ups so there's something to see, match against and plan.
// Loads the sample department invite list (samples/invite-list.csv, 240 people) if none is
// loaded yet, then signs up the first N of them. People come in friend groups of varied
// sizes (some bigger than a table). Most pick themselves and their friends from the invite
// list; some keep a typed name instead (a typo, nickname or first name only), recorded the
// way the AI would match it. A few pick someone who never signs up. No AI is called.
// Usage:
//   npm run seed                 adds 187 people, plus 5 repeat sign-ups by email
//   npm run seed -- 40           adds 40 people
//   npm run seed -- 10 --trickle adds 10 people, one every 3 seconds (watch the live count)
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { inviteeKey } from "../src/invitees.ts";
import { openStore, type NameMatch, type ResponseInput } from "../src/store.ts";
import { samplePeople } from "./sample-people.ts";

const args = process.argv.slice(2);
const trickle = args.includes("--trickle");
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 187);
const dbPath = process.env.DB_PATH ?? "data/full-tables.db";

const dept = samplePeople();
const invitees = dept.map((p) => ({ key: inviteeKey(p.name, p.email), name: p.name, email: p.email }));
const nick: Record<string, string> = { Robert: "Bob", Daniel: "Dan", Jonathan: "Jon", Kenneth: "Ken", Samuel: "Sam", Vincent: "Vince" };

/** Friend-group sizes, repeating. 13 is bigger than a table on purpose. */
const groupSizes = [4, 2, 6, 1, 3, 5, 2, 1, 8, 3, 4, 1, 2, 13, 5, 3, 1, 6, 2, 4, 1, 3, 7, 2, 1];
const groupStart: number[] = [];
for (let g = 0, at = 0; at < dept.length; g++) {
  const size = groupSizes[g % groupSizes.length];
  for (let k = 0; k < size && at + k < dept.length; k++) groupStart[at + k] = at;
  at += size;
}

/** How person n names friend j: usually picked from the list, sometimes kept as typed. */
function nameFor(n: number, j: number, kind: "want" | "avoid"): NameMatch {
  const f = dept[j];
  switch ((n + j) % 7) {
    case 3: return { typed: `${nick[f.first] ?? f.first} ${nick[f.first] ? f.last : f.last[0] + "."}`, kind, status: "matched", matchedEmail: f.email };
    case 5: return { typed: f.first, kind, status: "ambiguous", matchedEmail: null };
    default: return { typed: f.name, kind, status: "picked", matchedEmail: null, inviteeKey: invitees[j].key };
  }
}

function signupFor(n: number): ResponseInput {
  const start = groupStart[n];
  const friends = n > start ? [n - 1, ...(n - 2 >= start && n % 3 === 0 ? [n - 2] : [])] : [];
  const matches = friends.map((j) => nameFor(n, j, "want"));
  // A few pick a colleague who never fills in the form: picking them signs them up.
  if (n % 17 === 9) matches.push({ typed: dept[230 + (n % 10)].name, kind: "want", status: "picked", matchedEmail: null, inviteeKey: invitees[230 + (n % 10)].key });
  // A few ask to avoid someone in another group.
  if (n % 25 === 20) matches.push({ ...nameFor(n, n - 15, "avoid"), status: "picked", typed: dept[n - 15].name, inviteeKey: invitees[n - 15].key });
  return {
    email: dept[n].email,
    name: dept[n].name,
    selfKey: invitees[n].key, // everyone picks their own name from the list
    wantWith: matches.filter((m) => m.kind === "want").map((m) => m.typed),
    avoid: matches.filter((m) => m.kind === "avoid").map((m) => m.typed),
    matches,
  };
}

mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
if (store.listInvitees().length === 0) {
  store.replaceInvitees(invitees);
  console.log(`Loaded the sample invite list (${invitees.length} people).`);
}
const start = store.countResponses();
const end = Math.min(start + count, 230); // the last 10 never fill in the form (some are picked by colleagues)

for (let n = start; n < end; n++) {
  store.upsertResponse(signupFor(n));
  if (trickle) {
    console.log(`Added ${dept[n].name} (${store.countResponses()} signed up)`);
    await sleep(3000);
  }
}

// Repeat sign-ups with the same email (different case) should update rows, not add them.
if (!trickle && end - start >= 5) {
  for (let n = start; n < start + 5; n++) store.upsertResponse({ ...signupFor(n), email: dept[n].email.toUpperCase() });
}

console.log(`Done. ${store.countResponses()} signed up in ${dbPath}.`);
store.close();
