// ORD-12 GET the current version of every order and shipment document as one zip, streamed from storage on the server
// (CTO ruling 2 Dec 2026; security M4 M-1: current versions only, ≤ 50 files and 200 MB, `export` rate class; M-2: one
// audit row per archive).
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { buyerOrderDocumentArchive } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, ip, userAgent }) => {
    const { fileName, stream } = await buyerOrderDocumentArchive(session, orderParam(params.orderId), { ip, userAgent });
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { auth: "user", permission: "buyer.orders.view", rateLimit: "export" },
);
