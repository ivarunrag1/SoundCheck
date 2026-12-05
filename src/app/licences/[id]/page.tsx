// Licence verification page: anyone with the licence number can check what it covers.

import Link from "next/link";
import { notFound } from "next/navigation";
import { getComposer, getDb, getTrack } from "@/lib/db";
import { channelLabel, dateRange, dateTime, shortDate, territoryName } from "@/lib/format";
import { getOrder } from "@/lib/orders";
import { dollars } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { getLicence, licencePeriod } from "@/lib/release";
import { exerciseStepAction } from "../../actions";
import { SubmitButton } from "../../components";
import { Crumbs, KeyValues } from "../../ui";

export const dynamic = "force-dynamic";

export default async function LicencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const licence = await getLicence(db, id);
  if (!licence) notFound();
  const order = (await getOrder(db, licence.orderId))!;
  const project = (await getProject(db, licence.projectId))!;
  const track = (await getTrack(db, licence.trackId))!;
  const composer = (await getComposer(db, track.composerId))!;
  const period = licencePeriod(licence, licence.issuedAt.slice(0, 10));
  const today = new Date().toISOString().slice(0, 10);
  const ladder = licence.terms.ladder;
  const stepOrders = new Map(
    (
      await db.query<{ ladder_ref: string; id: string; status: string }>(
        "SELECT ladder_ref, id, status FROM orders WHERE ladder_ref LIKE $1 AND status <> 'cancelled'",
        [`${licence.id}:%`],
      )
    ).map((r) => [r.ladder_ref.split(":").slice(1).join(":"), r]),
  );
  const optionsOpen = !!ladder && today <= ladder.optionsUntil;
  const state = today < period.start ? { label: "Starts later", tone: "offered" } : today > period.end ? { label: "Expired", tone: "cancelled" } : { label: "Active", tone: "released" };

  return (
    <>
      <Crumbs items={[{ href: "/", label: "Campaigns" }, { href: `/projects/${project.id}`, label: project.name }]} />

      <article className="certificate">
        <div className="cert-head">
          <div>
            <div className="eyebrow">Music synchronisation licence</div>
            <h1>{track.title}</h1>
            <div className="muted">
              by {composer.name}, {composer.city}
            </div>
          </div>
          <div className="cert-badge">
            <span className={`pill ${state.tone}`}>{state.label}</span>
            <span className="hint">Verified · issued after confirmed payment</span>
          </div>
        </div>

        <div className="cert-period">
          <span className="hint">Licence period</span>
          <strong>{dateRange(period.start, period.end)}</strong>
          <span className="hint">{licence.terms.durationMonths} months · {licence.terms.exclusive ? "exclusive" : "non-exclusive"}</span>
        </div>

        <div className="cert-uses">
          <span className="hint">Licensed uses</span>
          <ul>
            {licence.terms.uses.map((u) => (
              <li key={`${u.channel}|${u.territory}`}>
                <strong>{channelLabel(u.channel)}</strong>
                <span>{territoryName(u.territory)}</span>
              </li>
            ))}
          </ul>
        </div>

        {ladder && (
          <div className="cert-options">
            <div className="row spread">
              <span className="hint">Pre-agreed options · step deal</span>
              <span className="hint">{optionsOpen ? `Valid until ${shortDate(ladder.optionsUntil)}` : `Expired ${shortDate(ladder.optionsUntil)}`}</span>
            </div>
            <ul className="ladder-list big">
              {ladder.steps.map((step) => {
                const o = stepOrders.get(step.id);
                return (
                  <li key={step.id}>
                    <span>{step.label}</span>
                    <strong>{dollars(step.priceCents)}</strong>
                    {o ? (
                      <Link href={`/orders/${o.id}`} className="small">
                        {o.status === "released" ? "Licensed" : "In progress"} →
                      </Link>
                    ) : optionsOpen ? (
                      <form action={exerciseStepAction}>
                        <input type="hidden" name="licenceId" value={licence.id} />
                        <input type="hidden" name="stepId" value={step.id} />
                        <input type="hidden" name="from" value={`/licences/${licence.id}`} />
                        <SubmitButton className="small secondary" pendingText="…">
                          Use
                        </SubmitButton>
                      </form>
                    ) : (
                      <span className="hint">Expired</span>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="hint">Prices were locked when the licence was accepted. Using one creates an upgrade at that price, with nothing to negotiate.</p>
          </div>
        )}

        <KeyValues
          rows={[
            ["Licence number", <code key="id">{licence.id}</code>],
            ["Licensee", order.buyerName ?? "—"],
            ["Campaign", `${project.name} (${project.agencyName})`],
            ["Fee", order.kind === "credit" ? "1 licence credit" : dollars(licence.terms.priceCents)],
            ["Issued", dateTime(licence.issuedAt)],
            ["Composer permission", composer.permission.documentRef],
          ]}
        />

        <div className="row cert-actions">
          <a className="button" href={`/licences/${licence.id}/track`}>
            Download track (WAV)
          </a>
          <a className="button secondary-link" href={`/licences/${licence.id}/certificate`} target="_blank" rel="noreferrer">
            View certificate (PDF)
          </a>
          <a href={`/licences/${licence.id}/certificate?download`}>Download PDF</a>
          <Link href={`/orders/${order.id}`}>Order</Link>
        </div>
      </article>

      <p className="notice">
        This licence covers only the uses listed, from the media plan the licensee confirmed. It cannot see where the video is later
        published.
      </p>
    </>
  );
}
