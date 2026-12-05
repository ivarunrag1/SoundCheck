// Handles verified Stripe webhook events. This is the only code that marks an order paid.

import type Stripe from "stripe";
import { activeSubscription, findAgencyByCustomer, grantCredits, upsertSubscription } from "./credits";
import { logEvent, type DB } from "./db";
import { now } from "./ids";
import { getOrder, getOrderForUpdate, hashTerms, termsOf } from "./orders";
import { PLAN } from "./plan";

export type EventOutcome =
  | { outcome: "duplicate" }
  | { outcome: "ignored"; reason: string }
  | { outcome: "paid"; orderId: string }
  | { outcome: "already_paid"; orderId: string }
  | { outcome: "credits_granted"; agencyId: string; credits: number }
  | { outcome: "subscription_updated"; agencyId: string; status: string }
  | { outcome: "rejected"; orderId: string | null; reason: string };

// Throws if the signature does not match. Call this before trusting anything in the body.
export function verifyStripeEvent(stripe: Stripe, rawBody: string, signature: string | null, secret: string): Stripe.Event {
  if (!signature) throw new Error("Missing Stripe-Signature header");
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}

// Each event id is handled once. Recording the id and acting on it happen in one transaction,
// so a crash midway lets Stripe's retry run it again.
export async function handleStripeEvent(db: DB, event: Stripe.Event): Promise<EventOutcome> {
  return db.tx(async (t): Promise<EventOutcome> => {
    const seen = await t.run("INSERT INTO webhook_events (event_id, type, received_at) VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING", [
      event.id,
      event.type,
      now(),
    ]);
    if (seen === 0) return { outcome: "duplicate" };
    if (event.livemode) return reject(t, null, "Live-mode event received; this app is sandbox only");

    switch (event.type) {
      case "checkout.session.completed":
        if (event.data.object.mode === "subscription") return { outcome: "ignored", reason: "subscription checkout; credits come with invoice.paid" };
        return onCheckoutCompleted(t, event.data.object);
      case "invoice.paid":
        return onInvoicePaid(t, event.data.object);
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        return onSubscriptionChanged(t, event.data.object);
      case "checkout.session.expired": {
        // The session may belong to an order this database does not have; log it unlinked rather than fail.
        const orderId = event.data.object.metadata?.order_id;
        const known = orderId && (await getOrder(t, orderId)) ? orderId : null;
        await logEvent(t, known, "checkout_expired", { sessionId: event.data.object.id, orderId: orderId ?? null });
        return { outcome: "ignored", reason: "session expired" };
      }
      default:
        return { outcome: "ignored", reason: `unhandled event type ${event.type}` };
    }
  });
}

async function reject(db: DB, orderId: string | null, reason: string, detail: Record<string, unknown> = {}): Promise<EventOutcome> {
  await logEvent(db, orderId, "payment_rejected", { reason, ...detail });
  return { outcome: "rejected", orderId, reason };
}

async function onCheckoutCompleted(db: DB, session: Stripe.Checkout.Session): Promise<EventOutcome> {
  const orderId = session.metadata?.order_id ?? session.client_reference_id ?? null;
  if (!orderId) return reject(db, null, "Session has no order id", { sessionId: session.id });
  // Lock the order so two events for the same payment are handled one after the other.
  const order = await getOrderForUpdate(db, orderId);
  if (!order) return reject(db, null, `Unknown order ${orderId}`, { sessionId: session.id });
  if (order.kind === "credit") return reject(db, orderId, "Credit orders are not paid by card", { sessionId: session.id });

  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);
  // Record what Stripe reported, whatever happens next.
  await db.run("UPDATE orders SET amount_paid_cents = $1, currency_paid = $2, stripe_payment_intent_id = $3, updated_at = $4 WHERE id = $5", [
    session.amount_total,
    session.currency,
    paymentIntent,
    now(),
    orderId,
  ]);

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

  await db.run(
    "UPDATE orders SET status = 'paid', paid_at = $1, stripe_checkout_session_id = $2, updated_at = $3 WHERE id = $4 AND status = 'accepted'",
    [now(), session.id, now(), orderId],
  );
  await logEvent(db, orderId, "payment_received", detail);
  return { outcome: "paid", orderId };
}

const customerId = (c: string | { id: string } | null): string | null => (typeof c === "string" ? c : (c?.id ?? null));
const isoFromUnix = (t: number | null | undefined) => (t ? new Date(t * 1000).toISOString() : null);

// Keeps our copy of the subscription's status and paid-up period in step with Stripe.
async function onSubscriptionChanged(db: DB, sub: Stripe.Subscription): Promise<EventOutcome> {
  const customer = customerId(sub.customer);
  const agency = customer ? await findAgencyByCustomer(db, customer) : null;
  if (!agency) return reject(db, null, `Subscription ${sub.id} has no known agency`);
  const periodEnd = Math.max(0, ...sub.items.data.map((i) => i.current_period_end ?? 0));
  await upsertSubscription(db, { id: sub.id, agencyId: agency.id, status: sub.status, currentPeriodEnd: isoFromUnix(periodEnd) });
  await logEvent(db, null, "subscription_updated", { agencyId: agency.id, subscriptionId: sub.id, status: sub.status });
  return { outcome: "subscription_updated", agencyId: agency.id, status: sub.status };
}

// Each paid subscription invoice grants the plan's credits, once.
async function onInvoicePaid(db: DB, invoice: Stripe.Invoice): Promise<EventOutcome> {
  const subRef = invoice.parent?.subscription_details?.subscription;
  const subscriptionId = typeof subRef === "string" ? subRef : (subRef?.id ?? null);
  if (!subscriptionId) return { outcome: "ignored", reason: "invoice is not for a subscription" };
  const customer = customerId(invoice.customer);
  const agency = customer ? await findAgencyByCustomer(db, customer) : null;
  if (!agency) return reject(db, null, `Invoice ${invoice.id} has no known agency`);
  if (invoice.currency !== PLAN.currency || invoice.amount_paid !== PLAN.priceCents) {
    return reject(db, null, `Invoice ${invoice.id} paid ${invoice.amount_paid} ${invoice.currency}, expected ${PLAN.priceCents} ${PLAN.currency}`, {
      agencyId: agency.id,
    });
  }

  // invoice.paid proves the period is paid, even if the subscription event has not arrived yet.
  const periodEnd = Math.max(0, ...invoice.lines.data.map((l) => l.period?.end ?? 0));
  if (!(await activeSubscription(db, agency.id))) {
    await upsertSubscription(db, { id: subscriptionId, agencyId: agency.id, status: "active", currentPeriodEnd: isoFromUnix(periodEnd) });
  }
  const granted = await grantCredits(db, agency.id, PLAN.creditsPerPeriod, `${PLAN.name}: invoice ${invoice.number ?? invoice.id} paid`, `invoice:${invoice.id}`);
  await logEvent(db, null, "credits_granted", { agencyId: agency.id, invoiceId: invoice.id, credits: granted ? PLAN.creditsPerPeriod : 0 });
  return { outcome: "credits_granted", agencyId: agency.id, credits: granted ? PLAN.creditsPerPeriod : 0 };
}
