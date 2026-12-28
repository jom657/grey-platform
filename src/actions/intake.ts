"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createHash } from "crypto";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { findAgencyByIntakeToken } from "@/lib/intake/links";
import { rotateIntakeLink, setIntakeFormConfig, type IntakeFormInput } from "@/lib/agencies/settings-writes";
import { loadBasicIntakeForm } from "@/lib/intake/basic-form";
import { ALWAYS_REQUIRED, commonCandidates } from "@/lib/intake/basic-form-shared";
import { loadIntakeCatalog } from "@/lib/intake/catalog";
import { approveSubmission, rejectSubmission } from "@/lib/intake/submissions";
import { intakeErrorText } from "@/lib/intake/error-text";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { checkAnswers, questionSnapshot } from "@/lib/intake/answers";
import { checkIntakeRateLimit, recordIntakeSubmission } from "@/lib/intake/rate-limit";

// Public intake (spec §6.6). The agency always comes from the link's token,
// never from the form. A submission is only a request: the platform team
// approves it, which creates the client.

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
  // The catalog can be empty (not seeded, or a read error), leaving the form without
  // the two always-required fields: never store a nameless or email-less request.
  const missing = ALWAYS_REQUIRED.filter((k) => !str(answers[k]));
  if (missing.length > 0) return { ok: false, fieldErrors: Object.fromEntries(missing.map((k) => [k, "Required"])) };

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

/** An active ADMIN or MANAGER (a MEMBER is refused), with the email Brain history shows. */
async function teamReviewer(): Promise<{ userId: string; name: string } | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !(await teamMayConnectReportingLogin(userId))) return null;
  return { userId, name: session?.user?.email ?? "Platform team" };
}

export async function approveIntake(
  id: string,
  force?: boolean
): Promise<
  | { ok: true; clientAccountId: string }
  | { ok: false; duplicate: { clientAccountId: string; name: string } }
  | { ok: false; error: string }
> {
  const reviewer = await teamReviewer();
  if (!reviewer) return { ok: false, error: "Forbidden" };
  const sub = await prisma.intakeSubmission.findUnique({ where: { id }, select: { agencyId: true } });
  if (!sub?.agencyId) return { ok: false, error: intakeErrorText("not_found") };
  const r = await approveSubmission(sub.agencyId, id, reviewer, { force: force === true });
  if (r.ok) {
    revalidatePath("/portal/settings");
    revalidatePath("/portal");
    return r;
  }
  if ("duplicate" in r) return r;
  return { ok: false, error: intakeErrorText(r.error) };
}

export async function rejectIntake(id: string, reason: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const reviewer = await teamReviewer();
  if (!reviewer) return { ok: false, error: "Forbidden" };
  const sub = await prisma.intakeSubmission.findUnique({ where: { id }, select: { agencyId: true } });
  if (!sub?.agencyId) return { ok: false, error: intakeErrorText("not_found") };
  const r = await rejectSubmission(sub.agencyId, id, { userId: reviewer.userId }, String(reason ?? ""));
  if (!r.ok) return { ok: false, error: intakeErrorText(r.error) };
  revalidatePath("/portal/settings");
  return r;
}

export async function rotateAgencyIntakeLink(agencyId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!(await teamReviewer())) return { ok: false, error: "Forbidden" };
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) return { ok: false, error: "Not found" };
  const { url } = await rotateIntakeLink(agencyId);
  revalidatePath("/portal/settings");
  return { ok: true, url };
}

export async function setAgencyIntakeForm(agencyId: string, input: IntakeFormInput): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await teamReviewer())) return { ok: false, error: "Forbidden" };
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
  const allowed = new Set(commonCandidates(await loadIntakeCatalog()).map((f) => f.key));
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
