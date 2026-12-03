// Pages for the review round: sending the plan, the attendee's own page, and the organiser's
// change-request list. Kept apart from views.ts; shares its layout and styles.
import { esc, layout } from "./views.ts";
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
    ${m.check.warnings.map((w) => `<p class="notice-box">${esc(w)}</p>`).join("")}
    <form method="post" action="${esc(m.base)}/plan/send" class="buttons">
      <button type="submit"${blocked ? " disabled" : ""}>Send plan to ${plural(m.people, "person", "people")}</button>
    </form>
  </section>`;
}

// ---------- Attendee's own page ----------

export function attendeePage(m: {
  name: string;
  seating: Seating | null; // null: signed up after the plan was sent, or removed
  final: "no" | "seated" | "removed"; // after the final plan is sent, what they were told
  open: boolean;
  reviewDeadline: string;
  requests: ChangeRequest[];
  sentNow: boolean;
  error?: string;
  text?: string;
  atLimit: boolean;
}): string {
  const table = m.final === "removed"
    ? `<p>You're no longer on the seating plan, so you don't have a table. If that's a mistake, reply to the email you got.</p>`
    : m.seating
    ? `${m.final === "seated" ? `<h2>Your final table</h2>` : ""}<p class="count">Table ${m.seating.table}</p>
       ${m.seating.tablemates.length ? `<p>You're sitting with ${esc(listNames(m.seating.tablemates))}.</p>` : ""}`
    : `<p>You signed up after the plan was made, so you don't have a table yet. You'll get one in the final plan.</p>`;

  const yours = m.requests.length
    ? `<h2>What you've asked</h2><ul class="plain" style="margin-bottom:16px">${m.requests.map((r) => `<li><span class="muted when">${esc(when(r.createdAt))}</span> ${esc(r.text)}${m.final === "no" ? "" : r.status === "done" ? ` <span class="good">Done.</span>` : r.status === "not_possible" ? ` <span class="amber">Not possible${r.reason ? `: ${esc(r.reason)}` : ""}</span>` : ""}</li>`).join("")}</ul>`
    : "";

  let form: string;
  if (m.final !== "no") {
    form = `<p class="muted">This is the final plan; there are no further changes.</p>`;
  } else if (!m.open) {
    form = `<p class="muted">Change requests closed on ${esc(deadlineWords(m.reviewDeadline))}. You'll get your final table soon.</p>`;
  } else if (m.atLimit) {
    form = `<p class="muted">You've sent as many requests as we can take. The organiser will see them all.</p>`;
  } else {
    form = `<form method="post" class="stack">
        <div class="field${m.error ? " has-error" : ""}">
          <label for="request-text">What would you like changed?</label>
          <span class="hint" id="request-hint">Open until ${esc(deadlineWords(m.reviewDeadline))}. If you're happy, there's nothing to do. Changes are made by hand and can't always be met; your final message will say if yours couldn't be.</span>
          <textarea name="text" id="request-text" maxlength="${MAX_REQUEST_CHARS}" required placeholder="For example: could I sit with Grace Ong? We work together." aria-describedby="request-hint${m.error ? " request-error" : ""}"${m.error ? ` aria-invalid="true" autofocus` : ""}>${esc(m.text ?? "")}</textarea>
          ${m.error ? `<span class="error" id="request-error">${esc(m.error)}</span>` : ""}
        </div>
        <div class="buttons"><button type="submit">Request a change</button></div>
      </form>`;
  }

  const body = `
  <h1>Hi ${esc(m.name)}</h1>
  <section>${table}</section>
  ${m.sentNow ? `<p class="notice" role="status">Thanks, your request has been sent to the organiser.</p>` : ""}
  <section>
    ${yours}
    ${form}
  </section>`;
  return layout(`${m.error ? "Error: " : ""}Your table`, body, { narrow: true });
}

export function linkNotFoundPage(): string {
  return layout("Link not found", `<h1>This link doesn't work</h1><p>Check you copied the whole link from your message.</p>`, { narrow: true });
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
        <td>${link ? `<a href="${esc(link)}">their page<span class="sr-only"> (${esc(msg.email)})</span></a>` : ""}</td>
      </tr>`;
    })
    .join("");
  const body = `
  <p><a href="${esc(m.base)}/review">← Review</a></p>
  <h1>Outbox</h1>
  <p class="muted">Every message to attendees, with what happened to it.</p>
  <section class="scroll" tabindex="0" role="region" aria-label="Outbox"><table>
    <thead><tr><th>To</th><th>Kind</th><th>Status</th><th>Message</th><th><span class="sr-only">Attendee page</span></th></tr></thead>
    <tbody>${rows}</tbody>
  </table></section>`;
  return layout("Full tables: outbox", body);
}
