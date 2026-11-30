"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createHash } from "crypto";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { findAgencyByIntakeToken, rotateIntakeLink } from "@/lib/intake/links";
import { allowedSelections, buildIntakeForm } from "@/lib/intake/form";
import { checkIntakeRateLimit, recordIntakeSubmission } from "@/lib/intake/rate-limit";
import { provisionProject, ProvisionError } from "@/lib/projects/provision";
import { setProjectFormAnswers } from "@/lib/onboarding/forms";
import { queueClientDriveFolder } from "@/lib/agencies/drive-folders";

// Public intake (spec §6.6). The agency always comes from the link's token,
// never from the form. A submission is only a request: the platform team
// approves it, which provisions the client and project.

const MAX_ANSWER_CHARS = 5_000;
const MAX_TOTAL_CHARS = 40_000;

export type SubmitIntakeResult =
  | { ok: true }
  | { ok: false; fieldErrors: Record<string, string> }
  | { ok: false; error: "rate_limited" | "invalid_link" };

/** The IP our proxy saw: the right-most X-Forwarded-For entry (left ones are client-supplied). */
async function clientIp(): Promise<string> {
  const h = await headers();
  const hops = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] ?? "";
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export async function submitIntake(
  token: string,
  payload: { offerings: string[]; answers: Record<string, unknown>; website2?: string }
): Promise<SubmitIntakeResult> {
  const agency = await findAgencyByIntakeToken(String(token ?? ""));
  if (!agency) return { ok: false, error: "invalid_link" };

  // Honeypot: bots fill the hidden field; they get the same "thanks" and nothing is kept.
  if (payload?.website2) return { ok: true };

  const linkKey = `link:${createHash("sha256").update(String(token)).digest("hex").slice(0, 32)}`;
  const ip = await clientIp();
  if (!(await checkIntakeRateLimit(linkKey, ip)).ok) return { ok: false, error: "rate_limited" };

  const posted = Array.isArray(payload?.offerings) ? payload.offerings.filter((o) => typeof o === "string") : [];
  const form = await buildIntakeForm(agency, posted);
  const raw = payload?.answers && typeof payload.answers === "object" ? payload.answers : {};

  // Keep only answers to questions on this form; check required ones and sizes.
  const answers: Record<string, unknown> = {};
  const fieldErrors: Record<string, string> = {};
  for (const group of form.groups) {
    for (const step of group.steps) {
      for (const field of step.fields) {
        const v = raw[field.key];
        const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
        if (empty) {
          if (field.required) fieldErrors[field.key] = "Required";
          continue;
        }
        if (JSON.stringify(v).length > MAX_ANSWER_CHARS) {
          fieldErrors[field.key] = "Too long";
          continue;
        }
        answers[field.key] = v;
      }
    }
  }
  if (JSON.stringify(answers).length > MAX_TOTAL_CHARS) fieldErrors._form = "Too long";
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  const businessName = str(answers.companyName);
  if (!businessName) return { ok: false, fieldErrors: { companyName: "Required" } };
  const email = str(answers.businessEmail)?.toLowerCase() ?? null;

  await prisma.intakeSubmission.create({
    data: {
      agencyId: agency.id,
      businessName,
      contactName: str(answers.clientName),
      contactEmail: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
      services: allowedSelections(agency, posted).map((s) => ({ code: s.code, packageKey: s.packageKey })),
      answers: answers as object,
    },
  });
  await recordIntakeSubmission(linkKey, ip);
  return { ok: true };
}

/** The form's questions for the offerings a visitor ticked (public, read-only). */
export async function loadIntakeForm(
  token: string,
  offerings: string[]
): Promise<{ ok: true; groups: Awaited<ReturnType<typeof buildIntakeForm>>["groups"] } | { ok: false }> {
  const agency = await findAgencyByIntakeToken(String(token ?? ""));
  if (!agency) return { ok: false };
  const posted = Array.isArray(offerings) ? offerings.filter((o) => typeof o === "string").slice(0, 20) : [];
  return { ok: true, groups: (await buildIntakeForm(agency, posted)).groups };
}

// ─── Team review ────────────────────────────────────────────────────────────

