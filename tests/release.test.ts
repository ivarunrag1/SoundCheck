import Stripe from "stripe";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildCertificate } from "@/lib/certificate";
import type { DB } from "@/lib/db";
import { acceptOrder, createDraftOrder, getOrder, licenceEndDate, offerTerms } from "@/lib/orders";
import { verifyStripeEvent } from "@/lib/payments";
import { getLicenceForOrder, releaseOrder } from "@/lib/release";
import { processStripeEvent } from "@/lib/webhook";
import { BERLIN, testDb, testProject } from "./helpers";

const stripe = new Stripe("sk_test_offline");
const SECRET = "whsec_test_secret";

function acceptedOrder(db: DB = testDb(), startDate = "2099-03-01") {
  const p = testProject(db);
  const o = createDraftOrder(
    db,
    { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3, startDate },
    "test",
  );
  offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
  return { db, order: acceptOrder(db, o.id, "Ada Buyer", BERLIN) };
}

let seq = 0;
function completed(orderId: string, termsHash: string, overrides: Record<string, unknown> = {}, eventId = `evt_rel_${++seq}`) {
  return {
    id: eventId,
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_test_rel_${seq}`,
        object: "checkout.session",
        amount_total: 4900,
        currency: "usd",
        payment_status: "paid",
        payment_intent: `pi_test_rel_${seq}`,
        client_reference_id: orderId,
        metadata: { order_id: orderId, terms_hash: termsHash },
        ...overrides,
      },
    },
  };
}

// Exactly what POST /webhook does after reading the body.
function deliver(db: DB, event: object) {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return processStripeEvent(db, verifyStripeEvent(stripe, payload, header, SECRET));
}

const licenceCount = (db: DB, orderId: string) =>
  (db.prepare("SELECT count(*) AS n FROM licences WHERE order_id = ?").get(orderId) as { n: number }).n;

describe("release service", () => {
  it("issues a licence when a verified payment arrives", () => {
    const { db, order } = acceptedOrder();
    const { release } = deliver(db, completed(order.id, order.termsHash!));
    expect(release?.ok).toBe(true);
    expect(getOrder(db, order.id)!.status).toBe("released");
    expect(getLicenceForOrder(db, order.id)!.terms.startDate).toBe("2099-03-01");
  });

  it("issues one licence when the same webhook arrives twice", () => {
    const { db, order } = acceptedOrder();
    const event = completed(order.id, order.termsHash!, {}, "evt_dup");
    deliver(db, event);
    expect(deliver(db, event).result.outcome).toBe("duplicate");
    expect(licenceCount(db, order.id)).toBe(1);
  });

  it("issues one licence when Stripe sends a different event for the same payment", () => {
    const { db, order } = acceptedOrder();
    deliver(db, completed(order.id, order.termsHash!));
    const second = deliver(db, completed(order.id, order.termsHash!));
    expect(second.release).toMatchObject({ ok: true, alreadyIssued: true });
    expect(licenceCount(db, order.id)).toBe(1);
  });

  it("releases nothing when the amount is wrong", () => {
    const { db, order } = acceptedOrder();
    const { result, release } = deliver(db, completed(order.id, order.termsHash!, { amount_total: 100 }));
    expect(result.outcome).toBe("rejected");
    expect(release).toBeNull();
    expect(licenceCount(db, order.id)).toBe(0);
  });

  it("re-checks the amount itself even if an order is marked paid", () => {
    const { db, order } = acceptedOrder();
    db.prepare("UPDATE orders SET status = 'paid', paid_at = 'x', stripe_checkout_session_id = 'cs_x', amount_paid_cents = 100, currency_paid = 'usd' WHERE id = ?").run(order.id);
    const r = releaseOrder(db, order.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures.join(" ")).toMatch(/Paid 100 but approved 4900/);
    expect(licenceCount(db, order.id)).toBe(0);
    expect(db.prepare("SELECT 1 FROM event_log WHERE order_id = ? AND kind = 'release_blocked'").get(order.id)).toBeDefined();
  });

  it("blocks release if the terms changed after payment", () => {
    const { db, order } = acceptedOrder();
    deliver(db, completed(order.id, order.termsHash!, { amount_total: 100 })); // rejected, stays accepted
    db.prepare("UPDATE orders SET status = 'paid', paid_at = 'x', stripe_checkout_session_id = 'cs_x', amount_paid_cents = 4900, currency_paid = 'usd', duration_months = 24 WHERE id = ?").run(order.id);
    const r = releaseOrder(db, order.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures).toContain("Terms changed since the buyer accepted");
  });

  it("blocks release if the composer's permission no longer covers the use", () => {
    const { db, order } = acceptedOrder();
    const restricted = { channels: ["web_video"], territories: ["WORLD"], allowsExclusive: false, allowsPolitical: false, documentRef: "X" };
    db.prepare("UPDATE composers SET permission_json = ? WHERE id = 'cmp_meera'").run(JSON.stringify(restricted));
    const { release } = deliver(db, completed(order.id, order.termsHash!));
    expect(release?.ok).toBe(false);
    expect(licenceCount(db, order.id)).toBe(0);
    expect(getOrder(db, order.id)!.status).toBe("paid");
  });

  it("does not release an unpaid order", () => {
    const { db, order } = acceptedOrder();
    expect(releaseOrder(db, order.id).ok).toBe(false);
  });
});

describe("licence dates", () => {
  it("runs from the start date for the licensed months", () => {
    expect(licenceEndDate("2027-03-01", 3)).toBe("2027-05-31");
    expect(licenceEndDate("2027-01-15", 12)).toBe("2028-01-14");
  });

  it("starts today when the media plan start is in the past", () => {
    const db = testDb();
    const p = testProject(db);
    const o = createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3, startDate: "2001-01-01" }, "test");
    expect(o.startDate).toBe(new Date().toISOString().slice(0, 10));
  });
});

describe("certificate", () => {
  it("builds a one-page PDF for an issued licence", async () => {
    const { db, order } = acceptedOrder();
    const { release } = deliver(db, completed(order.id, order.termsHash!));
    if (!release?.ok) throw new Error("expected release");
    const bytes = await buildCertificate(db, release.licence.id);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toContain(release.licence.id);
  });
});
