import { API_INDEX } from "@/lib/cargo-api";

/* AdeyIQ API v1: list of endpoints, available and planned (docs/api.md). */
export function GET() {
  return Response.json(API_INDEX);
}
