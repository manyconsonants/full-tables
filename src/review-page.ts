// The organiser's review page: change requests, moving people by hand with the live check,
// and sending the final plan.
import { esc, layout } from "./views.ts";
import type { ChangeRequest, OutboxMessage } from "./store.ts";
import { netChanges, type SeatChange, type SendCheck, type TableCheck, type Working } from "./review.ts";
import { deadlineWords } from "./messages.ts";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export type RequestRow = ChangeRequest & { name: string; table: number | "removed" | null; firstTable: number | null };

export type ReviewModel = {
  base: string;
  sentAt: string;
  finalAt: string | null;
  reviewDeadline: string;
  open: boolean;
  working: Working;
  check: TableCheck;
  finalCheck: SendCheck;
  requests: RequestRow[];
  log: (SeatChange & { at: string })[];
  delivery: Record<OutboxMessage["status"], number>;
  failed: OutboxMessage[];
  sending: boolean;
  reasonNeededFor: number | null; // a "not possible" sent without a reason
  /** Seated people with no email on the invite list (picked by a colleague): links to pass on by hand. */
  noEmail?: { name: string; link: string }[];
};

const tableName = (t: number | "removed" | null) => (t === null ? "no table" : t === "removed" ? "removed" : `table ${t}`);

/** Options for every table with its live count, plus optional extra options first. */
function tableOptions(check: TableCheck, extra: [string, string][] = [], selected?: number | null): string {
  return [
    ...extra.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`),
    ...check.tables.map((t) => `<option value="${t.table}"${selected === t.table ? " selected" : ""}>Table ${t.table} (${t.count} of ${t.seats})</option>`),
  ].join("");
}

function moveForm(base: string, check: TableCheck, email: string, back: string, label: string, opts: { remove?: boolean } = {}): string {
  return `<form method="post" action="${esc(base)}/review/move" class="inline">
      <input type="hidden" name="email" value="${esc(email)}"><input type="hidden" name="back" value="${esc(back)}">
      <select name="to" aria-label="${esc(label)}">${tableOptions(check, opts.remove ? [["remove", "Remove from plan"]] : [])}</select>
      <button type="submit" class="secondary small">${opts.remove ? "Seat" : "Move"}</button>
    </form>`;
}

function requestRow(base: string, r: RequestRow, check: TableCheck, locked: boolean, reasonNeeded: boolean): string {
  const where = `${tableName(r.table)}${r.firstTable !== null && r.table !== r.firstTable ? ` (was ${r.firstTable})` : ""}`;
  let status: string;
  if (r.status === "done") status = `<span class="good">Done</span>`;
  else if (r.status === "not_possible") status = `<span class="amber">Not possible:</span> ${esc(r.reason ?? "")}`;
  else status = `<span class="muted">Open</span>`;

  let actions = "";
  if (!locked && r.status === "open") {
    actions = `
      ${r.table !== "removed" ? moveForm(base, check, r.email, `request-${r.id}`, `Move ${r.name} to`) : ""}
      <form method="post" action="${esc(base)}/review/request" class="inline">
        <input type="hidden" name="id" value="${r.id}"><input type="hidden" name="status" value="done">
        <button type="submit" class="secondary small">Mark done</button>
      </form>
      <form method="post" action="${esc(base)}/review/request" class="inline${reasonNeeded ? " has-error" : ""}">
        <input type="hidden" name="id" value="${r.id}"><input type="hidden" name="status" value="not_possible">
        <input type="text" name="reason" maxlength="300" placeholder="Why not? They'll be told" aria-label="Why it's not possible, for ${esc(r.name)}"${reasonNeeded ? ` aria-invalid="true" aria-describedby="reason-${r.id}-error" autofocus` : ""}>
        <button type="submit" class="secondary small">Not possible</button>
        ${reasonNeeded ? `<span class="error" id="reason-${r.id}-error">Say why: the final message tells them.</span>` : ""}
      </form>`;
  } else if (!locked) {
    actions = `<form method="post" action="${esc(base)}/review/request" class="inline">
        <input type="hidden" name="id" value="${r.id}"><input type="hidden" name="status" value="open">
        <button type="submit" class="secondary small">Reopen</button>
      </form>`;
  }
  return `<tr id="request-${r.id}">
      <td class="when">${esc(when(r.createdAt))}</td>
      <td>${esc(r.name)}<br><span class="muted">${where}</span></td>
      <td>${esc(r.text)}<br>${status}${actions ? `<div class="actions">${actions}</div>` : ""}</td>
    </tr>`;
}

export function requestsSection(m: Pick<ReviewModel, "base" | "requests" | "check" | "finalAt" | "reasonNeededFor">): string {
  if (m.requests.length === 0) return `<p class="muted">No change requests yet. People who are happy don't need to reply.</p>`;
  const open = m.requests.filter((r) => r.status === "open").length;
  return `<p class="muted">${plural(m.requests.length, "request")}, ${open} open.</p>
    <div class="scroll" tabindex="0" role="region" aria-label="Change requests"><table class="requests">
    <thead><tr><th>When</th><th>Who</th><th>Request</th></tr></thead>
    <tbody>${m.requests.map((r) => requestRow(m.base, r, m.check, m.finalAt !== null, m.reasonNeededFor === r.id)).join("")}</tbody></table></div>`;
}

function deliverySection(m: ReviewModel): string {
  const d = m.delivery;
  const total = d.queued + d.sent + d.failed + d.kept;
  const parts = [
    d.sent ? `${d.sent} sent` : "",
    d.queued ? `${d.queued} ${m.sending ? "still sending" : "not sent yet"}` : "",
    d.failed ? `<span class="bad">${d.failed} failed</span>` : "",
    d.kept ? `${d.kept} kept in the outbox, not emailed` : "",
  ].filter(Boolean);
  return `<section id="delivery">
    <h2>Messages</h2>
    <p>${plural(total, "message")}: ${parts.join(", ")}. <a href="${esc(m.base)}/outbox">See the outbox</a></p>
    ${m.failed.length ? `<ul class="plain">${m.failed.map((f) => `<li>${esc(f.email)}: <span class="bad">${esc(f.error ?? "failed")}</span></li>`).join("")}</ul>` : ""}
    ${(d.failed || d.queued) && !m.sending
      ? `<form method="post" action="${esc(m.base)}/review/retry" class="buttons"><button type="submit">Send remaining</button></form>`
      : m.sending ? `<p class="hint">Sending now. Reload to see progress.</p>` : ""}
    ${d.kept ? `<p class="hint">Messages are kept, not emailed, when no email key is set or the invite list has no email for that person. Each one, with the person's personal link, is in the outbox.</p>` : ""}
    ${m.noEmail?.length ? `<h3>No email: tell these people yourself</h3>
      <p class="hint">A colleague picked them as a tablemate, and the invite list has no email for them. Send each one their personal link.</p>
      <ul class="plain">${m.noEmail.map((p) => `<li>${esc(p.name)}: <a href="${esc(p.link)}">their personal page</a></li>`).join("")}</ul>` : ""}
  </section>`;
}

/** The live check: avoid conflicts, people without a table, tables over their seats, and the final send. */
function checkSection(m: ReviewModel): string {
  const c = m.check;
  const locked = m.finalAt !== null;
  return `<section id="check">
    <h2>${locked ? "Final plan" : "Check"}</h2>
    <ul class="plain stats">
      <li>Avoid conflicts: <strong class="${c.conflicts.length ? "bad" : "good"}">${c.conflicts.length}</strong>${c.conflicts.length ? ` <span class="bad">Must be 0 before the final plan goes out.</span>` : ""}</li>
      <li>Without a table: <strong class="${c.unseated.length ? "bad" : "good"}">${c.unseated.length}</strong></li>
      <li>Tables over ${c.tables[0]?.seats ?? 10} seats: <strong class="${c.over ? "bad" : "good"}">${c.over}</strong>${c.over ? ` <span class="bad">Must be 0 before the final plan goes out.</span>` : ""}</li>
    </ul>
    ${c.conflicts.map((x) => `<p class="flag bad-flag">Table ${x.table}: ${esc(x.a.name)} asked not to sit with ${esc(x.b.name)}. <a href="#table-${x.table}">Go to table ${x.table}</a></p>`).join("")}
    ${locked
      ? `<p class="notice">Final plan sent ${esc(when(m.finalAt!))}. Everyone has been sent their final table; there are no further rounds.</p>`
      : `${m.finalCheck.blockers.map((b) => `<p class="flag bad-flag">${esc(b)}</p>`).join("")}
         ${m.finalCheck.warnings.map((w) => `<p class="notice-box">${esc(w)}</p>`).join("")}
         <form method="post" action="${esc(m.base)}/review/final" class="buttons">
           <button type="submit"${m.finalCheck.blockers.length ? " disabled" : ""}>Send final plan</button>
         </form>
         <p class="hint">Everyone gets their final table and tablemates. Anyone whose table changed is told, requests marked not possible are answered with your reason, and anyone removed is told. Nothing can be changed after that.</p>`}
  </section>`;
}

function tablesSection(m: ReviewModel): string {
  const locked = m.finalAt !== null;
  const conflictTables = new Set(m.check.conflicts.map((x) => x.table));
  const cards = m.working.tables
    .map((seats, i) => {
      const n = i + 1;
      const t = m.check.tables[i];
      const move = locked || seats.length === 0 ? "" : `<form method="post" action="${esc(m.base)}/review/move" class="inline move">
          <input type="hidden" name="back" value="table-${n}">
          <label for="move-${n}-who">Move</label>
          <select name="email" id="move-${n}-who">${seats.map((s) => `<option value="${esc(s.email)}">${esc(s.name)}</option>`).join("")}</select>
          <label for="move-${n}-to">to</label>
          <select name="to" id="move-${n}-to">${tableOptions(m.check, [["remove", "Remove from plan"]], n)}</select>
          <button type="submit" class="secondary small">Move</button>
        </form>`;
      return `<section class="table-card${conflictTables.has(n) ? " conflict" : ""}" id="table-${n}">
        <h2>Table ${n} <span class="${t.count > t.seats ? "bad" : "muted"}">· ${t.count} of ${t.seats}</span></h2>
        <ol class="seats">${seats.map((s) => `<li>${esc(s.name)}</li>`).join("")}</ol>
        ${m.check.conflicts.filter((x) => x.table === n).map((x) => `<p class="flag bad-flag">${esc(x.a.name)} asked not to sit with ${esc(x.b.name)}.</p>`).join("")}
        ${move}
      </section>`;
    })
    .join("");

  const unseated = m.check.unseated.length && !locked
    ? `<section id="unseated"><h2>Without a table</h2>
        <p class="muted">Signed up after the plan was sent. Seat each one, or remove them if they shouldn't be there (they'll be told).</p>
        <ul class="plain">${m.check.unseated.map((s) => `<li>${esc(s.name)} <span class="muted">${esc(s.email)}</span> ${moveForm(m.base, m.check, s.email, "unseated", `Seat ${s.name} at`, { remove: true })}</li>`).join("")}</ul>
      </section>`
    : "";
  const removed = m.working.removed.length
    ? `<section id="removed"><h2>Removed from the plan</h2>
        <p class="muted">${locked ? "Each was told they're no longer on the plan." : "Each will be told they're no longer on the plan. Put someone back if that was a mistake."}</p>
        <ul class="plain">${m.working.removed.map((s) => `<li>${esc(s.name)} <span class="muted">${esc(s.email)}</span> ${locked ? "" : moveForm(m.base, m.check, s.email, "removed", `Put ${s.name} back at`)}</li>`).join("")}</ul>
      </section>`
    : "";
  return `${unseated}${removed}<h2 class="spaced">${locked ? "Final tables" : "Tables"}</h2><div class="tables">${cards}</div>`;
}

/** Each person's overall change since the first plan; moves that cancel out aren't shown. */
function logSection(m: ReviewModel): string {
  const changes = netChanges(m.log);
  if (changes.length === 0) return "";
  return `<section id="log"><h2>Changes made by hand</h2>
    <p class="muted">Everyone listed here ${m.finalAt ? "was" : "will be"} told their new table, or that they're no longer on the plan.</p>
    <ul class="plain">${changes.map((c) => `<li>${esc(c.name)}: ${tableName(c.from)} → ${c.to === null ? "removed" : `table ${c.to}`}</li>`).join("")}</ul>
  </section>`;
}

const REVIEW_CSS = `<style>
  form.inline { display:inline-flex; gap:6px; align-items:center; flex-wrap:wrap; margin:4px 8px 4px 0; }
  form.inline select, form.inline input[type=text] { font:inherit; font-size:.85rem; padding:4px 6px; border:1px solid var(--field-line); border-radius:6px; max-width:100%; }
  form.inline.has-error input[type=text] { border-color: var(--bad); }
  form.inline button { align-self:center; }
  button.small { padding:4px 10px; font-size:.85rem; }
  button:disabled { opacity:.5; cursor:not-allowed; }
  .actions { margin-top:4px; }
  .table-card.conflict { border-color: var(--bad); }
  form.move { margin-top:8px; }
  h2.spaced { margin-top:24px; }
  form.move label { font-size:.85rem; color:var(--muted); }
  /* On phones, each request becomes a block instead of a three-column row. */
  @media (max-width: 560px) {
    table.requests thead { display:none; }
    table.requests tr, table.requests td { display:block; }
    table.requests td { border:0; padding:2px 0; }
    table.requests tr { border-bottom:1px solid var(--line); padding:10px 0; }
  }
</style>`;

export function reviewPage(m: ReviewModel): string {
  const body = `${REVIEW_CSS}
  <p><a href="${esc(m.base)}">← Organiser page</a></p>
  <h1>Review</h1>
  <p class="muted">Plan sent ${esc(when(m.sentAt))}. ${m.finalAt ? "Final plan sent; changes are closed." : m.open ? `Attendees can ask for a change until ${esc(deadlineWords(m.reviewDeadline))}.` : `Change requests closed on ${esc(deadlineWords(m.reviewDeadline))}.`}</p>
  ${checkSection(m)}
  ${deliverySection(m)}
  <section>
    <h2>Change requests</h2>
    <div id="requests">${requestsSection(m)}</div>
    <p class="sr-only" role="status" id="requests-status"></p>
  </section>
  ${tablesSection(m)}
  ${logSection(m)}`;
  // New requests appear without reloading, unless the organiser is busy in the list.
  const script = m.finalAt ? undefined : `setInterval(async () => {
    const box = document.getElementById("requests");
    if (box.contains(document.activeElement) || [...box.querySelectorAll("input[type=text]")].some((i) => i.value)) return;
    try {
      const r = await fetch(${JSON.stringify(m.base + "/review/requests")}, { cache: "no-store" });
      if (!r.ok) return;
      const html = await r.text();
      if (html === box.dataset.last) return;
      box.dataset.last = html;
      const before = (box.querySelector("p") || {}).textContent;
      box.innerHTML = html;
      const after = (box.querySelector("p") || {}).textContent;
      if (after !== before) document.getElementById("requests-status").textContent = "Change requests: " + after;
    } catch {}
  }, 15000);`;
  return layout("Full tables: review", body, { script });
}
