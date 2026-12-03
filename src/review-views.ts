// Pages for the review round: sending the plan, the attendee's own page, and the organiser's
// change-request list. Kept apart from views.ts; shares its layout and styles.
import { esc, layout } from "./views.ts";
import type { Plan } from "./planner.ts";
import type { ChangeRequest, OutboxMessage } from "./store.ts";
import type { SendCheck } from "./review.ts";
import { deadlineWords, listNames, type Seating } from "./messages.ts";
import { MAX_REQUEST_CHARS } from "./review.ts";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// ---------- Plan page: the send step ----------

export function sendSection(m: { base: string; check: SendCheck; people: number; reviewDeadline: string | null; emailOn: boolean }): string {
  const blocked = m.check.blockers.length > 0;
  return `<section id="send">
    <h2>Send plan to attendees</h2>
    <p>Everyone gets their table and tablemates, with a personal link to ask for a change${m.reviewDeadline ? ` until ${esc(deadlineWords(m.reviewDeadline))} (the review deadline)` : ""}. Sending locks this plan: it can't be made again after that, only changed by hand.</p>
    <p class="muted">${m.emailOn ? "Emails go out through Resend." : "No email key is set, so messages will be kept in the outbox and not sent. See the README to turn email on."}</p>
    ${m.check.blockers.map((b) => `<p class="flag bad-flag">${esc(b)}</p>`).join("")}
    ${m.check.warnings.map((w) => `<p class="flag">${esc(w)}</p>`).join("")}
    <form method="post" action="${esc(m.base)}/plan/send" class="buttons">
      <button type="submit"${blocked ? " disabled" : ""}>Send plan to ${plural(m.people, "person", "people")}</button>
    </form>
  </section>`;
}

// ---------- Attendee's own page ----------

export function attendeePage(m: {
  name: string;
  seating: Seating | null; // null: signed up after the plan was sent
  open: boolean;
  reviewDeadline: string;
  requests: ChangeRequest[];
  sentNow: boolean;
  error?: string;
  text?: string;
  atLimit: boolean;
}): string {
  const table = m.seating
    ? `<p class="count">Table ${m.seating.table}</p>
       ${m.seating.tablemates.length ? `<p>You're sitting with ${esc(listNames(m.seating.tablemates))}.</p>` : ""}`
    : `<p>You signed up after the plan was made, so you don't have a table yet. You'll get one in the final plan.</p>`;

  const yours = m.requests.length
    ? `<h2>What you've asked</h2><ul class="plain" style="margin-bottom:16px">${m.requests.map((r) => `<li><span class="muted when">${esc(when(r.createdAt))}</span> ${esc(r.text)}</li>`).join("")}</ul>`
    : "";

  let form: string;
  if (!m.open) {
    form = `<p class="muted">Change requests closed on ${esc(deadlineWords(m.reviewDeadline))}. You'll get your final table soon.</p>`;
  } else if (m.atLimit) {
    form = `<p class="muted">You've sent as many requests as we can take. The organiser will see them all.</p>`;
  } else {
    form = `<form method="post" class="stack">
        <label class="field${m.error ? " has-error" : ""}">
          <span>What would you like changed?</span>
          <textarea name="text" maxlength="${MAX_REQUEST_CHARS}" required placeholder="For example: could I sit with Grace Ong? We work together.">${esc(m.text ?? "")}</textarea>
          ${m.error ? `<span class="error">${esc(m.error)}</span>` : ""}
        </label>
        <button type="submit">Request a change</button>
      </form>
      <p class="hint">Open until ${esc(deadlineWords(m.reviewDeadline))}. If you're happy, there's nothing to do. Changes are made by hand and can't always be met; your final message will say if yours couldn't be.</p>`;
  }

  const body = `
  <h1>Hi ${esc(m.name)}</h1>
  <section>${table}</section>
  ${m.sentNow ? `<p class="notice" role="status">Thanks, your request has been sent to the organiser.</p>` : ""}
  <section>
    ${yours}
    ${form}
  </section>`;
  return layout("Your table", body, { narrow: true });
}

export function linkNotFoundPage(): string {
  return layout("Link not found", `<h1>This link doesn't work</h1><p>Check you copied the whole link from your message.</p>`, { narrow: true });
}

// ---------- Organiser review page ----------

export type ReviewModel = {
  base: string;
  sentAt: string;
  reviewDeadline: string;
  open: boolean;
  plan: Plan;
  requests: (ChangeRequest & { name: string; table: number | null })[];
  delivery: Record<OutboxMessage["status"], number>;
  failed: OutboxMessage[];
  sending: boolean;
};

