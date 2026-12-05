import { describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";

describe("schema", () => {
  it("allows only one licence per order", () => {
    const db = openDb(":memory:");
    const now = new Date().toISOString();
    db.prepare("INSERT INTO composers VALUES ('c1', 'C', 'X', '{}')").run();
    db.prepare("INSERT INTO tracks VALUES ('t1', 'c1', 'T', 'calm', '[]', 60, 20, 'f.wav')").run();
    db.prepare("INSERT INTO projects (id, name, agency_name, brief, created_at) VALUES ('p1', 'P', 'A', 'B', ?)").run(now);
    db.prepare(
      `INSERT INTO orders (id, project_id, track_id, kind, status, uses_json, duration_months, created_at, updated_at)
       VALUES ('o1', 'p1', 't1', 'one_off', 'paid', '[]', 12, ?, ?)`,
    ).run(now, now);
    const issue = db.prepare(
      "INSERT INTO licences (id, order_id, project_id, track_id, terms_json, issued_at) VALUES (?, 'o1', 'p1', 't1', '{}', ?)",
    );
    issue.run("l1", now);
    expect(() => issue.run("l2", now)).toThrow(/UNIQUE/);
  });
});
