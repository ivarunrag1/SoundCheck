import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { COMPOSERS } from "@/lib/catalogue";
import { checkCoverage } from "@/lib/coverage";
import type { DB } from "@/lib/db";
import { buildLadder, stepCovers } from "@/lib/ladder";
import { acceptOrder, checkBillable, createDraftOrder, getOrder, offerTerms } from "@/lib/orders";
import { verifyStripeEvent } from "@/lib/payments";
import { confirmMediaPlan } from "@/lib/projects";
import { getLicenceForOrder } from "@/lib/release";
import { createUpgradeOrder, exerciseStep } from "@/lib/upgrades";
import { processStripeEvent } from "@/lib/webhook";
import { BERLIN, testDb, testProject } from "./helpers";

const stripe = new Stripe("sk_test_offline");
const SECRET = "whsec_test_secret";
const meera = COMPOSERS.find((c) => c.id === "cmp_meera")!;
const YT_DE = [{ channel: "youtube_ad" as const, territory: "DE" }];
let seq = 0;

async function pay(db: DB, orderId: string) {
  const o = (await getOrder(db, orderId))!;
  const payload = JSON.stringify({
    id: `evt_lad_${++seq}`,
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_lad_${seq}`,
        object: "checkout.session",
        amount_total: o.priceCents,
        currency: "usd",
        payment_status: "paid",
        metadata: { order_id: o.id, terms_hash: o.termsHash },
      },
    },
  });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return processStripeEvent(db, verifyStripeEvent(stripe, payload, header, SECRET));
}

// A released YouTube Germany licence for Mar–May 2099, with Meera's ladder locked in.
async function licensed() {
  const db = await testDb();
  const p = await testProject(db);
  const o = await createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses: YT_DE, durationMonths: 3, startDate: "2099-03-01" }, "test");
  await offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
  await acceptOrder(db, o.id, "Ada Buyer", BERLIN);
  await pay(db, o.id);
  const licence = (await getLicenceForOrder(db, o.id))!;
  return { db, project: p, order: (await getOrder(db, o.id))!, licence };
}

describe("building a ladder", () => {
  it("prices each step from the price table for this exact licence", () => {
    const ladder = buildLadder(meera, { uses: YT_DE, durationMonths: 3, startDate: "2099-03-01" })!;
    const byId = Object.fromEntries(ladder.steps.map((s) => [s.id, s]));
    expect(byId["add_channel:social_ad"]).toMatchObject({ priceCents: 4900, uses: [{ channel: "social_ad", territory: "DE" }] });
    expect(byId["add_channel:ctv"]).toMatchObject({ priceCents: 25000, label: "Add Connected TV in Germany" });
    expect(byId["extend:3"]).toMatchObject({ priceCents: 4900, startDate: "2099-06-01", durationMonths: 3 });
    // Expanding to the EU charges only the difference over Germany alone: 2 × 4900 − 4900.
    expect(byId["expand:EU"]).toMatchObject({ priceCents: 4900, uses: [{ channel: "youtube_ad", territory: "EU" }] });
    expect(ladder.optionsUntil).toBe("2100-02-28");
  });

  it("never prices a step below the floor, even with a low factor", () => {
    const cheap = { ...meera, ladder: { ...meera.ladder, factor: 0.1 } };
    const step = buildLadder(cheap, { uses: YT_DE, durationMonths: 3, startDate: "2099-03-01" })!.steps.find((s) => s.id === "add_channel:ctv")!;
    expect(step.priceCents).toBe(20000); // the Connected TV floor
  });

  it("leaves out channels the composer has not permitted, linear TV, and steps already covered", () => {
    const tvTemplate = { ...meera, ladder: { steps: [{ kind: "add_channel" as const, channel: "tv" as const }, { kind: "add_channel" as const, channel: "film" as const }], factor: 1 } };
    expect(buildLadder(tvTemplate, { uses: YT_DE, durationMonths: 3, startDate: "2099-03-01" })).toBeNull();
    const kabir = COMPOSERS.find((c) => c.id === "cmp_kabir")!;
    const ids = buildLadder(kabir, { uses: [{ channel: "social_ad", territory: "WORLD" }], durationMonths: 3, startDate: "2099-03-01" })!.steps.map((s) => s.id);
    expect(ids).not.toContain("add_channel:social_ad"); // already licensed
    expect(ids).not.toContain("expand:EU"); // worldwide already covers the EU
  });

  it("attaches the ladder to new orders and locks it with the terms on acceptance", async () => {
    const { db, order } = await licensed();
    expect(order.ladder?.steps.length).toBe(4);
    // Changing a step price after acceptance breaks the terms fingerprint.
    const tampered = { ...order.ladder!, steps: order.ladder!.steps.map((s) => ({ ...s, priceCents: 100 })) };
    await db.run("UPDATE orders SET ladder_json = $1, status = 'accepted' WHERE id = $2", [JSON.stringify(tampered), order.id]);
    const check = checkBillable((await getOrder(db, order.id))!);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.problems).toContain("Terms changed since acceptance");
  });
});

describe("using a pre-agreed step", () => {
  it("shows the locked price on a gap the step covers", async () => {
    const { db, project, licence } = await licensed();
    await confirmMediaPlan(db, project.id, [
      { channel: "youtube_ad", territory: "DE", startDate: "2099-03-01", endDate: "2099-05-31" },
      { channel: "ctv", territory: "DE", startDate: "2099-04-01", endDate: "2099-05-31" },
    ]);
    const [report] = await checkCoverage(db, project.id);
    expect(report.gaps).toBe(1);
    expect(report.gapsWithOption).toBe(1);
    expect(report.lines[1].option).toMatchObject({ licenceId: licence.id, step: { id: "add_channel:ctv", priceCents: 25000 } });
  });

  it("does not offer a step for a gap that runs past the step's dates", async () => {
    const { db, project } = await licensed();
    await confirmMediaPlan(db, project.id, [{ channel: "ctv", territory: "DE", startDate: "2099-04-01", endDate: "2099-07-31" }]);
    const [report] = await checkCoverage(db, project.id);
    expect(report.lines[0].option).toBeUndefined();
  });

  it("creates an upgrade at the locked price, which no agent can change", async () => {
    const { db, licence } = await licensed();
    const r = await exerciseStep(db, licence.id, "add_channel:ctv", "buyer");
    if (!r.ok) throw new Error(r.reason);
    expect(r.order).toMatchObject({ kind: "upgrade", status: "offered", priceCents: 25000, uses: [{ channel: "ctv", territory: "DE" }] });
    expect((await offerTerms(db, r.order.id, 20000, "agent tries a discount", "negotiation_agent")).ok).toBe(false);
    expect((await getOrder(db, r.order.id))!.priceCents).toBe(25000);
    const log = await db.one<{ actor: string }>("SELECT actor FROM price_log WHERE order_id = $1", [r.order.id]);
    expect(log!.actor).toBe("ladder");
  });

  it("creates one order when a step is used twice", async () => {
    const { db, licence } = await licensed();
    const [a, b] = await Promise.all([exerciseStep(db, licence.id, "extend:3", "buyer"), exerciseStep(db, licence.id, "extend:3", "buyer")]);
    if (!a.ok || !b.ok) throw new Error("expected both to succeed");
    expect(a.order.id).toBe(b.order.id);
    const n = await db.one<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE ladder_ref IS NOT NULL");
    expect(n!.n).toBe(1);
  });

  it("closes the gap once the step order is accepted, paid and released", async () => {
    const { db, project, licence } = await licensed();
    await confirmMediaPlan(db, project.id, [
      { channel: "youtube_ad", territory: "DE", startDate: "2099-03-01", endDate: "2099-05-31" },
      { channel: "ctv", territory: "DE", startDate: "2099-04-01", endDate: "2099-05-31" },
    ]);
    const r = await exerciseStep(db, licence.id, "add_channel:ctv", "buyer");
    if (!r.ok) throw new Error(r.reason);
    await acceptOrder(db, r.order.id, "Ada Buyer", BERLIN);
    const { release } = await pay(db, r.order.id);
    expect(release?.ok).toBe(true);
    const [report] = await checkCoverage(db, project.id);
    expect(report.gaps).toBe(0);
  });

  it("refuses an expired option window and steps that are not on the ladder", async () => {
    const { db, licence } = await licensed();
    expect(await exerciseStep(db, licence.id, "add_channel:tv", "buyer")).toMatchObject({ ok: false });
    const expired = { ...licence.terms, ladder: { ...licence.terms.ladder!, optionsUntil: "2000-01-01" } };
    await db.run("UPDATE licences SET terms_json = $1 WHERE id = $2", [JSON.stringify(expired), licence.id]);
    expect(await exerciseStep(db, licence.id, "add_channel:ctv", "buyer")).toMatchObject({ ok: false, reason: expect.stringMatching(/expired/) });
  });

  it("re-checks the composer's permission when the step is used", async () => {
    const { db, licence } = await licensed();
    const noCtv = { ...meera.permission, channels: ["youtube_ad", "social_ad", "web_video"] };
    await db.run("UPDATE composers SET permission_json = $1 WHERE id = 'cmp_meera'", [JSON.stringify(noCtv)]);
    expect(await exerciseStep(db, licence.id, "add_channel:ctv", "buyer")).toMatchObject({ ok: false });
  });

  it("leaves gaps a step covers out of the generic upgrade", async () => {
    const { db, project } = await licensed();
    await confirmMediaPlan(db, project.id, [
      { channel: "youtube_ad", territory: "DE", startDate: "2099-03-01", endDate: "2099-05-31" },
      { channel: "ctv", territory: "DE", startDate: "2099-04-01", endDate: "2099-05-31" },
      { channel: "tv", territory: "FR", startDate: "2099-04-01", endDate: "2099-04-30" },
    ]);
    const { order } = await createUpgradeOrder(db, project.id, "trk_monsoon_pulse");
    expect(order.uses).toEqual([{ channel: "tv", territory: "FR" }]); // CTV goes through its pre-agreed step instead
  });

  it("matches a step only when it covers the gap's channel, territory and dates", () => {
    const step = buildLadder(meera, { uses: YT_DE, durationMonths: 3, startDate: "2099-03-01" })!.steps.find((s) => s.id === "expand:EU")!;
    expect(stepCovers(step, { channel: "youtube_ad", territory: "FR", startDate: "2099-03-01", endDate: "2099-05-31" })).toBe(true);
    expect(stepCovers(step, { channel: "youtube_ad", territory: "US", startDate: "2099-03-01", endDate: "2099-05-31" })).toBe(false);
    expect(stepCovers(step, { channel: "social_ad", territory: "FR", startDate: "2099-03-01", endDate: "2099-05-31" })).toBe(false);
  });
});
