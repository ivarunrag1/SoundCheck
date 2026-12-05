import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { accountTools } from "@/lib/agents/account";
import { acceptWithCredit, activeSubscription, creditBalance, getOrCreateAgency, setAgencyCustomer } from "@/lib/credits";
import type { DB } from "@/lib/db";
import { checkBillable, createDraftOrder, getOrder } from "@/lib/orders";
import { verifyStripeEvent } from "@/lib/payments";
import { PLAN } from "@/lib/plan";
import { getLicenceForOrder, releaseOrder } from "@/lib/release";
import { processStripeEvent } from "@/lib/webhook";
import type { Use } from "@/lib/types";
import { BERLIN, testDb, testProject } from "./helpers";

const stripe = new Stripe("sk_test_offline");
const SECRET = "whsec_test_secret";
const AGENCY = "Northwind Creative"; // testProject's agency
let seq = 0;
const future = Math.floor(Date.now() / 1000) + 30 * 86400;

function deliver(db: DB, type: string, object: Record<string, unknown>, eventId = `evt_cr_${++seq}`) {
  const payload = JSON.stringify({ id: eventId, object: "event", type, livemode: false, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return processStripeEvent(db, verifyStripeEvent(stripe, payload, header, SECRET));
}

function invoicePaid(overrides: Record<string, unknown> = {}, invoiceId = `in_${++seq}`) {
  return {
    id: invoiceId,
    object: "invoice",
    customer: "cus_agency",
    currency: "usd",
    amount_paid: PLAN.priceCents,
    number: "INV-1",
    parent: { type: "subscription_details", subscription_details: { subscription: "sub_1" } },
    lines: { object: "list", data: [{ period: { start: future - 30 * 86400, end: future } }] },
    ...overrides,
  };
}

function subscribedAgency(db: DB = testDb()) {
  const agency = getOrCreateAgency(db, AGENCY);
  setAgencyCustomer(db, agency.id, "cus_agency");
  deliver(db, "invoice.paid", invoicePaid());
  return { db, agency };
}

function draft(db: DB, uses: Use[] = [{ channel: "youtube_ad", territory: "DE" }]) {
  const p = testProject(db);
  return createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses, durationMonths: 3, startDate: "2099-03-01" }, "test");
}

describe("subscription webhooks", () => {
  it("grants the plan's credits once per paid invoice", () => {
    const { db, agency } = subscribedAgency();
    expect(creditBalance(db, agency.id)).toBe(PLAN.creditsPerPeriod);
    expect(activeSubscription(db, agency.id)?.id).toBe("sub_1");
    // Same invoice again, as a repeated or a different event: no more credits.
    const again = deliver(db, "invoice.paid", invoicePaid({}, "in_repeat"));
    expect(again.result).toMatchObject({ outcome: "credits_granted", credits: PLAN.creditsPerPeriod });
    expect(deliver(db, "invoice.paid", invoicePaid({}, "in_repeat")).result).toMatchObject({ outcome: "credits_granted", credits: 0 });
    expect(creditBalance(db, agency.id)).toBe(PLAN.creditsPerPeriod * 2);
  });

  it("grants nothing when the invoice amount or currency is wrong", () => {
    const db = testDb();
    const agency = getOrCreateAgency(db, AGENCY);
    setAgencyCustomer(db, agency.id, "cus_agency");
    expect(deliver(db, "invoice.paid", invoicePaid({ amount_paid: 100 })).result.outcome).toBe("rejected");
    expect(deliver(db, "invoice.paid", invoicePaid({ currency: "eur" })).result.outcome).toBe("rejected");
    expect(creditBalance(db, agency.id)).toBe(0);
  });

  it("rejects invoices for unknown customers", () => {
    const db = testDb();
    expect(deliver(db, "invoice.paid", invoicePaid({ customer: "cus_stranger" })).result.outcome).toBe("rejected");
  });

  it("follows subscription status changes", () => {
    const { db, agency } = subscribedAgency();
    const sub = { id: "sub_1", object: "subscription", customer: "cus_agency", status: "canceled", items: { data: [{ current_period_end: future }] } };
    expect(deliver(db, "customer.subscription.deleted", sub).result.outcome).toBe("subscription_updated");
    expect(activeSubscription(db, agency.id)).toBeNull();
  });
});

