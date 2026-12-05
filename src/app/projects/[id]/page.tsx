import Link from "next/link";
import { notFound } from "next/navigation";
import { checkCoverage } from "@/lib/coverage";
import { getDb, listComposers, listTracks } from "@/lib/db";
import { channelLabel, dateRange, dateTime, territoryName } from "@/lib/format";
import { licenceEndDate, listOrdersForProject } from "@/lib/orders";
import { dollars } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { licencePeriod, listLicencesForProject } from "@/lib/release";
import { durationForLines, permissionCovers, usesFromLines } from "@/lib/rules";
import type { Track } from "@/lib/types";
import { confirmUsesAction, exerciseStepAction, requestLicenceAction, runDiscoveryAction, updateMediaPlanAction, upgradeAction } from "../../actions";
import { SubmitButton, UsesEditor } from "../../components";
import { Crumbs, PageHeader, StatusPill, Step, Timeline, UseChips, type StepState } from "../../ui";

export const dynamic = "force-dynamic";
// Agent calls (discovery, negotiation, account) can take a minute; give server actions room.
export const maxDuration = 120;

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const db = await getDb();
  const project = await getProject(db, id);
  if (!project) notFound();

  const tracks = new Map((await listTracks(db)).map((t) => [t.id, t]));
  const composers = new Map((await listComposers(db)).map((c) => [c.id, c]));
  const orders = await listOrdersForProject(db, id);
  const d = project.discovery;
  const confirmed = project.mediaPlanConfirmedAt ? project.mediaPlan : null;
  const uses = confirmed ? usesFromLines(confirmed) : [];
  let duration: string | null = null;
  try {
    duration = confirmed ? `${durationForLines(confirmed)} months` : null;
  } catch (err) {
    duration = err instanceof Error ? err.message : null;
  }
  // A proposal newer than the confirmed list waits for the user to confirm it.
  const pending = !!d?.proposedLines.length && (!project.mediaPlanConfirmedAt || d.ranAt > project.mediaPlanConfirmedAt);
  const licences = await listLicencesForProject(db, id);
  const coverageReports = await checkCoverage(db, id);
  const totalGaps = coverageReports.reduce((n, r) => n + r.gaps, 0);

  // Plain-code check: does the composer's permission cover every confirmed use?
  const permission = (t: Track) => {
    const composer = composers.get(t.composerId);
    if (!composer) return { ok: false as const, reason: "Unknown composer" };
    for (const u of uses) {
      const c = permissionCovers(composer.permission, u);
      if (!c.ok) return c;
    }
    return { ok: true as const };
  };

  const shortlist = (d?.shortlist ?? []).map((s) => ({ track: tracks.get(s.trackId), reason: s.reason })).filter((s) => s.track);
  const otherTracks = [...tracks.values()].filter((t) => !shortlist.some((s) => s.track!.id === t.id));

  const discoveryState: StepState = d ? "done" : "current";
  const usesState: StepState = pending ? "review" : confirmed ? "done" : d ? "current" : "todo";
  const trackState: StepState = orders.length ? "done" : confirmed && !pending ? "current" : "todo";
  const progress = licences.length ? 4 : orders.length ? 3 : confirmed ? 2 : d ? 1 : 0;

  const RequestButton = ({ trackId, primary }: { trackId: string; primary?: boolean }) => (
    <form action={requestLicenceAction}>
      <input type="hidden" name="projectId" value={project.id} />
      <input type="hidden" name="trackId" value={trackId} />
      <SubmitButton className={primary ? "small" : "small secondary"} pendingText="…">
        Request licence
      </SubmitButton>
    </form>
  );

  return (
    <>
      <Crumbs items={[{ href: "/", label: "Campaigns" }]} />
      <PageHeader
        eyebrow={project.agencyName}
        title={project.name}
        meta={
          <>
            {confirmed ? `${uses.length} confirmed use${uses.length === 1 ? "" : "s"}` : "Uses not confirmed"} · {licences.length} licence
            {licences.length === 1 ? "" : "s"}
            {licences.length > 0 && (totalGaps ? <span className="pill gap">{totalGaps} gap{totalGaps > 1 ? "s" : ""}</span> : <span className="pill released">Fully covered</span>)}
          </>
        }
        actions={
          <Link className="button secondary-link" href={`/agencies/open?name=${encodeURIComponent(project.agencyName)}`}>
            Agency account
          </Link>
        }
      />
      {error && <p className="error">{error}</p>}
      <Timeline steps={["Discover", "Confirm uses", "Choose track", "Licensed"]} current={progress} />

      <div className="layout">
        <div className="main-col">
          {licences.length > 0 && (
            <section className="panel coverage">
              <div className="panel-head">
                <h2>Licence coverage</h2>
                <span className="hint">Plain-code check of your confirmed media plan against licences held</span>
              </div>
              {pending && <p className="notice small">A newer list of uses is waiting for you to confirm it below. Coverage updates once you do.</p>}

              {coverageReports.map((report) => (
                <div key={report.trackId} className="coverage-track">
                  <div className="row spread">
                    <h3>{tracks.get(report.trackId)?.title}</h3>
                    {report.gaps === 0 ? <span className="pill released">All uses covered</span> : <span className="pill gap">{report.gaps} gap{report.gaps > 1 ? "s" : ""}</span>}
                  </div>
                  <ul className="coverage-list">
                    {report.lines.map((c, i) => (
                      <li key={i} className={c.covered ? "covered" : "gap"}>
                        <span className="cov-icon">{c.covered ? "✓" : "!"}</span>
                        <div className="cov-main">
                          <strong>{channelLabel(c.line.channel)}</strong> · {territoryName(c.line.territory)}
                          <div className="hint">{dateRange(c.line.startDate, c.line.endDate)}</div>
                        </div>
                        <div className="cov-detail">
                          {c.covered ? (
                            <span className="ok-text">Covered</span>
                          ) : (
                            <>
                              <span className="bad-text">{c.reason}</span>
                              {c.licensable && !c.licensable.ok && <div className="hint">Not licensable for this track: {c.licensable.reason}</div>}
                              {c.option && !pending && (
                                <div className="option-offer">
                                  <span className="option-tag">Pre-agreed</span>
                                  <span className="small">
                                    {c.option.step.label} · <strong>{dollars(c.option.step.priceCents)}</strong>
                                  </span>
                                  {c.option.pendingOrderId ? (
                                    <Link href={`/orders/${c.option.pendingOrderId}`} className="small">
                                      Order in progress →
                                    </Link>
                                  ) : (
                                    <form action={exerciseStepAction}>
                                      <input type="hidden" name="licenceId" value={c.option.licenceId} />
                                      <input type="hidden" name="stepId" value={c.option.step.id} />
                                      <input type="hidden" name="from" value={`/projects/${project.id}`} />
                                      <SubmitButton className="small" pendingText="…">
                                        Use pre-agreed price
                                      </SubmitButton>
                                    </form>
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {report.gapsWithOption > 0 && !pending && (
                    <p className="hint">
                      Pre-agreed prices were locked when you accepted your licence: no negotiation, cleared as soon as you pay.
                    </p>
                  )}
                  {report.gaps - report.gapsWithOption > 0 && !pending && (
                    <form action={upgradeAction} className="row upgrade">
                      <input type="hidden" name="projectId" value={project.id} />
                      <input type="hidden" name="trackId" value={report.trackId} />
                      <SubmitButton pendingText="Creating upgrade…">
                        {(() => {
                          const n = report.gaps - report.gapsWithOption;
                          const other = report.gapsWithOption > 0 ? "other " : "";
                          return n === 1 ? `Upgrade to cover the ${other}gap` : `Upgrade to cover ${n} ${other}gaps`;
                        })()}
                      </SubmitButton>
                      <span className="hint">
                        {report.gapsWithOption > 0 ? "For gaps without a pre-agreed price. " : ""}One new order for the missing uses only. Your licence stays as it is.
                      </span>
                    </form>
                  )}
                </div>
              ))}

              <h3 className="sub">Licences held</h3>
              <ul className="licence-list">
                {licences.map((l) => {
                  const p = licencePeriod(l, l.issuedAt.slice(0, 10));
                  return (
                    <li key={l.id}>
                      <Link href={`/licences/${l.id}`} className="lic-id">
                        {l.id}
                      </Link>
                      <span className="muted small">{tracks.get(l.trackId)?.title}</span>
                      <UseChips uses={l.terms.uses} />
                      <span className="hint">{dateRange(p.start, p.end)}</span>
                    </li>
                  );
                })}
              </ul>

              <details className="plan-change">
                <summary>
                  <strong>Media plan changed?</strong> <span className="muted">Paste the new plan to check it against your licences.</span>
                </summary>
                <form action={updateMediaPlanAction} className="stack">
                  <input type="hidden" name="projectId" value={project.id} />
                  <textarea name="mediaPlanText" rows={5} required defaultValue={project.mediaPlanText} />
                  <div className="row">
                    <SubmitButton pendingText="Reading the new plan…">Save and extract uses</SubmitButton>
                    <span className="hint">The agent only lists the uses. You confirm them, then plain code checks coverage.</span>
                  </div>
                </form>
              </details>
            </section>
          )}

          <Step
            n={1}
            title="Discover"
            state={discoveryState}
            summary={
              d ? (
                <div className="agent-note">
                  <div className="agent-label">Discovery agent · {dateTime(d.ranAt)}</div>
                  <p className="pre">{d.summary}</p>
                  {d.notes.length > 0 && (
                    <ul className="notes">
                      {d.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="muted">The discovery agent reads the brief and media plan, lists the uses and shortlists tracks. It never quotes a price.</p>
              )
            }
          >
            <form action={runDiscoveryAction}>
              <input type="hidden" name="projectId" value={project.id} />
              <SubmitButton className={d ? "small secondary" : undefined} pendingText="Reading the campaign…">
                {d ? "Run discovery again" : "Run discovery agent"}
              </SubmitButton>
            </form>
          </Step>

          <Step
            id="uses"
            n={2}
            title="Confirm the uses"
            state={usesState}
            summary={
              usesState === "done" ? (
                <>
                  <table className="compact">
                    <thead>
                      <tr>
                        <th>Channel</th>
                        <th>Territory</th>
                        <th>Dates</th>
                      </tr>
                    </thead>
                    <tbody>
                      {confirmed!.map((l, i) => (
                        <tr key={i}>
                          <td>{channelLabel(l.channel)}</td>
                          <td>{territoryName(l.territory)}</td>
                          <td>{dateRange(l.startDate, l.endDate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="hint">
                    Confirmed {dateTime(project.mediaPlanConfirmedAt!)} · licence duration {duration}
                  </p>
                </>
              ) : (
                <p className="notice small">
                  The licence covers only what you confirm here, and relies on the media plan you supply. It cannot see where a video is
                  published later.
                  {pending && " These uses were proposed by the discovery agent and are not confirmed yet."}
                </p>
              )
            }
          >
            {usesState === "done" ? (
              <details>
                <summary className="link-summary">Edit uses</summary>
                <UsesEditor key={`c|${project.mediaPlanConfirmedAt}`} projectId={project.id} initial={confirmed!} action={confirmUsesAction} />
              </details>
            ) : usesState !== "todo" || !d ? (
              <UsesEditor
                key={`${d?.ranAt ?? ""}|${project.mediaPlanConfirmedAt ?? ""}`}
                projectId={project.id}
                initial={pending ? d!.proposedLines : (confirmed ?? [])}
                action={confirmUsesAction}
              />
            ) : null}
          </Step>

          <Step
            n={3}
            title="Choose a track"
            state={trackState}
            summary={!confirmed ? <p className="muted">Confirm the uses first. Each track is checked against the composer&apos;s permission.</p> : undefined}
          >
            {shortlist.length > 0 && (
              <div className="track-grid">
                {shortlist.map(({ track: t, reason }) => {
                  const c = composers.get(t!.composerId)!;
                  const perm = confirmed ? permission(t!) : null;
                  return (
                    <article key={t!.id} className="track-card">
                      <div className="track-top">
                        <div>
                          <h3>{t!.title}</h3>
                          <div className="hint">
                            {c.name} · {c.city}
                          </div>
                        </div>
                        <span className="bpm">{t!.bpm} BPM</span>
                      </div>
                      <div className="chips">
                        <span className="chip mood">{t!.mood}</span>
                        {t!.tags.map((tag) => (
                          <span key={tag} className="chip">
                            {tag}
                          </span>
                        ))}
                      </div>
                      <p className="reason">{reason}</p>
                      <audio controls preload="none" src={`/api/tracks/${t!.id}/preview`} />
                      <div className="track-foot">
                        {perm === null ? <span className="hint">Confirm uses to check</span> : perm.ok ? <span className="ok-text small">✓ Composer permits all uses</span> : <span className="bad-text small">{perm.reason}</span>}
                        {confirmed && <RequestButton trackId={t!.id} primary />}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            <details className="more-tracks" open={shortlist.length === 0}>
              <summary className="link-summary">{shortlist.length ? "More from the catalogue" : "Catalogue"} ({otherTracks.length})</summary>
              <table className="compact">
                <tbody>
                  {otherTracks.map((t) => {
                    const c = composers.get(t.composerId)!;
                    const perm = confirmed ? permission(t) : null;
                    return (
                      <tr key={t.id}>
                        <td>
                          <strong>{t.title}</strong>
                          <div className="hint">
                            {c.name} · {t.mood}
                          </div>
                        </td>
                        <td>
                          <audio controls preload="none" src={`/api/tracks/${t.id}/preview`} />
                        </td>
                        <td className="small">{perm === null ? "" : perm.ok ? <span className="ok-text">✓ Permitted</span> : <span className="bad-text">{perm.reason}</span>}</td>
                        <td className="num">{confirmed && <RequestButton trackId={t.id} />}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </details>
          </Step>

          {orders.length > 0 && (
            <section className="panel">
              <div className="panel-head">
                <h2>Orders</h2>
              </div>
              <div className="table-wrap flat">
                <table>
                  <thead>
                    <tr>
                      <th>Track</th>
                      <th>Uses</th>
                      <th>Period</th>
                      <th className="num">Price</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => (
                      <tr key={o.id} className="clickable">
                        <td>
                          <Link href={`/orders/${o.id}`}>{tracks.get(o.trackId)?.title}</Link>
                          {o.kind !== "one_off" && <div className="hint">{o.kind === "upgrade" ? "Upgrade" : "Credit"}</div>}
                        </td>
                        <td>
                          <UseChips uses={o.uses} />
                        </td>
                        <td className="small">{o.startDate ? dateRange(o.startDate, licenceEndDate(o.startDate, o.durationMonths)) : `${o.durationMonths} months`}</td>
                        <td className="num">{o.priceCents === null ? <span className="hint">—</span> : dollars(o.priceCents)}</td>
                        <td>
                          <StatusPill status={o.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        <aside className="side-col">
          <section className="panel summary sticky">
            <h3>Brief</h3>
            <p className="pre small">{project.brief}</p>
            <h3>Media plan</h3>
            <p className="pre small muted">{project.mediaPlanText || "Empty"}</p>
            <h3>Video</h3>
            <p className="small">{project.videoPath ? project.videoPath.split("/").pop()?.replace(/^prj_[a-z0-9]+-/, "").replace(/-[A-Za-z0-9]{20,}(\.\w+)$/, "$1") : <span className="muted">None attached</span>}</p>
            {confirmed && (
              <>
                <h3>Confirmed uses</h3>
                <UseChips uses={uses} />
              </>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
