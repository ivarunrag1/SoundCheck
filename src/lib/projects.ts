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

export async function createProject(
  db: DB,
  input: { name: string; agencyName: string; brief: string; mediaPlanText: string; videoPath?: string | null },
): Promise<Project> {
  const name = input.name.trim();
  const agencyName = input.agencyName.trim();
  if (!name || !agencyName || !input.brief.trim()) throw new Error("Name, agency and brief are required");
  const id = newId("prj");
  await db.run(
    `INSERT INTO projects (id, name, agency_name, brief, video_path, media_plan_text, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, name, agencyName, input.brief.trim(), input.videoPath ?? null, input.mediaPlanText.trim(), now()],
  );
  return (await getProject(db, id))!;
}

export async function getProject(db: DB, id: string): Promise<Project | null> {
  const r = await db.one<ProjectRow>("SELECT * FROM projects WHERE id = $1", [id]);
  return r ? fromRow(r) : null;
}

export async function listProjects(db: DB): Promise<Project[]> {
  return (await db.query<ProjectRow>("SELECT * FROM projects ORDER BY created_at DESC")).map(fromRow);
}

export async function setVideoPath(db: DB, id: string, videoPath: string): Promise<void> {
  await db.run("UPDATE projects SET video_path = $1 WHERE id = $2", [videoPath, id]);
}

export async function updateMediaPlanText(db: DB, id: string, text: string): Promise<void> {
  if (!text.trim()) throw new Error("The media plan is empty");
  await db.run("UPDATE projects SET media_plan_text = $1 WHERE id = $2", [text.trim(), id]);
}

export async function saveDiscovery(db: DB, id: string, result: DiscoveryResult): Promise<void> {
  await db.run("UPDATE projects SET discovery_json = $1 WHERE id = $2", [JSON.stringify(result), id]);
}

export function validateLine(l: MediaPlanLine): string | null {
  if (!CHANNELS.includes(l.channel)) return `Unknown channel: ${l.channel}`;
  if (!isValidTerritory(l.territory)) return `Unknown territory: ${l.territory}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(l.endDate)) return "Dates must be YYYY-MM-DD";
  if (l.endDate < l.startDate) return "End date is before start date";
  return null;
}

// The user confirms the list of uses. Only confirmed lines are used for orders and the coverage check.
export async function confirmMediaPlan(db: DB, id: string, lines: MediaPlanLine[]): Promise<void> {
  if (lines.length === 0) throw new Error("Confirm at least one use");
  for (const l of lines) {
    const err = validateLine(l);
    if (err) throw new Error(err);
  }
  await db.run("UPDATE projects SET media_plan_json = $1, media_plan_confirmed_at = $2 WHERE id = $3", [JSON.stringify(lines), now(), id]);
}

// A repeat agency has at least one released licence on an earlier project.
export async function isRepeatAgency(db: DB, agencyName: string): Promise<boolean> {
  const row = await db.one(
    `SELECT 1 FROM orders o JOIN projects p ON p.id = o.project_id
     WHERE lower(p.agency_name) = lower($1) AND o.status = 'released' LIMIT 1`,
    [agencyName.trim()],
  );
  return row !== undefined;
}
