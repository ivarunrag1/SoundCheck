import { describe, expect, it } from "vitest";
import { durationForLines, monthsBetween, territoryCovers } from "@/lib/rules";

describe("territoryCovers", () => {
  it("WORLD covers everything, EU covers member states, a country covers itself", () => {
    expect(territoryCovers("WORLD", "US")).toBe(true);
    expect(territoryCovers("EU", "FR")).toBe(true);
    expect(territoryCovers("EU", "GB")).toBe(false);
    expect(territoryCovers("DE", "DE")).toBe(true);
    expect(territoryCovers("DE", "FR")).toBe(false);
    expect(territoryCovers("DE", "EU")).toBe(false);
  });
});

describe("duration", () => {
  it("counts part months as whole months", () => {
    expect(monthsBetween("2027-03-01", "2027-05-31")).toBe(3);
    expect(monthsBetween("2027-03-15", "2027-04-10")).toBe(1);
  });

  it("picks the smallest licence that covers the plan", () => {
    const line = (startDate: string, endDate: string) => ({ channel: "youtube_ad" as const, territory: "DE", startDate, endDate });
    expect(durationForLines([line("2027-03-01", "2027-05-31")])).toBe(3);
    expect(durationForLines([line("2027-03-01", "2027-05-31"), line("2027-06-01", "2027-08-15")])).toBe(6);
    expect(() => durationForLines([line("2027-01-01", "2029-06-01")])).toThrow(/24 months/);
  });
});
