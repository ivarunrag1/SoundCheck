import { describe, expect, it } from "vitest";
import { testDb } from "./helpers";

describe("schema", () => {
  it("allows only one licence per order", async () => {
    const db = await testDb();
    const now = new Date().toISOString();
    await db.run("INSERT INTO projects (id, name, agency_name, brief, created_at) VALUES ('p1', 'P', 'A', 'B', $1)", [now]);
    await db.run(
      `INSERT INTO orders (id, project_id, track_id, kind, status, uses_json, duration_months, created_at, updated_at)
       VALUES ('o1', 'p1', 'trk_monsoon_pulse', 'one_off', 'paid', '[]', 3, $1, $1)`,
      [now],
    );
    const issue = (id: string) =>
      db.run("INSERT INTO licences (id, order_id, project_id, track_id, terms_json, issued_at) VALUES ($1, 'o1', 'p1', 'trk_monsoon_pulse', '{}', $2)", [id, now]);
    await issue("l1");
    await expect(issue("l2")).rejects.toThrow(/unique|duplicate/i);
  });

  it("keeps agency names unique regardless of case", async () => {
    const db = await testDb();
    await db.run("INSERT INTO agencies (id, name, created_at) VALUES ('a1', 'Northwind', 'x')");
    await expect(db.run("INSERT INTO agencies (id, name, created_at) VALUES ('a2', 'NORTHWIND', 'x')")).rejects.toThrow(/unique|duplicate/i);
  });

  it("rolls a failed transaction back completely", async () => {
    const db = await testDb();
    await expect(
      db.tx(async (t) => {
        await t.run("INSERT INTO agencies (id, name, created_at) VALUES ('a1', 'One', 'x')");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await db.one("SELECT 1 FROM agencies WHERE id = 'a1'")).toBeUndefined();
  });
});
