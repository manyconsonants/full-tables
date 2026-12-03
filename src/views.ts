import type { EventSettings, SettingsInput } from "./core.ts";
import type { Response } from "./store.ts";

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function responsesSection(count: string, responses: Response[]): string {
  const rows = responses
    .map(
      (r, i) => `<tr><td class="num">${i + 1}</td><td>${esc(r.name)}</td><td>${esc(r.email)}</td>
        <td class="when">${esc(when(r.createdAt))}${r.updatedAt !== r.createdAt ? ` <span class="muted">(updated ${esc(when(r.updatedAt))})</span>` : ""}</td></tr>`,
    )
    .join("");
  return `<p class="count" id="count">${esc(count)}</p>
    ${
      responses.length === 0
        ? `<p class="muted">No sign-ups yet.</p>`
        : `<table><thead><tr><th class="num">#</th><th>Name</th><th>Email</th><th>Signed up</th></tr></thead><tbody>${rows}</tbody></table>`
    }`;
}

type PageModel = {
  base: string;
  form: SettingsInput;
  errors: Partial<Record<keyof EventSettings, string>>;
  saved: boolean;
  isSetUp: boolean;
  count: string;
  responses: Response[];
};

function field(name: keyof EventSettings, label: string, type: string, value: string | undefined, error: string | undefined, extra = "") {
  return `<label class="field${error ? " has-error" : ""}">
      <span>${label}</span>
      <input name="${name}" type="${type}" value="${esc(value ?? "")}" ${extra} required>
      ${error ? `<span class="error">${esc(error)}</span>` : ""}
    </label>`;
}

export function organiserPage(m: PageModel): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Full tables: organiser</title>
<style>
  :root { --ink:#1d2330; --muted:#69707d; --line:#e2e5ea; --bg:#f7f8fa; --card:#fff; --accent:#2457c5; --bad:#b42318; --good:#1a7f45; }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--ink); background:var(--bg); }
  main { max-width: 860px; margin: 0 auto; padding: 24px 16px 64px; }
  h1 { font-size: 1.5rem; margin: 0 0 4px; }
  h2 { font-size: 1.1rem; margin: 0 0 12px; }
  section { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:20px; margin-top:20px; }
  .muted { color:var(--muted); }
  form { display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:16px; align-items:start; }
  .field { display:flex; flex-direction:column; gap:4px; font-size:.9rem; }
  .field input { font:inherit; padding:8px 10px; border:1px solid var(--line); border-radius:6px; }
  .has-error input { border-color: var(--bad); }
  .error { color:var(--bad); font-size:.85rem; }
  button { font:inherit; padding:9px 16px; border:0; border-radius:6px; background:var(--accent); color:#fff; cursor:pointer; align-self:end; }
  .notice { color:var(--good); margin:12px 0 0; }
  .count { font-size:1.6rem; font-weight:600; margin:0 0 12px; }
  table { width:100%; border-collapse:collapse; font-size:.92rem; }
  th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); }
  th { color:var(--muted); font-weight:500; }
  .num { width:3em; color:var(--muted); }
  .when { white-space:nowrap; }
  @media (max-width: 560px) { td:nth-child(3), th:nth-child(3) { display:none; } }
</style>
</head>
<body>
<main>
  <h1>Full tables</h1>
  <p class="muted">Organiser page. Keep this link private: anyone with it can change the event.</p>

  <section>
    <h2>Event setup</h2>
    ${m.isSetUp ? "" : `<p class="muted">Not set up yet. Choose a table size and both deadlines.</p>`}
    <form method="post" action="${esc(m.base)}/settings" novalidate>
      ${field("tableSize", "People per table", "number", m.form.tableSize, m.errors.tableSize, 'min="2" step="1"')}
      ${field("signupDeadline", "Sign-up deadline", "datetime-local", m.form.signupDeadline, m.errors.signupDeadline)}
      ${field("reviewDeadline", "Review deadline", "datetime-local", m.form.reviewDeadline, m.errors.reviewDeadline)}
      <button type="submit">Save</button>
    </form>
    ${m.saved ? `<p class="notice" role="status">Saved.</p>` : ""}
  </section>

  <section>
    <h2>Responses</h2>
    <div id="responses" aria-live="polite">${responsesSection(m.count, m.responses)}</div>
  </section>
</main>
<script>
  // Keep the count and list live without touching the setup form.
  setInterval(async () => {
    try {
      const r = await fetch(${JSON.stringify(m.base + "/responses")}, { cache: "no-store" });
      if (r.ok) document.getElementById("responses").innerHTML = await r.text();
    } catch {}
  }, 15000);
</script>
</body>
</html>`;
}
