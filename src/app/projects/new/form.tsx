"use client";

import { useState } from "react";
import { upload } from "@vercel/blob/client";
import { createProjectAction } from "../../actions";
import { SubmitButton } from "../../components";

// With Vercel Blob connected, the video goes from the browser straight to Blob (server functions
// cap request bodies at about 4.5 MB); the form then sends only its stored path.
export function NewCampaignForm({ directUpload }: { directUpload: boolean }) {
  const [error, setError] = useState<string | null>(null);

  async function submit(form: FormData) {
    setError(null);
    const video = form.get("video");
    if (directUpload && video instanceof File && video.size > 0) {
      try {
        const blob = await upload(`videos/${video.name.replace(/[^\w.-]/g, "_")}`, video, {
          access: "private",
          handleUploadUrl: "/api/videos/upload",
        });
        form.set("videoPath", blob.pathname);
      } catch (err) {
        setError(`Video upload failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    if (directUpload) form.delete("video");
    await createProjectAction(form);
  }

  return (
    <form action={submit} className="panel stack main-col form-panel">
      {error && <p className="error">{error}</p>}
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
  );
}
