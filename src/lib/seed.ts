// Loads the sample catalogue: composers, tracks and their generated test-tone audio.
// Safe to run again; it never touches projects, orders or licences.

import { COMPOSERS, TRACKS } from "./catalogue";
import type { DB } from "./db";
import { fileExists, putFile } from "./storage";
import { renderTone } from "./tones";

export async function seedCatalogue(db: DB, opts: { onlyIfEmpty?: boolean } = {}): Promise<number> {
  if (opts.onlyIfEmpty) {
    const row = await db.one<{ n: number }>("SELECT count(*)::int AS n FROM tracks");
    if (row && row.n > 0) return 0;
  }
  for (const c of COMPOSERS) {
    await db.run(
      `INSERT INTO composers (id, name, city, permission_json, ladder_json) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, city = EXCLUDED.city, permission_json = EXCLUDED.permission_json,
         ladder_json = EXCLUDED.ladder_json`,
      [c.id, c.name, c.city, JSON.stringify(c.permission), JSON.stringify(c.ladder)],
    );
  }
  for (const t of TRACKS) {
    const pathname = `tracks/${t.id}.wav`;
    // Audio is uploaded once; reruns keep what is already stored.
    if (!(await fileExists(pathname))) await putFile(pathname, renderTone(t.recipe, t.bpm, t.durationSec), "audio/wav");
    await db.run(
      `INSERT INTO tracks (id, composer_id, title, mood, tags_json, bpm, duration_sec, file_path) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET composer_id = EXCLUDED.composer_id, title = EXCLUDED.title, mood = EXCLUDED.mood,
         tags_json = EXCLUDED.tags_json, bpm = EXCLUDED.bpm, duration_sec = EXCLUDED.duration_sec, file_path = EXCLUDED.file_path`,
      [t.id, t.composerId, t.title, t.mood, JSON.stringify(t.tags), t.bpm, t.durationSec, pathname],
    );
  }
  return TRACKS.length;
}
