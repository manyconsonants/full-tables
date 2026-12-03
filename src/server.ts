import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { aiConfigFromEnv, createCompleter } from "./ai.ts";
import { createApp } from "./app.ts";
import { createChecker } from "./matcher.ts";
import { openStore } from "./store.ts";

const dbPath = process.env.DB_PATH ?? "data/full-tables.db";
const port = Number(process.env.PORT ?? 3000);

mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
const ai = aiConfigFromEnv();
const app = createApp(store, { checkSignup: createChecker(ai ? createCompleter(ai) : null) });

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
      ? `Name checks: on (${ai.model} via ${ai.baseUrl})`
      : `Name checks: OFF. Set OPENCODE_API_KEY to turn them on; sign-ups still work without them.`,
  );
});
