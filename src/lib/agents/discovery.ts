// Discovery agent: reads the project, turns the media plan into a list of uses, and shortlists
// catalogue tracks. It never quotes a price and has no web access. Its output is a proposal the
// user confirms before anything else uses it.

import { z } from "zod";
import { getDb, listComposers, listTracks, logEvent, type DB } from "../db";
import { now } from "../ids";
import { getProject, saveDiscovery, validateLine } from "../projects";
import { permissionCovers } from "../rules";
import { CHANNELS, type DiscoveryResult, type MediaPlanLine } from "../types";
import { defineTool, runAgent, type AgentTool } from "./runtime";

const lineSchema = z.object({
  channel: z.enum(CHANNELS),
  territory: z.string().describe('ISO 3166 alpha-2 country code (e.g. "DE"), or "EU" or "WORLD"'),
  startDate: z.string().describe("YYYY-MM-DD"),
  endDate: z.string().describe("YYYY-MM-DD"),
});
const useSchema = z.object({ channel: z.enum(CHANNELS), territory: z.string() });

const SYSTEM = `You are the discovery agent for a music licensing service. Small advertising agencies outside India license music by Indian composers from our catalogue.

Your job for one project:
1. Read the project with read_project.
2. Turn the user's media plan into licensable uses and save them with propose_uses. One line per channel and territory, with start and end dates.
   Channels: youtube_ad (YouTube ads, pre-roll, bumpers), social_ad (paid Meta, Instagram, TikTok ads), web_video (organic video on the brand's own site or channels), ctv (connected TV: streaming ads on Roku, Hulu, YouTube on TV and similar), tv (linear broadcast TV), film.
   Territories: ISO 3166 alpha-2 country codes (DE, FR, US). Use "EU" only when the plan says EU-wide, and "WORLD" only for worldwide.
   Only include what the media plan says. Do not add uses it does not mention. If a date is missing, ask nothing; use today as the start and note the assumption.
   Put anything you cannot map (billboards, radio, unclear items) in notes.
3. Search the catalogue with search_catalogue, passing the uses, and shortlist up to 3 tracks with shortlist_tracks. Only shortlist tracks whose composer permission covers every use. Give a one-sentence reason tied to the brief.

Rules: you never quote, estimate or discuss prices. You only use our catalogue; you cannot search the web. The user will review and confirm the uses before anything is licensed.

Finish with a short plain summary for the user (3 sentences at most): what uses you found, any notes, and which tracks you shortlisted.`;

export function discoveryTools(db: DB, projectId: string, state: { lines: MediaPlanLine[]; notes: string[]; shortlist: DiscoveryResult["shortlist"] }): AgentTool[] {
  return [
    defineTool({
      name: "read_project",
      description: "Read this project: name, agency, brief, the media plan text the user supplied, and the attached video file name.",
      schema: z.object({}),
      run: async () => {
        const p = (await getProject(db, projectId))!;
        return {
          name: p.name,
          agency: p.agencyName,
          brief: p.brief,
          mediaPlanText: p.mediaPlanText,
          video: p.videoPath ? { fileName: p.videoPath.split("/").pop() } : null,
          today: now().slice(0, 10),
        };
      },
    }),
    defineTool({
      name: "search_catalogue",
      description:
        "Search our catalogue. Returns every track with composer, mood, tags and BPM, ranked by keyword match. If uses are given, each track says whether its composer's permission covers each use.",
      schema: z.object({
        keywords: z.array(z.string()).describe("Mood or style words from the brief"),
        uses: z.array(useSchema).describe("Uses to check composer permission against"),
      }),
      run: async ({ keywords, uses }) => {
        const composers = new Map((await listComposers(db)).map((c) => [c.id, c]));
        const words = keywords.map((k) => k.toLowerCase());
        return (await listTracks(db))
          .map((t) => {
            const c = composers.get(t.composerId)!;
            const haystack = [t.title, t.mood, ...t.tags].join(" ").toLowerCase();
            const score = words.filter((w) => haystack.includes(w)).length;
            const coverage = uses.map((u) => {
              const check = permissionCovers(c.permission, u);
              return { ...u, covered: check.ok, reason: check.ok ? undefined : check.reason };
            });
            return {
              trackId: t.id,
              title: t.title,
              composer: `${c.name} (${c.city})`,
              mood: t.mood,
              tags: t.tags,
              bpm: t.bpm,
              score,
              coversAllUses: coverage.every((x) => x.covered),
              coverage,
            };
          })
          .sort((a, b) => b.score - a.score);
      },
    }),
    defineTool({
      name: "propose_uses",
      description: "Save the list of uses you extracted from the media plan, and notes for anything you could not map. Replaces any earlier proposal.",
      schema: z.object({ lines: z.array(lineSchema), notes: z.array(z.string()) }),
      run: ({ lines, notes }) => {
        const errors = lines.map((l, i) => ({ i, err: validateLine(l) })).filter((x) => x.err);
        if (errors.length) throw new Error(errors.map((e) => `Line ${e.i + 1}: ${e.err}`).join("; "));
        state.lines = lines;
        state.notes = notes;
        return { saved: lines.length };
      },
    }),
    defineTool({
      name: "shortlist_tracks",
      description: "Save up to 3 shortlisted tracks, each with a one-sentence reason. Replaces any earlier shortlist.",
      schema: z.object({ picks: z.array(z.object({ trackId: z.string(), reason: z.string() })).max(3) }),
      run: async ({ picks }) => {
        const ids = new Set((await listTracks(db)).map((t) => t.id));
        const unknown = picks.filter((p) => !ids.has(p.trackId));
        if (unknown.length) throw new Error(`Unknown track: ${unknown.map((p) => p.trackId).join(", ")}`);
        state.shortlist = picks;
        return { saved: picks.length };
      },
    }),
  ];
}

