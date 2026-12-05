import Link from "next/link";
import { getDb } from "@/lib/db";
import { listProjects } from "@/lib/projects";

export const dynamic = "force-dynamic";

export default function Home() {
  const projects = listProjects(getDb());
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

      <div className="row spread">
        <h2>Your campaigns</h2>
        {projects.length > 0 && (
          <Link className="button secondary-link" href="/projects/new">
            New campaign
          </Link>
        )}
      </div>
      {projects.length === 0 ? (
        <p className="empty">No campaigns yet. Start one to find a track and license it.</p>
      ) : (
        <ul className="cards">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/projects/${p.id}`}>{p.name}</Link>
              <div className="muted small">
                {p.agencyName} · {p.mediaPlanConfirmedAt ? `${p.mediaPlan.length} confirmed uses` : "uses not confirmed"}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
