// Minimal client for OpenCode Go's OpenAI-compatible chat completions API.
import { randomUUID } from "node:crypto";

export type Complete = (system: string, user: string) => Promise<string>;

export type AiConfig = {
  apiKey: string;
  baseUrl: string; // e.g. https://opencode.ai/inference/go
  model: string; // e.g. deepseek-v4.1-flash
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export const DEFAULT_BASE_URL = "https://opencode.ai/inference/go";
export const DEFAULT_MODEL = "deepseek-v4.1-flash";

/** Reads OPENCODE_API_KEY / OPENCODE_BASE_URL / OPENCODE_MODEL. Returns null when no key is set. */
export function aiConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AiConfig | null {
  const apiKey = env.OPENCODE_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env.OPENCODE_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    model: env.OPENCODE_MODEL?.trim() || DEFAULT_MODEL,
  };
}

function headers(cfg: AiConfig) {
  return {
    Authorization: `Bearer ${cfg.apiKey}`,
    "Content-Type": "application/json",
    // OpenCode asks clients to identify themselves and send a session id.
    "User-Agent": "full-tables/0.1",
    "x-opencode-session": randomUUID(),
  };
}

export function createCompleter(cfg: AiConfig): Complete {
  const doFetch = cfg.fetchImpl ?? fetch;
  return async (system, user) => {
    const res = await doFetch(`${cfg.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: headers(cfg),
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 20_000),
    });
    if (!res.ok) throw new Error(`AI request failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("AI reply had no text content");
    return content;
  };
}

/** Lists model ids the key can use (used by the check-ai script). */
export async function listModels(cfg: AiConfig): Promise<string[]> {
  const res = await (cfg.fetchImpl ?? fetch)(`${cfg.baseUrl}/v1/models`, { headers: headers(cfg), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Listing models failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { data?: { id?: string }[] };
  return (data.data ?? []).map((m) => m.id ?? "").filter(Boolean);
}