export async function runDiscovery(projectId: string, dbIn?: DB): Promise<DiscoveryResult> {
  const db = dbIn ?? (await getDb());
  const project = await getProject(db, projectId);
  if (!project) throw new Error("Project not found");
  const state = { lines: [] as MediaPlanLine[], notes: [] as string[], shortlist: [] as DiscoveryResult["shortlist"] };

  const result = await runAgent({
    system: SYSTEM,
    tools: discoveryTools(db, projectId, state),
    messages: [{ role: "user", content: `Run discovery for project ${projectId}.` }],
    effort: "medium",
  });

  const discovery: DiscoveryResult = {
    proposedLines: state.lines,
    notes: state.notes,
    shortlist: state.shortlist,
    summary: result.text,
    ranAt: now(),
  };
  await saveDiscovery(db, projectId, discovery);
  await logEvent(db, null, "discovery_run", { projectId, trace: result.trace, stopReason: result.stopReason });
  return discovery;
}

const EXTRACT_SYSTEM = `You are the discovery agent for a music licensing service. The user changed the media plan for a campaign that already has a track. Your only job is to turn the media plan into licensable uses.

1. Read the project with read_project.
2. Save the uses with propose_uses. One line per channel and territory, with start and end dates.
   Channels: youtube_ad (YouTube ads, pre-roll, bumpers), social_ad (paid Meta, Instagram, TikTok ads), web_video (organic video on the brand's own site or channels), ctv (connected TV: streaming ads on Roku, Hulu, YouTube on TV and similar), tv (linear broadcast TV), film.
   Territories: ISO 3166 alpha-2 country codes (DE, FR, US). Use "EU" only when the plan says EU-wide, and "WORLD" only for worldwide.
   Only include what the media plan says. If a date is missing, use today as the start and note the assumption. Put anything you cannot map in notes.

You do not decide what is covered; plain code compares the uses with the licences after the user confirms them. Never discuss prices.
Finish with one or two plain sentences for the user: the uses you found and any notes.`;

// Re-extracts uses after the media plan changed. Keeps the earlier shortlist.
export async function runUseExtraction(projectId: string, dbIn?: DB): Promise<DiscoveryResult> {
  const db = dbIn ?? (await getDb());
  const project = await getProject(db, projectId);
  if (!project) throw new Error("Project not found");
  const state = { lines: [] as MediaPlanLine[], notes: [] as string[], shortlist: project.discovery?.shortlist ?? [] };
  const tools = discoveryTools(db, projectId, state).filter((t) => t.name === "read_project" || t.name === "propose_uses");

  const result = await runAgent({
    system: EXTRACT_SYSTEM,
    tools,
    messages: [{ role: "user", content: `The media plan for project ${projectId} changed. Extract the uses.` }],
    effort: "medium",
  });

  const discovery: DiscoveryResult = { proposedLines: state.lines, notes: state.notes, shortlist: state.shortlist, summary: result.text, ranAt: now() };
  await saveDiscovery(db, projectId, discovery);
  await logEvent(db, null, "use_extraction_run", { projectId, trace: result.trace, stopReason: result.stopReason });
  return discovery;
}
