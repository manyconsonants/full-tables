// Small helpers for node:http handlers.
import type { IncomingMessage, ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";

export function sameKey(given: string, actual: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error("Request too large");
  }
  return body;
}

export async function readParams(req: IncomingMessage, limit = 100_000): Promise<URLSearchParams> {
  return new URLSearchParams(await readBody(req, limit));
}

export async function readForm(req: IncomingMessage, limit = 100_000): Promise<Record<string, string>> {
  return Object.fromEntries(await readParams(req, limit));
}

export function send(res: ServerResponse, status: number, body: string, type = "text/html; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    // The organiser key is in the URL, so never leak it to other sites.
    "Referrer-Policy": "no-referrer",
  });
  res.end(body);
}

export const sendJson = (res: ServerResponse, status: number, data: unknown) => send(res, status, JSON.stringify(data), "application/json; charset=utf-8");

export function redirect(res: ServerResponse, location: string) {
  res.writeHead(303, { Location: location, "Referrer-Policy": "no-referrer" });
  res.end();
}

export const notFound = (res: ServerResponse) => send(res, 404, "Not found", "text/plain; charset=utf-8");
