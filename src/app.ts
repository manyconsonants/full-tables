// HTTP handling. No framework: node:http plus server-rendered HTML.
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  countLine,
  DEFAULT_TABLE_SIZE,
  PLAN_AIM,
  type SettingsInput,
  type Signup,
  type SignupInput,
  signupStatus,
  validateSettings,
  validateSignup,
} from "./core.ts";
import { type CheckSignup, hasFlags, type SignupCheck } from "./matcher.ts";
import type { Store } from "./store.ts";
import { makePlan } from "./planner.ts";
import { parseInviteList } from "./invitees.ts";
import { organiserPage, planPage, responsesSection, signupCheckPage, signupClosedPage, signupDonePage, signupFormPage } from "./views.ts";

export type AppOptions = {
  checkSignup: CheckSignup;
  now?: () => Date;
};

/** A sign-up waiting for the signer to look at its flags. Kept in memory; lost on restart. */
type Pending = { signup: Signup; check: SignupCheck; expires: number };
const PENDING_TTL_MS = 30 * 60 * 1000;

function sameKey(given: string, actual: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readForm(req: IncomingMessage, limit = 100_000): Promise<Record<string, string>> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error("Form too large");
  }
  return Object.fromEntries(new URLSearchParams(body));
}

function send(res: ServerResponse, status: number, body: string, type = "text/html; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    // The organiser key is in the URL, so never leak it to other sites.
    "Referrer-Policy": "no-referrer",
  });
  res.end(body);
}

function redirect(res: ServerResponse, location: string) {
  res.writeHead(303, { Location: location, "Referrer-Policy": "no-referrer" });
  res.end();
}

const notFound = (res: ServerResponse) => send(res, 404, "Not found", "text/plain; charset=utf-8");

const toForm = (s: Signup): SignupInput => ({ name: s.name, email: s.email, wantWith: s.wantWith.join("\n"), avoid: s.avoid.join("\n") });

export function createApp(store: Store, opts: AppOptions) {
  const now = opts.now ?? (() => new Date());
  const pending = new Map<string, Pending>();

  function takePending(token: string | undefined): Pending | undefined {
    const t = Date.now();
    for (const [k, p] of pending) if (p.expires < t) pending.delete(k);
    if (!token) return undefined;
    const p = pending.get(token);
    pending.delete(token);
    return p;
  }

  function save(res: ServerResponse, signup: Signup, check: SignupCheck) {
    const outcome = store.upsertResponse({
      email: signup.email,
      name: signup.name,
      wantWith: signup.wantWith,
      avoid: signup.avoid,
      matches: check.names.map(({ typed, kind, status, matchedEmail }) => ({ typed, kind, status, matchedEmail })),
    }, now());
    return send(res, 200, signupDonePage({ name: signup.name, outcome }));
  }

  async function handleSignup(req: IncomingMessage, res: ServerResponse) {
    const settings = store.getSettings();
    const status = signupStatus(settings, now());
    if (status !== "open" || !settings) return send(res, status === "closed" ? 410 : 200, signupClosedPage(status));
    const deadline = settings.signupDeadline;

    if (req.method === "GET") return send(res, 200, signupFormPage({ form: {}, errors: {}, deadline }));
    if (req.method !== "POST") return notFound(res);

    const form = await readForm(req);

    if (form.action === "confirm" || form.action === "edit") {
      const p = takePending(form.token);
      if (!p) {
        return send(res, 200, signupFormPage({ form: {}, errors: {}, deadline, notice: "That took too long and wasn't saved. Please fill in the form again." }));
      }
      if (form.action === "edit") return send(res, 200, signupFormPage({ form: toForm(p.signup), errors: {}, deadline }));
      return save(res, p.signup, p.check);
    }

    const input: SignupInput = { name: form.name, email: form.email, wantWith: form.wantWith, avoid: form.avoid };
    const result = validateSignup(input);
    if (!result.ok) return send(res, 400, signupFormPage({ form: input, errors: result.errors, deadline }));

    const signup = result.value;
    const others = store.listResponses().filter((r) => r.email !== signup.email).map((r) => ({ email: r.email, name: r.name }));
    const check = await opts.checkSignup({ signerName: signup.name, wantWith: signup.wantWith, avoid: signup.avoid, others });
    if (!hasFlags(check)) return save(res, signup, check);

    takePending(undefined); // prune expired
    const token = randomBytes(16).toString("base64url");
    pending.set(token, { signup, check, expires: Date.now() + PENDING_TTL_MS });
    return send(res, 200, signupCheckPage({ token, signup, check }));
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (url.pathname === "/" && req.method === "GET") return redirect(res, "/signup");
    if (url.pathname === "/signup") return handleSignup(req, res);

    const m = url.pathname.match(/^\/organiser\/([^/]+)(\/settings|\/responses|\/plan|\/invitees)?$/);
    if (!m || !sameKey(m[1], store.organiserKey())) return notFound(res);
    const base = `/organiser/${m[1]}`;
    const sub = m[2] ?? "";

    const view = () => {
      const responses = store.listResponses();
      const settings = store.getSettings();
      const tableSize = settings?.tableSize ?? DEFAULT_TABLE_SIZE;
      return { responses, tableSize, count: countLine(responses.length, tableSize), invitees: store.listInvitees() };
    };

    if (req.method === "GET" && sub === "") {
      const settings = store.getSettings();
      const form: SettingsInput = settings
        ? { tableSize: String(settings.tableSize), signupDeadline: settings.signupDeadline, reviewDeadline: settings.reviewDeadline }
        : { tableSize: String(DEFAULT_TABLE_SIZE) };
      return send(res, 200, organiserPage({ base, form, errors: {}, saved: url.searchParams.has("saved"), isSetUp: settings !== null, ...view() }));
    }

    // The page polls this to keep the count and list live without reloading the form.
    if (req.method === "GET" && sub === "/responses") {
      const v = view();
      return send(res, 200, responsesSection(v.count, v.responses));
    }

    if (sub === "/plan" && req.method === "GET") {
      const settings = store.getSettings();
      const responses = store.listResponses();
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
      }));
    }

    if (sub === "/plan" && req.method === "POST") {
      const settings = store.getSettings();
      const responses = store.listResponses();
      if (settings && responses.length > 0) store.savePlan(makePlan(responses, settings.tableSize), now());
      return redirect(res, `${base}/plan`);
    }

    if (req.method === "POST" && sub === "/invitees") {
      const form = await readForm(req, 5_000_000);
      const result = parseInviteList(form.csv ?? "");
      if (!result.error) store.replaceInvitees(result.invitees);
      const settings = store.getSettings();
      const formValues: SettingsInput = settings
        ? { tableSize: String(settings.tableSize), signupDeadline: settings.signupDeadline, reviewDeadline: settings.reviewDeadline }
        : { tableSize: String(DEFAULT_TABLE_SIZE) };
      return send(res, result.error ? 400 : 200, organiserPage({
        base, form: formValues, errors: {}, saved: false, isSetUp: settings !== null, ...view(),
        upload: { error: result.error, problems: result.problems, count: result.invitees.length },
      }));
    }

    if (req.method === "POST" && sub === "/settings") {
      const form = await readForm(req);
      const input: SettingsInput = { tableSize: form.tableSize, signupDeadline: form.signupDeadline, reviewDeadline: form.reviewDeadline };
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
