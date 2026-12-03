import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { aiConfigFromEnv, createCompleter } from "./ai.ts";
import { createApp } from "./app.ts";
import { createChecker } from "./matcher.ts";
import { createSuggester } from "./suggest.ts";
import { createResendSender, mailConfigFromEnv } from "./mail.ts";
import { openStore } from "./store.ts";

const dbPath = process.env.DB_PATH ?? "data/full-tables.db";
const port = Number(process.env.PORT ?? 3000);

mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
const ai = aiConfigFromEnv();
const mail = mailConfigFromEnv();
const publicUrl = process.env.PUBLIC_URL?.trim() || `http://localhost:${port}`;
const complete = ai ? createCompleter(ai) : null;
const app = createApp(store, {
  checkSignup: createChecker(complete),
  suggester: createSuggester(complete),
  aiLookupsPerMinute: 60,
  publicUrl,
  sendEmail: mail ? createResendSender(mail) : null,
});

createServer((req, res) => {
  app(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("Something went wrong");
  });
}).listen(port, "127.0.0.1", () => {
  console.log(`Full tables is running.`);
  console.log(`Organiser link (keep it private): http://localhost:${port}/organiser/${store.organiserKey()}`);
  console.log(`Attendee sign-up form:             http://localhost:${port}/signup`);
  console.log(
    ai
      ? `AI name suggestions: on (${ai.model} via ${ai.baseUrl})`
      : `AI name suggestions: OFF (spelling-based only). Add OPENCODE_API_KEY to .env to turn them on.`,
  );
  console.log(
    mail
      ? `Email: on, through Resend from ${mail.from}${mail.redirectTo ? `, all redirected to ${mail.redirectTo}` : ""}. Attendee links start ${publicUrl}`
      : `Email: OFF. Messages are kept in the outbox. Add RESEND_API_KEY and EMAIL_FROM to .env to send them.`,
  );
});
