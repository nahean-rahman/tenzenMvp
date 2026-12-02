// CARR-01 GET: active carriers with their tracking-link templates (D-02 manual tracking, BR-SHP-04). Reference data.
import { carriersQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listCarriers } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ query }) => ({ body: await listCarriers(query), headers: { "Cache-Control": "private, max-age=300" } }),
  { auth: "user", query: carriersQuerySchema, rateLimit: "read" },
);
