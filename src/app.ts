// HTTP handling for the organiser pages. No framework: node:http plus server-rendered HTML.
import type { IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { countLine, DEFAULT_TABLE_SIZE, type SettingsInput, validateSettings } from "./core.ts";
import type { Store } from "./store.ts";
import { organiserPage, responsesSection } from "./views.ts";

function sameKey(given: string, actual: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readForm(req: IncomingMessage): Promise<Record<string, string>> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 100_000) throw new Error("Form too large");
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

const notFound = (res: ServerResponse) => send(res, 404, "Not found", "text/plain; charset=utf-8");

export function createApp(store: Store) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const m = url.pathname.match(/^\/organiser\/([^/]+)(\/settings|\/responses)?$/);
    if (!m || !sameKey(m[1], store.organiserKey())) return notFound(res);
    const base = `/organiser/${m[1]}`;
    const sub = m[2] ?? "";

    const view = () => {
      const responses = store.listResponses();
      const settings = store.getSettings();
      const tableSize = settings?.tableSize ?? DEFAULT_TABLE_SIZE;
      return { responses, tableSize, count: countLine(responses.length, tableSize) };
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

    if (req.method === "POST" && sub === "/settings") {
      const form = await readForm(req);
      const input: SettingsInput = { tableSize: form.tableSize, signupDeadline: form.signupDeadline, reviewDeadline: form.reviewDeadline };
      const result = validateSettings(input);
      if (!result.ok) {
        return send(res, 400, organiserPage({ base, form: input, errors: result.errors, saved: false, isSetUp: store.getSettings() !== null, ...view() }));
      }
      store.saveSettings(result.value);
      res.writeHead(303, { Location: `${base}?saved`, "Referrer-Policy": "no-referrer" });
      return void res.end();
    }

    return notFound(res);
  };
}
