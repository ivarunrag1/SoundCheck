import Link from "next/link";
import { getDb } from "@/lib/db";
import { listProjects } from "@/lib/projects";

export const dynamic = "force-dynamic";

export default function Home() {
  const projects = listProjects(getDb());
  return (
    <>
      <div className="row spread">
        <div>
          <h1>Campaigns</h1>
          <p className="muted">Each campaign folder holds a brief, a video and a media plan.</p>
        </div>
        <Link className="button" href="/projects/new">
          New campaign
        </Link>
      </div>
      {projects.length === 0 ? (
        <p className="empty">No campaigns yet. Create one to find a track and license it.</p>
      ) : (
        <ul className="cards">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/projects/${p.id}`}>
                <strong>{p.name}</strong>
              </Link>
              <div className="muted">
                {p.agencyName} · {p.mediaPlanConfirmedAt ? `${p.mediaPlan.length} confirmed uses` : "uses not confirmed"}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
