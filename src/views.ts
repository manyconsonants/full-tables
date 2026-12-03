import { MAX_AVOID, MAX_SIT_WITH, type EventSettings, type SettingsInput } from "./core.ts";
import type { NameEntry, SignupForm, SignupFormErrors } from "./signup.ts";
import type { Response } from "./store.ts";
import { type Plan, resolveInvitees } from "./planner.ts";
import type { Invitee } from "./invitees.ts";
import type { PickedAttendee } from "./attendees.ts";

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const deadlineText = (local: string) =>
  new Date(local).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const CSS = `
  :root { --ink:#1d2330; --muted:#69707d; --line:#e2e5ea; --bg:#f7f8fa; --card:#fff; --accent:#2457c5; --bad:#b42318; --good:#1a7f45; --amber:#9a5b00; --amber-bg:#fff6e5; --field-line:#868d98; }
  a { color:var(--accent); }
  :focus-visible { outline:3px solid var(--accent); outline-offset:2px; }
  button:focus-visible { outline-color:var(--ink); }
  ::selection { background:#d5e1fa; color:var(--ink); }
  input, textarea { caret-color:var(--accent); accent-color:var(--accent); }
  table, .count, .stats, .count-pill { font-variant-numeric:tabular-nums; }
  .sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--ink); background:var(--bg); }
  main { max-width: 860px; margin: 0 auto; padding: 24px 16px 64px; }
  main.narrow { max-width: 560px; }
  h1 { font-size: 1.5rem; margin: 0 0 4px; }
  h2 { font-size: 1.1rem; margin: 0 0 12px; }
  section { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:20px; margin-top:20px; }
  .muted { color:var(--muted); }
  form.grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:16px; align-items:start; }
  form.grid .field:has(#eventName) { grid-column: 1 / -1; }
  form.stack { display:flex; flex-direction:column; gap:16px; }
  .field { display:flex; flex-direction:column; gap:4px; }
  .field > label { font-weight:500; }
  .field input, .field textarea { font:inherit; padding:8px 10px; border:1px solid var(--field-line); border-radius:6px; }
  .field textarea { min-height: 7.5em; resize: vertical; }
  fieldset.field { border:0; margin:0; padding:0; min-width:0; }
  fieldset.field legend { padding:0; margin-bottom:4px; font-size:1.05rem; font-weight:600; }
  .error-summary { border:3px solid var(--bad); border-radius:10px; background:var(--card); padding:16px 20px; margin-top:20px; }
  .error-summary h2 { margin:0 0 8px; }
  .error-summary ul { margin:0; padding-left:1.2em; }
  .error-summary a { color:var(--bad); font-weight:600; }
  .hint { color:var(--muted); font-size:.85rem; }
  .has-error input, .has-error textarea { border-color: var(--bad); }
  .error { color:var(--bad); font-size:.85rem; }
  .buttons { display:flex; gap:12px; flex-wrap:wrap; }
  button { font:inherit; padding:9px 16px; border:0; border-radius:6px; background:var(--accent); color:#fff; cursor:pointer; align-self:end; }
  form.grid > button { justify-self:start; }
  button.secondary { background:transparent; color:var(--accent); border:1px solid var(--accent); }
  .notice { color:var(--good); margin:12px 0 0; }
  .count { font-size:1.6rem; font-weight:600; margin:0 0 12px; }
  .flag { background:var(--amber-bg); border:1px solid #e9c98f; color:#5c3700; padding:10px 12px; border-radius:6px; margin:0 0 10px; }
  .notice-box { background:#eef3fc; border:1px solid #c3d3f2; padding:10px 12px; border-radius:6px; margin:12px 0; }
  .notice-box ul { margin:0; padding-left:1.2em; }
  .notice-title { margin:0 0 4px; font-weight:600; }
  .bad-box { background:#fdecea; border-color:#f1b5ae; }
  ul.plain { list-style:none; padding:0; margin:0; }
  ul.plain li { padding:4px 0; }
  table { width:100%; border-collapse:collapse; font-size:.92rem; }
  th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); }
  th { color:var(--muted); font-weight:500; }
  .num { width:3em; color:var(--muted); }
  .when { white-space:nowrap; }
  .amber { color:var(--amber); }
  .people { display:flex; flex-direction:column; gap:10px; }
  .person { display:flex; flex-direction:column; gap:4px; }
  .person input[type=text] { font:inherit; padding:8px 10px; border:1px solid var(--field-line); border-radius:6px; }
  .has-error .person input[type=text] { border-color: var(--bad); }
  .sugg:empty { display:none; }
  .sugg { font-size:.85rem; }
  .sugg .notice-box { margin:6px 0 0; }
  .choices { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .chip { padding:4px 10px; font-size:.85rem; border-radius:999px; background:var(--card); color:var(--accent); border:1px solid var(--accent); align-self:auto; }
  .chip.keep { color:var(--muted); border-color:var(--field-line); }
  .keep-link { background:none; border:0; padding:4px 2px; font-size:.85rem; color:var(--muted); text-decoration:underline; text-underline-offset:2px; align-self:auto; }
  .sugg-note { margin:6px 0 0; }
  dl.saved { margin:16px 0; display:grid; gap:4px 0; }
  dl.saved dt { color:var(--muted); font-size:.9rem; margin-top:8px; }
  dl.saved dt:first-child { margin-top:0; }
  dl.saved dd { margin:0; }
  .picked { color:var(--good); }
  .add-person { align-self:start; padding:6px 12px; font-size:.9rem; }
  td.names { font-size:.85rem; }
  td { vertical-align: top; }
  thead th { position:sticky; top:0; background:var(--card); box-shadow:inset 0 -1px var(--line); }
  .next-steps { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px 24px; background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px 20px; margin-top:16px; }
  .next-steps p { margin:0; }
  .next-steps a { overflow-wrap:anywhere; }
  .go { font-weight:600; }
  button.small { padding:3px 10px; font-size:.85rem; }
  #copy-link { margin-left:6px; }
  .filter input { font:inherit; padding:6px 10px; border:1px solid var(--field-line); border-radius:6px; margin-left:8px; max-width:100%; }
  .bad { color:var(--bad); }
  .good { color:var(--good); }
  .bad-flag { background:#fdecea; border-color:#f1b5ae; color:#7a1a10; }
  .stats li { padding:3px 0; }
  .tables { display:grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap:16px; margin-top:20px; }
  .tables section { margin-top:0; }
  ol.seats { margin:0 0 10px; padding-left:1.4em; }
  .table-card .flag { font-size:.85rem; }
  .badge { display:inline-block; font-size:.75rem; font-weight:600; padding:1px 8px; border-radius:999px; background:var(--amber-bg); color:var(--amber); border:1px solid var(--amber); vertical-align:middle; }
  .bad-badge { background:#fdecea; color:var(--bad); border-color:var(--bad); }
  .table-head { display:flex; gap:14px; align-items:center; margin-bottom:10px; }
  .table-head h2 { margin:0; }
  .table-head p { margin:0 0 4px; font-size:.9rem; }
  .table-drawing { flex:none; }
  .table-drawing .top { fill:var(--bg); stroke:var(--line); }
  .table-drawing text { font:600 15px system-ui, sans-serif; fill:var(--ink); }
  .seat.taken { fill:var(--accent); }
  .seat.empty { fill:var(--card); stroke:var(--field-line); stroke-dasharray:2 2; }
  .seat.flagged { fill:var(--amber); }
  .seat.conflict { fill:var(--bad); }
  ol.seats li.flagged::after, ol.seats li.conflict::after { content:""; display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--amber); margin-left:8px; vertical-align:middle; }
  ol.seats li.conflict::after { background:var(--bad); }
  .back { margin:8px 0 0; font-size:.85rem; }
  .flag-group { border-top:1px solid var(--line); padding:10px 0; }
  .flag-group:last-child { padding-bottom:0; }
  .flag-group summary { cursor:pointer; }
  .flag-group .hint { margin:6px 0; }
  .bad-group summary strong { color:var(--bad); }
  .count-pill { display:inline-block; min-width:1.8em; text-align:center; font-size:.8rem; font-weight:600; padding:0 6px; border-radius:999px; background:var(--bg); border:1px solid var(--line); font-variant-numeric:tabular-nums; }
  ul.flag-list { margin:0; padding-left:1.2em; font-size:.9rem; }
  ul.flag-list li { padding:3px 0; }
  ul.flag-list a { font-weight:600; white-space:nowrap; }
  @media (max-width: 560px) {
    .chip { min-height:44px; padding:8px 14px; }
    .choices { gap:8px; }
    table.responses td:nth-child(3), table.responses th:nth-child(3), table.responses td:nth-child(6), table.responses th:nth-child(6) { display:none; }
  }
  .scroll { overflow-x:auto; }
  @media (min-width: 561px) {
    .scroll:has(> table.responses) { overflow:visible; }
  }
`;

