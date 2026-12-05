// Licence verification page: anyone with the licence number can check what it covers.

import Link from "next/link";
import { notFound } from "next/navigation";
import { getComposer, getDb, getTrack } from "@/lib/db";
import { getOrder } from "@/lib/orders";
import { PRICE_TABLE, dollars } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { getLicence, licencePeriod } from "@/lib/release";

export const dynamic = "force-dynamic";

export default async function LicencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  const licence = getLicence(db, id);
  if (!licence) notFound();
  const order = getOrder(db, licence.orderId)!;
  const project = getProject(db, licence.projectId)!;
  const track = getTrack(db, licence.trackId)!;
  const composer = getComposer(db, track.composerId)!;
  const period = licencePeriod(licence, licence.issuedAt.slice(0, 10));
  const today = new Date().toISOString().slice(0, 10);
  const state = today < period.start ? "Not started yet" : today > period.end ? "Expired" : "Active";

  return (
    <>
      <p className="crumbs">
        <Link href="/">Campaigns</Link> / <Link href={`/projects/${project.id}`}>{project.name}</Link> /
      </p>
      <div className="row">
        <h1>Licence {licence.id}</h1>
        <span className={`pill ${state === "Expired" ? "" : "released"}`}>{state}</span>
      </div>
      <p className="ok">Valid licence issued {new Date(licence.issuedAt).toLocaleString()} after verified payment.</p>

      <section className="grid2">
        <div className="panel">
          <h3>What it covers</h3>
          <dl className="record">
            <dt>Track</dt>
            <dd>
              {track.title} — {composer.name}
            </dd>
            <dt>Uses</dt>
            <dd>{licence.terms.uses.map((u) => `${PRICE_TABLE[u.channel].label} in ${u.territory}`).join(", ")}</dd>
            <dt>Period</dt>
            <dd>
              {period.start} to {period.end} ({licence.terms.durationMonths} months)
            </dd>
            <dt>Exclusive</dt>
            <dd>{licence.terms.exclusive ? "Yes" : "No"}</dd>
            <dt>Licensee</dt>
            <dd>{order.buyerName}</dd>
            <dt>Fee</dt>
            <dd>{dollars(licence.terms.priceCents)}</dd>
          </dl>
        </div>
        <div className="panel">
          <h3>Downloads</h3>
          <p>
            <a className="button" href={`/licences/${licence.id}/track`}>
              Download track (WAV)
            </a>
          </p>
          <p>
            <a href={`/licences/${licence.id}/certificate`} target="_blank" rel="noreferrer">
              View certificate (PDF)
            </a>{" "}
            · <a href={`/licences/${licence.id}/certificate?download`}>Download</a>
          </p>
        </div>
      </section>
      <p className="notice">
        This licence covers only the uses listed, from the media plan the licensee confirmed. It cannot see where the video is
        later published.
      </p>
    </>
  );
}
