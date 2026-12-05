import { openDb, type DB } from "@/lib/db";
import { COMPOSERS, TRACKS } from "@/lib/catalogue";
import { createProject } from "@/lib/projects";

// In-memory database with the sample catalogue (no audio files).
export function testDb(): DB {
  const db = openDb(":memory:");
  for (const c of COMPOSERS) {
    db.prepare("INSERT INTO composers VALUES (?, ?, ?, ?)").run(c.id, c.name, c.city, JSON.stringify(c.permission));
  }
  for (const t of TRACKS) {
    db.prepare("INSERT INTO tracks VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      t.id, t.composerId, t.title, t.mood, JSON.stringify(t.tags), t.bpm, t.durationSec, `storage/tracks/${t.id}.wav`,
    );
  }
  return db;
}

export function testProject(db: DB, agencyName = "Northwind Creative") {
  return createProject(db, { name: "Spring campaign", agencyName, brief: "Upbeat travel ad", mediaPlanText: "YouTube DE, Mar–May" });
}

export const BERLIN = { line1: "Torstrasse 1", city: "Berlin", postalCode: "10119", country: "DE" };