async function teamUserId(): Promise<string | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  return user && ["ADMIN", "MANAGER", "MEMBER"].includes(user.role) ? session.user.id : null;
}

export async function approveIntake(
  id: string
): Promise<{ ok: true; projectId: string } | { ok: false; duplicate: true } | { ok: false; error: string }> {
  const reviewer = await teamUserId();
  if (!reviewer) return { ok: false, error: "Forbidden" };

  const sub = await prisma.intakeSubmission.findUnique({ where: { id }, include: { agency: { select: { kind: true } } } });
  if (!sub) return { ok: false, error: "Not found" };
  if (sub.status !== "PENDING") return { ok: false, error: "Already reviewed" };

  const services = (Array.isArray(sub.services) ? sub.services : []) as { code: string; packageKey: string }[];
  let projectId: string;
  let clientAccountId: string | null;
  try {
    const result = await provisionProject({
      name: sub.businessName,
      ownerId: reviewer,
      clientEmail: sub.contactEmail,
      contactName: sub.contactName,
      services: services.map((s) => ({ code: s.code, package: s.packageKey })),
      agencyId: sub.agencyId,
      kind: "CLIENT",
    });
    projectId = result.data.projectId;
    clientAccountId = result.data.clientAccountId;
  } catch (e) {
    if (e instanceof ProvisionError && e.statusCode === 409) {
      // Belongs to another agency: keep it for the team, tell nobody else.
      await prisma.intakeSubmission.update({ where: { id }, data: { duplicateOfOtherAgency: true } });
      revalidatePath(`/admin/agencies/${sub.agencyId}`);
      return { ok: false, duplicate: true };
    }
    if (e instanceof ProvisionError) return { ok: false, error: e.message };
    throw e;
  }

  const answers = (sub.answers && typeof sub.answers === "object" ? sub.answers : {}) as Record<string, unknown>;
  if (Object.keys(answers).length > 0) {
    try {
      await setProjectFormAnswers(projectId, answers);
    } catch (err) {
      console.error("[intake] answers not written for", projectId, err);
    }
  }
  // Drive folders for agency clients need the platform's grey account (Task 6);
  // never the house agency's Drive. House clients keep today's folder.
  if (clientAccountId && sub.agency.kind === "HOUSE") queueClientDriveFolder(clientAccountId);

  await prisma.intakeSubmission.update({
    where: { id },
    data: { status: "APPROVED", projectId, reviewedById: reviewer, reviewedAt: new Date() },
  });
  revalidatePath(`/admin/agencies/${sub.agencyId}`);
  return { ok: true, projectId };
}

export async function rejectIntake(id: string, reason: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const reviewer = await teamUserId();
  if (!reviewer) return { ok: false, error: "Forbidden" };
  const sub = await prisma.intakeSubmission.findUnique({ where: { id }, select: { id: true, status: true, agencyId: true } });
  if (!sub) return { ok: false, error: "Not found" };
  if (sub.status !== "PENDING") return { ok: false, error: "Already reviewed" };
  await prisma.intakeSubmission.update({
    where: { id },
    data: { status: "REJECTED", rejectReason: String(reason ?? "").trim().slice(0, 500) || null, reviewedById: reviewer, reviewedAt: new Date() },
  });
  if (sub.agencyId) revalidatePath(`/admin/agencies/${sub.agencyId}`);
  return { ok: true };
}

export async function rotateAgencyIntakeLink(agencyId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!(await teamUserId())) return { ok: false, error: "Forbidden" };
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) return { ok: false, error: "Not found" };
  const { url } = await rotateIntakeLink(agencyId);
  revalidatePath(`/admin/agencies/${agencyId}`);
  return { ok: true, url };
}

export async function setAgencyIntakeOfferings(agencyId: string, offerings: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await teamUserId())) return { ok: false, error: "Forbidden" };
  const clean = [...new Set((offerings ?? []).filter((o) => typeof o === "string" && /^[A-Z0-9_]+:[\w-]+$/.test(o)))].slice(0, 50);
  await prisma.agency.update({ where: { id: agencyId }, data: { intakeOfferings: clean } });
  revalidatePath(`/admin/agencies/${agencyId}`);
  return { ok: true };
}
