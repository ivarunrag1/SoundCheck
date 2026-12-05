import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { NotBillableError, startCheckout } from "@/lib/billing";
import { acceptOrder, createDraftOrder, getOrder, offerTerms } from "@/lib/orders";
import { handleStripeEvent, verifyStripeEvent } from "@/lib/payments";
import type { DB } from "@/lib/db";
import { BERLIN, testDb, testProject } from "./helpers";

const stripe = new Stripe("sk_test_offline");
const SECRET = "whsec_test_secret";

function acceptedOrder(db: DB = testDb()) {
  const p = testProject(db);
  const o = createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3 }, "test");
  offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
  return { db, order: acceptOrder(db, o.id, "Ada Buyer", BERLIN) };
}

let seq = 0;
function completedEvent(orderId: string, termsHash: string, overrides: Record<string, unknown> = {}, eventId = `evt_test_${++seq}`) {
  return {
    id: eventId,
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_test_${seq}`,
        object: "checkout.session",
        amount_total: 4900,
        currency: "usd",
        payment_status: "paid",
        status: "complete",
        payment_intent: `pi_test_${seq}`,
        client_reference_id: orderId,
        metadata: { order_id: orderId, terms_hash: termsHash },
        ...overrides,
      },
    },
  };
}

// Sign the payload like Stripe does, then verify and handle it like the webhook route.
function deliver(db: DB, event: object) {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return handleStripeEvent(db, verifyStripeEvent(stripe, payload, header, SECRET));
}

describe("webhook verification", () => {
  it("rejects a payload with a bad signature", () => {
    const payload = JSON.stringify(completedEvent("ord_x", "h"));
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_someone_else" });
    expect(() => verifyStripeEvent(stripe, payload, header, SECRET)).toThrow();
  });

  it("rejects a payload altered after signing", () => {
    const payload = JSON.stringify(completedEvent("ord_x", "h"));
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    expect(() => verifyStripeEvent(stripe, payload.replace("4900", "100"), header, SECRET)).toThrow();
  });

  it("rejects a missing signature header", () => {
    expect(() => verifyStripeEvent(stripe, "{}", null, SECRET)).toThrow(/Missing/);
  });
});

describe("checkout.session.completed", () => {
  it("marks an accepted order paid when amount, currency and terms match", () => {
    const { db, order } = acceptedOrder();
    expect(deliver(db, completedEvent(order.id, order.termsHash!))).toEqual({ outcome: "paid", orderId: order.id });
    const paid = getOrder(db, order.id)!;
    expect(paid.status).toBe("paid");
    expect(paid.amountPaidCents).toBe(4900);
    expect(paid.paidAt).not.toBeNull();
  });

  it("handles a repeated event once", () => {
    const { db, order } = acceptedOrder();
    const event = completedEvent(order.id, order.termsHash!, {}, "evt_repeat");
    expect(deliver(db, event).outcome).toBe("paid");
    expect(deliver(db, event).outcome).toBe("duplicate");
    const count = db.prepare("SELECT count(*) AS n FROM event_log WHERE order_id = ? AND kind = 'payment_received'").get(order.id) as { n: number };
    expect(count.n).toBe(1);
  });

  it("treats a second, different event for a paid order as already paid", () => {
    const { db, order } = acceptedOrder();
    deliver(db, completedEvent(order.id, order.termsHash!));
    expect(deliver(db, completedEvent(order.id, order.termsHash!)).outcome).toBe("already_paid");
  });

  it("does not mark paid when the amount is wrong", () => {
    const { db, order } = acceptedOrder();
    const r = deliver(db, completedEvent(order.id, order.termsHash!, { amount_total: 100 }));
    expect(r.outcome).toBe("rejected");
    const after = getOrder(db, order.id)!;
    expect(after.status).toBe("accepted");
    expect(after.amountPaidCents).toBe(100); // recorded for a human to review
  });

  it("does not mark paid when the currency is wrong", () => {
    const { db, order } = acceptedOrder();
    expect(deliver(db, completedEvent(order.id, order.termsHash!, { currency: "eur" })).outcome).toBe("rejected");
    expect(getOrder(db, order.id)!.status).toBe("accepted");
  });

  it("does not mark paid when the terms changed after acceptance", () => {
    const { db, order } = acceptedOrder();
    db.prepare("UPDATE orders SET uses_json = ? WHERE id = ?").run(JSON.stringify([{ channel: "tv", territory: "FR" }]), order.id);
    expect(deliver(db, completedEvent(order.id, order.termsHash!)).outcome).toBe("rejected");
    expect(getOrder(db, order.id)!.status).toBe("accepted");
  });

  it("does not mark paid when the payment is not complete", () => {
    const { db, order } = acceptedOrder();
    expect(deliver(db, completedEvent(order.id, order.termsHash!, { payment_status: "unpaid" })).outcome).toBe("rejected");
  });

  it("does not mark an unaccepted order paid", () => {
    const db = testDb();
    const p = testProject(db);
    const o = createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3 }, "test");
    offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    expect(deliver(db, completedEvent(o.id, "nohash")).outcome).toBe("rejected");
    expect(getOrder(db, o.id)!.status).toBe("offered");
  });

  it("rejects live-mode events", () => {
    const { db, order } = acceptedOrder();
    expect(deliver(db, { ...completedEvent(order.id, order.termsHash!), livemode: true }).outcome).toBe("rejected");
  });

  it("handles an expired session for an order it does not know without failing", () => {
    const { db } = acceptedOrder();
    const event = { id: "evt_expired_unknown", object: "event", type: "checkout.session.expired", livemode: false, data: { object: { id: "cs_gone", object: "checkout.session", metadata: { order_id: "ord_elsewhere" } } } };
    expect(deliver(db, event).outcome).toBe("ignored");
  });

  it("ignores sessions with no order id", () => {
    const { db } = acceptedOrder();
    const r = deliver(db, completedEvent("", "", { metadata: {}, client_reference_id: null }));
    expect(r.outcome).toBe("rejected");
  });
});

describe("billing tool", () => {
  // A Stripe stand-in that fails the test if billing reaches the network.
  const noStripe = new Proxy({}, { get: () => { throw new Error("Stripe must not be called"); } }) as Stripe;

  it("refuses to start Checkout for an unapproved order, before calling Stripe", async () => {
    const db = testDb();
    const p = testProject(db);
    const o = createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3 }, "test");
    offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    await expect(startCheckout(db, noStripe, o.id, "http://localhost:4242")).rejects.toBeInstanceOf(NotBillableError);
  });
});
