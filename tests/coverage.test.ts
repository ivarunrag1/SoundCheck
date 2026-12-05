import { describe, expect, it } from "vitest";
import { COMPOSERS } from "@/lib/catalogue";
import { coverageFor, type HeldLicence } from "@/lib/coverage";
import type { MediaPlanLine } from "@/lib/types";

const YT_DE: HeldLicence = { id: "lic_yt_de", uses: [{ channel: "youtube_ad", territory: "DE" }], start: "2027-03-01", end: "2027-05-31" };
const line = (channel: MediaPlanLine["channel"], territory: string, startDate = "2027-03-01", endDate = "2027-05-31"): MediaPlanLine => ({
  channel,
  territory,
  startDate,
  endDate,
});

describe("coverage check", () => {
  it("flags an uncovered use: TV in France against a YouTube Germany licence", () => {
    const [yt, tv] = coverageFor([line("youtube_ad", "DE"), line("tv", "FR", "2027-04-01", "2027-04-30")], [YT_DE]);
    expect(yt).toMatchObject({ covered: true, coveredBy: ["lic_yt_de"] });
    expect(tv.covered).toBe(false);
    expect(tv.reason).toBe("TV is not licensed");
    expect(tv.gap).toEqual(line("tv", "FR", "2027-04-01", "2027-04-30"));
  });

  it("flags a licensed channel in a territory the licence does not include", () => {
    const [r] = coverageFor([line("youtube_ad", "FR")], [YT_DE]);
    expect(r.covered).toBe(false);
    expect(r.reason).toBe("YouTube ad is licensed for DE, not FR");
  });

  it("flags dates outside the licence period, and only the uncovered part is the gap", () => {
    const [r] = coverageFor([line("youtube_ad", "DE", "2027-04-01", "2027-07-31")], [YT_DE]);
    expect(r.covered).toBe(false);
    expect(r.reason).toBe("Licence period does not cover 2027-06-01 to 2027-07-31");
    expect(r.gap).toMatchObject({ startDate: "2027-06-01", endDate: "2027-07-31" });
  });

  it("counts back-to-back licences as continuous cover", () => {
    const next: HeldLicence = { id: "lic_next", uses: [{ channel: "youtube_ad", territory: "DE" }], start: "2027-06-01", end: "2027-08-31" };
    const [r] = coverageFor([line("youtube_ad", "DE", "2027-04-01", "2027-07-31")], [YT_DE, next]);
    expect(r).toMatchObject({ covered: true, coveredBy: ["lic_yt_de", "lic_next"] });
  });

  it("treats EU and worldwide licences as covering their countries, but not the reverse", () => {
    const eu: HeldLicence = { ...YT_DE, id: "lic_eu", uses: [{ channel: "youtube_ad", territory: "EU" }] };
    const world: HeldLicence = { ...YT_DE, id: "lic_world", uses: [{ channel: "youtube_ad", territory: "WORLD" }] };
    expect(coverageFor([line("youtube_ad", "FR")], [eu])[0].covered).toBe(true);
    expect(coverageFor([line("youtube_ad", "GB")], [eu])[0].covered).toBe(false);
    expect(coverageFor([line("youtube_ad", "US")], [world])[0].covered).toBe(true);
    expect(coverageFor([line("youtube_ad", "EU")], [YT_DE])[0].covered).toBe(false);
  });

  it("flags everything when no licence is held", () => {
    expect(coverageFor([line("youtube_ad", "DE")], [])[0]).toMatchObject({ covered: false, reason: "YouTube ad is not licensed" });
  });

  it("says when the composer does not permit licensing the gap", () => {
    const kabir = COMPOSERS.find((c) => c.id === "cmp_kabir")!.permission; // no TV
    const [tv] = coverageFor([line("tv", "FR")], [YT_DE], kabir);
    expect(tv.licensable).toEqual({ ok: false, reason: "Composer has not permitted tv use" });
    const meera = COMPOSERS.find((c) => c.id === "cmp_meera")!.permission;
    expect(coverageFor([line("tv", "FR")], [YT_DE], meera)[0].licensable).toEqual({ ok: true });
  });
});

describe("checkCoverage against the database", () => {
  it("compares the confirmed media plan with the project's issued licences", async () => {
    const { testDb, testProject, BERLIN } = await import("./helpers");
    const { acceptOrder, createDraftOrder, offerTerms } = await import("@/lib/orders");
    const { releaseOrder } = await import("@/lib/release");
    const { confirmMediaPlan } = await import("@/lib/projects");
    const { checkCoverage } = await import("@/lib/coverage");

    const db = testDb();
    const p = testProject(db);
    const o = createDraftOrder(
      db,
      { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 3, startDate: "2099-03-01" },
      "test",
    );
    offerTerms(db, o.id, 4900, "list price", "negotiation_agent");
    acceptOrder(db, o.id, "Ada Buyer", BERLIN);
    db.prepare("UPDATE orders SET status = 'paid', paid_at = 'x', stripe_checkout_session_id = 'cs_x', amount_paid_cents = 4900, currency_paid = 'usd' WHERE id = ?").run(o.id);
    expect(releaseOrder(db, o.id).ok).toBe(true);

    confirmMediaPlan(db, p.id, [
      { channel: "youtube_ad", territory: "DE", startDate: "2099-03-01", endDate: "2099-05-31" },
      { channel: "tv", territory: "FR", startDate: "2099-04-01", endDate: "2099-04-30" },
    ]);
    const [report] = checkCoverage(db, p.id);
    expect(report.trackId).toBe("trk_monsoon_pulse");
    expect(report.gaps).toBe(1);
    expect(report.lines[1]).toMatchObject({ covered: false, reason: "TV is not licensed", licensable: { ok: true } });
  });
});
