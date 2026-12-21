import { handleCargoImport } from "@/lib/cargo-api";

export const maxDuration = 15;

/* Cargo import: an FFM message or CargoSpot Excel manifest rows (plus DIM text) -> AdeyIQ cargo lines.
   Stateless: nothing in the request is stored or logged (lib/cargo-api.ts). */
export async function POST(request: Request) {
  const r = await handleCargoImport(request);
  return Response.json(r.body, { status: r.status, headers: { "Cache-Control": "no-store" } });
}
