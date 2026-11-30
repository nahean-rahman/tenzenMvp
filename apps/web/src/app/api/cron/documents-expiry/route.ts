// CRON-01 document expiry (Vercel Cron, GET + Authorization: Bearer CRON_SECRET; `now` only in development/test).
import { cronRoute } from "@/server/http/cron";
import { runDocumentExpiry } from "@/server/services/document-expiry";

export const dynamic = "force-dynamic";

export const GET = cronRoute(runDocumentExpiry);
