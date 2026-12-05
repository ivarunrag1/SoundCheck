"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import type { Channel, MediaPlanLine } from "@/lib/types";

export function SubmitButton({ children, pendingText, className }: { children: React.ReactNode; pendingText?: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={className}>
      {pending ? (pendingText ?? "Working…") : children}
    </button>
  );
}

const CHANNEL_OPTIONS: { value: Channel; label: string }[] = [
  { value: "youtube_ad", label: "YouTube ad" },
  { value: "social_ad", label: "Social ad" },
  { value: "web_video", label: "Web video" },
  { value: "ctv", label: "Connected TV" },
  { value: "tv", label: "TV" },
  { value: "film", label: "Film" },
];

// The user reviews, edits and confirms the list of uses before anything uses it.
export function UsesEditor({ projectId, initial, action }: { projectId: string; initial: MediaPlanLine[]; action: (form: FormData) => void }) {
  const [lines, setLines] = useState<MediaPlanLine[]>(initial);
  const update = (i: number, patch: Partial<MediaPlanLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <form action={action}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Channel</th>
              <th>Territory</th>
              <th>Start</th>
              <th>End</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  <select value={l.channel} onChange={(e) => update(i, { channel: e.target.value as Channel })}>
                    {CHANNEL_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    value={l.territory}
                    onChange={(e) => update(i, { territory: e.target.value.toUpperCase() })}
                    size={6}
                    aria-label="Territory"
                    title="Country code like DE, or EU, or WORLD"
                  />
                </td>
                <td>
                  <input type="date" value={l.startDate} onChange={(e) => update(i, { startDate: e.target.value })} />
                </td>
                <td>
                  <input type="date" value={l.endDate} onChange={(e) => update(i, { endDate: e.target.value })} />
                </td>
                <td>
                  <button type="button" className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row">
        <button
          type="button"
          className="secondary"
          onClick={() => setLines([...lines, { channel: "youtube_ad", territory: "", startDate: today, endDate: today }])}
        >
          Add use
        </button>
        <SubmitButton>Confirm uses</SubmitButton>
      </div>
    </form>
  );
}

// After Checkout, the order is paid only when the verified webhook arrives. Refresh until it does.
export function PaymentWatcher({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => {
      setLeft(left - 2);
      router.refresh();
    }, 2000);
    return () => clearTimeout(t);
  }, [left, router]);
  return left > 0 ? (
    <p className="notice">Payment submitted. Waiting for Stripe to confirm it…</p>
  ) : (
    <p className="error">
      Stripe has not confirmed the payment yet. Check that <code>stripe listen</code> is running, then reload this page.
    </p>
  );
}
