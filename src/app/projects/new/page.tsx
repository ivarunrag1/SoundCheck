import { blobEnabled } from "@/lib/storage";
import { NewCampaignForm } from "./form";
import { Crumbs, PageHeader } from "../../ui";

export const dynamic = "force-dynamic";

export default async function NewProject({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <>
      <Crumbs items={[{ href: "/", label: "Campaigns" }]} />
      <PageHeader eyebrow="New campaign" title="Set up the campaign folder" meta="Everything the agents need to find a track and list the uses." />
      {error && <p className="error">{error}</p>}

      <div className="layout">
        <NewCampaignForm directUpload={blobEnabled()} />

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
