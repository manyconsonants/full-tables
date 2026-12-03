// HTTP handling. No framework: node:http plus server-rendered HTML.
import type { IncomingMessage, ServerResponse } from "node:http";
import { notFound, readBody, readForm, readParams, redirect, sameKey, send, sendJson } from "./http.ts";
import { countLine, DEFAULT_TABLE_SIZE, type EventSettings, normaliseEmail, PLAN_AIM, type SettingsInput, signupStatus, validateSettings } from "./core.ts";
import type { CheckSignup } from "./matcher.ts";
import type { NameMatch, Store } from "./store.ts";
import { makePlan } from "./planner.ts";
import { type Invitee, parseInviteList } from "./invitees.ts";
import { checkSignupForm, type NameEntry, type SignupForm } from "./signup.ts";
import { createRateLimiter, type Suggester } from "./suggest.ts";
import { createReviewRoutes } from "./review-routes.ts";
import { attendingPeople } from "./attendees.ts";
import type { SendEmail } from "./mail.ts";
import { organiserPage, planPage, responsesSection, signupClosedPage, signupDonePage, signupFormPage } from "./views.ts";

export type AppOptions = {
  /** Quietly matches names kept as typed against people already signed up. */
  checkSignup: CheckSignup;
  /** Recommends invitees as people type. Without it, the form has no suggestions. */
  suggester?: Suggester;
  /** AI suggestion lookups allowed per visitor per minute; past that, suggestions skip the AI. */
  aiLookupsPerMinute?: number;
  now?: () => Date;
  /** Base of attendees' personal links. Default http://localhost:3000. */
  publicUrl?: string;
  /** Sends one email. Null or missing: messages are kept in the outbox, not sent. */
  sendEmail?: SendEmail | null;
  /** Pause between emails (ms). */
  mailPauseMs?: number;
};

const emptyForm: SignupForm = { name: "", email: "", selfKey: null, want: [], avoid: [] };

/** The setup form's values from saved settings, or the defaults. */
const settingsForm = (s: EventSettings | null): SettingsInput =>
  s
    ? { eventName: s.eventName ?? "", tableSize: String(s.tableSize), signupDeadline: s.signupDeadline, reviewDeadline: s.reviewDeadline }
    : { tableSize: String(DEFAULT_TABLE_SIZE) };

