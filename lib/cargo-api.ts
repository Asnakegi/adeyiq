/**
 * AdeyIQ API v1: cargo import. Stateless: the cargo in a request is read, converted and returned, never stored or
 * logged. Framework-free so it can be unit-tested (test/cargo.test.ts); app/api/v1/* calls it.
 *
 * POST /api/v1/cargo/import
 *   text/plain body: an FFM message
 *   application/json body: { format: "ffm", text } | { format: "manifest-rows", rows: string[][] }, optional dims: DIM text
 * 200 { ok, apiVersion, result, builderRows }  ·  400 unreadable  ·  413 too large  ·  415 other content type  ·  429 too many
 */

import { clientKey, rateLimited } from "./api.ts";
import { API_VERSION, applyDims, parseDims, parseFFM, parseManifestRows, toBuilderRows } from "./cargo.ts";

export const IMPORT_LIMIT = { perMinute: 30, maxBody: 512_000, maxRows: 5000 };

type Reply = { status: number; body: Record<string, unknown> };
const err = (status: number, error: string): Reply => ({ status, body: { ok: false, apiVersion: API_VERSION, error } });

export async function handleCargoImport(req: Request, now = Date.now()): Promise<Reply> {
  if (rateLimited("import:" + clientKey(req), IMPORT_LIMIT.perMinute, 60_000, now)) return err(429, "too many requests: try again in a minute");
  const len = Number(req.headers.get("content-length") || 0);
  if (len > IMPORT_LIMIT.maxBody) return err(413, `request too large (max ${IMPORT_LIMIT.maxBody / 1000} KB)`);
  const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "text/plain" && type !== "application/json") return err(415, "send text/plain (an FFM message) or application/json");
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return err(400, "could not read the request body");
  }
  if (raw.length > IMPORT_LIMIT.maxBody) return err(413, `request too large (max ${IMPORT_LIMIT.maxBody / 1000} KB)`);

  let format = "ffm", text = raw, rows: unknown[][] = [], dims = "";
  if (type === "application/json") {
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(raw);
    } catch {
      return err(400, "the body is not valid JSON");
    }
    if (!b || typeof b !== "object") return err(400, "the body must be a JSON object");
    format = String(b.format || "");
    text = typeof b.text === "string" ? b.text : "";
    rows = Array.isArray(b.rows) ? (b.rows as unknown[][]) : [];
    dims = typeof b.dims === "string" ? b.dims : "";
    if (format !== "ffm" && format !== "manifest-rows") return err(400, 'format must be "ffm" or "manifest-rows"');
    if (rows.length > IMPORT_LIMIT.maxRows) return err(413, `too many rows (max ${IMPORT_LIMIT.maxRows})`);
  }
  try {
    let result = format === "ffm" ? parseFFM(text) : parseManifestRows(rows);
    if (dims) result = applyDims(result, parseDims(dims));
    return { status: 200, body: { ok: true, apiVersion: API_VERSION, result, builderRows: toBuilderRows(result) } };
  } catch (e) {
    return err(400, e instanceof Error ? e.message : "the cargo could not be read");
  }
}

/** GET /api/v1: what the API offers now and what is planned, for airline IT reading it. */
export const API_INDEX = {
  name: "AdeyIQ API",
  apiVersion: API_VERSION,
  note: "Planning aid with placeholder limits; any plan is advisory and needs qualified approval. Requests are not stored.",
  endpoints: [
    { method: "POST", path: "/api/v1/cargo/import", status: "available", reads: ["FFM (text/plain)", "manifest rows (JSON)", "DIM text"], returns: "AdeyIQ cargo lines, ULDs, totals, warnings, builder rows" },
    { method: "POST", path: "/api/v1/plan", status: "planned", note: "ULD build-up and load plan from cargo lines (Module 1)" },
    { method: "POST", path: "/api/v1/revenue", status: "planned", note: "revenue and space still sellable per flight (Module 2)" },
    { method: "GET", path: "/api/v1/capacity", status: "planned", note: "open capacity offers (Module 3)" },
  ],
  docs: "https://github.com/Asnakegi/adeyiq/blob/main/docs/api.md",
};
