// Agent tools without calling the model: role boundaries and rule enforcement.

import { describe, expect, it } from "vitest";
import { discoveryTools } from "@/lib/agents/discovery";
import { negotiationTools } from "@/lib/agents/negotiation";
import { createDraftOrder, getOrder } from "@/lib/orders";
import { testDb, testProject } from "./helpers";

async function setup() {
  const db = await testDb();
  const p = await testProject(db);
  const o = await createDraftOrder(
    db,
    { projectId: p.id, trackId: "trk_monsoon_pulse", uses: [{ channel: "youtube_ad", territory: "DE" }], durationMonths: 12 },
    "test",
  );
  return { db, p, o };
}

const tool = (tools: ReturnType<typeof negotiationTools>, name: string) => tools.find((t) => t.name === name)!;
const call = (t: { run: (input: never) => unknown }, input: unknown) => Promise.resolve().then(() => t.run(input as never));

describe("tool boundaries per role", () => {
  it("gives discovery no pricing, order or billing tools", async () => {
    const { db, p } = await setup();
    const names = discoveryTools(db, p.id, { lines: [], notes: [], shortlist: [] }).map((t) => t.name);
    expect(names.sort()).toEqual(["propose_uses", "read_project", "search_catalogue", "shortlist_tracks"]);
  });

  it("gives negotiation no billing or payment tools", async () => {
    const { db, o } = await setup();
    const names = negotiationTools(db, o.id).map((t) => t.name);
    expect(names.sort()).toEqual(["create_change_order", "get_order", "offer_terms"]);
  });
});

describe("negotiation tools enforce the rules", () => {
  it("offer_terms refuses a price below the floor", async () => {
    const { db, o } = await setup();
    await expect(call(tool(negotiationTools(db, o.id), "offer_terms"), { priceCents: 2000, reason: "buyer insisted" })).rejects.toThrow(/below the floor/);
    expect((await getOrder(db, o.id))!.priceCents).toBeNull();
  });

  it("adding TV creates a new order for a human, not a same-price change", async () => {
    const { db, o } = await setup();
    const r = (await call(tool(negotiationTools(db, o.id), "create_change_order"), {
      uses: [
        { channel: "youtube_ad", territory: "DE" },
        { channel: "tv", territory: "FR" },
      ],
      durationMonths: 12,
      exclusive: false,
      political: false,
    })) as { newOrderId: string; status: string };
    expect(r.newOrderId).not.toBe(o.id);
    expect(r.status).toBe("pending_human");
    expect((await getOrder(db, o.id))!.uses).toEqual([{ channel: "youtube_ad", territory: "DE" }]);
  });
});

describe("discovery tools", () => {
  it("rejects malformed uses so the agent must fix them", async () => {
    const { db, p } = await setup();
    const state = { lines: [], notes: [], shortlist: [] };
    const propose = discoveryTools(db, p.id, state).find((t) => t.name === "propose_uses")!;
    await expect(
      call(propose, { lines: [{ channel: "youtube_ad", territory: "Germany", startDate: "2027-03-01", endDate: "2027-05-31" }], notes: [] }),
    ).rejects.toThrow(/Unknown territory/);
    expect(state.lines).toEqual([]);
  });

  it("search reports when a composer's permission does not cover a use", async () => {
    const { db, p } = await setup();
    const search = discoveryTools(db, p.id, { lines: [], notes: [], shortlist: [] }).find((t) => t.name === "search_catalogue")!;
    const results = (await call(search, { keywords: [], uses: [{ channel: "youtube_ad", territory: "US" }] })) as {
      trackId: string;
      coversAllUses: boolean;
    }[];
    // Rohan Das is EU only.
    expect(results.find((r) => r.trackId === "trk_river_road")!.coversAllUses).toBe(false);
    expect(results.find((r) => r.trackId === "trk_monsoon_pulse")!.coversAllUses).toBe(true);
  });
});
