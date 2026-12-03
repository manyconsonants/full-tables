// Confirms the OpenCode Go settings work with your key, using made-up names only.
// Usage: set OPENCODE_API_KEY first, then: npm run check-ai
import { aiConfigFromEnv, createCompleter, listModels } from "../src/ai.ts";
import { createChecker } from "../src/matcher.ts";

const cfg = aiConfigFromEnv();
if (!cfg) {
  console.error("OPENCODE_API_KEY isn't set. Add it to .env or set it in this terminal (see README).");
  process.exit(1);
}
console.log(`Endpoint: ${cfg.baseUrl}   Model: ${cfg.model}`);

try {
  const models = await listModels(cfg);
  console.log(`Models your key can use (${models.length}): ${models.join(", ") || "(none listed)"}`);
  if (!models.includes(cfg.model)) {
    console.warn(`\nWarning: "${cfg.model}" isn't in that list. Set OPENCODE_MODEL to the right id from it.`);
  }
} catch (err) {
  console.warn(`Couldn't list models: ${(err as Error).message}`);
}

console.log("\nTrying a sample name check...");
let failure = "";
const check = createChecker(createCompleter(cfg), (m) => (failure = m));
const t0 = Date.now();
const result = await check({
  signerName: "Annie Lee",
  wantWith: ["Bob Tan", "Wei Lng", "Grace"],
  avoid: [],
  others: [
    { email: "1@example.com", name: "Ann Lee" },
    { email: "2@example.com", name: "Robert Tan" },
    { email: "3@example.com", name: "Wei Ling Ng" },
    { email: "4@example.com", name: "Grace Koh" },
    { email: "5@example.com", name: "Grace Lim" },
  ],
});
const secs = ((Date.now() - t0) / 1000).toFixed(1);

if (!result.checked) {
  console.error(`\nFAILED after ${secs}s: ${failure}`);
  console.error("Check the key, that Global is allowed under Regions in your OpenCode privacy settings, and OPENCODE_BASE_URL / OPENCODE_MODEL.");
  process.exit(1);
}
console.log(`OK in ${secs}s.`);
console.log(`  May already be signed up as: ${result.possiblySelf.join(", ") || "(nobody)"}   (expected: Ann Lee)`);
for (const n of result.names) console.log(`  "${n.typed}" -> ${n.status}${n.candidates.length ? `: ${n.candidates.join(" / ")}` : ""}`);
console.log("  (expected: Bob Tan -> Robert Tan, Wei Lng -> Wei Ling Ng, Grace -> ambiguous: Grace Koh / Grace Lim)");
