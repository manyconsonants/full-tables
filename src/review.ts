// The review round: sending the first plan, the change window, and (story 5) manual edits.
// Pure logic with no I/O, so it can be tested directly.
import type { EventSettings } from "./core.ts";
import type { Plan } from "./planner.ts";

/** Brief: the change window should be about 2 days; shorter only warns. */
export const AIM_WINDOW_HOURS = 48;

/** Organiser-entered local times ("YYYY-MM-DDTHH:MM") are read the same way as the sign-up deadline. */
const at = (local: string) => new Date(local).getTime();

/** Attendees can ask for a change from when the plan is sent until the review deadline. */
export function changeWindowOpen(settings: EventSettings | null, sentAt: string | null, now: Date): boolean {
  return !!settings && !!sentAt && now.getTime() <= at(settings.reviewDeadline);
}

export type SendCheck = { blockers: string[]; warnings: string[] };

/** What stops the first plan going out, and what the organiser should know first. */
export function firstSendCheck(m: { plan: Plan | null; settings: EventSettings | null; changedSince: number; now: Date }): SendCheck {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!m.settings) blockers.push("Set up the event first.");
  if (!m.plan) blockers.push("Make a plan first.");
  if (m.plan && m.plan.stats.avoidConflicts > 0) {
    blockers.push(`${m.plan.stats.avoidConflicts} avoid ${m.plan.stats.avoidConflicts === 1 ? "conflict" : "conflicts"}: nobody can be sent a table next to someone they asked to avoid.`);
  }
  if (m.settings) {
    const hoursLeft = (at(m.settings.reviewDeadline) - m.now.getTime()) / 3_600_000;
    if (hoursLeft <= 0) {
      blockers.push("The review deadline has passed, so nobody could ask for a change. Move it later in the event setup first.");
    } else if (hoursLeft < AIM_WINDOW_HOURS) {
      const h = Math.floor(hoursLeft);
      warnings.push(`Attendees will have only ${h < 1 ? "under an hour" : `${h} ${h === 1 ? "hour" : "hours"}`} to ask for a change (until the review deadline). The aim is about 2 days.`);
    }
  }
  if (m.changedSince > 0) {
    warnings.push(`${m.changedSince} sign-up${m.changedSince === 1 ? " was" : "s were"} added or changed since this plan was made, and what's sent won't reflect ${m.changedSince === 1 ? "it" : "them"}. Make the plan again first.`);
  }
  return { blockers, warnings };
}

/** Attendee change requests are short notes, and a few per person at most. */
export const MAX_REQUEST_CHARS = 1000;
export const MAX_REQUESTS_PER_PERSON = 5;
