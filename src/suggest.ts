// Recommends invitees for what someone typed on the sign-up form.
// Obvious matches come back straight away; otherwise the AI picks from the invite list
// (nicknames, typos, initials). If the AI is unavailable, a spelling-based search is used.
// The AI sees only names and opaque ids, never emails.
import type { Complete } from "./ai.ts";
import { extractJson } from "./matcher.ts";
import type { Invitee } from "./invitees.ts";

export const MAX_SUGGESTIONS = 3;
/** Up to this many names starting with what was typed are all shown, with no AI. Past it, the AI ranks them. */
export const MAX_LOCAL = 6;

export type SuggestResult = {
  suggestions: Invitee[];
  source: "none" | "exact" | "local" | "ai" | "fallback";
  /** How many invitees start with what was typed, when that's more than are shown (e.g. 11 Graces). */
  total?: number;
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const tokens = (s: string) => norm(s).replace(/[.,]/g, " ").split(" ").filter(Boolean);

/** Every typed word starts a different word of the name, e.g. "rob t" -> "Robert Tan". */
export function localMatches(q: string, invitees: Invitee[]): Invitee[] {
  const qt = tokens(q);
  if (qt.length === 0) return [];
  return invitees.filter((inv) => {
    const nt = tokens(inv.name);
    const used = new Set<number>();
    return qt.every((t) => {
      const i = nt.findIndex((n, k) => !used.has(k) && n.startsWith(t));
      if (i === -1) return false;
      used.add(i);
      return true;
    });
  });
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

const similarity = (a: string, b: string) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);

/** Spelling-based fallback: closest names by edit distance, word by word. */
export function fuzzyMatches(q: string, invitees: Invitee[], limit = MAX_SUGGESTIONS): Invitee[] {
  const qt = tokens(q);
  if (qt.length === 0) return [];
  const scored = invitees.map((inv, i) => {
    const nt = tokens(inv.name);
    const perWord = qt.map((t) => Math.max(...nt.map((n) => Math.max(similarity(t, n), n.startsWith(t) ? 0.9 : 0))));
    const score = Math.max(similarity(norm(q), norm(inv.name)), perWord.reduce((x, y) => x + y, 0) / perWord.length);
    return { inv, score, i };
  });
  return scored
    .filter((s) => s.score >= 0.6)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((s) => s.inv);
}

export const SUGGEST_PROMPT = `You help someone find a person in an event's invite list from what they typed.
What they typed may be a nickname (Bob for Robert, Annie for Ann), have typos, be initials, or have names missing or in a different order.
Return the ids of up to ${MAX_SUGGESTIONS} invitees they most likely mean, best first. Return an empty list if nobody is a plausible match.
Reply with JSON only, no other text, in exactly this shape:
{"matches": ["i4", "i17"]}`;

export type Suggester = {
  suggest: (typed: string, invitees: Invitee[], opts?: { allowAi?: boolean }) => Promise<SuggestResult>;
  /** Forget cached answers, e.g. after a new invite list is uploaded. */
  clear: () => void;
};

export function createSuggester(complete: Complete | null, log: (msg: string) => void = console.warn): Suggester {
  const cache = new Map<string, string[]>(); // typed (normalised) -> invitee keys

  async function suggest(typed: string, invitees: Invitee[], opts: { allowAi?: boolean } = {}): Promise<SuggestResult> {
    const q = norm(typed);
    if (q.length < 2 || invitees.length === 0) return { suggestions: [], source: "none" };

    const exact = invitees.filter((inv) => norm(inv.name) === q);
    const local = localMatches(q, invitees);
    if (exact.length > 0) {
      const rest = local.filter((inv) => !exact.includes(inv));
      return { suggestions: [...exact, ...rest].slice(0, MAX_SUGGESTIONS), source: "exact" };
    }
    if (local.length >= 1 && local.length <= MAX_LOCAL) return { suggestions: local, source: "local" };
    // Past MAX_LOCAL, say how many there are so the form can ask for a surname.
    const total = local.length > MAX_LOCAL ? { total: local.length } : {};

    const fallback = (): SuggestResult => ({
      suggestions: local.length > 0 ? local.slice(0, MAX_SUGGESTIONS) : fuzzyMatches(q, invitees),
      source: "fallback",
      ...total,
    });
    if (!complete || opts.allowAi === false) return fallback();

    const byKey = new Map(invitees.map((inv) => [inv.key, inv]));
    const cached = cache.get(q);
    if (cached) return { suggestions: cached.map((k) => byKey.get(k)).filter((x): x is Invitee => !!x), source: "ai", ...total };

    try {
      const user = JSON.stringify({ typed: typed.trim(), invitees: invitees.map((inv, i) => ({ id: `i${i + 1}`, name: inv.name })) });
      const reply = extractJson(await complete(SUGGEST_PROMPT, user)) as { matches?: unknown };
      const ids = Array.isArray(reply?.matches) ? reply.matches : [];
      const picked: Invitee[] = [];
      for (const id of ids) {
        const m = typeof id === "string" ? /^i(\d+)$/.exec(id) : null;
        const inv = m ? invitees[Number(m[1]) - 1] : undefined;
        if (inv && !picked.includes(inv)) picked.push(inv);
      }
      const suggestions = picked.slice(0, MAX_SUGGESTIONS);
      cache.set(q, suggestions.map((inv) => inv.key));
      return { suggestions, source: "ai", ...total };
    } catch (err) {
      log(`Name suggestions fell back to spelling search: ${(err as Error).message}`);
      return fallback();
    }
  }

  return { suggest, clear: () => cache.clear() };
}

/** Allows a number of AI lookups per visitor per minute; past that, suggestions skip the AI. */
export function createRateLimiter(perMinute: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return (who: string): boolean => {
    const t = now();
    const recent = (hits.get(who) ?? []).filter((x) => t - x < 60_000);
    const ok = recent.length < perMinute;
    if (ok) recent.push(t);
    hits.set(who, recent);
    if (hits.size > 10_000) hits.clear(); // don't grow without bound
    return ok;
  };
}
