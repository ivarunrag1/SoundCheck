import { describe, expect, it } from "vitest";
import { checkOfferPrice, quote } from "@/lib/pricing";

describe("quote", () => {
  it("prices a YouTube ad in one country for 12 months at the table values", () => {
    const q = quote({ uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 12 });
    expect(q).toMatchObject({ listCents: 4900, floorCents: 3900, ceilingCents: 9900, requiresHuman: false });
  });

  it("charges more for a wider territory and a longer duration", () => {
    const base = quote({ uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 12 });
    const wider = quote({ uses: [{ channel: "youtube_ad", territory: "EU" }], durationMonths: 12 });
    const longer = quote({ uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 24 });
    expect(wider.listCents).toBeGreaterThan(base.listCents);
    expect(longer.listCents).toBeGreaterThan(base.listCents);
  });

  it("sends TV, film, exclusive and political uses to a human", () => {
    expect(quote({ uses: [{ channel: "tv", territory: "FR" }], durationMonths: 12 }).requiresHuman).toBe(true);
    expect(quote({ uses: [{ channel: "film", territory: "FR" }], durationMonths: 12 }).requiresHuman).toBe(true);
    const yt = [{ channel: "youtube_ad" as const, territory: "DE" }];
    expect(quote({ uses: yt, durationMonths: 12, exclusive: true }).requiresHuman).toBe(true);
    expect(quote({ uses: yt, durationMonths: 12, political: true }).requiresHuman).toBe(true);
  });

  it("rejects unknown territories", () => {
    expect(() => quote({ uses: [{ channel: "youtube_ad", territory: "Germany" }], durationMonths: 12 })).toThrow();
  });
});

describe("checkOfferPrice", () => {
  const q = quote({ uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 12 });

  it("rejects a price below the floor, even for a repeat agency", () => {
    expect(checkOfferPrice(q, 3800, { repeatCustomer: true }).ok).toBe(false);
  });

  it("rejects a price above the ceiling", () => {
    expect(checkOfferPrice(q, 10000).ok).toBe(false);
  });

  it("allows a discount only for repeat agencies, 15% at most", () => {
    expect(checkOfferPrice(q, 4500).ok).toBe(false);
    expect(checkOfferPrice(q, 4165, { repeatCustomer: true }).ok).toBe(true); // 4900 × 0.85
    expect(checkOfferPrice(q, 4164, { repeatCustomer: true }).ok).toBe(false);
  });

  it("accepts list price", () => {
    expect(checkOfferPrice(q, 4900).ok).toBe(true);
  });
});
