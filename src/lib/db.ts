// Database access. Neon Postgres when DATABASE_URL is set (production on Vercel); otherwise
// PGlite, an in-process Postgres, stored in ./data/pglite for local development. Tests use an
// in-memory PGlite. Both speak the same SQL with $1-style parameters.

import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import type { Pool, PoolClient } from "@neondatabase/serverless";
import { SCHEMA } from "./schema";
import type { Composer, Track } from "./types";

export interface DB {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  // Runs a statement and returns the number of rows it changed.
  run(sql: string, params?: unknown[]): Promise<number>;
  // Runs fn in one transaction. Nested calls join the outer transaction.
  tx<T>(fn: (db: DB) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
}

type Runner = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; changed: number }>;
  exec: (sql: string) => Promise<void>;
};

function makeDb(runner: Runner, tx: DB["tx"] | null): DB {
  const db: DB = {
    query: async <T,>(sql: string, params?: unknown[]) => (await runner.query(sql, params)).rows as T[],
    one: async <T,>(sql: string, params?: unknown[]) => (await runner.query(sql, params)).rows[0] as T | undefined,
    run: async (sql, params) => (await runner.query(sql, params)).changed,
    exec: (sql) => runner.exec(sql),
    tx: tx ?? ((fn) => fn(db)),
  };
  return db;
}

export function pgliteDb(pg: PGlite): DB {
  const runnerFor = (q: Pick<PGlite, "query" | "exec">): Runner => ({
    query: async (sql, params) => {
      const r = await q.query(sql, params as unknown[]);
      return { rows: r.rows, changed: r.affectedRows ?? 0 };
    },
    exec: async (sql) => {
      await q.exec(sql);
    },
  });
  return makeDb(runnerFor(pg), (fn) => pg.transaction((t) => fn(makeDb(runnerFor(t), null))));
}

export function neonDb(pool: Pool): DB {
  const runnerFor = (q: Pool | PoolClient): Runner => ({
    query: async (sql, params) => {
      const r = await q.query(sql, params as unknown[]);
      return { rows: r.rows, changed: r.rowCount ?? 0 };
    },
    exec: async (sql) => {
      await q.query(sql);
    },
  });
  return makeDb(runnerFor(pool), async (fn) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(makeDb(runnerFor(client), null));
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  });
}

export async function applySchema(db: DB): Promise<void> {
  await db.exec(SCHEMA);
}

let shared: Promise<DB> | null = null;

async function open(): Promise<DB> {
  if (process.env.DATABASE_URL) {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, idleTimeoutMillis: 10_000 });
    // An idle connection dropped between requests surfaces here; without a listener it would crash the function.
    pool.on("error", (err: Error) => console.error("Postgres pool error:", err.message));
    return neonDb(pool);
  }
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL is not set. Connect a Neon database to this Vercel project.");
  }
  // Local development: a persistent PGlite, set up and seeded on first use.
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), "data", "pglite");
  fs.mkdirSync(dir, { recursive: true });
  const db = pgliteDb(new PGlite(dir));
  await applySchema(db);
  const { seedCatalogue } = await import("./seed");
  await seedCatalogue(db, { onlyIfEmpty: true });
  return db;
}

// App-wide connection, opened lazily so `next build` never needs a database.
export function getDb(): Promise<DB> {
  if (!shared) shared = open().catch((err) => {
    shared = null;
    throw err;
  });
  return shared;
}

interface TrackRow {
  id: string;
  composer_id: string;
  title: string;
  mood: string;
  tags_json: string;
  bpm: number;
  duration_sec: number;
  file_path: string;
}

const trackFromRow = (r: TrackRow): Track => ({
  id: r.id,
  composerId: r.composer_id,
  title: r.title,
  mood: r.mood,
  tags: JSON.parse(r.tags_json),
  bpm: r.bpm,
  durationSec: r.duration_sec,
  filePath: r.file_path,
});

interface ComposerRow {
  id: string;
  name: string;
  city: string;
  permission_json: string;
  ladder_json: string | null;
}

const composerFromRow = (r: ComposerRow): Composer => ({
  id: r.id,
  name: r.name,
  city: r.city,
  permission: JSON.parse(r.permission_json),
  ladder: r.ladder_json ? JSON.parse(r.ladder_json) : { steps: [], factor: 1 },
});

export async function listComposers(db: DB): Promise<Composer[]> {
  return (await db.query<ComposerRow>("SELECT * FROM composers ORDER BY name")).map(composerFromRow);
}

export async function getComposer(db: DB, id: string): Promise<Composer | null> {
  const r = await db.one<ComposerRow>("SELECT * FROM composers WHERE id = $1", [id]);
  return r ? composerFromRow(r) : null;
}

export async function listTracks(db: DB): Promise<Track[]> {
  return (await db.query<TrackRow>("SELECT * FROM tracks ORDER BY title")).map(trackFromRow);
}

export async function getTrack(db: DB, id: string): Promise<Track | null> {
  const r = await db.one<TrackRow>("SELECT * FROM tracks WHERE id = $1", [id]);
  return r ? trackFromRow(r) : null;
}

export async function logEvent(db: DB, orderId: string | null, kind: string, detail: unknown): Promise<void> {
  await db.run("INSERT INTO event_log (order_id, kind, detail_json, created_at) VALUES ($1, $2, $3, $4)", [
    orderId,
    kind,
    JSON.stringify(detail),
    new Date().toISOString(),
  ]);
}
