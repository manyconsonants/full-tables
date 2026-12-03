// Checking a submitted sign-up form. Pure: the invite list is passed in.
import { isValidEmail, MAX_AVOID, MAX_SIT_WITH, normaliseEmail } from "./core.ts";
import { type Invitee, tidyName } from "./invitees.ts";

/** A name on the form: picked from the invite list (inviteeKey set) or kept as typed. */
export type NameEntry = { typed: string; inviteeKey: string | null };

export type SignupFormInput = {
  name: string;
  email: string;
  selfKey: string;
  want: string[];
  wantKeys: string[];
  avoid: string[];
  avoidKeys: string[];
};

export type SignupForm = {
  name: string;
  email: string;
  selfKey: string | null;
  want: NameEntry[];
  avoid: NameEntry[];
};

export type SignupFormErrors = Partial<Record<"name" | "email" | "want" | "avoid", string>>;

const MAX_NAME_LENGTH = 100;

/** Pairs names with their picked keys, tidies, drops blanks and repeats. Unknown keys count as typed. */
function entries(names: string[], keys: string[], invitees: Map<string, Invitee>): NameEntry[] {
  const out: NameEntry[] = [];
  const seen = new Set<string>();
  names.forEach((raw, i) => {
    const inv = invitees.get((keys[i] ?? "").trim());
    const typed = inv ? inv.name : tidyName(raw);
    if (typed === "") return;
    const id = inv ? `k:${inv.key}` : `n:${typed.toLowerCase()}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ typed, inviteeKey: inv ? inv.key : null });
  });
  return out;
}

const sameEntry = (a: NameEntry, b: NameEntry) =>
  a.inviteeKey && b.inviteeKey ? a.inviteeKey === b.inviteeKey : a.typed.toLowerCase() === b.typed.toLowerCase();

export function checkSignupForm(
  input: Partial<SignupFormInput>,
  invitees: Map<string, Invitee>,
): { ok: true; value: SignupForm } | { ok: false; errors: SignupFormErrors; value: SignupForm } {
  // Your own name must be on the invite list (once there is one). A typed name that exactly matches
  // one invitee counts as picking them, so the form also works without JavaScript.
  const typedSelf = tidyName(input.name ?? "").toLowerCase();
  const sameName = typedSelf ? [...invitees.values()].filter((i) => i.name.toLowerCase() === typedSelf) : [];
  const self = invitees.get((input.selfKey ?? "").trim()) ?? (sameName.length === 1 ? sameName[0] : undefined);
  const value: SignupForm = {
    name: self ? self.name : tidyName(input.name ?? ""),
    email: (input.email ?? "").trim(),
    selfKey: self ? self.key : null,
    want: entries(input.want ?? [], input.wantKeys ?? [], invitees),
    avoid: entries(input.avoid ?? [], input.avoidKeys ?? [], invitees),
  };

  const errors: SignupFormErrors = {};
  if (value.name === "") errors.name = "Enter your name.";
  else if (value.name.length > MAX_NAME_LENGTH) errors.name = "That name is too long.";
  else if (invitees.size > 0 && !value.selfKey) {
    errors.name = sameName.length > 1
      ? `More than one ${value.name} is on the invite list. Pick yours from the suggestions, or contact the organiser.`
      : "Pick your name from the invite list. If you're not on it, ask the organiser to add you.";
  }
  if (!isValidEmail(value.email)) errors.email = "Enter a valid email address.";
  if (value.want.length > MAX_SIT_WITH) errors.want = `You can name up to ${MAX_SIT_WITH} people (you named ${value.want.length}).`;
  else if (value.want.some((e) => e.typed.length > MAX_NAME_LENGTH)) errors.want = "One of these names is too long.";
  if (value.avoid.length > MAX_AVOID) errors.avoid = `You can name up to ${MAX_AVOID} people to avoid.`;
  else if (value.avoid.some((e) => e.typed.length > MAX_NAME_LENGTH)) errors.avoid = "One of these names is too long.";
  const inBoth = value.want.filter((w) => value.avoid.some((a) => sameEntry(w, a)));
  if (inBoth.length > 0 && !errors.avoid) errors.avoid = `${inBoth.map((e) => e.typed).join(", ")} is in both lists. Pick one.`;

  if (Object.keys(errors).length > 0) return { ok: false, errors, value };
  return { ok: true, value: { ...value, email: normaliseEmail(value.email) } };
}
