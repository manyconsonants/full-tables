// Routes for the review round: sending the plan, attendees' personal pages, the organiser's
// review page with manual moves, and the final plan. Mounted by app.ts.
import type { IncomingMessage, ServerResponse } from "node:http";
import { notFound, readForm, redirect, send } from "./http.ts";
import type { OutboxMessage, Store } from "./store.ts";
import { createDelivery, type SendEmail } from "./mail.ts";
import { deadlineWords, finalPlanMessage, firstPlanMessage, removedMessage, seatingByEmail } from "./messages.ts";
import {
  changeWindowOpen, checkTables, finalSendCheck, firstSendCheck, MAX_REQUEST_CHARS, MAX_REQUESTS_PER_PERSON,
  movePerson, resolveAvoids, whereIs,
} from "./review.ts";
import { attendeePage, linkNotFoundPage, outboxPage, sendSection } from "./review-views.ts";
import { requestsSection, reviewPage, type ReviewModel } from "./review-page.ts";
import { attendingPeople } from "./attendees.ts";
import { isValidEmail } from "./core.ts";

export type ReviewOptions = {
  /** Base of attendees' personal links, e.g. https://tables.example.org. */
  publicUrl: string;
  /** Sends one email. Null: messages are kept in the outbox, not sent. */
  sendEmail: SendEmail | null;
  /** Pause between emails, to stay inside the email service's rate limit. */
  mailPauseMs?: number;
  now: () => Date;
};

export const REVIEW_PATHS = ["/plan/send", "/review", "/review/requests", "/review/retry", "/review/move", "/review/request", "/review/final", "/outbox"];

