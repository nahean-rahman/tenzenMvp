// ORD-12 GET every order and shipment document as one zip, built on the server from storage (CTO ruling 2 Dec 2026).
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { buyerOrderDocumentArchive } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => {
    const { fileName, bytes } = await buyerOrderDocumentArchive(session, orderParam(params.orderId));
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": String(bytes.length),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { auth: "user", permission: "buyer.orders.view", rateLimit: "read" },
);
