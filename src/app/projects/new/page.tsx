import { createProjectAction } from "../../actions";
import { SubmitButton } from "../../components";
import { Crumbs, PageHeader } from "../../ui";

export default async function NewProject({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <>
      <Crumbs items={[{ href: "/", label: "Campaigns" }]} />
      <PageHeader eyebrow="New campaign" title="Set up the campaign folder" meta="Everything the agents need to find a track and list the uses." />
      {error && <p className="error">{error}</p>}

      <div className="layout">
        <form action={createProjectAction} className="panel stack main-col form-panel">
          <div className="form-row">
            <label className="grow">
              Campaign name
              <input name="name" required placeholder="Spring city-break campaign" />
            </label>
            <label className="grow">
              Agency
              <input name="agencyName" required placeholder="Northwind Creative" />
            </label>
          </div>
          <label>
            Brief
            <textarea name="brief" required rows={4} placeholder="30-second travel ad for a rail operator. Upbeat, warm, modern." />
          </label>
          <label>
            Media plan <span className="hint">paste it as you have it</span>
            <textarea
              name="mediaPlanText"
              required
              rows={5}
              placeholder={"YouTube pre-roll, Germany, 1 March to 31 May 2027\nInstagram and TikTok ads, Germany and Austria, March–April 2027"}
            />
          </label>
          <label>
            Video <span className="hint">optional</span>
            <input name="video" type="file" accept="video/*" />
          </label>
          <div>
            <SubmitButton pendingText="Creating…">Create campaign</SubmitButton>
          </div>
        </form>

        <aside className="side-col">
          <section className="panel summary">
            <h3>What happens next</h3>
            <ol className="mini-steps">
              <li>The discovery agent turns your media plan into a list of uses and shortlists tracks.</li>
              <li>You check and confirm the uses. The licence covers only what you confirm.</li>
              <li>Pick a track, get an offer, approve it, then pay.</li>
            </ol>
            <p className="hint">The agents see the video&apos;s file name only; they do not watch it. The check relies on the media plan you supply.</p>
          </section>
        </aside>
      </div>
    </>
  );
}
