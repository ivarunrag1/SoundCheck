// Seeds the catalogue: writes test-tone WAVs to storage/tracks and upserts composers and tracks.
// Safe to run again; it never touches projects, orders or licences.

import fs from "node:fs";
import path from "node:path";
import { openDb } from "../src/lib/db";
import { COMPOSERS, TRACKS } from "../src/lib/catalogue";
import { renderTone } from "./tones";

const root = process.cwd();
const trackDir = path.join(root, "storage", "tracks");
fs.mkdirSync(trackDir, { recursive: true });

const db = openDb(process.env.DB_PATH ?? path.join(root, "data", "app.db"));

const upsertComposer = db.prepare(`
  INSERT INTO composers (id, name, city, permission_json) VALUES (@id, @name, @city, @permission_json)
  ON CONFLICT(id) DO UPDATE SET name = excluded.name, city = excluded.city, permission_json = excluded.permission_json
`);
const upsertTrack = db.prepare(`
  INSERT INTO tracks (id, composer_id, title, mood, tags_json, bpm, duration_sec, file_path)
  VALUES (@id, @composer_id, @title, @mood, @tags_json, @bpm, @duration_sec, @file_path)
  ON CONFLICT(id) DO UPDATE SET composer_id = excluded.composer_id, title = excluded.title, mood = excluded.mood,
    tags_json = excluded.tags_json, bpm = excluded.bpm, duration_sec = excluded.duration_sec, file_path = excluded.file_path
`);

db.transaction(() => {
  for (const c of COMPOSERS) {
    upsertComposer.run({ id: c.id, name: c.name, city: c.city, permission_json: JSON.stringify(c.permission) });
  }
  for (const t of TRACKS) {
    const file = path.join("storage", "tracks", `${t.id}.wav`);
    fs.writeFileSync(path.join(root, file), renderTone(t.recipe, t.bpm, t.durationSec));
    upsertTrack.run({
      id: t.id,
      composer_id: t.composerId,
      title: t.title,
      mood: t.mood,
      tags_json: JSON.stringify(t.tags),
      bpm: t.bpm,
      duration_sec: t.durationSec,
      file_path: file,
    });
  }
})();

console.log(`Seeded ${COMPOSERS.length} composers and ${TRACKS.length} tracks into ${db.name}`);
