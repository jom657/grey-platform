"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createHash } from "crypto";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { findAgencyByIntakeToken } from "@/lib/intake/links";
import { rotateIntakeLink, setIntakeFormConfig, type IntakeFormInput } from "@/lib/agencies/settings-writes";
import { ALWAYS_REQUIRED, commonCandidates, loadBasicIntakeForm } from "@/lib/intake/basic-form";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { checkAnswers, questionSnapshot } from "@/lib/intake/answers";
import { checkIntakeRateLimit, recordIntakeSubmission } from "@/lib/intake/rate-limit";
import { provisionProject, ProvisionError } from "@/lib/projects/provision";
import { setProjectFormAnswers } from "@/lib/onboarding/forms";
import { queueClientDriveFolder } from "@/lib/agencies/drive-folders";

// Public intake (spec §6.6). The agency always comes from the link's token,
// never from the form. A submission is only a request: the platform team
// approves it, which provisions the client and project.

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
  payload: { answers: Record<string, unknown>; website2?: string }
): Promise<SubmitIntakeResult> {
  const agency = await findAgencyByIntakeToken(String(token ?? ""));
  if (!agency) return { ok: false, error: "invalid_link" };

  // Honeypot: bots fill the hidden field; they get the same "thanks" and nothing is kept.
  if (payload?.website2) return { ok: true };

  const linkKey = `link:${createHash("sha256").update(String(token)).digest("hex").slice(0, 32)}`;
  const ip = await clientIp();
  if (!(await checkIntakeRateLimit(linkKey, ip)).ok) return { ok: false, error: "rate_limited" };

  const form = await loadBasicIntakeForm(agency);
  const raw = payload?.answers && typeof payload.answers === "object" ? payload.answers : {};
  const checked = checkAnswers(form, raw);
  if (!checked.ok) return { ok: false, fieldErrors: checked.fieldErrors };
  const { answers } = checked;

  await prisma.intakeSubmission.create({
    data: {
      agencyId: agency.id,
      businessName: String(answers.companyName),
      contactName: str(answers.clientName),
      contactEmail: String(answers.businessEmail).toLowerCase(),
      services: [],
      answers: answers as object,
      questions: questionSnapshot(form),
    },
  });
  await recordIntakeSubmission(linkKey, ip);
  return { ok: true };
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
      revalidatePath("/portal/settings");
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
  // Agency clients' folders go in the platform grey account's Drive (never the
  // house Drive; drive-folders.ts makes nothing without the grey account).
  if (clientAccountId) queueClientDriveFolder(clientAccountId);

  await prisma.intakeSubmission.update({
    where: { id },
    data: { status: "APPROVED", projectId, reviewedById: reviewer, reviewedAt: new Date() },
  });
  revalidatePath("/portal/settings");
  revalidatePath("/portal");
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
  if (sub.agencyId) revalidatePath("/portal/settings");
  return { ok: true };
}

export async function rotateAgencyIntakeLink(agencyId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!(await teamUserId())) return { ok: false, error: "Forbidden" };
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) return { ok: false, error: "Not found" };
  const { url } = await rotateIntakeLink(agencyId);
  revalidatePath("/portal/settings");
  return { ok: true, url };
}

export async function setAgencyIntakeForm(agencyId: string, input: IntakeFormInput): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await teamUserId())) return { ok: false, error: "Forbidden" };
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) return { ok: false, error: "Not found" };
  const r = await setIntakeFormConfig(agencyId, input);
  if (r.ok) revalidatePath("/portal/settings");
  return r;
}

/** The platform's common start-form questions (ADMIN / MANAGER only; a MEMBER is refused). */
export async function setIntakeCommonFields(keys: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !(await teamMayConnectReportingLogin(userId))) return { ok: false, error: "Forbidden" };
  const allowed = new Set(commonCandidates(await loadCatalog()).map((f) => f.key));
  const wanted = Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string") : [];
  const list = [...new Set([...ALWAYS_REQUIRED, ...wanted.filter((k) => allowed.has(k))])];
  await prisma.systemSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", intakeCommonFields: list },
    update: { intakeCommonFields: list },
  });
  revalidatePath("/admin/agencies");
  revalidatePath("/portal/settings");
  return { ok: true };
}
