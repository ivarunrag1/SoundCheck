import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { checkCoverage } from "@/lib/coverage";
import type { DB } from "@/lib/db";
import { acceptOrder, approveByHuman, createDraftOrder, declineByHuman, getOrder, offerTerms } from "@/lib/orders";
import { verifyStripeEvent } from "@/lib/payments";
import { confirmMediaPlan } from "@/lib/projects";
import { releaseOrder } from "@/lib/release";
import { createUpgradeOrder } from "@/lib/upgrades";
import { processStripeEvent } from "@/lib/webhook";
import { BERLIN, testDb, testProject } from "./helpers";

const stripe = new Stripe("sk_test_offline");
const SECRET = "whsec_test_secret";
let seq = 0;

function pay(db: DB, orderId: string) {
  const o = getOrder(db, orderId)!;
  const event = {
    id: `evt_up_${++seq}`,
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_up_${seq}`,
        object: "checkout.session",
        amount_total: o.priceCents,
        currency: "usd",
        payment_status: "paid",
        payment_intent: `pi_up_${seq}`,
        metadata: { order_id: o.id, terms_hash: o.termsHash },
      },
    },
  };
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return processStripeEvent(db, verifyStripeEvent(stripe, payload, header, SECRET));
}

// A campaign with a released YouTube Germany licence, then TV in France added to the media plan.
function campaignWithTvGap(trackId = "trk_monsoon_pulse") {
  const db = testDb();
  const p = testProject(db);
  const o = createDraftOrder(
    db,
    { projectId: p.id, trackId, uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3, startDate: "2099-03-01" },
    "test",
  );
  offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
  acceptOrder(db, o.id, "Ada Buyer", BERLIN);
  pay(db, o.id);
  confirmMediaPlan(db, p.id, [
    { channel: "youtube_ad", territory: "DE", startDate: "2099-03-01", endDate: "2099-05-31" },
    { channel: "tv", territory: "FR", startDate: "2099-04-01", endDate: "2099-04-30" },
  ]);
  return { db, project: p, original: getOrder(db, o.id)! };
}

describe("upgrade from coverage gaps", () => {
  it("creates one upgrade order for the missing uses only", () => {
    const { db, project, original } = campaignWithTvGap();
    expect(original.status).toBe("released");
    const { order, existing } = createUpgradeOrder(db, project.id, "trk_monsoon_pulse");
    expect(existing).toBe(false);
    expect(order).toMatchObject({ kind: "upgrade", parentOrderId: original.id, uses: [{ channel: "tv", territory: "FR" }], startDate: "2099-04-01", durationMonths: 3 });
    expect(order.status).toBe("pending_human");
    expect(createUpgradeOrder(db, project.id, "trk_monsoon_pulse")).toMatchObject({ existing: true, order: { id: order.id } });
  });

  it("does not let an agent price the TV upgrade, even after a person approves it", () => {
    const { db, project } = campaignWithTvGap();
    const { order } = createUpgradeOrder(db, project.id, "trk_monsoon_pulse");
    expect(offerTerms(db, order.id, 4900, "same price as YouTube", "negotiation_agent").ok).toBe(false);
    expect(approveByHuman(db, order.id, 40000, "Priya (rights team)", "one national spot").ok).toBe(true);
    expect(offerTerms(db, order.id, 30000, "agent tries to lower it", "negotiation_agent").ok).toBe(false);
    expect(getOrder(db, order.id)!.priceCents).toBe(40000);
  });

  it("keeps the human approval within the composer's limits and logs who approved", () => {
    const { db, project } = campaignWithTvGap();
    const { order } = createUpgradeOrder(db, project.id, "trk_monsoon_pulse");
    expect(approveByHuman(db, order.id, 4900, "Priya", "").ok).toBe(false); // below the TV floor
    expect(approveByHuman(db, order.id, 40000, "", "").ok).toBe(false); // no name
    approveByHuman(db, order.id, 40000, "Priya", "");
    const log = db.prepare("SELECT actor FROM price_log WHERE order_id = ?").get(order.id) as { actor: string };
    expect(log.actor).toBe("human:Priya");
  });

  it("closes the gap once the approved upgrade is accepted, paid and released", () => {
    const { db, project } = campaignWithTvGap();
    const { order } = createUpgradeOrder(db, project.id, "trk_monsoon_pulse");
    approveByHuman(db, order.id, 40000, "Priya", "");
    acceptOrder(db, order.id, "Ada Buyer", BERLIN);
    const { release } = pay(db, order.id);
    expect(release?.ok).toBe(true);
    const [report] = checkCoverage(db, project.id);
    expect(report.gaps).toBe(0);
    expect(report.lines[1].coveredBy).toEqual([(release as { licence: { id: string } }).licence.id]);
  });

  it("declining the request cancels the order and leaves the gap open", () => {
    const { db, project } = campaignWithTvGap();
    const { order } = createUpgradeOrder(db, project.id, "trk_monsoon_pulse");
    expect(declineByHuman(db, order.id, "Priya", "composer unavailable for TV").ok).toBe(true);
    expect(getOrder(db, order.id)!.status).toBe("cancelled");
    expect(checkCoverage(db, project.id)[0].gaps).toBe(1);
    expect(releaseOrder(db, order.id).ok).toBe(false);
  });

  it("prices automatic upgrades from the price table, like any order", () => {
    const { db, project } = campaignWithTvGap();
    confirmMediaPlan(db, project.id, [
      { channel: "youtube_ad", territory: "DE", startDate: "2099-03-01", endDate: "2099-05-31" },
      { channel: "social_ad", territory: "DE", startDate: "2099-03-01", endDate: "2099-04-30" },
    ]);
    const { order } = createUpgradeOrder(db, project.id, "trk_monsoon_pulse");
    expect(order.status).toBe("draft");
    expect(offerTerms(db, order.id, 4900, "list price", "negotiation_agent").ok).toBe(true);
  });

  it("skips gaps the composer does not permit", () => {
    const { db, project } = campaignWithTvGap("trk_city_sprint"); // Kabir Sethi: no TV
    expect(() => createUpgradeOrder(db, project.id, "trk_city_sprint")).toThrow(/does not permit/);
  });
});
