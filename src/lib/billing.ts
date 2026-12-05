// The billing tool: starts Stripe Checkout for an accepted order. It never marks anything paid;
// only a verified webhook does that (see payments.ts).

import type Stripe from "stripe";
import { getTrack, logEvent, type DB } from "./db";
import { now } from "./ids";
import { activeSubscription, getAgency, setAgencyCustomer } from "./credits";
import { checkBillable, getOrder, validateBillingAddress } from "./orders";
import { ensurePlanPrice, PLAN_DESCRIPTION } from "./plan";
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
  await db.run("UPDATE orders SET stripe_customer_id = $1, updated_at = $2 WHERE id = $3", [customer.id, now(), order.id]);
  return customer.id;
}

export async function startCheckout(db: DB, stripe: Stripe, orderId: string, baseUrl: string): Promise<string> {
  const order = await getOrder(db, orderId);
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
  const track = (await getTrack(db, order.trackId))!;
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

  await db.run("UPDATE orders SET stripe_checkout_session_id = $1, updated_at = $2 WHERE id = $3", [session.id, now(), order.id]);
  await logEvent(db, order.id, "checkout_started", { sessionId: session.id, amount: order.priceCents, replacing: replacing || null });
  if (!session.url) throw new Error("Stripe did not return a Checkout URL");
  return session.url;
}

// Starts Checkout for the agency subscription. India export rules for recurring services:
// the Customer carries the agency's name and billing address, and the plan describes the service.
export async function startSubscriptionCheckout(db: DB, stripe: Stripe, agencyId: string, baseUrl: string): Promise<string> {
  const agency = await getAgency(db, agencyId);
  if (!agency) throw new Error("Agency not found");
  if (await activeSubscription(db, agency.id)) throw new Error("This agency already has an active subscription");
  if (!agency.billingName || !agency.billingAddress) throw new Error("Add the agency's billing name and address first");
  const addrErr = validateBillingAddress(agency.billingAddress);
  if (addrErr) throw new Error(addrErr);

  let customer = agency.stripeCustomerId;
  if (!customer) {
    const a = agency.billingAddress;
    customer = (
      await stripe.customers.create(
        {
          name: agency.billingName,
          address: { line1: a.line1, line2: a.line2, city: a.city, postal_code: a.postalCode, state: a.state, country: a.country },
          metadata: { agency_id: agency.id },
        },
        { idempotencyKey: `agency-customer-${agency.id}` },
      )
    ).id;
    await setAgencyCustomer(db, agency.id, customer);
  }

  const price = await ensurePlanPrice(stripe);
  const session = await stripe.checkout.sessions.create(
    {
      mode: "subscription",
      customer,
      client_reference_id: agency.id,
      allowed_payment_method_types: ["card"],
      adaptive_pricing: { enabled: false },
      line_items: [{ price, quantity: 1 }],
      subscription_data: { description: PLAN_DESCRIPTION, metadata: { agency_id: agency.id } },
      metadata: { agency_id: agency.id, kind: "subscription" },
      success_url: `${baseUrl}/agencies/${agency.id}?subscribed=1`,
      cancel_url: `${baseUrl}/agencies/${agency.id}?subscribed=cancelled`,
    },
    // Ten-minute window so a double click opens the same session.
    { idempotencyKey: `subscribe-${agency.id}-${Math.floor(Date.now() / 600_000)}` },
  );
  await logEvent(db, null, "subscription_checkout_started", { agencyId: agency.id, sessionId: session.id });
  if (!session.url) throw new Error("Stripe did not return a Checkout URL");
  return session.url;
}
