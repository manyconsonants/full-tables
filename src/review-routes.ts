// Routes for the review round: sending the plan, attendees' personal pages, and the organiser's
// review page. Mounted by app.ts.
import type { IncomingMessage, ServerResponse } from "node:http";
import { notFound, readForm, redirect, send } from "./http.ts";
import type { OutboxMessage, Store } from "./store.ts";
import { createDelivery, type SendEmail } from "./mail.ts";
import { firstPlanMessage, seatingByEmail } from "./messages.ts";
import { changeWindowOpen, firstSendCheck, MAX_REQUEST_CHARS, MAX_REQUESTS_PER_PERSON } from "./review.ts";
import { attendeePage, linkNotFoundPage, outboxPage, requestsSection, reviewPage, sendSection } from "./review-views.ts";

export type ReviewOptions = {
  /** Base of attendees' personal links, e.g. https://tables.example.org. */
  publicUrl: string;
  /** Sends one email. Null: messages are kept in the outbox, not sent. */
  sendEmail: SendEmail | null;
  /** Pause between emails, to stay inside the email service's rate limit. */
  mailPauseMs?: number;
  now: () => Date;
};

export function createReviewRoutes(store: Store, opts: ReviewOptions) {
  const { now } = opts;
  const delivery = createDelivery(store, opts.sendEmail, { pauseMs: opts.mailPauseMs, now });
  const linkFor = (email: string) => `${opts.publicUrl.replace(/\/+$/, "")}/me/${store.tokenFor(email)}`;
  const deliverInBackground = () => { delivery.deliver().catch((err) => console.error("Email delivery stopped:", err)); };

  /** Sign-ups added or changed since the plan was made. */
  function changedSince(): number {
    const saved = store.getPlan();
    if (!saved) return 0;
    const inPlan = new Set(saved.plan.tables.flat().map((s) => s.email));
    return store.listResponses().filter((r) => !inPlan.has(r.email) || r.updatedAt > saved.createdAt).length;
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
    const names = new Map(store.listResponses().map((r) => [r.email, r.name]));
    store.queueMessages(
      [...seating].map(([email, s]) =>
        firstPlanMessage({ email, name: names.get(email) ?? email, seating: s, link: linkFor(email), reviewDeadline: settings.reviewDeadline }),
      ),
      now(),
    );
    deliverInBackground();
    return true;
  }

  function requestRows() {
    const seating = seatingByEmail(store.getPlan()?.plan.tables ?? []);
    const names = new Map(store.listResponses().map((r) => [r.email, r.name]));
    return store.listChangeRequests().map((r) => ({ ...r, name: names.get(r.email) ?? r.email, table: seating.get(r.email)?.table ?? null }));
  }

  /** /organiser/<key>/... routes for the review round. Returns false if the path isn't one of them. */
  async function handleOrganiser(req: IncomingMessage, res: ServerResponse, base: string, sub: string): Promise<boolean> {
    const saved = store.getPlan();
    const settings = store.getSettings();

    if (sub === "/plan/send" && req.method === "POST") {
      sendFirstPlan();
      redirect(res, store.getPlan()?.sentAt ? `${base}/review` : `${base}/plan#send`);
      return true;
    }
    // Until the plan is sent there's nothing to review.
    if (sub === "/review" || sub === "/review/requests" || sub === "/review/retry" || sub === "/outbox") {
      if (!saved?.sentAt || !settings) {
        redirect(res, `${base}/plan`);
        return true;
      }
    } else {
      return false;
    }

    if (sub === "/review/requests" && req.method === "GET") {
      send(res, 200, requestsSection(requestRows()));
      return true;
    }
    if (sub === "/review/retry" && req.method === "POST") {
      delivery.retryFailed().catch((err) => console.error("Email delivery stopped:", err));
      redirect(res, `${base}/review`);
      return true;
    }
    if (sub === "/outbox" && req.method === "GET") {
      const linkOf = (email: string) => `/me/${store.tokenFor(email)}`;
      send(res, 200, outboxPage({ base, messages: store.listOutbox(), linkOf }));
      return true;
    }
    if (sub === "/review" && req.method === "GET") {
      const outbox = store.listOutbox();
      const delivered: Record<OutboxMessage["status"], number> = { queued: 0, sent: 0, failed: 0, kept: 0 };
      for (const m of outbox) delivered[m.status]++;
      send(res, 200, reviewPage({
        base,
        sentAt: saved!.sentAt!,
        reviewDeadline: settings!.reviewDeadline,
        open: changeWindowOpen(settings, saved!.sentAt, now()),
        plan: saved!.plan,
        requests: requestRows(),
        delivery: delivered,
        failed: outbox.filter((m) => m.status === "failed"),
        sending: delivery.busy,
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
    const person = store.listResponses().find((r) => r.email === email);
    const seating = seatingByEmail(saved.plan.tables).get(email) ?? null;
    const name = person?.name ?? saved.plan.tables.flat().find((s) => s.email === email)?.name ?? "there";
    const open = changeWindowOpen(settings, saved.sentAt, now());
    const mine = () => store.listChangeRequests().filter((r) => r.email === email);
    const page = (extra: { error?: string; text?: string; sentNow?: boolean } = {}) =>
      attendeePage({
        name, seating, open, reviewDeadline: settings.reviewDeadline, requests: mine(),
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
