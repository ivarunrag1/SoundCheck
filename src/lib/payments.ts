// Handles verified Stripe webhook events. This is the only code that marks an order paid.

import type Stripe from "stripe";
import { logEvent, type DB } from "./db";
import { now } from "./ids";
import { getOrder, hashTerms, termsOf } from "./orders";

export type EventOutcome =
  | { outcome: "duplicate" }
  | { outcome: "ignored"; reason: string }
  | { outcome: "paid"; orderId: string }
  | { outcome: "already_paid"; orderId: string }
  | { outcome: "rejected"; orderId: string | null; reason: string };

// Throws if the signature does not match. Call this before trusting anything in the body.
export function verifyStripeEvent(stripe: Stripe, rawBody: string, signature: string | null, secret: string): Stripe.Event {
  if (!signature) throw new Error("Missing Stripe-Signature header");
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}

// Each event id is handled once. Recording the id and acting on it happen in one transaction,
// so a crash midway lets Stripe's retry run it again.
export function handleStripeEvent(db: DB, event: Stripe.Event): EventOutcome {
  return db.transaction((): EventOutcome => {
    const seen = db
      .prepare("INSERT INTO webhook_events (event_id, type, received_at) VALUES (?, ?, ?) ON CONFLICT(event_id) DO NOTHING")
      .run(event.id, event.type, now());
    if (seen.changes === 0) return { outcome: "duplicate" };
    if (event.livemode) return reject(db, null, "Live-mode event received; this app is sandbox only");

    switch (event.type) {
      case "checkout.session.completed":
        return onCheckoutCompleted(db, event.data.object);
      case "checkout.session.expired":
        logEvent(db, event.data.object.metadata?.order_id ?? null, "checkout_expired", { sessionId: event.data.object.id });
        return { outcome: "ignored", reason: "session expired" };
      default:
        return { outcome: "ignored", reason: `unhandled event type ${event.type}` };
    }
  })();
}

function reject(db: DB, orderId: string | null, reason: string, detail: Record<string, unknown> = {}): EventOutcome {
  logEvent(db, orderId, "payment_rejected", { reason, ...detail });
  return { outcome: "rejected", orderId, reason };
}

function onCheckoutCompleted(db: DB, session: Stripe.Checkout.Session): EventOutcome {
  const orderId = session.metadata?.order_id ?? session.client_reference_id ?? null;
  if (!orderId) return reject(db, null, "Session has no order id", { sessionId: session.id });
  const order = getOrder(db, orderId);
  if (!order) return reject(db, null, `Unknown order ${orderId}`, { sessionId: session.id });

  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);
  // Record what Stripe reported, whatever happens next.
  db.prepare(
    "UPDATE orders SET amount_paid_cents = ?, currency_paid = ?, stripe_payment_intent_id = ?, updated_at = ? WHERE id = ?",
  ).run(session.amount_total, session.currency, paymentIntent, now(), orderId);

  if (order.status === "paid" || order.status === "released") return { outcome: "already_paid", orderId };
  const detail = { sessionId: session.id, amountTotal: session.amount_total, currency: session.currency };
  if (session.payment_status !== "paid") return reject(db, orderId, `Payment status is ${session.payment_status}`, detail);
  if (order.status !== "accepted") return reject(db, orderId, `Order is ${order.status}, not accepted`, detail);
  if (session.amount_total !== order.priceCents) {
    return reject(db, orderId, `Amount ${session.amount_total} does not match the approved ${order.priceCents}`, detail);
  }
  if (session.currency !== order.currency) return reject(db, orderId, `Currency ${session.currency} does not match ${order.currency}`, detail);
  if (!order.termsHash || session.metadata?.terms_hash !== order.termsHash || hashTerms(termsOf(order)) !== order.termsHash) {
    return reject(db, orderId, "Terms changed since the buyer accepted", detail);
  }

  db.prepare(
    "UPDATE orders SET status = 'paid', paid_at = ?, stripe_checkout_session_id = ?, updated_at = ? WHERE id = ? AND status = 'accepted'",
  ).run(now(), session.id, now(), orderId);
  logEvent(db, orderId, "payment_received", detail);
  return { outcome: "paid", orderId };
}
