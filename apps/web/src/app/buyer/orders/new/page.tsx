import type { Metadata } from "next";
import { can, orderIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { CheckoutScreen } from "@/components/buyer/orders/checkout/checkout-screen";
import { checkoutStep } from "@/components/buyer/orders/checkout/model";
import { getFlags } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;

const TITLES = {
  cart: "Cart",
  review: "Review & Shipping · Checkout",
  confirm: "Payment & Confirm · Checkout",
} as const;

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  return privateMetadata(TITLES[checkoutStep((await searchParams).step)]);
}

async function moqBlocking(): Promise<boolean> {
  try {
    return (await getFlags()).FF_DIRECT_ORDER_MOQ_CHECK;
  } catch {
    return false;
  }
}

/**
 * WF-020 / WF-021 / WF-022 `/buyer/orders/new` (D-01 tracking only, CTO D6; T4-23): one route, three steps.
 * `?from=cart` (or no step) = the cart, `?step=review&order=ORD-…`, `?step=confirm&order=ORD-…`. Server guard: the
 * buyer layout (sign-in redirect; supplier-only and staff users see its denial), then `buyer.orders.view` for the
 * cart (a Viewer sees it read-only) and `buyer.orders.place` for the two later steps (Owner, Manager). ORD-02/03/04
 * enforce the same on the server. Reached directly while FF_RELEASE_M4_ORDERS is off (the switch only hides entry
 * points, ADR-007 §8; T4-36 adds them).
 */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const step = checkoutStep(sp.step);
  const r = await guardBuyerPage(step === "cart" ? "buyer.orders.view" : "buyer.orders.place");
  if (r.status === "layout") return null;
  if (r.status === "denied")
    return <BuyerPageDenied resource={step === "cart" ? "orders" : "placing orders"} />;
  const rawOrder = Array.isArray(sp.order) ? sp.order[0] : sp.order;
  const order = orderIdSchema.safeParse(rawOrder);
  const mayPlace = can(r.ctx.principal, "buyer.orders.place");
  const impersonating = !!r.ctx.impersonation;
  return (
    <CheckoutScreen
      // A later step without a valid order id falls back to the cart (one Draft = one order, D6).
      step={order.success ? step : "cart"}
      orderId={order.success ? order.data : null}
      canPlace={mayPlace && !impersonating}
      readOnlyReason={
        impersonating
          ? "You're viewing as another user, so changes to the cart are turned off."
          : !mayPlace
            ? "You can see your company's cart. Placing orders needs the Owner or Manager role."
            : null
      }
      moqBlocking={await moqBlocking()}
    />
  );
}
