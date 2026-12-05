import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { SCHEMA } from "./schema";
import type { Composer, Track } from "./types";

export type DB = Database.Database;

export function openDb(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.exec(SCHEMA);
  return db;
}

let shared: DB | null = null;

// App-wide connection. Tests open their own with openDb(":memory:").
export function getDb(): DB {
  if (!shared) shared = openDb(process.env.DB_PATH ?? path.join(process.cwd(), "data", "app.db"));
  return shared;
}

export function listComposers(db: DB): Composer[] {
  const rows = db.prepare("SELECT * FROM composers ORDER BY name").all() as {
    id: string;
    name: string;
    city: string;
    permission_json: string;
  }[];
  return rows.map((r) => ({ id: r.id, name: r.name, city: r.city, permission: JSON.parse(r.permission_json) }));
}

export function getComposer(db: DB, id: string): Composer | null {
  return listComposers(db).find((c) => c.id === id) ?? null;
}

export function getTrack(db: DB, id: string): Track | null {
  return listTracks(db).find((t) => t.id === id) ?? null;
}

export function logEvent(db: DB, orderId: string | null, kind: string, detail: unknown): void {
  db.prepare("INSERT INTO event_log (order_id, kind, detail_json, created_at) VALUES (?, ?, ?, ?)").run(
    orderId,
    kind,
    JSON.stringify(detail),
    new Date().toISOString(),
  );
}

export function listTracks(db: DB): Track[] {
  const rows = db.prepare("SELECT * FROM tracks ORDER BY title").all() as {
    id: string;
    composer_id: string;
    title: string;
    mood: string;
    tags_json: string;
    bpm: number;
    duration_sec: number;
    file_path: string;
  }[];
  return rows.map((r) => ({
    id: r.id,
    composerId: r.composer_id,
    title: r.title,
    mood: r.mood,
    tags: JSON.parse(r.tags_json),
    bpm: r.bpm,
    durationSec: r.duration_sec,
    filePath: r.file_path,
  }));
}
