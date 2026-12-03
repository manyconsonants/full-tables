// Adds made-up sign-ups so the organiser page has something to show before story 2 exists.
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

const first = ["Ann", "Bo", "Cy", "Dee", "Eli", "Fay", "Gus", "Hana", "Ivo", "Jun", "Kit", "Lea", "Max", "Nia", "Oli", "Pia", "Raj", "Sun", "Tom", "Uma"];
const last = ["Lee", "Tan", "Ng", "Lim", "Ong", "Koh", "Chan", "Wong", "Goh", "Teo"];

mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
const start = store.countResponses();

for (let i = 0; i < count; i++) {
  const n = start + i;
  const name = `${first[n % first.length]} ${last[Math.floor(n / first.length) % last.length]} ${n + 1}`;
  store.upsertResponse({ email: `guest${n + 1}@example.com`, name });
  if (trickle) {
    console.log(`Added ${name} (${store.countResponses()} signed up)`);
    await sleep(3000);
  }
}

// Repeat sign-ups with the same email (different case) should update rows, not add them.
if (!trickle && count >= 5) {
  for (let i = 1; i <= 5; i++) store.upsertResponse({ email: `GUEST${start + i}@Example.com`, name: `Repeat sign-up ${start + i}` });
}

console.log(`Done. ${store.countResponses()} signed up in ${dbPath}.`);
store.close();
