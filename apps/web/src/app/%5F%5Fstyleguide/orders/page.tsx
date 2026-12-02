import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { OrdersDemo } from "./orders-demo";

export default function OrdersPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="T4-13"
        title="Order Components"
        subtitle="Shared M4 components for buyer, supplier and admin order screens: order, shipment and payment status badges with the Disputed chip, the 10-step lifecycle with side states, the activity timeline with actors, auto-cancel and auto-confirm deadlines, the order lines table with totals and MOQ warnings, and the checkout stepper with supplier Draft cards."
      />
      <OrdersDemo />
    </>
  );
}
