"use server";

import fs from "node:fs";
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
import { createUpgradeOrder } from "@/lib/upgrades";
import { appUrl, getStripe } from "@/lib/stripe";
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

export async function createProjectAction(form: FormData) {
  const db = getDb();
  let id: string;
  try {
    const project = createProject(db, {
      name: str(form, "name"),
      agencyName: str(form, "agencyName"),
      brief: str(form, "brief"),
      mediaPlanText: str(form, "mediaPlanText"),
    });
    id = project.id;
    const video = form.get("video");
    if (video instanceof File && video.size > 0) {
      const dir = path.join(process.cwd(), "storage", "videos");
      fs.mkdirSync(dir, { recursive: true });
      const safeName = `${id}-${path.basename(video.name).replace(/[^\w.-]/g, "_")}`;
      fs.writeFileSync(path.join(dir, safeName), Buffer.from(await video.arrayBuffer()));
      setVideoPath(db, id, `storage/videos/${safeName}`);
    }
  } catch (err) {
    back("/projects/new", err instanceof Error ? err.message : String(err));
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
    confirmMediaPlan(getDb(), projectId, lines);
  } catch (err) {
    back(`/projects/${projectId}`, err instanceof Error ? err.message : String(err));
  }
  back(`/projects/${projectId}`);
}

export async function requestLicenceAction(form: FormData) {
  const db = getDb();
  const projectId = str(form, "projectId");
  let orderId: string;
  try {
    const project = getProject(db, projectId);
    if (!project) throw new Error("Project not found");
    if (!project.mediaPlanConfirmedAt) throw new Error("Confirm the list of uses first");
    const order = createDraftOrder(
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
    back(`/projects/${projectId}`, err instanceof Error ? err.message : String(err));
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
    acceptOrder(getDb(), orderId, str(form, "buyerName"), {
      line1: str(form, "line1"),
      line2: str(form, "line2") || undefined,
      city: str(form, "city"),
      postalCode: str(form, "postalCode") || undefined,
      country: str(form, "country").trim().toUpperCase(),
    });
  } catch (err) {
    back(`/orders/${orderId}`, err instanceof Error ? err.message : String(err));
  }
  back(`/orders/${orderId}`);
}

export async function payAction(form: FormData) {
  const orderId = str(form, "orderId");
  let url: string;
  try {
    url = await startCheckout(getDb(), getStripe(), orderId, appUrl());
  } catch (err) {
    back(`/orders/${orderId}`, err instanceof Error ? err.message : String(err));
  }
  redirect(url);
}

// Runs the same release checks the webhook runs. Useful when a release was blocked and fixed,
// or for orders paid before the release service existed. It cannot bypass any check.
export async function releaseAction(form: FormData) {
  const orderId = str(form, "orderId");
  const db = getDb();
  const result = releaseOrder(db, orderId);
  if (!result.ok) back(`/orders/${orderId}`, `Release blocked: ${result.failures.join("; ")}`);
  await ensureCertificate(db, result.licence.id);
  back(`/orders/${orderId}`);
}

// The media plan changed: save the new text and have the agent extract the uses again.
// Nothing is compared until the user confirms the new list.
export async function updateMediaPlanAction(form: FormData) {
  const projectId = str(form, "projectId");
  try {
    updateMediaPlanText(getDb(), projectId, str(form, "mediaPlanText"));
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
    orderId = createUpgradeOrder(getDb(), projectId, str(form, "trackId")).order.id;
  } catch (err) {
    back(`/projects/${projectId}`, err instanceof Error ? err.message : String(err));
  }
  redirect(`/orders/${orderId}`);
}

// A person acting for the composer approves or declines a TV, film, exclusive or political order.
export async function humanDecisionAction(form: FormData) {
  const orderId = str(form, "orderId");
  const approver = str(form, "approver");
  const note = str(form, "note");
  const decision = str(form, "decision");
  const dollarsText = str(form, "price").replace(/[$,\s]/g, "");
  const result =
    decision === "decline"
      ? declineByHuman(getDb(), orderId, approver, note)
      : approveByHuman(getDb(), orderId, Math.round(Number(dollarsText) * 100), approver, note);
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
    setAgencyBilling(getDb(), agencyId, str(form, "billingName"), addressFrom(form));
    url = await startSubscriptionCheckout(getDb(), getStripe(), agencyId, appUrl());
  } catch (err) {
    back(`/agencies/${agencyId}`, err instanceof Error ? err.message : String(err));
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
  const db = getDb();
  try {
    if (form.get("approve") !== "on") throw new Error("Tick the box to approve using one licence credit");
    acceptWithCredit(db, orderId, str(form, "buyerName"), addressFrom(form));
  } catch (err) {
    back(`/orders/${orderId}`, err instanceof Error ? err.message : String(err));
  }
  const result = releaseOrder(db, orderId);
  if (!result.ok) back(`/orders/${orderId}`, `Release blocked: ${result.failures.join("; ")}`);
  await ensureCertificate(db, result.licence.id);
  back(`/orders/${orderId}`);
}
