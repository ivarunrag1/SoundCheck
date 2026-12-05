// The billing tool: starts Stripe Checkout for an accepted order. It never marks anything paid;
// only a verified webhook does that (see payments.ts).

import type Stripe from "stripe";
import { getTrack, logEvent, type DB } from "./db";
import { now } from "./ids";
import { checkBillable, getOrder } from "./orders";
import type { Order } from "./types";

export class NotBillableError extends Error {
  constructor(public problems: string[]) {
    super(`Order cannot be billed: ${problems.join("; ")}`);
  }
}

// India export rules: every payment carries the customer's name, billing address and a
// description of the exported service. The Customer holds name and address.
async function ensureCustomer(db: DB, stripe: Stripe, order: Order): Promise<string> {
  if (order.stripeCustomerId) return order.stripeCustomerId;
  const a = order.billingAddress!;
  const customer = await stripe.customers.create(
    {
      name: order.buyerName!,
      address: { line1: a.line1, line2: a.line2, city: a.city, postal_code: a.postalCode, state: a.state, country: a.country },
      metadata: { order_id: order.id },
    },
    { idempotencyKey: `customer-${order.id}` },
  );
  db.prepare("UPDATE orders SET stripe_customer_id = ?, updated_at = ? WHERE id = ?").run(customer.id, now(), order.id);
  return customer.id;
}

export async function startCheckout(db: DB, stripe: Stripe, orderId: string, baseUrl: string): Promise<string> {
  const order = getOrder(db, orderId);
  if (!order) throw new Error("Order not found");
  const billable = checkBillable(order);
  if (!billable.ok) throw new NotBillableError(billable.problems);

  // Reuse an open session so a second click does not create a second payment.
  let replacing = "";
  if (order.stripeCheckoutSessionId) {
    const existing = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
    if (existing.status === "open" && existing.url) return existing.url;
    if (existing.status === "complete") throw new Error("This order has a completed payment. Waiting for Stripe to confirm it.");
    replacing = existing.id;
  }

  const customer = await ensureCustomer(db, stripe, order);
  const track = getTrack(db, order.trackId)!;
  const metadata = { order_id: order.id, terms_hash: order.termsHash! };
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      customer,
      client_reference_id: order.id,
      // Cards only (no Link or wallets beyond cards); a filter on what Stripe would offer.
      allowed_payment_method_types: ["card"],
      // Charge exactly the approved USD amount; release checks the paid currency matches.
      adaptive_pricing: { enabled: false },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: order.currency,
            unit_amount: order.priceCents!,
            product_data: { name: `Music licence: ${track.title}`, description: order.description! },
          },
        },
      ],
      payment_intent_data: { description: order.description!, metadata },
      metadata,
      success_url: `${baseUrl}/orders/${order.id}?checkout=success`,
      cancel_url: `${baseUrl}/orders/${order.id}?checkout=cancelled`,
    },
    // Same order and terms give the same session, even on a double click.
    { idempotencyKey: `checkout-${order.id}-${order.termsHash!.slice(0, 16)}${replacing ? `-after-${replacing}` : ""}` },
  );

  db.prepare("UPDATE orders SET stripe_checkout_session_id = ?, updated_at = ? WHERE id = ?").run(session.id, now(), order.id);
  logEvent(db, order.id, "checkout_started", { sessionId: session.id, amount: order.priceCents, replacing: replacing || null });
  if (!session.url) throw new Error("Stripe did not return a Checkout URL");
  return session.url;
}
