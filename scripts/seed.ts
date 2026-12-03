// Adds made-up sign-ups so there's something to see, match against and plan.
// People come in friend groups of varied sizes (some bigger than a table). Each person
// after the first in a group types the names of one or two friends who signed up before
// them, sometimes with a typo, nickname or first name only, like real sign-ups.
// Seeded rows record a match for each typed name the way the AI would (first names
// only come out as "could be several"); they don't call the AI.
// Usage:
//   npm run seed                 adds 187 people, plus 5 repeat sign-ups by email
//   npm run seed -- 40           adds 40 people
//   npm run seed -- 10 --trickle adds 10 people, one every 3 seconds (watch the live count)
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { openStore, type NameMatch, type ResponseInput } from "../src/store.ts";

const args = process.argv.slice(2);
const trickle = args.includes("--trickle");
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 187);
const dbPath = process.env.DB_PATH ?? "data/full-tables.db";

const first = ["Ann", "Robert", "Wei Ling", "Daniel", "Siti", "Marcus", "Priya", "Jonathan", "Mei", "Aaron",
  "Nurul", "Kenneth", "Grace", "Hafiz", "Rachel", "Vincent", "Deepa", "Samuel", "Joanne", "Arjun"];
const last = ["Lee", "Tan", "Ng", "Lim", "Ong", "Koh", "Chan", "Wong", "Goh", "Teo", "Rahman", "Kumar"];
const nick: Record<string, string> = { Robert: "Bob", Daniel: "Dan", Jonathan: "Jon", Kenneth: "Ken", Samuel: "Sam", Vincent: "Vince" };

const firstOf = (n: number) => first[n % first.length];
const lastOf = (n: number) => last[Math.floor(n / first.length) % last.length];
const personName = (n: number) => `${firstOf(n)} ${lastOf(n)}`;
const email = (n: number) => `guest${n + 1}@example.com`;

/** Friend-group sizes, repeating. 13 is bigger than a table on purpose. */
const groupSizes = [4, 2, 6, 1, 3, 5, 2, 1, 8, 3, 4, 1, 2, 13, 5, 3, 1, 6, 2, 4, 1, 3, 7, 2, 1];
const groupStart: number[] = []; // groupStart[n] = index of the first person in n's group
for (let g = 0, at = 0; at < 2000; g++) {
  const size = groupSizes[g % groupSizes.length];
  for (let k = 0; k < size; k++) groupStart[at + k] = at;
  at += size;
}

/** How person n might type friend j's name, and what the AI would make of it. */
function typedFor(n: number, j: number): NameMatch {
  const f = firstOf(j), l = lastOf(j);
  switch ((n + j) % 5) {
    case 2: return { typed: `${nick[f] ?? f} ${nick[f] ? l : l[0] + "."}`, kind: "want", status: "matched", matchedEmail: email(j) };
    case 3: return { typed: `${f} ${l.length > 3 ? l.slice(0, -2) + l.slice(-1) : l + l.slice(-1)}`, kind: "want", status: "matched", matchedEmail: email(j) };
    case 4: return { typed: f, kind: "want", status: "ambiguous", matchedEmail: null };
    default: return { typed: personName(j), kind: "want", status: "matched", matchedEmail: email(j) };
  }
}

function signupFor(n: number): ResponseInput {
  const start = groupStart[n];
  const friends = n > start ? [n - 1, ...(n - 2 >= start && n % 3 === 0 ? [n - 2] : [])] : [];
  const matches = friends.map((j) => typedFor(n, j));
  if (n % 17 === 9) matches.push({ typed: "Pat Quinn", kind: "want", status: "not_found", matchedEmail: null });
  // A few people ask to avoid someone who signed up earlier in another group.
  if (n % 25 === 20) matches.push({ typed: personName(n - 15), kind: "avoid", status: "matched", matchedEmail: email(n - 15) });
  return {
    email: email(n),
    name: personName(n),
    wantWith: matches.filter((m) => m.kind === "want").map((m) => m.typed),
    avoid: matches.filter((m) => m.kind === "avoid").map((m) => m.typed),
    matches,
  };
}

mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
const start = store.countResponses();

for (let i = 0; i < count; i++) {
  const n = start + i;
  store.upsertResponse(signupFor(n));
  if (trickle) {
    console.log(`Added ${personName(n)} (${store.countResponses()} signed up)`);
    await sleep(3000);
  }
}

// Repeat sign-ups with the same email (different case) should update rows, not add them.
if (!trickle && count >= 5) {
  for (let i = 0; i < 5; i++) store.upsertResponse({ ...signupFor(start + i), email: email(start + i).toUpperCase() });
}

console.log(`Done. ${store.countResponses()} signed up in ${dbPath}.`);
store.close();
