// Adds made-up sign-ups so there's something to see and to match names against.
// Names are realistic and unique; some typed tablemate names have typos, nicknames
// or missing surnames, like real sign-ups. Seeded rows skip the AI check.
// Usage:
//   npm run seed                 adds 187 people, plus 5 repeat sign-ups by email
//   npm run seed -- 40           adds 40 people
//   npm run seed -- 10 --trickle adds 10 people, one every 3 seconds (watch the live count)
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { openStore } from "../src/store.ts";

const args = process.argv.slice(2);
const trickle = args.includes("--trickle");
const count = Number(args.find((a) => /^\d+$/.test(a)) ?? 187);
const dbPath = process.env.DB_PATH ?? "data/full-tables.db";

const first = ["Ann", "Robert", "Wei Ling", "Daniel", "Siti", "Marcus", "Priya", "Jonathan", "Mei", "Aaron",
  "Nurul", "Kenneth", "Grace", "Hafiz", "Rachel", "Vincent", "Deepa", "Samuel", "Joanne", "Arjun"];
const last = ["Lee", "Tan", "Ng", "Lim", "Ong", "Koh", "Chan", "Wong", "Goh", "Teo", "Rahman", "Kumar"];
const nick: Record<string, string> = { Robert: "Bob", Daniel: "Dan", Jonathan: "Jon", Kenneth: "Ken", Samuel: "Sam", Vincent: "Vince" };

const personName = (n: number) => `${first[n % first.length]} ${last[Math.floor(n / first.length) % last.length]}`;
const email = (n: number) => `guest${n + 1}@example.com`;

/** How someone might type this person's name: full, nickname, first name only, or with a typo. */
function typed(n: number, style: number): string {
  const [f, l] = [first[n % first.length], last[Math.floor(n / first.length) % last.length]];
  switch (style % 4) {
    case 0: return `${f} ${l}`;
    case 1: return nick[f] ? `${nick[f]} ${l}` : `${f} ${l[0]}.`;
    case 2: return f;
    default: return `${f} ${l.length > 3 ? l.slice(0, -2) + l.slice(-1) : l + l.slice(-1)}`; // drop or double a letter
  }
}

mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
const start = store.countResponses();

for (let i = 0; i < count; i++) {
  const n = start + i;
  // Mostly ask for one or two of the people who signed up just before; a few ask for nobody.
  const wantWith = n % 7 === 0 || n < 2 ? [] : [typed(n - 1, n), ...(n % 3 === 0 ? [typed(n - 2, n + 1)] : [])];
  const avoid = n % 25 === 5 ? [typed(n - 4, 0)] : [];
  store.upsertResponse({ email: email(n), name: personName(n), wantWith, avoid });
  if (trickle) {
    console.log(`Added ${personName(n)} (${store.countResponses()} signed up)`);
    await sleep(3000);
  }
}

// Repeat sign-ups with the same email (different case) should update rows, not add them.
if (!trickle && count >= 5) {
  for (let i = 0; i < 5; i++) store.upsertResponse({ email: email(start + i).toUpperCase(), name: personName(start + i) });
}

console.log(`Done. ${store.countResponses()} signed up in ${dbPath}.`);
store.close();
