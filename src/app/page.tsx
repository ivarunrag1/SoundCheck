import Link from "next/link";
import { checkCoverage } from "@/lib/coverage";
import { getDb, type DB } from "@/lib/db";
import { listOrdersForProject } from "@/lib/orders";
import { listProjects } from "@/lib/projects";
import { listLicencesForProject } from "@/lib/release";
import type { Project } from "@/lib/types";

export const dynamic = "force-dynamic";

// The one thing each campaign needs next, in plain words.
async function campaignState(p: Project, db: DB): Promise<{ label: string; tone: string }> {
  const licences = await listLicencesForProject(db, p.id);
  if (licences.length) {
    const gaps = (await checkCoverage(db, p.id)).reduce((n, r) => n + r.gaps, 0);
    return gaps ? { label: `${gaps} gap${gaps > 1 ? "s" : ""} to cover`, tone: "gap" } : { label: "Fully covered", tone: "released" };
  }
  const orders = await listOrdersForProject(db, p.id);
  if (orders.some((o) => o.status === "pending_human")) return { label: "Awaiting approval", tone: "pending_human" };
  if (orders.length) return { label: "Order in progress", tone: "offered" };
  if (p.mediaPlanConfirmedAt) return { label: "Choose a track", tone: "" };
  if (p.discovery) return { label: "Confirm uses", tone: "" };
  return { label: "Run discovery", tone: "" };
}

export default async function Home() {
  const db = await getDb();
  const projects = await listProjects(db);
  const states = await Promise.all(projects.map((p) => campaignState(p, db)));
  return (
    <>
      <section className="hero">
        <h1>
          Clear the track <span className="gradient-text">before you publish.</span>
        </h1>
        <p className="lede">
          Find music from Indian composers, license exactly where your campaign runs, and close any gap in one payment when the media
          plan changes.
        </p>
        <Link className="button" href="/projects/new">
          Start a campaign
        </Link>
        <ol className="steps">
          <li>
            <strong>Drop in the brief</strong>Brief, video and media plan in one folder.
          </li>
          <li>
            <strong>Agents do the legwork</strong>Tracks found, uses listed, price offered.
          </li>
          <li>
            <strong>You approve, then pay</strong>Nothing is charged without your yes.
          </li>
          <li>
            <strong>Licence, then cover gaps</strong>Plan changed? We check it and offer an upgrade.
          </li>
        </ol>
      </section>

      <div className="section-head">
        <h2>Your campaigns</h2>
        {projects.length > 0 && (
          <Link className="button secondary-link small-link" href="/projects/new">
            New campaign
          </Link>
        )}
      </div>
      {projects.length === 0 ? (
        <p className="empty">No campaigns yet. Start one to find a track and license it.</p>
      ) : (
        <ul className="campaign-grid">
          {projects.map((p, i) => {
            const s = states[i];
            return (
              <li key={p.id}>
                <Link href={`/projects/${p.id}`} className="campaign-card">
                  <span className="eyebrow">{p.agencyName}</span>
                  <strong>{p.name}</strong>
                  <span className="campaign-foot">
                    <span className="hint">{p.mediaPlanConfirmedAt ? `${p.mediaPlan.length} uses` : "Uses not confirmed"}</span>
                    <span className={`pill ${s.tone}`}>{s.label}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
