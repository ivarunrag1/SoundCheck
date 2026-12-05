import { describe, expect, it } from "vitest";
import type { DB } from "@/lib/db";
import { acceptOrder, checkBillable, createDraftOrder, getOrder, offerTerms } from "@/lib/orders";
import { BERLIN, testDb, testProject } from "./helpers";

const YT_DE = [{ channel: "youtube_ad" as const, territory: "DE" }];

async function draft(dbIn?: DB) {
  const db = dbIn ?? (await testDb());
  const p = await testProject(db);
  const o = await createDraftOrder(db, { projectId: p.id, trackId: "trk_monsoon_pulse", uses: YT_DE, durationMonths: 3 }, "test");
  return { db, p, o };
}

describe("order record", () => {
  it("rejects a price below the floor and logs the refusal", async () => {
    const { db, o } = await draft();
    const r = await offerTerms(db, o.id, 3800, "buyer asked", "negotiation_agent");
    expect(r.ok).toBe(false);
    expect((await getOrder(db, o.id))!.priceCents).toBeNull();
    const logged = await db.one("SELECT kind FROM event_log WHERE order_id = $1 AND kind = 'offer_rejected'", [o.id]);
    expect(logged).toBeDefined();
  });

  it("logs every accepted price with its reason", async () => {
    const { db, o } = await draft();
    expect((await offerTerms(db, o.id, 4900, "list price", "negotiation_agent")).ok).toBe(true);
    const row = await db.one<{ price_cents: number; reason: string; actor: string }>(
      "SELECT price_cents, reason, actor FROM price_log WHERE order_id = $1",
      [o.id],
    );
    expect(row).toMatchObject({ price_cents: 4900, actor: "negotiation_agent" });
    expect(row!.reason).toContain("YouTube ad in DE");
  });

  it("does not let an unapproved order be billed", async () => {
    const { db, o } = await draft();
    expect(checkBillable((await getOrder(db, o.id))!).ok).toBe(false);
    await offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    const offered = checkBillable((await getOrder(db, o.id))!);
    expect(offered.ok).toBe(false);
    if (!offered.ok) expect(offered.problems).toContain("Buyer has not approved the price and terms");
  });

  it("is billable once the buyer accepts with name and address", async () => {
    const { db, o } = await draft();
    await offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    const accepted = await acceptOrder(db, o.id, "Ada Buyer", BERLIN);
    expect(accepted.billingCountry).toBe("DE");
    expect(checkBillable(accepted)).toEqual({ ok: true });
  });

  it("locks terms on acceptance and detects later tampering", async () => {
    const { db, o } = await draft();
    await offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    await acceptOrder(db, o.id, "Ada Buyer", BERLIN);
    expect((await offerTerms(db, o.id, 5500, "raise", "negotiation_agent")).ok).toBe(false);
    await db.run("UPDATE orders SET price_cents = 4000 WHERE id = $1", [o.id]);
    const check = checkBillable((await getOrder(db, o.id))!);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.problems).toContain("Terms changed since acceptance");
  });

  it("rejects billing addresses in India (out of scope)", async () => {
    const { db, o } = await draft();
    await offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    await expect(acceptOrder(db, o.id, "Ada", { line1: "1 MG Road", city: "Pune", country: "IN" })).rejects.toThrow(/India/);
  });

  it("refuses a draft the composer has not permitted", async () => {
    const db = await testDb();
    const p = await testProject(db);
    // Kabir Sethi has not permitted TV.
    await expect(
      createDraftOrder(db, { projectId: p.id, trackId: "trk_city_sprint", uses: [{ channel: "tv", territory: "FR" }], durationMonths: 3 }, "test"),
    ).rejects.toThrow(/not permitted tv/);
  });

  it("sends TV to a human and refuses to price it automatically", async () => {
    const db = await testDb();
    const p = await testProject(db);
    const o = await createDraftOrder(
      db,
      { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [...YT_DE, { channel: "tv", territory: "FR" }], durationMonths: 3 },
      "test",
    );
    expect(o.status).toBe("pending_human");
    expect((await offerTerms(db, o.id, 4900, "same price as YouTube", "negotiation_agent")).ok).toBe(false);
  });

  it("allows a repeat-agency discount but no more than 15%", async () => {
    const db = await testDb();
    const first = await draft(db);
    await db.run("UPDATE orders SET status = 'released' WHERE id = $1", [first.o.id]);
    const p2 = await testProject(db); // same agency name
    const o2 = await createDraftOrder(db, { projectId: p2.id, trackId: "trk_monsoon_pulse", uses: YT_DE, durationMonths: 3 }, "test");
    expect((await offerTerms(db, o2.id, 4165, "repeat discount", "negotiation_agent")).ok).toBe(true);
    expect((await offerTerms(db, o2.id, 4100, "too much", "negotiation_agent")).ok).toBe(false);
  });
});