export function createReviewRoutes(store: Store, opts: ReviewOptions) {
  const { now } = opts;
  const delivery = createDelivery(store, opts.sendEmail, { pauseMs: opts.mailPauseMs, now });
  const linkFor = (email: string) => `${opts.publicUrl.replace(/\/+$/, "")}/me/${store.tokenFor(email)}`;
  const deliverInBackground = () => { delivery.deliver().catch((err) => console.error("Email delivery stopped:", err)); };
  // If the app stopped mid-send, pick up where it left off (without a key they become "kept" as usual).
  if (store.listOutbox({ status: "queued" }).length > 0) deliverInBackground();

  /** Everyone attending: form sign-ups plus people a colleague picked as a tablemate. */
  const attending = () => attendingPeople(store.listResponses(), store.listInvitees()).people;

  /** Seated people the invite list has no email for: the organiser passes their link on. */
  function noEmailPeople(tables: { email: string; name: string }[][]): { name: string; link: string }[] {
    return tables.flat().filter((s) => !isValidEmail(s.email)).map((s) => ({ name: s.name, link: `/me/${store.tokenFor(s.email)}` }));
  }

  /** Sign-ups added or changed since the plan was made. */
  function changedSince(): number {
    const saved = store.getPlan();
    if (!saved) return 0;
    const inPlan = new Set(saved.plan.tables.flat().map((s) => s.email));
    return attending().filter((r) => !inPlan.has(r.email) || r.updatedAt > saved.createdAt).length;
  }

  function checkFirstSend() {
    return firstSendCheck({ plan: store.getPlan()?.plan ?? null, settings: store.getSettings(), changedSince: changedSince(), now: now() });
  }

  /** The send step shown on the plan page before the plan is sent. */
  function planPageSendSection(base: string): string | undefined {
    const saved = store.getPlan();
    if (!saved) return undefined;
    return sendSection({
      base,
      check: checkFirstSend(),
      people: saved.plan.stats.people,
      reviewDeadline: store.getSettings()?.reviewDeadline ?? null,
      emailOn: delivery.enabled,
    });
  }

  function sendFirstPlan(): boolean {
    const settings = store.getSettings();
    const saved = store.getPlan();
    if (!settings || !saved || saved.sentAt || checkFirstSend().blockers.length > 0) return false;
    if (!store.markPlanSent(now())) return false;
    const seating = seatingByEmail(saved.plan.tables);
    const names = new Map(attending().map((r) => [r.email, r.name]));
    store.queueMessages(
      [...seating].map(([email, s]) =>
        firstPlanMessage({ email, name: names.get(email) ?? email, seating: s, link: linkFor(email), reviewDeadline: settings.reviewDeadline }),
      ),
      now(),
    );
    deliverInBackground();
    return true;
  }

  /** Everything the review page and the final send work from, as it stands now. */
  function state() {
    const saved = store.getPlan()!;
    const settings = store.getSettings()!;
    const working = store.getWorking()!;
    const responses = attending();
    const people = responses.map((r) => ({ email: r.email, name: r.name }));
    const check = checkTables(working, settings.tableSize, resolveAvoids(responses, store.listInvitees()), people);
    const open = !saved.finalAt && changeWindowOpen(settings, saved.sentAt, now());
    const requests = store.listChangeRequests();
    const finalCheck = finalSendCheck(check, {
      openRequests: requests.filter((r) => r.status === "open").length,
      windowOpenUntil: open ? deadlineWords(settings.reviewDeadline) : null,
    });
    return { saved, settings, working, responses, check, open, requests, finalCheck };
  }

  function requestRows(st: ReturnType<typeof state>): ReviewModel["requests"] {
    const first = seatingByEmail(st.saved.plan.tables);
    const names = new Map(st.responses.map((r) => [r.email, r.name]));
    return st.requests.map((r) => ({
      ...r,
      name: names.get(r.email) ?? r.email,
      table: whereIs(st.working, r.email),
      firstTable: first.get(r.email)?.table ?? null,
    }));
  }

  function sendFinalPlan(): boolean {
    const st = state();
    if (st.saved.finalAt || st.finalCheck.blockers.length > 0) return false;
    if (!store.markFinalSent(now())) return false;
    const first = seatingByEmail(st.saved.plan.tables);
    const names = new Map(st.responses.map((r) => [r.email, r.name]));
    const requestsOf = (email: string) => st.requests.filter((r) => r.email === email);
    const seated = [...seatingByEmail(st.working.tables)].map(([email, seating]) =>
      finalPlanMessage({ email, name: names.get(email) ?? email, seating, firstTable: first.get(email)?.table ?? null, requests: requestsOf(email) }),
    );
    const removed = st.working.removed.map((s) => removedMessage({ email: s.email, name: names.get(s.email) ?? s.name }));
    store.queueMessages([...seated, ...removed], now());
    deliverInBackground();
    return true;
  }

  /** /organiser/<key>/... routes for the review round. Returns false if the path isn't one of them. */
  async function handleOrganiser(req: IncomingMessage, res: ServerResponse, base: string, sub: string, url: URL): Promise<boolean> {
    if (!REVIEW_PATHS.includes(sub)) return false;
    if (sub === "/plan/send" && req.method === "POST") {
      sendFirstPlan();
      redirect(res, store.getPlan()?.sentAt ? `${base}/review` : `${base}/plan#send`);
      return true;
    }
    // Until the plan is sent there's nothing to review.
    if (!store.getPlan()?.sentAt || !store.getSettings()) {
      redirect(res, `${base}/plan`);
      return true;
    }

    if (sub === "/review/requests" && req.method === "GET") {
      const st = state();
      send(res, 200, requestsSection({ base, requests: requestRows(st), check: st.check, finalAt: st.saved.finalAt, reasonNeededFor: null }));
      return true;
    }
    if (sub === "/review/retry" && req.method === "POST") {
      delivery.retryFailed().catch((err) => console.error("Email delivery stopped:", err));
      redirect(res, `${base}/review`);
      return true;
    }
    if (sub === "/review/move" && req.method === "POST") {
      const form = await readForm(req);
      const back = /^[a-z0-9-]{1,40}$/.test(form.back ?? "") ? `#${form.back}` : "";
      const st = state();
      if (!st.saved.finalAt) {
        const email = form.email ?? "";
        const person = [...st.working.tables.flat(), ...st.working.removed].find((s) => s.email === email)
          ?? st.responses.map((r) => ({ email: r.email, name: r.name })).find((s) => s.email === email);
        const to = form.to === "remove" ? "remove" : Number(form.to);
        if (person && (to === "remove" || (Number.isInteger(to) && to >= 1 && to <= st.working.tables.length))) {
          const r = movePerson(st.working, person, to);
          if (r) store.applySeatChange(r.working, r.change, now());
        }
      }
      redirect(res, `${base}/review${back}`);
      return true;
    }
    if (sub === "/review/request" && req.method === "POST") {
      const form = await readForm(req);
      const id = Number(form.id);
      const status = form.status;
      if (!store.getPlan()?.finalAt && Number.isInteger(id) && (status === "open" || status === "done" || status === "not_possible")) {
        if (status === "not_possible" && !(form.reason ?? "").trim()) {
          redirect(res, `${base}/review?reason=${id}#request-${id}`);
          return true;
        }
        store.setRequestStatus(id, status, (form.reason ?? "").slice(0, 300), now());
      }
      redirect(res, `${base}/review#request-${Number.isInteger(id) ? id : ""}`);
      return true;
    }
    if (sub === "/review/final" && req.method === "POST") {
      sendFinalPlan();
      redirect(res, `${base}/review`);
      return true;
    }
    if (sub === "/outbox" && req.method === "GET") {
      send(res, 200, outboxPage({ base, messages: store.listOutbox(), linkOf: (email) => `/me/${store.tokenFor(email)}` }));
      return true;
    }
    if (sub === "/review" && req.method === "GET") {
      const st = state();
      const outbox = store.listOutbox();
      const delivered: Record<OutboxMessage["status"], number> = { queued: 0, sent: 0, failed: 0, kept: 0 };
      for (const m of outbox) delivered[m.status]++;
      const reason = Number(url.searchParams.get("reason"));
      send(res, 200, reviewPage({
        base,
        sentAt: st.saved.sentAt!,
        finalAt: st.saved.finalAt,
        reviewDeadline: st.settings.reviewDeadline,
        open: st.open,
        working: st.working,
        check: st.check,
        finalCheck: st.finalCheck,
        requests: requestRows(st),
        log: store.listSeatLog(),
        delivery: delivered,
        failed: outbox.filter((m) => m.status === "failed"),
        sending: delivery.busy,
        reasonNeededFor: Number.isInteger(reason) && reason > 0 ? reason : null,
        noEmail: noEmailPeople(st.working.tables),
      }));
      return true;
    }
    notFound(res);
    return true;
  }

  /** /me/<token>: an attendee's table and their "Request a change" form. */
  async function handleAttendee(req: IncomingMessage, res: ServerResponse, token: string, url: URL): Promise<void> {
    const email = store.emailForToken(token);
    const saved = store.getPlan();
    const settings = store.getSettings();
    if (!email || !saved?.sentAt || !settings) return send(res, 404, linkNotFoundPage());
    const person = attending().find((r) => r.email === email);
    // Before the final plan they see what they were sent; after it, their final table.
    const working = store.getWorking()!;
    const tables = saved.finalAt ? working.tables : saved.plan.tables;
    const seating = seatingByEmail(tables).get(email) ?? null;
    const final = !saved.finalAt ? "no" : seating ? "seated" : "removed";
    const name = person?.name ?? [...saved.plan.tables.flat(), ...working.removed].find((s) => s.email === email)?.name ?? "there";
    const open = !saved.finalAt && changeWindowOpen(settings, saved.sentAt, now());
    const mine = () => store.listChangeRequests().filter((r) => r.email === email);
    const page = (extra: { error?: string; text?: string; sentNow?: boolean } = {}) =>
      attendeePage({
        name, seating, final, open, reviewDeadline: settings.reviewDeadline, requests: mine(),
        atLimit: mine().length >= MAX_REQUESTS_PER_PERSON, sentNow: extra.sentNow ?? false, error: extra.error, text: extra.text,
      });

    if (req.method === "GET") return send(res, 200, page({ sentNow: url.searchParams.has("sent") }));
    if (req.method !== "POST") return notFound(res);
    const text = ((await readForm(req, 20_000)).text ?? "").trim();
    if (!open) return send(res, 410, page());
    if (mine().length >= MAX_REQUESTS_PER_PERSON) return send(res, 429, page());
    if (text === "") return send(res, 400, page({ error: "Say what you'd like changed.", text }));
    if (text.length > MAX_REQUEST_CHARS) return send(res, 400, page({ error: `Please keep it under ${MAX_REQUEST_CHARS} characters.`, text }));
    store.addChangeRequest(email, text, now());
    return redirect(res, `/me/${encodeURIComponent(token)}?sent`);
  }

  return { handleOrganiser, handleAttendee, planPageSendSection, delivery };
}
