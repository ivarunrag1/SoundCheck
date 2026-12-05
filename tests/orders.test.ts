import { describe, expect, it } from "vitest";
import { acceptOrder, checkBillable, createDraftOrder, getOrder, offerTerms } from "@/lib/orders";
import { BERLIN, testDb, testProject } from "./helpers";

const YT_DE = [{ channel: "youtube_ad" as const, territory: "DE" }];

function draft(db = testDb()) {
  const p = testProject(db);
  const o = createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses: YT_DE, durationMonths: 3 }, "test");
  return { db, p, o };
}

describe("order record", () => {
  it("rejects a price below the floor and logs the refusal", () => {
    const { db, o } = draft();
    const r = offerTerms(db, o.id, 3800, "buyer asked", "negotiation_agent");
    expect(r.ok).toBe(false);
    expect(getOrder(db, o.id)!.priceCents).toBeNull();
    const logged = db.prepare("SELECT kind FROM event_log WHERE order_id = ? AND kind = 'offer_rejected'").get(o.id);
    expect(logged).toBeDefined();
  });

  it("logs every accepted price with its reason", () => {
    const { db, o } = draft();
    expect(offerTerms(db, o.id, 4900, "list price", "negotiation_agent").ok).toBe(true);
    const row = db.prepare("SELECT price_cents, reason, actor FROM price_log WHERE order_id = ?").get(o.id) as {
      price_cents: number;
      reason: string;
      actor: string;
    };
    expect(row).toMatchObject({ price_cents: 4900, actor: "negotiation_agent" });
    expect(row.reason).toContain("YouTube ad in DE");
  });

  it("does not let an unapproved order be billed", () => {
    const { db, o } = draft();
    expect(checkBillable(getOrder(db, o.id)!).ok).toBe(false);
    offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    const offered = checkBillable(getOrder(db, o.id)!);
    expect(offered.ok).toBe(false);
    if (!offered.ok) expect(offered.problems).toContain("Buyer has not approved the price and terms");
  });

  it("is billable once the buyer accepts with name and address", () => {
    const { db, o } = draft();
    offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    const accepted = acceptOrder(db, o.id, "Ada Buyer", BERLIN);
    expect(accepted.billingCountry).toBe("DE");
    expect(checkBillable(accepted)).toEqual({ ok: true });
  });

  it("locks terms on acceptance and detects later tampering", () => {
    const { db, o } = draft();
    offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    acceptOrder(db, o.id, "Ada Buyer", BERLIN);
    expect(offerTerms(db, o.id, 5500, "raise", "negotiation_agent").ok).toBe(false);
    db.prepare("UPDATE orders SET price_cents = 4000 WHERE id = ?").run(o.id);
    const check = checkBillable(getOrder(db, o.id)!);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.problems).toContain("Terms changed since acceptance");
  });

  it("rejects billing addresses in India (out of scope)", () => {
    const { db, o } = draft();
    offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    expect(() => acceptOrder(db, o.id, "Ada", { line1: "1 MG Road", city: "Pune", country: "IN" })).toThrow(/India/);
  });

  it("refuses a draft the composer has not permitted", () => {
    const db = testDb();
    const p = testProject(db);
    // Kabir Sethi has not permitted TV.
    expect(() =>
      createDraftOrder(db, { projectId: p.id, trackId: "trk_city_sprint", uses: [{ channel: "tv", territory: "FR" }], durationMonths: 3 }, "test"),
    ).toThrow(/not permitted tv/);
  });

  it("sends TV to a human and refuses to price it automatically", () => {
    const db = testDb();
    const p = testProject(db);
    const o = createDraftOrder(
      db,
      { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [...YT_DE, { channel: "tv", territory: "FR" }], durationMonths: 3 },
      "test",
    );
    expect(o.status).toBe("pending_human");
    expect(offerTerms(db, o.id, 4900, "same price as YouTube", "negotiation_agent").ok).toBe(false);
  });

  it("allows a repeat-agency discount but no more than 15%", () => {
    const db = testDb();
    const first = draft(db);
    db.prepare("UPDATE orders SET status = 'released' WHERE id = ?").run(first.o.id);
    const p2 = testProject(db); // same agency name
    const o2 = createDraftOrder(db, { projectId: p2.id, trackId: "trk_monsoon_pulse", uses: YT_DE, durationMonths: 3 }, "test");
    expect(offerTerms(db, o2.id, 4165, "repeat discount", "negotiation_agent").ok).toBe(true);
    expect(offerTerms(db, o2.id, 4100, "too much", "negotiation_agent").ok).toBe(false);
  });
});
