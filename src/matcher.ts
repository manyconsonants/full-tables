// Checks one sign-up against the people already signed up, using the AI.
// The AI only sees names and opaque ids (p1, p2, ...), never emails.
// Any failure means "unchecked": the sign-up still goes through with no flags.
import type { Complete } from "./ai.ts";
import type { NameMatch } from "./store.ts";

export type SignedUpPerson = { email: string; name: string };

export type SignupCheckInput = {
  signerName: string;
  wantWith: string[];
  avoid: string[];
  /** Everyone signed up so far, excluding the signer's own row. */
  others: SignedUpPerson[];
};

export type NameCheck = NameMatch & { candidates: string[] /* display names */ };

export type SignupCheck = {
  checked: boolean; // false when the AI wasn't used or failed
  possiblySelf: string[]; // display names of existing sign-ups that may be the signer
  names: NameCheck[];
};

export const SYSTEM_PROMPT = `You match people's names for an event seating sign-up.
You get the name of a person signing up, a list of people already signed up (each with an id), and names the person typed.
Decide:
1. "possible_self": ids of already-signed-up people who are probably the same person as the one signing up (same person written differently: nickname, typo, initials, extra or missing surname). Leave empty if unsure they're the same person.
2. For each typed name, "matches": the ids of signed-up people that typed name could refer to. One id if it clearly means one person. Several ids if it could be any of them. Empty if nobody fits.
Treat nicknames (Bob/Robert, Annie/Ann), small typos, initials and dropped surnames as possible matches. Different people who only share a common first name are several matches, not one.
Reply with JSON only, no other text, in exactly this shape:
{"possible_self": ["p3"], "names": [{"i": 0, "matches": ["p7"]}]}`;

export function buildUserMessage(input: SignupCheckInput): string {
  const typed = [
    ...input.wantWith.map((text) => ({ kind: "sit with", text })),
    ...input.avoid.map((text) => ({ kind: "avoid", text })),
  ].map((t, i) => ({ i, ...t }));
  return JSON.stringify({
    signing_up: input.signerName,
    signed_up: input.others.map((p, k) => ({ id: `p${k + 1}`, name: p.name })),
    typed_names: typed,
  });
}

/** Pulls the first JSON object out of a reply, tolerating ``` fences or stray text. */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON object in AI reply");
  return JSON.parse(text.slice(start, end + 1));
}

function unchecked(input: SignupCheckInput): SignupCheck {
  return {
    checked: false,
    possiblySelf: [],
    names: [
      ...input.wantWith.map((typed) => ({ typed, kind: "want" as const })),
      ...input.avoid.map((typed) => ({ typed, kind: "avoid" as const })),
    ].map((n) => ({ ...n, status: "unchecked" as const, matchedEmail: null, candidates: [] })),
  };
}

/** Turns the AI's reply into checks, dropping anything that doesn't refer to a real sign-up. */
export function interpretReply(input: SignupCheckInput, reply: unknown): SignupCheck {
  const byId = new Map(input.others.map((p, k) => [`p${k + 1}`, p]));
  const validIds = (v: unknown): SignedUpPerson[] =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && byId.has(x)))].map((id) => byId.get(id)!) : [];

  const r = (reply && typeof reply === "object" ? reply : {}) as { possible_self?: unknown; names?: unknown };
  const answers = new Map<number, SignedUpPerson[]>();
  if (Array.isArray(r.names)) {
    for (const n of r.names) {
      if (n && typeof n === "object" && Number.isInteger((n as { i?: unknown }).i)) {
        answers.set((n as { i: number }).i, validIds((n as { matches?: unknown }).matches));
      }
    }
  }

  const base = unchecked(input);
  return {
    checked: true,
    possiblySelf: validIds(r.possible_self).map((p) => p.name),
    names: base.names.map((n, i) => {
      const found = answers.get(i);
      if (!found) return n; // AI skipped this name: leave it unchecked rather than guess
      if (found.length === 1) return { ...n, status: "matched", matchedEmail: found[0].email, candidates: [found[0].name] };
      if (found.length > 1) return { ...n, status: "ambiguous", candidates: found.map((p) => p.name) };
      return { ...n, status: "not_found" };
    }),
  };
}

export type CheckSignup = (input: SignupCheckInput) => Promise<SignupCheck>;

export function createChecker(complete: Complete | null, log: (msg: string) => void = console.warn): CheckSignup {
  return async (input) => {
    if (input.others.length === 0) {
      // Nobody else has signed up, so every typed name is simply not signed up yet.
      const base = unchecked(input);
      return { ...base, checked: true, names: base.names.map((n) => ({ ...n, status: "not_found" })) };
    }
    if (!complete) return unchecked(input);
    try {
      return interpretReply(input, extractJson(await complete(SYSTEM_PROMPT, buildUserMessage(input))));
    } catch (err) {
      log(`Name check skipped: ${(err as Error).message}`);
      return unchecked(input);
    }
  };
}

/** True when there's something the signer should look at before confirming. */
export function hasFlags(c: SignupCheck): boolean {
  return c.possiblySelf.length > 0 || c.names.some((n) => n.status === "ambiguous" || n.status === "not_found");
}
