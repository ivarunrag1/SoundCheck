import type { DB } from "./db";
import { newId, now } from "./ids";
import { isValidTerritory } from "./rules";
import { CHANNELS } from "./types";
import type { DiscoveryResult, MediaPlanLine, Project } from "./types";

interface ProjectRow {
  id: string;
  name: string;
  agency_name: string;
  brief: string;
  video_path: string | null;
  media_plan_text: string;
  media_plan_json: string;
  media_plan_confirmed_at: string | null;
  discovery_json: string | null;
  created_at: string;
}

function fromRow(r: ProjectRow): Project {
  return {
    id: r.id,
    name: r.name,
    agencyName: r.agency_name,
    brief: r.brief,
    videoPath: r.video_path,
    mediaPlanText: r.media_plan_text,
    mediaPlan: JSON.parse(r.media_plan_json),
    mediaPlanConfirmedAt: r.media_plan_confirmed_at,
    discovery: r.discovery_json ? JSON.parse(r.discovery_json) : null,
    createdAt: r.created_at,
  };
}

export function createProject(
  db: DB,
  input: { name: string; agencyName: string; brief: string; mediaPlanText: string; videoPath?: string | null },
): Project {
  const name = input.name.trim();
  const agencyName = input.agencyName.trim();
  if (!name || !agencyName || !input.brief.trim()) throw new Error("Name, agency and brief are required");
  const id = newId("prj");
  db.prepare(
    `INSERT INTO projects (id, name, agency_name, brief, video_path, media_plan_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, name, agencyName, input.brief.trim(), input.videoPath ?? null, input.mediaPlanText.trim(), now());
  return getProject(db, id)!;
}

export function getProject(db: DB, id: string): Project | null {
  const r = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
  return r ? fromRow(r) : null;
}

export function listProjects(db: DB): Project[] {
  return (db.prepare("SELECT * FROM projects ORDER BY created_at DESC").all() as ProjectRow[]).map(fromRow);
}

export function setVideoPath(db: DB, id: string, videoPath: string): void {
  db.prepare("UPDATE projects SET video_path = ? WHERE id = ?").run(videoPath, id);
}

export function updateMediaPlanText(db: DB, id: string, text: string): void {
  if (!text.trim()) throw new Error("The media plan is empty");
  db.prepare("UPDATE projects SET media_plan_text = ? WHERE id = ?").run(text.trim(), id);
}

export function saveDiscovery(db: DB, id: string, result: DiscoveryResult): void {
  db.prepare("UPDATE projects SET discovery_json = ? WHERE id = ?").run(JSON.stringify(result), id);
}

export function validateLine(l: MediaPlanLine): string | null {
  if (!CHANNELS.includes(l.channel)) return `Unknown channel: ${l.channel}`;
  if (!isValidTerritory(l.territory)) return `Unknown territory: ${l.territory}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(l.endDate)) return "Dates must be YYYY-MM-DD";
  if (l.endDate < l.startDate) return "End date is before start date";
  return null;
}

// The user confirms the list of uses. Only confirmed lines are used for orders and the coverage check.
export function confirmMediaPlan(db: DB, id: string, lines: MediaPlanLine[]): void {
  if (lines.length === 0) throw new Error("Confirm at least one use");
  for (const l of lines) {
    const err = validateLine(l);
    if (err) throw new Error(err);
  }
  db.prepare("UPDATE projects SET media_plan_json = ?, media_plan_confirmed_at = ? WHERE id = ?").run(
    JSON.stringify(lines),
    now(),
    id,
  );
}

// A repeat agency has at least one released licence on an earlier project.
export function isRepeatAgency(db: DB, agencyName: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 FROM orders o JOIN projects p ON p.id = o.project_id
       WHERE lower(p.agency_name) = lower(?) AND o.status = 'released' LIMIT 1`,
    )
    .get(agencyName.trim());
  return row !== undefined;
}
