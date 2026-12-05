import { createProjectAction } from "../../actions";
import { SubmitButton } from "../../components";

export default async function NewProject({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <>
      <h1>New campaign</h1>
      {error && <p className="error">{error}</p>}
      <form action={createProjectAction} className="stack">
        <label>
          Campaign name
          <input name="name" required placeholder="Spring city-break campaign" />
        </label>
        <label>
          Agency
          <input name="agencyName" required placeholder="Northwind Creative" />
        </label>
        <label>
          Brief
          <textarea name="brief" required rows={4} placeholder="30-second travel ad for a rail operator. Upbeat, warm, modern." />
        </label>
        <label>
          Media plan
          <textarea
            name="mediaPlanText"
            required
            rows={5}
            placeholder={"YouTube pre-roll, Germany, 1 March to 31 May 2027\nInstagram and TikTok ads, Germany and Austria, March–April 2027"}
          />
          <span className="hint">Paste it as you have it. The discovery agent turns it into a list of uses for you to check.</span>
        </label>
        <label>
          Video (optional)
          <input name="video" type="file" accept="video/*" />
          <span className="hint">Stored with the campaign. The agents see its file name only; they do not watch it.</span>
        </label>
        <div>
          <SubmitButton pendingText="Creating…">Create campaign</SubmitButton>
        </div>
      </form>
    </>
  );
}