export function requestsSection(requests: ReviewModel["requests"]): string {
  if (requests.length === 0) return `<p class="muted">No change requests yet. People who are happy don't need to reply.</p>`;
  return `<div class="scroll"><table>
    <thead><tr><th>When</th><th>Who</th><th>Table</th><th>Request</th></tr></thead>
    <tbody>${requests
      .map((r) => `<tr id="request-${r.id}">
        <td class="when">${esc(when(r.createdAt))}</td>
        <td>${esc(r.name)}</td>
        <td>${r.table ?? `<span class="amber">none</span>`}</td>
        <td>${esc(r.text)}</td>
      </tr>`)
      .join("")}</tbody></table></div>`;
}

function deliverySection(m: ReviewModel): string {
  const d = m.delivery;
  const total = d.queued + d.sent + d.failed + d.kept;
  const parts = [
    d.sent ? `${d.sent} sent` : "",
    d.queued ? `${d.queued} still sending` : "",
    d.failed ? `<span class="bad">${d.failed} failed</span>` : "",
    d.kept ? `${d.kept} kept in the outbox (no email key)` : "",
  ].filter(Boolean);
  return `<section id="delivery">
    <h2>Messages</h2>
    <p>${plural(total, "message")}: ${parts.join(", ")}. <a href="${esc(m.base)}/outbox">See the outbox</a></p>
    ${m.failed.length ? `<ul class="plain">${m.failed.map((f) => `<li>${esc(f.email)}: <span class="bad">${esc(f.error ?? "failed")}</span></li>`).join("")}</ul>
      <form method="post" action="${esc(m.base)}/review/retry" class="buttons"><button type="submit"${m.sending ? " disabled" : ""}>Retry failed</button></form>` : ""}
    ${d.kept ? `<p class="hint">Nothing was emailed. Each person's message, with their personal link, is in the outbox.</p>` : ""}
  </section>`;
}

export function reviewPage(m: ReviewModel): string {
  const tables = m.plan.tables
    .map((seats, i) => `<section class="table-card" id="table-${i + 1}">
        <h2>Table ${i + 1} <span class="muted">· ${plural(seats.length, "person", "people")}</span></h2>
        <ol class="seats">${seats.map((s) => `<li>${esc(s.name)}</li>`).join("")}</ol>
      </section>`)
    .join("");
  const body = `
  <p><a href="${esc(m.base)}">← Organiser page</a></p>
  <h1>Review</h1>
  <p class="muted">Plan sent ${esc(when(m.sentAt))}. ${m.open ? `Attendees can ask for a change until ${esc(deadlineWords(m.reviewDeadline))}.` : `Change requests closed on ${esc(deadlineWords(m.reviewDeadline))}.`}</p>
  ${deliverySection(m)}
  <section>
    <h2>Change requests</h2>
    <div id="requests" aria-live="polite">${requestsSection(m.requests)}</div>
  </section>
  <h2 style="margin-top:24px">Tables as sent</h2>
  <div class="tables">${tables}</div>`;
  const script = `setInterval(async () => {
    try {
      const r = await fetch(${JSON.stringify(m.base + "/review/requests")}, { cache: "no-store" });
      if (r.ok) document.getElementById("requests").innerHTML = await r.text();
    } catch {}
  }, 15000);`;
  return layout("Full tables: review", body, { script });
}

export function outboxPage(m: { base: string; messages: OutboxMessage[]; linkOf: (email: string) => string | null }): string {
  const rows = m.messages
    .map((msg) => {
      const link = m.linkOf(msg.email);
      return `<tr>
        <td>${esc(msg.email)}</td>
        <td>${esc(msg.kind)}</td>
        <td class="${msg.status === "failed" ? "bad" : ""}">${esc(msg.status)}${msg.error ? `: ${esc(msg.error)}` : ""}</td>
        <td><details><summary>${esc(msg.subject)}</summary><pre style="white-space:pre-wrap">${esc(msg.body)}</pre></details></td>
        <td>${link ? `<a href="${esc(link)}">their page</a>` : ""}</td>
      </tr>`;
    })
    .join("");
  const body = `
  <p><a href="${esc(m.base)}/review">← Review</a></p>
  <h1>Outbox</h1>
  <p class="muted">Every message to attendees, with what happened to it.</p>
  <section class="scroll"><table>
    <thead><tr><th>To</th><th>Kind</th><th>Status</th><th>Message</th><th></th></tr></thead>
    <tbody>${rows}</tbody>
  </table></section>`;
  return layout("Full tables: outbox", body);
}