export function layout(title: string, body: string, opts: { narrow?: boolean; script?: string } = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main${opts.narrow ? ' class="narrow"' : ""}>
${body}
</main>
${opts.script ? `<script>${opts.script}</script>` : ""}
</body>
</html>`;
}

/** A labelled input. Its hint and error are linked to it, and an error marks it invalid. */
function field(name: string, label: string, type: string, value: string | undefined, error: string | undefined, extra = "", hint = "") {
  const describedBy = [hint ? `${name}-hint` : "", error ? `${name}-error` : ""].filter(Boolean).join(" ");
  return `<div class="field${error ? " has-error" : ""}">
      <label for="${name}">${label}</label>
      ${hint ? `<span class="hint" id="${name}-hint">${esc(hint)}</span>` : ""}
      <input name="${name}" type="${type}" value="${esc(value ?? "")}" id="${name}" ${extra}${describedBy ? ` aria-describedby="${describedBy}"` : ""}${error ? ` aria-invalid="true"` : ""}>
      ${error ? `<span class="error" id="${name}-error">${esc(error)}</span>` : ""}
    </div>`;
}


// ---------- Organiser ----------

/** Typed names with what each matched to at sign-up, e.g. "Bob T → Robert Tan", "Grace (could be several)". */
function typedNames(r: Response, kind: "want" | "avoid", nameOf: Map<string, string>, inviteeEmail: Map<string, string>): string {
  const typed = kind === "want" ? r.wantWith : r.avoid;
  if (typed.length === 0) return `<span class="muted">-</span>`;
  return typed
    .map((t) => {
      const m = r.matches.find((x) => x.kind === kind && x.typed.toLowerCase() === t.toLowerCase());
      if (m?.status === "picked" && m.inviteeKey) {
        // A tablemate picked from the list is attending either way (picking them signs them up).
        return inviteeEmail.has(m.inviteeKey) || kind === "want"
          ? `${esc(t)} <span class="picked" title="Picked from the invite list" aria-hidden="true">✓</span><span class="sr-only">(picked from the invite list)</span>`
          : `${esc(t)} <span class="muted">(not attending)</span>`;
      }
      if (m?.status === "matched" && m.matchedEmail) {
        const name = nameOf.get(m.matchedEmail);
        if (!name) return `<span class="amber">${esc(t)} (no longer signed up)</span>`;
        return name.toLowerCase() === t.toLowerCase() ? esc(name) : `${esc(t)} → ${esc(name)}`;
      }
      if (m?.status === "ambiguous") return `<span class="amber">${esc(t)} (could be several)</span>`;
      if (m?.status === "not_found") return `<span class="amber">${esc(t)} (not signed up then)</span>`;
      return `<span class="muted">${esc(t)} (not checked)</span>`;
    })
    .join("<br>");
}

/** People attending only because a colleague picked them as a tablemate. */
function pickedSection(picked: PickedAttendee[]): string {
  if (picked.length === 0) return "";
  const rows = picked
    .map((p) => `<tr><td>${esc(p.name)}</td><td>${p.hasEmail ? esc(p.email) : `<span class="amber">no email on the invite list</span>`}</td><td class="names">${p.pickedBy.map(esc).join("<br>")}</td></tr>`)
    .join("");
  return `<h3 id="picked-title">Picked by a colleague (${picked.length})</h3>
    <p class="hint">They haven't filled in the form, but a colleague picked them as a tablemate, so they have a seat and get their own table message. If they fill in the form themselves, they move to the list above.</p>
    <div class="scroll" tabindex="0" role="region" aria-labelledby="picked-title"><table class="picked-list"><thead><tr><th>Name</th><th>Email</th><th>Picked by</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function responsesSection(count: string, responses: Response[], invitees: Invitee[] = [], picked: PickedAttendee[] = []): string {
  const nameOf = new Map(responses.map((r) => [r.email, r.name]));
  const inviteeEmail = resolveInvitees(responses, invitees).emailOf;
  const rows = responses
    .map(
      (r, i) => `<tr><td class="num">${i + 1}</td><td>${esc(r.name)}</td><td>${esc(r.email)}</td>
        <td class="names">${typedNames(r, "want", nameOf, inviteeEmail)}</td><td class="names">${typedNames(r, "avoid", nameOf, inviteeEmail)}</td>
        <td class="when">${esc(when(r.createdAt))}${r.updatedAt !== r.createdAt ? ` <span class="muted">(updated ${esc(when(r.updatedAt))})</span>` : ""}</td></tr>`,
    )
    .join("");
  return `<p class="count" id="count">${esc(count)}</p>
    ${
      responses.length === 0
        ? `<p class="muted">No sign-ups yet.</p>`
        : `<div class="scroll" tabindex="0" role="region" aria-label="Sign-ups"><table class="responses"><thead><tr><th class="num">#</th><th>Name</th><th>Email</th><th>Sit with</th><th>Avoid</th><th>Signed up</th></tr></thead><tbody>${rows}</tbody></table></div>`
    }
    ${pickedSection(picked)}`;
}

type OrganiserModel = {
  base: string;
  form: SettingsInput;
  errors: Partial<Record<keyof EventSettings, string>>;
  saved: boolean;
  isSetUp: boolean;
  count: string;
  responses: Response[];
  picked?: PickedAttendee[];
  invitees: Invitee[];
  upload?: { error: string | null; problems: string[]; count: number };
};

function inviteSection(m: OrganiserModel): string {
  const withEmail = m.invitees.filter((i) => i.email).length;
  const u = m.upload;
  return `<section>
    <h2>Invite list</h2>
    ${
      m.invitees.length === 0
        ? `<p class="muted">No invite list yet. Upload a CSV of everyone in the department who is invited: a name column, and an email column if you have one. Attendees get name suggestions from this list as they type.</p>`
        : `<p><strong>${m.invitees.length}</strong> invited${withEmail ? ` <span class="muted">(${withEmail} with email)</span>` : ""}: ${m.invitees.slice(0, 5).map((i) => esc(i.name)).join(", ")}${m.invitees.length > 5 ? ", …" : ""}</p>`
    }
    ${u?.error ? `<p class="notice-box bad-box" role="alert">${esc(u.error)} The current list wasn't changed.</p>` : ""}
    ${u && !u.error ? `<p class="notice" role="status">Uploaded ${u.count} ${u.count === 1 ? "person" : "people"}.</p>` : ""}
    ${u && u.problems.length ? `<div class="notice-box"><p class="notice-title">Worth checking:</p><ul>${u.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
    <form method="post" action="${esc(m.base)}/invitees" class="stack" id="invite-form">
      <label class="field"><span>CSV file</span><input type="file" accept=".csv,text/csv" id="invite-file"></label>
      <details><summary class="hint" id="invite-csv-label">Or paste the CSV text</summary>
        <textarea name="csv" id="invite-csv" aria-labelledby="invite-csv-label" rows="6" style="width:100%;font:inherit;margin-top:6px"></textarea>
      </details>
      <div class="buttons"><button type="submit">${m.invitees.length ? "Upload and replace list" : "Upload list"}</button></div>
    </form>
  </section>`;
}

export function organiserPage(m: OrganiserModel): string {
  const body = `
  <h1>${m.form.eventName ? esc(m.form.eventName) : "Full tables"}</h1>
  <p class="muted">Organiser page. Keep this link private: anyone with it can change the event.</p>
  ${
    m.isSetUp
      ? `<nav class="next-steps" aria-label="Next steps">
    <p>Sign-up form to share: <a href="/signup" id="signup-link">/signup</a>
      <button type="button" class="secondary small" id="copy-link" hidden>Copy link</button>
      <span id="copy-status" role="status" class="good"></span></p>
    <p><a href="${esc(m.base)}/plan" class="go">Seating plan →</a></p>
  </nav>`
      : ""
  }

  <section>
    <h2>Event setup</h2>
    ${m.isSetUp ? "" : `<p class="muted">Not set up yet. Choose a table size and both deadlines. The sign-up form opens once you save.</p>`}
    <form class="grid" method="post" action="${esc(m.base)}/settings" novalidate>
      ${field("eventName", "Event name", "text", m.form.eventName, m.errors.eventName, 'maxlength="100" autocomplete="off"', "Attendees see this at the top of the sign-up form, e.g. Department dinner, Fri 8 Jan.")}
      ${field("tableSize", "People per table", "number", m.form.tableSize, m.errors.tableSize, 'min="2" step="1" required')}
      ${field("signupDeadline", "Sign-up deadline", "datetime-local", m.form.signupDeadline, m.errors.signupDeadline, "required")}
      ${field("reviewDeadline", "Review deadline", "datetime-local", m.form.reviewDeadline, m.errors.reviewDeadline, "required")}
      <button type="submit">Save</button>
    </form>
    ${m.saved ? `<p class="notice" role="status">Saved.</p>` : ""}
  </section>

  ${inviteSection(m)}

  <section>
    <h2>Responses</h2>
    <p class="filter" hidden><label for="find-name">Find a name</label>
      <input type="search" id="find-name" autocomplete="off"> <span id="find-count" class="hint" aria-live="polite"></span></p>
    <div id="responses">${responsesSection(m.count, m.responses, m.invitees, m.picked)}</div>
    <p class="sr-only" role="status" id="count-status"></p>
  </section>`;
  // Keep the count and list live without touching the setup form. Only the count is announced, and only when it changes.
  const script = `const responses = document.getElementById("responses");
  const find = document.getElementById("find-name"), findCount = document.getElementById("find-count");
  const countText = () => (document.getElementById("count") || {}).textContent || "";
  const applyFilter = () => {
    const q = find.value.trim().toLowerCase();
    const rows = responses.querySelectorAll("tbody tr");
    let shown = 0;
    rows.forEach((tr) => {
      const hit = !q || (tr.children[1].textContent + " " + tr.children[2].textContent).toLowerCase().includes(q);
      tr.hidden = !hit; if (hit) shown++;
    });
    findCount.textContent = q ? shown + " of " + rows.length + " shown" : "";
  };
  find.parentElement.hidden = false;
  find.addEventListener("input", applyFilter);
  setInterval(async () => {
    try {
      const r = await fetch(${JSON.stringify(m.base + "/responses")}, { cache: "no-store" });
      if (!r.ok) return;
      const html = await r.text();
      if (html === responses.dataset.last) return;
      responses.dataset.last = html;
      const before = countText();
      responses.innerHTML = html;
      applyFilter();
      if (countText() !== before) document.getElementById("count-status").textContent = countText();
    } catch {}
  }, 15000);
  // Show the full sign-up address so it can be pasted into an email.
  const link = document.getElementById("signup-link");
  if (link) {
    link.textContent = link.href;
    const copy = document.getElementById("copy-link");
    if (navigator.clipboard) {
      copy.hidden = false;
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(link.href); document.getElementById("copy-status").textContent = "Copied."; } catch {}
      });
    }
  }
  // Read the chosen CSV file into the form so it posts as text.
  document.getElementById("invite-file").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (f) document.getElementById("invite-csv").value = await f.text();
  });`;
  const hasErrors = Object.values(m.errors).some(Boolean);
  return layout(`${hasErrors ? "Error: " : ""}Full tables: organiser`, body, { script });
}

// ---------- Seating plan ----------

type PlanModel = {
  base: string;
  signupOpenUntil: string | null; // set while sign-up is still open
  isSetUp: boolean;
  signedUp: number;
  saved: { createdAt: string; plan: Plan } | null;
  changedSince: number; // sign-ups added or changed after the plan was made
  aim: number; // e.g. 0.9
  sendSection?: string; // HTML for sending the plan to attendees (review-views.ts)
};

export function planPage(m: PlanModel): string {
  const p = m.saved?.plan;
  const pct = p && p.stats.askers > 0 ? Math.round((100 * p.stats.satisfied) / p.stats.askers) : null;

  const controls = !m.isSetUp
    ? `<p class="muted">Set up the event first.</p>`
    : m.signedUp === 0
      ? `<p class="muted">Nobody has signed up yet.</p>`
      : `<form method="post" action="${esc(m.base)}/plan" class="buttons">
          <button type="submit">${p ? "Make plan again" : "Make plan"}</button>
        </form>
        ${p ? `<p class="hint">Making it again replaces the current plan.</p>` : ""}`;

  const warnings = [
    m.signupOpenUntil
      ? `<p class="notice-box">Sign-up is still open until ${esc(deadlineText(m.signupOpenUntil))}. You can make a plan to preview it, but anyone who signs up or changes their answers later won't be in it until you make it again.</p>`
      : "",
    p && m.changedSince > 0
      ? `<p class="notice-box">${m.changedSince} sign-up${m.changedSince === 1 ? " was" : "s were"} added or changed since this plan was made. Make it again to include ${m.changedSince === 1 ? "it" : "them"}.</p>`
      : "",
  ].join("");

  let planHtml = "";
  if (p && m.saved) {
    const conflicts = p.flags.filter((f) => f.kind === "avoid_conflict");
    const summary = `
      <ul class="plain stats">
        <li><strong>${p.stats.people}</strong> seated at <strong>${p.stats.tables}</strong> ${p.stats.tables === 1 ? "table" : "tables"} of ${p.tableSize}${p.stats.people % p.tableSize ? ` (last table ${p.stats.people % p.tableSize})` : ""}</li>
        <li>${
          pct === null
            ? "Nobody asked to sit with anyone."
            : `<strong>${pct}%</strong> of the ${p.stats.askers} people who asked for someone sit with at least one of them <span class="muted">(aim ${Math.round(m.aim * 100)}%)</span>${pct < m.aim * 100 ? ` <span class="amber">Below the aim: look through the flagged people before sending.</span>` : ""}`
        }</li>
        <li>Avoid conflicts: <strong class="${p.stats.avoidConflicts > 0 ? "bad" : "good"}">${p.stats.avoidConflicts}</strong>${p.stats.avoidConflicts > 0 ? ` <span class="bad">Must be 0 before sending.</span>` : ""}</li>
        <li class="muted">Made ${esc(when(m.saved.createdAt))} · ${p.flags.length ? `<a href="#flags">${p.flags.length} ${p.flags.length === 1 ? "flag" : "flags"}</a>` : "no flags"}</li>
      </ul>`;

    type F = Plan["flags"][number];
    const isConflict = (f: F) => f.kind === "avoid_conflict";
    const flagHtml = (f: F) =>
      isConflict(f)
        ? `<p class="flag bad-flag"><strong>Avoid conflict:</strong> ${esc(f.text)}</p>`
        : `<p class="flag">${esc(f.text)}</p>`;
    const flagsAt = (n: number) =>
      p.flags.filter((f) => f.tables.includes(n)).sort((a, b) => Number(isConflict(b)) - Number(isConflict(a)));
    const countFlags = (n: number) => `${n} ${n === 1 ? "flag" : "flags"}`;

    // Which seat a flag is about. Flags name the person at the start ("Ann Lee (table 3) …");
    // an avoid conflict names both people. Group splits are about the whole group, so mark nobody.
    const seatState = (name: string, flags: F[]): "conflict" | "flagged" | "" => {
      if (flags.some((f) => isConflict(f) && f.text.includes(name))) return "conflict";
      if (flags.some((f) => f.kind !== "split" && (f.text.startsWith(`${name} (`) || f.text.includes(`${name} <`)))) return "flagged";
      return "";
    };

    /** A round table with one dot per seat: filled, empty, flagged (amber) or in an avoid conflict (red). */
    const tableDrawing = (n: number, states: string[]) => {
      const size = p.tableSize;
      const dots = Array.from({ length: size }, (_, k) => {
        const a = (2 * Math.PI * k) / size - Math.PI / 2;
        const x = (40 + 31 * Math.cos(a)).toFixed(1);
        const y = (40 + 31 * Math.sin(a)).toFixed(1);
        const state = k < states.length ? states[k] || "taken" : "empty";
        return `<circle class="seat ${state}" cx="${x}" cy="${y}" r="6.5"/>`;
      }).join("");
      return `<svg class="table-drawing" viewBox="0 0 80 80" width="80" height="80" aria-hidden="true" focusable="false">
            <circle class="top" cx="40" cy="40" r="20"/>${dots}
            <text x="40" y="40" dominant-baseline="central" text-anchor="middle">${n}</text>
          </svg>`;
    };

    const tables = p.tables
      .map((seats, i) => {
        const n = i + 1;
        const flags = flagsAt(n);
        const states = seats.map((s) => seatState(s.name, flags));
        const conflict = flags.some(isConflict);
        const badge = flags.length
          ? ` <span class="badge${conflict ? " bad-badge" : ""}">${conflict ? "Avoid conflict · " : ""}${countFlags(flags.length)}</span>`
          : "";
        const empty = p.tableSize - seats.length;
        return `<section class="table-card" id="table-${n}" aria-labelledby="table-${n}-title">
          <div class="table-head">
            ${tableDrawing(n, states)}
            <div>
              <h2 id="table-${n}-title">Table ${n}</h2>
              <p class="muted">${seats.length} ${seats.length === 1 ? "person" : "people"}${empty > 0 ? ` · ${empty} empty ${empty === 1 ? "seat" : "seats"}` : " · full"}</p>
              ${badge}
            </div>
          </div>
          <ol class="seats">${seats
            .map((s, k) => `<li${states[k] ? ` class="${states[k]}"` : ""}>${esc(s.name)}${states[k] === "conflict" ? `<span class="sr-only"> (avoid conflict)</span>` : states[k] ? `<span class="sr-only"> (flagged)</span>` : ""}</li>`)
            .join("")}</ol>
          ${flags.map(flagHtml).join("")}
          ${flags.length ? `<p class="back"><a href="#flags">Back to all flags</a></p>` : ""}
        </section>`;
      })
      .join("");

    // Flags grouped by what kind of problem they are, worst first, each linking to its table.
    const groups: { title: string; hint: string; test: (f: F) => boolean; open?: boolean }[] = [
      { title: "Seated with someone they asked to avoid", hint: "Must be fixed before sending.", test: isConflict, open: true },
      { title: "Not seated with anyone they asked for", hint: "Most need a look before sending.", test: (f) => f.kind === "unmet" && f.text.includes("isn't seated with anyone"), open: true },
      { title: "Groups split across tables", hint: "The group was bigger than a table, or didn't fit.", test: (f) => f.kind === "split" },
      { title: "Some of their requests not met", hint: "They sit with at least one person they asked for.", test: (f) => f.kind === "unmet" && !f.text.includes("isn't seated with anyone") },
      { title: "Avoid names that couldn't be checked", hint: "The name could be several people, so the avoid check can't see it.", test: (f) => f.kind === "avoid_unmatched" },
      { title: "Possible repeat sign-ups", hint: "Two emails signed up as the same invitee.", test: (f) => f.kind === "duplicate" },
    ];
    const tableLinks = (f: F) => f.tables.map((t) => `<a href="#table-${t}">Table ${t}</a>`).join(", ");
    const groupHtml = groups
      .map((g) => ({ ...g, items: p.flags.filter(g.test).sort((a, b) => (a.tables[0] ?? 0) - (b.tables[0] ?? 0)) }))
      .filter((g) => g.items.length)
      .map(
        (g) => `<details class="flag-group${g.title.startsWith("Seated with") ? " bad-group" : ""}"${g.open ? " open" : ""}>
          <summary><strong>${g.title}</strong> <span class="count-pill">${g.items.length}</span></summary>
          <p class="hint">${g.hint}</p>
          <ul class="flag-list">${g.items.map((f) => `<li>${tableLinks(f)}: ${esc(f.text)}</li>`).join("")}</ul>
        </details>`,
      )
      .join("");
    const flaggedTables = new Set(p.flags.flatMap((f) => f.tables)).size;
    const index = p.flags.length
      ? `<section aria-labelledby="flags-title" id="flags">
        <h2 id="flags-title">Flags: ${countFlags(p.flags.length)} at ${flaggedTables} ${flaggedTables === 1 ? "table" : "tables"}</h2>
        <p class="hint">Everyone still has a seat. These are requests that couldn't be fully met, worst first.</p>
        ${groupHtml}
      </section>`
      : "";

    planHtml = `
      ${conflicts.length ? `<section>${conflicts.map(flagHtml).join("")}</section>` : ""}
      <section>${summary}</section>
      ${index}
      <div class="tables">${tables}</div>`;
  }

  const body = `
  <p><a href="${esc(m.base)}">← Organiser page</a></p>
  <h1>Seating plan</h1>
  <p class="muted">${m.signedUp} signed up. Everyone gets a seat; groups stay together where they fit, and anything that couldn't be met is flagged with the reason.</p>
  ${warnings}
  <section>${controls}</section>
  ${m.sendSection ?? ""}
  ${planHtml}`;
  return layout("Full tables: seating plan", body);
}

// ---------- Attendee sign-up ----------

export function signupClosedPage(status: "not_set_up" | "closed", eventName?: string): string {
  const msg =
    status === "closed"
      ? "Sign-up has closed. If you need to change something, contact the organiser."
      : "Sign-up isn't open yet. Check back soon.";
  const heading = eventName ? `Sign up for ${esc(eventName)}` : "Sign up";
  return layout(eventName ? `Sign up: ${eventName}` : "Sign up", `<h1>${heading}</h1><section><p>${msg}</p></section>`, { narrow: true });
}

const listLabel = { want: "to sit with", avoid: "to avoid" } as const;

/** One name box with its picked-invitee key and a place for suggestions. Box n of a list is labelled "Person n to sit with". */
function personField(fieldName: "name" | "want" | "avoid", e: NameEntry | null, n = 0, error = false) {
  const keyName = fieldName === "name" ? "selfKey" : `${fieldName}Key`;
  const kind = fieldName === "name" ? "self" : fieldName;
  const naming =
    fieldName === "name"
      ? `id="name"${error ? ` aria-describedby="name-error" aria-invalid="true"` : ""}`
      : `id="${fieldName}-${n}" aria-label="Person ${n} ${listLabel[fieldName]}"`;
  return `<div class="person" data-field="${kind}">
      <input type="text" name="${fieldName}" value="${esc(e?.typed ?? "")}" autocomplete="${kind === "self" ? "name" : "off"}" ${naming}>
      <input type="hidden" name="${keyName}" value="${esc(e?.inviteeKey ?? "")}">
      <div class="sugg">${e?.inviteeKey ? `<span class="picked">✓ On the invite list</span>` : ""}</div>
    </div>`;
}

/**
 * A list of name boxes. Without JavaScript every box is there (up to noJsRows); the script trims
 * empty ones down to minRows and shows "Add another person" instead.
 */
function personList(fieldName: "want" | "avoid", entries: NameEntry[], max: number, minRows: number, noJsRows: number) {
  const rows = Math.min(max, Math.max(noJsRows, entries.length + 1));
  return `<div class="people" data-max="${max}" data-min="${minRows}" data-field-name="${fieldName}" data-label="${listLabel[fieldName]}">
      ${Array.from({ length: rows }, (_, i) => personField(fieldName, entries[i] ?? null, i + 1)).join("")}
    </div>
    <button type="button" class="secondary add-person" hidden>+ Add another person<span class="sr-only"> ${listLabel[fieldName]}</span></button>`;
}

export function signupFormPage(m: {
  form: SignupForm;
  errors: SignupFormErrors;
  deadline: string;
  hasInvitees: boolean;
  eventName?: string;
}): string {
  const err = (key: keyof SignupFormErrors) =>
    m.errors[key] ? `<span class="error" id="${key}-error">${esc(m.errors[key])}</span>` : "";
  const describedBy = (key: "want" | "avoid") => `${key}-hint${m.errors[key] ? ` ${key}-error` : ""}`;
  const self: NameEntry = { typed: m.form.name, inviteeKey: m.form.selfKey };
  const target = { name: "name", email: "email", want: "want-1", avoid: "avoid-1" } as const;
  const problems = (["name", "email", "want", "avoid"] as const).filter((k) => m.errors[k]);
  const summary = problems.length
    ? `<div class="error-summary" role="alert" tabindex="-1" autofocus>
      <h2>${problems.length === 1 ? "Please fix this" : `Please fix these ${problems.length} things`}</h2>
      <ul>${problems.map((k) => `<li><a href="#${target[k]}">${esc(m.errors[k]!)}</a></li>`).join("")}</ul>
    </div>`
    : "";
  const body = `
  <h1>${m.eventName ? `Sign up for ${esc(m.eventName)}` : "Sign up"}</h1>
  <p class="muted">Sign-up closes ${esc(deadlineText(m.deadline))}. Already signed up? Sign up again with the same email. Your new answers replace your earlier ones, so include everyone again.</p>
  ${summary}
  <section>
    <form class="stack" method="post" action="/signup" novalidate id="signup">
      <div class="field${m.errors.name ? " has-error" : ""}">
        <label for="name">Your name</label>
        ${personField("name", self, 0, Boolean(m.errors.name))}
        ${err("name")}
      </div>
      ${field("email", "Your email", "email", m.form.email, m.errors.email, 'autocomplete="email" required', "Only used to update your answers and to tell you your table.")}
      <fieldset class="field${m.errors.want ? " has-error" : ""}" aria-describedby="${describedBy("want")}">
        <legend>Who do you want to sit with?</legend>
        <span class="hint" id="want-hint">Optional, up to ${MAX_SIT_WITH} people.${m.hasInvitees ? " As you type, we suggest names from the invite list; pick one or keep what you typed." : ""}</span>
        ${personList("want", m.form.want, MAX_SIT_WITH, 3, MAX_SIT_WITH)}
        ${err("want")}
      </fieldset>
      <fieldset class="field${m.errors.avoid ? " has-error" : ""}" aria-describedby="${describedBy("avoid")}">
        <legend>Anyone you'd rather not sit with?</legend>
        <span class="hint" id="avoid-hint">Optional. Only the organiser sees this.</span>
        ${personList("avoid", m.form.avoid, MAX_AVOID, 1, 3)}
        ${err("avoid")}
      </fieldset>
      <div class="buttons"><button type="submit">Sign up</button></div>
    </form>
    <p class="sr-only" role="status" id="sugg-status"></p>
  </section>`;
  return layout(`${problems.length ? "Error: " : ""}Sign up${m.eventName ? `: ${m.eventName}` : ""}`, body, { narrow: true, script: m.hasInvitees ? SIGNUP_SCRIPT : ADD_ROW_SCRIPT });
}

// Trims the empty name boxes rendered for no-JS use, and adds another box on request (with or without suggestions).
const ADD_ROW_SCRIPT = `
document.querySelectorAll(".people").forEach((list) => {
  const btn = list.nextElementSibling;
  const max = Number(list.dataset.max), min = Number(list.dataset.min);
  let lastFilled = -1;
  [...list.children].forEach((r, i) => { if (r.querySelector("input[type=text]").value.trim()) lastFilled = i; });
  [...list.children].slice(Math.max(min, lastFilled + 2)).forEach((r) => r.remove());
  const update = () => { btn.hidden = list.children.length >= max; };
  btn.addEventListener("click", () => {
    const row = list.lastElementChild.cloneNode(true);
    const n = list.children.length + 1;
    row.querySelectorAll("input").forEach((i) => (i.value = ""));
    row.querySelector(".sugg").textContent = "";
    const text = row.querySelector("input[type=text]");
    text.id = list.dataset.fieldName + "-" + n;
    text.setAttribute("aria-label", "Person " + n + " " + list.dataset.label);
    list.appendChild(row);
    if (window.setupPerson) window.setupPerson(row);
    text.focus();
    update();
  });
  update();
});`;

// Suggestions from the invite list as people type. Builds DOM with textContent only.
const SIGNUP_SCRIPT = `
const emailInput = document.querySelector("input[name=email]");
const status = document.getElementById("sugg-status");
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
window.setupPerson = (box) => {
  const input = box.querySelector("input[type=text]");
  const hidden = box.querySelector("input[type=hidden]");
  const out = box.querySelector(".sugg");
  let timer, seq = 0;
  const show = (...nodes) => { out.replaceChildren(...nodes); };
  // One quiet status line for the whole form, so screen readers hear the result, not every change.
  const say = (text) => { status.textContent = ""; setTimeout(() => { status.textContent = text; }, 50); };
  const pick = (s, fromChip) => {
    input.value = s.name; hidden.value = s.key;
    const nodes = [el("span", "picked", "✓ On the invite list")];
    let message = s.name + " is on the invite list.";
    if (box.dataset.field === "self" && s.alreadySignedUp) {
      const warning = s.name + " has already signed up with another email, so they can't be signed up again. If that's you, use that same email to change your answers, or contact the organiser.";
      nodes.push(el("p", "notice-box", warning));
      message += " " + warning;
    }
    show(...nodes);
    say(message);
    if (fromChip) input.focus();
  };
  input.addEventListener("input", () => {
    hidden.value = ""; show(); clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return;
    timer = setTimeout(async () => {
      const mine = ++seq;
      show(el("span", "hint", "Looking up…"));
      try {
        const r = await fetch("/signup/suggest", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q, field: box.dataset.field, email: emailInput.value }) });
        const data = await r.json();
        if (mine !== seq) return;
        const list = data.suggestions || [];
        const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
        const exact = list.filter((s) => norm(s.name) === norm(q));
        if (exact.length === 1) return pick(exact[0], false);
        const self = box.dataset.field === "self";
        if (list.length === 0 && self) {
          show(el("span", "hint", "Not on the invite list. Check the spelling, or ask the organiser to add you."));
          return say("Not on the invite list. Check the spelling, or ask the organiser to add you.");
        }
        if (list.length === 0) {
          show(el("span", "hint", "Not on the invite list. That's fine, we'll keep what you typed."));
          return say("Not on the invite list. We'll keep what you typed.");
        }
        // Several people share what was typed (e.g. "Grace"): ask which one, and say what keeping it costs.
        const first = norm(q).split(" ")[0];
        const shared = list.length > 1 && list.every((s) => norm(s.name).split(" ").some((w) => w.startsWith(first)));
        const more = data.total && data.total > list.length
          ? data.total + " people on the invite list match “" + q + "”. Type a surname to find the right one." : "";
        const wrap = el("div", "choices");
        wrap.setAttribute("role", "group");
        wrap.setAttribute("aria-label", "Suggestions for “" + q + "”");
        wrap.append(el("span", "hint", self ? "Pick your name:" : shared ? "Which " + q + "?" : "Did you mean:"));
        for (const s of list) {
          const b = el("button", "chip", s.name); b.type = "button";
          b.addEventListener("click", () => pick(s, true));
          wrap.append(b);
        }
        const keep = el("button", shared ? "keep-link" : "chip keep", (shared ? "Keep just “" : "Keep “") + q + "”"); keep.type = "button";
        keep.addEventListener("click", () => {
          const note = shared ? "Keeping “" + q + "”. The organiser may not be able to tell which " + q + " you mean." : "Keeping “" + q + "”.";
          show(el("span", "hint", note));
          say(note);
          input.focus();
        });
        // Your own name has to come from the list, so there's no "keep" for it.
        if (!self) wrap.append(keep);
        const notes = [more, !self && shared ? "If you don't pick one, we may not be able to seat you together." : ""].filter(Boolean);
        show(wrap, ...notes.map((t) => el("p", "hint sugg-note", t)));
        say(list.length + (list.length === 1 ? " suggestion" : " suggestions") + " from the invite list. " + (more ? more + " " : "") + "Press Tab to choose, or keep typing.");
      } catch { if (mine === seq) show(); }
    }, 500);
  });
};
document.querySelectorAll(".person").forEach(window.setupPerson);
${ADD_ROW_SCRIPT}`;

/** Shows back what was saved, so a typo in the email or a missing name can be caught now. */
export function signupDonePage(m: {
  eventName?: string;
  name: string;
  outcome: "added" | "updated";
  email?: string;
  sitWith?: string[];
  avoidCount?: number;
}): string {
  const sitWith = m.sitWith ?? [];
  const avoid = m.avoidCount ?? 0;
  const body = `
  <h1>${m.outcome === "updated" ? "Answers updated" : "You're signed up"}${m.eventName ? ` for ${esc(m.eventName)}` : ""}</h1>
  <section>
    <p>Thanks, ${esc(m.name)}. ${m.outcome === "updated" ? "We've replaced your earlier answers with these." : "Here's what we saved."}</p>
    <dl class="saved">
      ${m.email ? `<dt>Your table goes to</dt><dd><strong>${esc(m.email)}</strong>, after sign-up closes</dd>` : ""}
      <dt>You asked to sit with</dt>
      <dd>${sitWith.length ? `<ul class="plain">${sitWith.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : `<span class="muted">Nobody in particular</span>`}</dd>
      ${avoid ? `<dt>People to avoid</dt><dd>${avoid} ${avoid === 1 ? "person" : "people"} <span class="muted">(only the organiser sees who)</span></dd>` : ""}
    </dl>
    <p><a href="/signup">Wrong email, or want to change something?</a> <span class="muted">Fill in the form again with the same email before sign-up closes. Your new answers replace these, so include everyone again.</span></p>
  </section>`;
  return layout("Signed up", body, { narrow: true });
}