describe("spending a credit", () => {
  it("issues the licence and deducts one credit, without the order ever being marked paid", () => {
    const { db, agency } = subscribedAgency();
    const o = draft(db);
    acceptWithCredit(db, o.id, "Ada Buyer", BERLIN);
    const r = releaseOrder(db, o.id);
    expect(r.ok).toBe(true);
    expect(getOrder(db, o.id)).toMatchObject({ kind: "credit", status: "released", paidAt: null });
    expect(creditBalance(db, agency.id)).toBe(PLAN.creditsPerPeriod - 1);
  });

  it("deducts once and issues one licence when release runs twice", () => {
    const { db, agency } = subscribedAgency();
    const o = draft(db);
    acceptWithCredit(db, o.id, "Ada Buyer", BERLIN);
    releaseOrder(db, o.id);
    expect(releaseOrder(db, o.id)).toMatchObject({ ok: true, alreadyIssued: true });
    expect(creditBalance(db, agency.id)).toBe(PLAN.creditsPerPeriod - 1);
  });

  it("re-checks the subscription at release: a lapse after acceptance blocks it and deducts nothing", () => {
    const { db, agency } = subscribedAgency();
    const o = draft(db);
    acceptWithCredit(db, o.id, "Ada Buyer", BERLIN);
    db.prepare("UPDATE subscriptions SET status = 'past_due'").run();
    const r = releaseOrder(db, o.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures).toContain("No active subscription");
    expect(getLicenceForOrder(db, o.id)).toBeNull();
    expect(creditBalance(db, agency.id)).toBe(PLAN.creditsPerPeriod);
  });

  it("re-checks the balance at release", () => {
    const { db, agency } = subscribedAgency();
    const o = draft(db);
    acceptWithCredit(db, o.id, "Ada Buyer", BERLIN);
    db.prepare("INSERT INTO credit_ledger (agency_id, delta, reason, source, created_at) VALUES (?, ?, 'used elsewhere', 'test:drain', 'x')").run(
      agency.id,
      -PLAN.creditsPerPeriod,
    );
    const r = releaseOrder(db, o.id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failures).toContain("No licence credits left");
  });

  it("refuses without an active subscription", () => {
    const db = testDb();
    const o = draft(db);
    expect(() => acceptWithCredit(db, o.id, "Ada Buyer", BERLIN)).toThrow(/no active subscription/);
  });

  it("does not cover TV with a credit", () => {
    const { db } = subscribedAgency();
    const o = draft(db, [{ channel: "tv", territory: "FR" }]);
    expect(() => acceptWithCredit(db, o.id, "Ada Buyer", BERLIN)).toThrow(/Credits do not cover/);
  });

  it("does not cover orders above the credit cap", () => {
    const { db } = subscribedAgency();
    const o = draft(db, [{ channel: "youtube_ad", territory: "WORLD" }, { channel: "social_ad", territory: "WORLD" }]);
    expect(() => acceptWithCredit(db, o.id, "Ada Buyer", BERLIN)).toThrow(/Credits cover orders up to/);
  });

  it("never sends a credit order to card payment, and rejects a card webhook for one", () => {
    const { db } = subscribedAgency();
    const o = acceptWithCredit(db, draft(db).id, "Ada Buyer", BERLIN);
    expect(checkBillable(o).ok).toBe(false);
    const session = { id: "cs_x", object: "checkout.session", mode: "payment", amount_total: o.priceCents, currency: "usd", payment_status: "paid", metadata: { order_id: o.id, terms_hash: o.termsHash } };
    expect(deliver(db, "checkout.session.completed", session).result.outcome).toBe("rejected");
  });
});

describe("account agent tools", () => {
  it("can read the account and start Checkout, but has no tool to change terms, mark payment or spend credits", () => {
    const { db, agency } = subscribedAgency();
    const names = accountTools(db, agency.id).map((t) => t.name).sort();
    expect(names).toEqual(["get_account", "list_orders", "start_order_checkout", "start_subscription_checkout"]);
  });

  it("reports the real balance", async () => {
    const { db, agency } = subscribedAgency();
    const get = accountTools(db, agency.id).find((t) => t.name === "get_account")!;
    expect(await get.run({} as never)).toMatchObject({ creditBalance: PLAN.creditsPerPeriod, subscription: { status: "active" } });
  });

  it("will not start Checkout for another agency's order", async () => {
    const { db, agency } = subscribedAgency();
    const other = createDraftOrder(
      db,
      {
        projectId: (await import("@/lib/projects")).createProject(db, { name: "Other", agencyName: "Someone Else", brief: "x", mediaPlanText: "x" }).id,
        trackId: "trk_monsoon_pulse",
        uses: [{ channel: "youtube_ad", territory: "DE" }],
        durationMonths: 3,
      },
      "test",
    );
    const start = accountTools(db, agency.id).find((t) => t.name === "start_order_checkout")!;
    await expect(Promise.resolve().then(() => start.run({ orderId: other.id } as never))).rejects.toThrow(/No such order/);
  });
});
