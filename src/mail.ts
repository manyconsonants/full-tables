// Sends attendee messages through Resend's email API. Without a key, messages stay in the
// outbox marked "kept" so the organiser can still see what would have gone out.
import type { Store } from "./store.ts";
import { isValidEmail } from "./core.ts";

export type Email = { to: string; subject: string; text: string; idempotencyKey?: string };
export type SendEmail = (email: Email) => Promise<void>;

export type MailConfig = {
  apiKey: string;
  from: string; // a sender verified with Resend, e.g. "Full tables <events@your-domain>"
  replyTo?: string;
  redirectTo?: string; // send everything here instead, for trying it out on sample data
  fetchImpl?: typeof fetch;
};

export const RESEND_URL = "https://api.resend.com/emails";

/** Reads RESEND_API_KEY, EMAIL_FROM, EMAIL_REPLY_TO, EMAIL_REDIRECT_TO. Null unless key and sender are set. */
export function mailConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MailConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return null;
  return { apiKey, from, replyTo: env.EMAIL_REPLY_TO?.trim() || undefined, redirectTo: env.EMAIL_REDIRECT_TO?.trim() || undefined };
}

export function createResendSender(cfg: MailConfig): SendEmail {
  const doFetch = cfg.fetchImpl ?? fetch;
  return async (email) => {
    const to = cfg.redirectTo ?? email.to;
    const subject = cfg.redirectTo ? `[for ${email.to}] ${email.subject}` : email.subject;
    const res = await doFetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "full-tables/0.1",
        // A retry of the same outbox message is never delivered twice.
        ...(email.idempotencyKey ? { "Idempotency-Key": email.idempotencyKey } : {}),
      },
      body: JSON.stringify({ from: cfg.from, to: [to], subject, text: email.text, ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      let detail = "";
      try {
        const j = (await res.json()) as { message?: string };
        detail = j.message ? `: ${j.message}` : "";
      } catch { /* no JSON body */ }
      throw new Error(`Email service answered ${res.status}${detail}`);
    }
  };
}

/**
 * Sends every queued message, one at a time with a pause between (Resend allows a few a
 * second). With no sender, marks them "kept". Only one delivery runs at a time.
 */
export function createDelivery(store: Store, send: SendEmail | null, opts: { pauseMs?: number; now?: () => Date } = {}) {
  const pauseMs = opts.pauseMs ?? 600;
  const now = opts.now ?? (() => new Date());
  let running: Promise<void> | null = null;

  async function run(): Promise<void> {
    for (;;) {
      const queued = store.listOutbox({ status: "queued" });
      if (queued.length === 0) return;
      for (const m of queued) {
        // No key, or no email for this person (picked by a colleague, not on the list with an email): keep it.
        if (!send || !isValidEmail(m.email)) { store.markMessage(m.id, "kept"); continue; }
        try {
          await send({ to: m.email, subject: m.subject, text: m.body, idempotencyKey: `full-tables-${m.id}` });
          store.markMessage(m.id, "sent", null, now());
        } catch (err) {
          store.markMessage(m.id, "failed", err instanceof Error ? err.message : String(err));
        }
        if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
      }
    }
  }

  return {
    enabled: send !== null,
    /** Starts sending in the background (or joins a run already going). */
    deliver(): Promise<void> {
      running ??= run().finally(() => { running = null; });
      return running;
    },
    /** Puts failed messages back in the queue and sends them again. */
    retryFailed(): Promise<void> {
      for (const m of store.listOutbox({ status: "failed" })) store.markMessage(m.id, "queued");
      return this.deliver();
    },
    get busy() { return running !== null; },
  };
}

export type Delivery = ReturnType<typeof createDelivery>;
