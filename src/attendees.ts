// Who is attending: everyone who filled in the form, plus everyone picked from the invite list
// as someone's tablemate (brief, story 2: picking a colleague signs them up too). Pure logic.
import type { Invitee } from "./invitees.ts";
import { resolveInvitees } from "./planner.ts";
import type { Response } from "./store.ts";

/** Someone attending because colleagues picked them, without filling in the form themselves. */
export type PickedAttendee = Response & {
  pickedBy: string[]; // names of the people who picked them
  hasEmail: boolean; // false when the invite list has no email for them, so they can't be messaged
};

export type Attending = {
  /** Everyone to seat: form sign-ups first (in sign-up order), then picked people (in invite-list order). */
  people: Response[];
  /** Just the picked people, with who picked them. */
  picked: PickedAttendee[];
};

/**
 * Adds a picked person for each invitee chosen as a tablemate who isn't already attending through a
 * form sign-up (their own pick of themselves, their invite-list email, or a unique exact name).
 * Picking someone to avoid doesn't sign them up. A picked person's id is their invite-list email,
 * or the invitee key when the list has no email, and selfKey ties them to their invitee.
 */
export function attendingPeople(responses: Response[], invitees: Invitee[]): Attending {
  const { emailOf } = resolveInvitees(responses, invitees);
  const pickers = new Map<string, Response[]>();
  for (const r of responses) {
    for (const m of r.matches) {
      if (m.kind !== "want" || m.status !== "picked" || !m.inviteeKey) continue;
      const list = pickers.get(m.inviteeKey) ?? [];
      if (!list.includes(r)) list.push(r);
      pickers.set(m.inviteeKey, list);
    }
  }

  const picked: PickedAttendee[] = [];
  for (const inv of invitees) {
    const by = pickers.get(inv.key);
    if (!by || emailOf.has(inv.key)) continue;
    const times = by.map((r) => r.createdAt).sort();
    const updates = by.map((r) => r.updatedAt).sort();
    picked.push({
      email: inv.email ?? inv.key,
      name: inv.name,
      selfKey: inv.key,
      wantWith: [],
      avoid: [],
      matches: [],
      createdAt: times[0],
      updatedAt: updates[updates.length - 1],
      pickedBy: by.map((r) => r.name),
      hasEmail: inv.email !== null,
    });
  }
  return { people: [...responses, ...picked], picked };
}
