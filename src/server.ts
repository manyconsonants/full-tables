import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createApp } from "./app.ts";
import { openStore } from "./store.ts";

const dbPath = process.env.DB_PATH ?? "data/full-tables.db";
const port = Number(process.env.PORT ?? 3000);

mkdirSync(dirname(dbPath), { recursive: true });
const store = openStore(dbPath);
const app = createApp(store);

createServer((req, res) => {
  app(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("Something went wrong");
  });
}).listen(port, "127.0.0.1", () => {
  console.log(`Full tables is running.`);
  console.log(`Organiser link (keep it private): http://localhost:${port}/organiser/${store.organiserKey()}`);
});
