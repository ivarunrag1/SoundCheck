import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb, listComposers, listTracks } from "@/lib/db";
import { listOrdersForProject, priceSummary } from "@/lib/orders";
import { PRICE_TABLE } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { durationForLines, permissionCovers, usesFromLines } from "@/lib/rules";
import { confirmUsesAction, requestLicenceAction, runDiscoveryAction } from "../../actions";
import { SubmitButton, UsesEditor } from "../../components";

export const dynamic = "force-dynamic";

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const db = getDb();
  const project = getProject(db, id);
  if (!project) notFound();

  const tracks = new Map(listTracks(db).map((t) => [t.id, t]));
  const composers = new Map(listComposers(db).map((c) => [c.id, c]));
  const orders = listOrdersForProject(db, id);
  const d = project.discovery;
  const confirmed = project.mediaPlanConfirmedAt ? project.mediaPlan : null;
  const uses = confirmed ? usesFromLines(confirmed) : [];
  let duration: string | null = null;
  try {
    duration = confirmed ? `${durationForLines(confirmed)} months` : null;
  } catch (err) {
    duration = err instanceof Error ? err.message : null;
  }

  // Plain-code check: does the composer's permission cover every confirmed use?
  const coverage = (trackId: string) => {
    const track = tracks.get(trackId);
    const composer = track && composers.get(track.composerId);
    if (!composer) return { ok: false, reason: "Unknown track" };
    for (const u of uses) {
      const c = permissionCovers(composer.permission, u);
      if (!c.ok) return c;
    }
    return { ok: true as const };
  };

  const shortlistIds = d?.shortlist.map((s) => s.trackId) ?? [];
  const otherTracks = [...tracks.values()].filter((t) => !shortlistIds.includes(t.id));

  return (
    <>
      <p className="crumbs">
        <Link href="/">Campaigns</Link> /
      </p>
      <h1>{project.name}</h1>
      <p className="muted">{project.agencyName}</p>
      {error && <p className="error">{error}</p>}

      <section className="grid2">
        <div className="panel">
          <h3>Brief</h3>
          <p className="pre">{project.brief}</p>
          <h3>Video</h3>
          <p>{project.videoPath ? project.videoPath.split("/").pop() : <span className="muted">None attached</span>}</p>
        </div>
        <div className="panel">
          <h3>Media plan (as supplied)</h3>
          <p className="pre">{project.mediaPlanText || <span className="muted">Empty</span>}</p>
        </div>
      </section>

      <h2>1. Discovery</h2>
      <form action={runDiscoveryAction} className="row">
        <input type="hidden" name="projectId" value={project.id} />
        <SubmitButton pendingText="Discovery agent is reading the campaign…">{d ? "Run discovery again" : "Run discovery agent"}</SubmitButton>
        <span className="muted">Reads the brief and media plan, lists the uses and shortlists catalogue tracks. Never quotes a price.</span>
      </form>
      {d && (
        <div className="panel agent">
          <div className="agent-label">Discovery agent</div>
          <p className="pre">{d.summary}</p>
          {d.notes.length > 0 && (
            <>
              <strong>Not mapped to a licensable use</strong>
              <ul>
                {d.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <h2>2. Check the list of uses</h2>
      <p className="notice">
        The licence check relies on the media plan you supply. It cannot see where a video is published later. Check these uses
        carefully: the licence covers only what you confirm here.
      </p>
      {confirmed && (
        <p className="ok">
          Confirmed {new Date(project.mediaPlanConfirmedAt!).toLocaleString()}: {uses.length} use(s), licence duration {duration}.
        </p>
      )}
      {!confirmed && !d?.proposedLines.length && <p className="muted">Run discovery to propose the uses, or add them yourself.</p>}
      {!confirmed && d?.proposedLines.length ? <p className="muted">Proposed by the discovery agent. Not confirmed yet.</p> : null}
      <UsesEditor
        key={`${d?.ranAt ?? ""}|${project.mediaPlanConfirmedAt ?? ""}`}
        projectId={project.id}
        initial={confirmed ?? d?.proposedLines ?? []}
        action={confirmUsesAction}
      />

      <h2>3. Pick a track</h2>
      {!confirmed && <p className="muted">Confirm the uses first. Each track is checked against them.</p>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Track</th>
              <th>Why</th>
              <th>Preview</th>
              <th>Permission</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {[...(d?.shortlist ?? []).map((s) => ({ id: s.trackId, reason: s.reason })), ...otherTracks.map((t) => ({ id: t.id, reason: "" }))].map(
              ({ id: trackId, reason }) => {
                const t = tracks.get(trackId);
                if (!t) return null;
                const c = composers.get(t.composerId)!;
                const cov = confirmed ? coverage(trackId) : null;
                return (
                  <tr key={trackId} className={reason ? "shortlisted" : undefined}>
                    <td>
                      <strong>{t.title}</strong>
                      <div className="muted">
                        {c.name} · {t.mood}
                      </div>
                    </td>
                    <td>{reason ? reason : <span className="muted">Not shortlisted</span>}</td>
                    <td>
                      <audio controls preload="none" src={`/api/tracks/${t.id}/preview`} />
                    </td>
                    <td>
                      {cov === null ? (
                        <span className="muted">{c.permission.channels.map((ch) => PRICE_TABLE[ch].label).join(", ")}</span>
                      ) : cov.ok ? (
                        <span className="ok-text">Covers all uses</span>
                      ) : (
                        <span className="bad-text">{"reason" in cov ? cov.reason : ""}</span>
                      )}
                    </td>
                    <td>
                      <form action={requestLicenceAction}>
                        <input type="hidden" name="projectId" value={project.id} />
                        <input type="hidden" name="trackId" value={t.id} />
                        <SubmitButton className="small" pendingText="…">
                          Request licence
                        </SubmitButton>
                      </form>
                    </td>
                  </tr>
                );
              },
            )}
          </tbody>
        </table>
      </div>

      <h2>Orders</h2>
      {orders.length === 0 ? (
        <p className="empty">No orders yet.</p>
      ) : (
        <ul className="cards">
          {orders.map((o) => (
            <li key={o.id}>
              <Link href={`/orders/${o.id}`}>{tracks.get(o.trackId)?.title}</Link> <span className={`pill ${o.status}`}>{o.status}</span>
              <div className="muted">
                {o.uses.map((u) => `${PRICE_TABLE[u.channel].label} ${u.territory}`).join(", ")} · {o.durationMonths} months ·{" "}
                {priceSummary(o)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
