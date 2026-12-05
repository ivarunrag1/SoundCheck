"use server";

import path from "node:path";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { runAccountTurn } from "@/lib/agents/account";
import { runDiscovery, runUseExtraction } from "@/lib/agents/discovery";
import { runNegotiationTurn } from "@/lib/agents/negotiation";
import { agentErrorMessage } from "@/lib/agents/runtime";
import { startCheckout, startSubscriptionCheckout } from "@/lib/billing";
import { acceptWithCredit, setAgencyBilling } from "@/lib/credits";
import { ensureCertificate } from "@/lib/certificate";
import { releaseOrder } from "@/lib/release";
import { acceptOrder, approveByHuman, createDraftOrder, declineByHuman } from "@/lib/orders";
import { createUpgradeOrder, exerciseStep } from "@/lib/upgrades";
import { appUrl, getStripe } from "@/lib/stripe";
import { putFile } from "@/lib/storage";
import { confirmMediaPlan, createProject, getProject, setVideoPath, updateMediaPlanText } from "@/lib/projects";
import { durationForLines, usesFromLines } from "@/lib/rules";
import type { MediaPlanLine } from "@/lib/types";

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
}

function back(pathname: string, error?: string): never {
  redirect(error ? `${pathname}?error=${encodeURIComponent(error)}` : pathname);
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function createProjectAction(form: FormData) {
  let id: string;
  try {
    const db = await getDb();
    const project = await createProject(db, {
      name: str(form, "name"),
      agencyName: str(form, "agencyName"),
      brief: str(form, "brief"),
      mediaPlanText: str(form, "mediaPlanText"),
    });
    id = project.id;
    // On Vercel the browser uploads the video straight to Blob and sends its pathname.
    const uploaded = str(form, "videoPath");
    const video = form.get("video");
    if (uploaded.startsWith("videos/")) {
      await setVideoPath(db, id, uploaded);
    } else if (video instanceof File && video.size > 0) {
      const pathname = `videos/${id}-${path.basename(video.name).replace(/[^\w.-]/g, "_")}`;
      await putFile(pathname, new Uint8Array(await video.arrayBuffer()), video.type || "application/octet-stream");
      await setVideoPath(db, id, pathname);
    }
  } catch (err) {
    back("/projects/new", message(err));
  }
  redirect(`/projects/${id}`);
}

export async function runDiscoveryAction(form: FormData) {
  const projectId = str(form, "projectId");
  try {
    await runDiscovery(projectId);
  } catch (err) {
    back(`/projects/${projectId}`, agentErrorMessage(err));
  }
  revalidatePath(`/projects/${projectId}`);
  back(`/projects/${projectId}`);
}

export async function confirmUsesAction(form: FormData) {
  const projectId = str(form, "projectId");
  try {
    const lines = JSON.parse(str(form, "lines")) as MediaPlanLine[];
    await confirmMediaPlan(await getDb(), projectId, lines);
  } catch (err) {
    back(`/projects/${projectId}`, message(err));
  }
  back(`/projects/${projectId}`);
}

export async function requestLicenceAction(form: FormData) {
  const projectId = str(form, "projectId");
  let orderId: string;
  try {
    const db = await getDb();
    const project = await getProject(db, projectId);
    if (!project) throw new Error("Project not found");
    if (!project.mediaPlanConfirmedAt) throw new Error("Confirm the list of uses first");
    const order = await createDraftOrder(
      db,
      {
        projectId,
        trackId: str(form, "trackId"),
        uses: usesFromLines(project.mediaPlan),
        durationMonths: durationForLines(project.mediaPlan),
        startDate: project.mediaPlan.map((l) => l.startDate).sort()[0],
      },
      "user",
    );
    orderId = order.id;
  } catch (err) {
    back(`/projects/${projectId}`, message(err));
  }
  redirect(`/orders/${orderId}`);
}

export async function negotiateAction(form: FormData) {
  const orderId = str(form, "orderId");
  try {
    await runNegotiationTurn(orderId, str(form, "message"));
  } catch (err) {
    back(`/orders/${orderId}`, agentErrorMessage(err));
  }
  revalidatePath(`/orders/${orderId}`);
  back(`/orders/${orderId}`);
}

export async function acceptOrderAction(form: FormData) {
  const orderId = str(form, "orderId");
  try {
    if (form.get("approve") !== "on") throw new Error("Tick the box to approve the price and terms");
    await acceptOrder(await getDb(), orderId, str(form, "buyerName"), addressFrom(form));
  } catch (err) {
    back(`/orders/${orderId}`, message(err));
  }
  back(`/orders/${orderId}`);
}

export async function payAction(form: FormData) {
  const orderId = str(form, "orderId");
  let url: string;
  try {
    url = await startCheckout(await getDb(), getStripe(), orderId, appUrl());
  } catch (err) {
    back(`/orders/${orderId}`, message(err));
  }
  redirect(url);
}

// Runs the same release checks the webhook runs. Useful when a release was blocked and fixed,
// or for orders paid before the release service existed. It cannot bypass any check.
export async function releaseAction(form: FormData) {
  const orderId = str(form, "orderId");
  const db = await getDb();
  const result = await releaseOrder(db, orderId);
  if (!result.ok) back(`/orders/${orderId}`, `Release blocked: ${result.failures.join("; ")}`);
  await ensureCertificate(db, result.licence.id);
  back(`/orders/${orderId}`);
}

// The media plan changed: save the new text and have the agent extract the uses again.
// Nothing is compared until the user confirms the new list.
export async function updateMediaPlanAction(form: FormData) {
  const projectId = str(form, "projectId");
  try {
    await updateMediaPlanText(await getDb(), projectId, str(form, "mediaPlanText"));
    await runUseExtraction(projectId);
  } catch (err) {
    back(`/projects/${projectId}`, agentErrorMessage(err));
  }
  back(`/projects/${projectId}#uses`);
}

// Coverage found gaps: create one upgrade order for the gaps the composer permits.
export async function upgradeAction(form: FormData) {
  const projectId = str(form, "projectId");
  let orderId: string;
  try {
    orderId = (await createUpgradeOrder(await getDb(), projectId, str(form, "trackId"))).order.id;
  } catch (err) {
    back(`/projects/${projectId}`, message(err));
  }
  redirect(`/orders/${orderId}`);
}

// A person acting for the composer approves or declines a TV, film, exclusive or political order.
export async function humanDecisionAction(form: FormData) {
  const orderId = str(form, "orderId");
  const approver = str(form, "approver");
  const note = str(form, "note");
  const db = await getDb();
  const dollarsText = str(form, "price").replace(/[$,\s]/g, "");
  const result =
    str(form, "decision") === "decline"
      ? await declineByHuman(db, orderId, approver, note)
      : await approveByHuman(db, orderId, Math.round(Number(dollarsText) * 100), approver, note);
  if (!result.ok) back(`/orders/${orderId}`, result.reason);
  back(`/orders/${orderId}`);
}

function addressFrom(form: FormData) {
  return {
    line1: str(form, "line1"),
    line2: str(form, "line2") || undefined,
    city: str(form, "city"),
    postalCode: str(form, "postalCode") || undefined,
    country: str(form, "country").trim().toUpperCase(),
  };
}

// Saves the agency's billing details (needed for recurring export payments) and opens subscription Checkout.
export async function subscribeAction(form: FormData) {
  const agencyId = str(form, "agencyId");
  let url: string;
  try {
    const db = await getDb();
    await setAgencyBilling(db, agencyId, str(form, "billingName"), addressFrom(form));
    url = await startSubscriptionCheckout(db, getStripe(), agencyId, appUrl());
  } catch (err) {
    back(`/agencies/${agencyId}`, message(err));
  }
  redirect(url);
}

export async function accountMessageAction(form: FormData) {
  const agencyId = str(form, "agencyId");
  try {
    await runAccountTurn(agencyId, str(form, "message"));
  } catch (err) {
    back(`/agencies/${agencyId}`, agentErrorMessage(err));
  }
  revalidatePath(`/agencies/${agencyId}`);
  back(`/agencies/${agencyId}`);
}

// The buyer approves spending one credit. The release service re-checks subscription, coverage
// and balance, then deducts the credit and issues the licence in one transaction.
export async function useCreditAction(form: FormData) {
  const orderId = str(form, "orderId");
  const db = await getDb();
  try {
    if (form.get("approve") !== "on") throw new Error("Tick the box to approve using one licence credit");
    await acceptWithCredit(db, orderId, str(form, "buyerName"), addressFrom(form));
  } catch (err) {
    back(`/orders/${orderId}`, message(err));
  }
  const result = await releaseOrder(db, orderId);
  if (!result.ok) back(`/orders/${orderId}`, `Release blocked: ${result.failures.join("; ")}`);
  await ensureCertificate(db, result.licence.id);
  back(`/orders/${orderId}`);
}

// Uses a pre-agreed step from a licence's ladder: an upgrade order at the locked price, ready to accept.
export async function exerciseStepAction(form: FormData) {
  const from = str(form, "from") || "/";
  const r = await exerciseStep(await getDb(), str(form, "licenceId"), str(form, "stepId"), "buyer");
  if (!r.ok) back(from, r.reason);
  redirect(`/orders/${r.order.id}`);
}
