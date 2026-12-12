import { listGuides } from "@/lib/guide/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET the library: one summary per saved guide. */
export async function GET() {
  return Response.json(await listGuides());
}
