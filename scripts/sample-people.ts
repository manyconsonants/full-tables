// A made-up department of 240 people, used by the seed script and samples/invite-list.csv.
export const FIRST = ["Ann", "Robert", "Wei Ling", "Daniel", "Siti", "Marcus", "Priya", "Jonathan", "Mei", "Aaron",
  "Nurul", "Kenneth", "Grace", "Hafiz", "Rachel", "Vincent", "Deepa", "Samuel", "Joanne", "Arjun"];
export const LAST = ["Lee", "Tan", "Ng", "Lim", "Ong", "Koh", "Chan", "Wong", "Goh", "Teo", "Rahman", "Kumar"];
export const TEAMS = ["Finance", "Operations", "HR", "Product", "Engineering", "Sales"];

export type SamplePerson = { first: string; last: string; name: string; email: string; team: string };

export function samplePeople(): SamplePerson[] {
  const out: SamplePerson[] = [];
  for (let n = 0; n < FIRST.length * LAST.length; n++) {
    const first = FIRST[n % FIRST.length];
    const last = LAST[Math.floor(n / FIRST.length)];
    out.push({
      first,
      last,
      name: `${first} ${last}`,
      email: `${first.toLowerCase().replace(/\s+/g, "")}.${last.toLowerCase()}@dept.example`,
      team: TEAMS[n % TEAMS.length],
    });
  }
  return out;
}

/** CSV text as an organiser might export it from a spreadsheet. */
export function sampleCsv(): string {
  const rows = samplePeople().map((p, i) => `${1001 + i},${p.name},${p.team},${p.email}`);
  return ["Staff ID,Full name,Team,Email", ...rows].join("\r\n") + "\r\n";
}
