import Stripe from "stripe";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildCertificate } from "@/lib/certificate";
import type { DB } from "@/lib/db";
import { acceptOrder, createDraftOrder, getOrder, licenceEndDate, offerTerms } from "@/lib/orders";
import { verifyStripeEvent } from "@/lib/payments";
import { getLicenceForOrder, releaseOrder } from "@/lib/release";
import { processStripeEvent } from "@/lib/webhook";
import { BERLIN, markPaid, testDb, testProject } from "./helpers";

const stripe = new Stripe("sk_test_offline");
const SECRET = "whsec_test_secret";

async function acceptedOrder(startDate = "2099-03-01") {
  const db = await testDb();
  const p = await testProject(db);
  const o = await createDraftOrder(
    db,
    { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3, startDate },
    "test",
  );
  await offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
  return { db, order: await acceptOrder(db, o.id, "Ada Buyer", BERLIN) };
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

const licenceCount = async (db: DB, orderId: string) =>
  (await db.one<{ n: number }>("SELECT count(*)::int AS n FROM licences WHERE order_id = $1", [orderId]))!.n;

describe("release service", () => {
  it("issues a licence when a verified payment arrives", async () => {
    const { db, order } = await acceptedOrder();
    const { release } = await deliver(db, completed(order.id, order.termsHash!));
    expect(release?.ok).toBe(true);
    expect((await getOrder(db, order.id))!.status).toBe("released");
    expect((await getLicenceForOrder(db, order.id))!.terms.startDate).toBe("2099-03-01");
  });

  it("issues one licence when the same webhook arrives twice", async () => {
    const { db, order } = await acceptedOrder();
    const event = completed(order.id, order.termsHash!, {}, "evt_dup");
    await deliver(db, event);
    expect((await deliver(db, event)).result.outcome).toBe("duplicate");
    expect(await licenceCount(db, order.id)).toBe(1);
  });

  it("issues one licence when Stripe sends a different event for the same payment", async () => {
    const { db, order } = await acceptedOrder();
    await deliver(db, completed(order.id, order.termsHash!));
    const second = await deliver(db, completed(order.id, order.termsHash!));
    expect(second.release).toMatchObject({ ok: true, alreadyIssued: true });
    expect(await licenceCount(db, order.id)).toBe(1);
  });

  it("issues one licence when two releases run at the same time", async () => {
    const { db, order } = await acceptedOrder();
    await markPaid(db, order.id, 4900);
    const results = await Promise.all([releaseOrder(db, order.id), releaseOrder(db, order.id)]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await licenceCount(db, order.id)).toBe(1);
  });

  it("releases nothing when the amount is wrong", async () => {
    const { db, order } = await acceptedOrder();
    const { result, release } = await deliver(db, completed(order.id, order.termsHash!, { amount_total: 100 }));
    expect(result.outcome).toBe("rejected");
    expect(release).toBeNull();
    expect(await licenceCount(db, order.id)).toBe(0);
  });

  it("re-checks the amount itself even if an order is marked paid", async () => {
    const { db, order } = await acceptedOrder();
    await markPaid(db, order.id, 100);
    const r = await releaseOrder(db, order.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures.join(" ")).toMatch(/Paid 100 but approved 4900/);
    expect(await licenceCount(db, order.id)).toBe(0);
    expect(await db.one("SELECT 1 FROM event_log WHERE order_id = $1 AND kind = 'release_blocked'", [order.id])).toBeDefined();
  });

  it("blocks release if the terms changed after payment", async () => {
    const { db, order } = await acceptedOrder();
    await markPaid(db, order.id, 4900);
    await db.run("UPDATE orders SET duration_months = 24 WHERE id = $1", [order.id]);
    const r = await releaseOrder(db, order.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures).toContain("Terms changed since the buyer accepted");
  });

  it("blocks release if the composer's permission no longer covers the use", async () => {
    const { db, order } = await acceptedOrder();
    const restricted = { channels: ["web_video"], territories: ["WORLD"], allowsExclusive: false, allowsPolitical: false, documentRef: "X" };
    await db.run("UPDATE composers SET permission_json = $1 WHERE id = 'cmp_meera'", [JSON.stringify(restricted)]);
    const { release } = await deliver(db, completed(order.id, order.termsHash!));
    expect(release?.ok).toBe(false);
    expect(await licenceCount(db, order.id)).toBe(0);
    expect((await getOrder(db, order.id))!.status).toBe("paid");
  });

  it("does not release an unpaid order", async () => {
    const { db, order } = await acceptedOrder();
    expect((await releaseOrder(db, order.id)).ok).toBe(false);
  });
});

describe("licence dates", () => {
  it("runs from the start date for the licensed months", () => {
    expect(licenceEndDate("2027-03-01", 3)).toBe("2027-05-31");
    expect(licenceEndDate("2027-01-15", 12)).toBe("2028-01-14");
  });

  it("starts today when the media plan start is in the past", async () => {
    const db = await testDb();
    const p = await testProject(db);
    const o = await createDraftOrder(
      db,
      { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3, startDate: "2001-01-01" },
      "test",
    );
    expect(o.startDate).toBe(new Date().toISOString().slice(0, 10));
  });
});

describe("certificate", () => {
  it("builds a one-page PDF for an issued licence", async () => {
    const { db, order } = await acceptedOrder();
    const { release } = await deliver(db, completed(order.id, order.termsHash!));
    if (!release?.ok) throw new Error("expected release");
    const bytes = await buildCertificate(db, release.licence.id);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toContain(release.licence.id);
  });
});