export function createApp(store: Store, opts: AppOptions) {
  const now = opts.now ?? (() => new Date());
  const review = createReviewRoutes(store, { publicUrl: opts.publicUrl ?? "http://localhost:3000", sendEmail: opts.sendEmail ?? null, mailPauseMs: opts.mailPauseMs, now });
  const allowAi = createRateLimiter(opts.aiLookupsPerMinute ?? 60);
  const inviteeMap = (): Map<string, Invitee> => new Map(store.listInvitees().map((i) => [i.key, i]));

  /** Has someone other than this email already signed up as this invitee? */
  function signedUpAsOther(inv: Invitee, email: string): boolean {
    const me = email ? normaliseEmail(email) : "";
    return store.listResponses().some((r) => r.email !== me && (r.selfKey === inv.key || (inv.email !== null && r.email === inv.email)));
  }

  async function handleSuggest(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") return notFound(res);
    let body: { q?: unknown; field?: unknown; email?: unknown };
    try {
      body = JSON.parse(await readBody(req, 10_000));
    } catch {
      return sendJson(res, 400, { suggestions: [] });
    }
    const q = typeof body.q === "string" ? body.q.slice(0, 100) : "";
    if (!opts.suggester || q.trim().length < 2) return sendJson(res, 200, { suggestions: [] });
    const who = req.socket.remoteAddress ?? "unknown";
    const { suggestions, total } = await opts.suggester.suggest(q, store.listInvitees(), { allowAi: allowAi(who) });
    const email = typeof body.email === "string" ? body.email : "";
    return sendJson(res, 200, {
      suggestions: suggestions.map((inv) => ({
        key: inv.key,
        name: inv.name,
        ...(body.field === "self" ? { alreadySignedUp: signedUpAsOther(inv, email) } : {}),
      })),
      ...(total ? { total } : {}),
    });
  }

  async function handleSignup(req: IncomingMessage, res: ServerResponse, path: string) {
    const settings = store.getSettings();
    const status = signupStatus(settings, now());
    if (status !== "open" || !settings) {
      if (path === "/signup/suggest") return sendJson(res, 403, { suggestions: [] });
      return send(res, status === "closed" ? 410 : 200, signupClosedPage(status, settings?.eventName));
    }
    if (path === "/signup/suggest") return handleSuggest(req, res);

    const deadline = settings.signupDeadline;
    const eventName = settings.eventName;
    const invitees = inviteeMap();
    const hasInvitees = invitees.size > 0 && !!opts.suggester;
    if (req.method === "GET") return send(res, 200, signupFormPage({ form: emptyForm, errors: {}, deadline, hasInvitees, eventName }));
    if (req.method !== "POST") return notFound(res);

    const p = await readParams(req);
    const result = checkSignupForm(
      {
        name: p.get("name") ?? "",
        email: p.get("email") ?? "",
        selfKey: p.get("selfKey") ?? "",
        want: p.getAll("want"),
        wantKeys: p.getAll("wantKey"),
        avoid: p.getAll("avoid"),
        avoidKeys: p.getAll("avoidKey"),
      },
      invitees,
    );
    if (!result.ok) return send(res, 400, signupFormPage({ form: result.value, errors: result.errors, deadline, hasInvitees, eventName }));
    const form = result.value;

    // Nobody is signed up twice: someone else already filled in the form as this invitee.
    const selfInvitee = form.selfKey ? invitees.get(form.selfKey) : undefined;
    if (selfInvitee && signedUpAsOther(selfInvitee, form.email)) {
      const errors = { name: `${selfInvitee.name} has already signed up with another email, so they can't be signed up again. If that's you, use that same email to change your answers, or contact the organiser.` };
      return send(res, 409, signupFormPage({ form, errors, deadline, hasInvitees, eventName }));
    }

    // Names kept as typed are quietly matched against people already signed up, for the planner.
    const typed = (es: NameEntry[]) => es.filter((e) => !e.inviteeKey).map((e) => e.typed);
    const others = store.listResponses().filter((r) => r.email !== form.email).map((r) => ({ email: r.email, name: r.name }));
    const check = await opts.checkSignup({ signerName: form.name, wantWith: typed(form.want), avoid: typed(form.avoid), others });
    const checked = new Map(check.names.map((n) => [`${n.kind}:${n.typed.toLowerCase()}`, n]));
    const toMatch = (kind: "want" | "avoid") => (e: NameEntry): NameMatch => {
      if (e.inviteeKey) return { typed: e.typed, kind, status: "picked", matchedEmail: null, inviteeKey: e.inviteeKey };
      const n = checked.get(`${kind}:${e.typed.toLowerCase()}`);
      return { typed: e.typed, kind, status: n?.status ?? "unchecked", matchedEmail: n?.matchedEmail ?? null };
    };

    const outcome = store.upsertResponse(
      {
        email: form.email,
        name: form.name,
        selfKey: form.selfKey,
        wantWith: form.want.map((e) => e.typed),
        avoid: form.avoid.map((e) => e.typed),
        matches: [...form.want.map(toMatch("want")), ...form.avoid.map(toMatch("avoid"))],
      },
      now(),
    );
    return send(
      res,
      200,
      signupDonePage({ eventName, name: form.name, outcome, email: form.email, sitWith: form.want.map((e) => e.typed), avoidCount: form.avoid.length }),
    );
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (url.pathname === "/" && req.method === "GET") return redirect(res, "/signup");
    if (url.pathname === "/signup" || url.pathname === "/signup/suggest") return handleSignup(req, res, url.pathname);

    const me = url.pathname.match(/^\/me\/([A-Za-z0-9_-]{1,64})$/);
    if (me) return review.handleAttendee(req, res, me[1], url);

    const m = url.pathname.match(/^\/organiser\/([^/]+)(\/settings|\/responses|\/plan|\/plan\/send|\/invitees|\/review|\/review\/requests|\/review\/retry|\/review\/move|\/review\/request|\/review\/final|\/outbox)?$/);
    if (!m || !sameKey(m[1], store.organiserKey())) return notFound(res);
    const base = `/organiser/${m[1]}`;
    const sub = m[2] ?? "";

    const view = () => {
      const responses = store.listResponses();
      const invitees = store.listInvitees();
      const { picked } = attendingPeople(responses, invitees);
      const settings = store.getSettings();
      const tableSize = settings?.tableSize ?? DEFAULT_TABLE_SIZE;
      return { responses, picked, tableSize, count: countLine(responses.length, tableSize, picked.length), invitees };
    };

    if (req.method === "GET" && sub === "") {
      const settings = store.getSettings();
      const form = settingsForm(settings);
      return send(res, 200, organiserPage({ base, form, errors: {}, saved: url.searchParams.has("saved"), isSetUp: settings !== null, ...view() }));
    }

    // The page polls this to keep the count and list live without reloading the form.
    if (req.method === "GET" && sub === "/responses") {
      const v = view();
      return send(res, 200, responsesSection(v.count, v.responses, v.invitees, v.picked));
    }

    if (await review.handleOrganiser(req, res, base, sub, url)) return;

    if (sub === "/plan" && req.method === "GET") {
      if (store.getPlan()?.sentAt) return redirect(res, `${base}/review`);
      const settings = store.getSettings();
      const responses = attendingPeople(store.listResponses(), store.listInvitees()).people;
      const saved = store.getPlan();
      const inPlan = new Set(saved?.plan.tables.flat().map((s) => s.email) ?? []);
      const changedSince = saved ? responses.filter((r) => !inPlan.has(r.email) || r.updatedAt > saved.createdAt).length : 0;
      return send(res, 200, planPage({
        base,
        signupOpenUntil: signupStatus(settings, now()) === "open" ? settings!.signupDeadline : null,
        isSetUp: settings !== null,
        signedUp: responses.length,
        saved,
        changedSince,
        aim: PLAN_AIM,
        sendSection: review.planPageSendSection(base),
      }));
    }

    if (sub === "/plan" && req.method === "POST") {
      const settings = store.getSettings();
      const invitees = store.listInvitees();
      const people = attendingPeople(store.listResponses(), invitees).people; // includes people picked by a colleague
      if (store.getPlan()?.sentAt) return redirect(res, `${base}/review`); // locked once sent
      if (settings && people.length > 0) store.savePlan(makePlan(people, settings.tableSize, { invitees }), now());
      return redirect(res, `${base}/plan`);
    }

    if (req.method === "POST" && sub === "/invitees") {
      const form = await readForm(req, 5_000_000);
      const result = parseInviteList(form.csv ?? "");
      if (!result.error) {
        store.replaceInvitees(result.invitees);
        opts.suggester?.clear();
      }
      const settings = store.getSettings();
      const formValues = settingsForm(settings);
      return send(res, result.error ? 400 : 200, organiserPage({
        base, form: formValues, errors: {}, saved: false, isSetUp: settings !== null, ...view(),
        upload: { error: result.error, problems: result.problems, count: result.invitees.length },
      }));
    }

    if (req.method === "POST" && sub === "/settings") {
      const form = await readForm(req);
      const input: SettingsInput = { eventName: form.eventName, tableSize: form.tableSize, signupDeadline: form.signupDeadline, reviewDeadline: form.reviewDeadline };
      const result = validateSettings(input);
      if (!result.ok) {
        return send(res, 400, organiserPage({ base, form: input, errors: result.errors, saved: false, isSetUp: store.getSettings() !== null, ...view() }));
      }
      store.saveSettings(result.value);
      return redirect(res, `${base}?saved`);
    }

    return notFound(res);
  };
}
