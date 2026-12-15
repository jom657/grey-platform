"use server";

// Agency portal actions for the start form: its customisation and the review of submissions. The agency id always comes from the
// session through requirePortalWrite() (a team MEMBER is refused), never from the input.
import { revalidatePath } from "next/cache";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { agencyUserName, auth, portalAuth } from "@/lib/auth";
import { approveSubmission, listSubmissions, rejectSubmission, type SubmissionRow } from "@/lib/intake/submissions";
import { intakeErrorText } from "@/lib/intake/error-text";
import { setIntakeFormConfig, type IntakeFormInput } from "@/lib/agencies/settings-writes";

export async function setPortalIntakeForm(input: IntakeFormInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const r = await setIntakeFormConfig(gate.me.agencyId, input);
  if (r.ok) {
    try {
      revalidatePath("/portal/settings");
    } catch {
      // Outside a request scope.
    }
  }
  return r;
}

export type PortalApproveResult =
  | { ok: true; clientAccountId: string }
  | { ok: false; duplicate: { clientAccountId: string; name: string } }
  | { ok: false; error: string };

function refresh() {
  try {
    revalidatePath("/portal/settings");
    revalidatePath("/portal");
  } catch {
    // Outside a request scope.
  }
}

export async function listPortalIntake(): Promise<SubmissionRow[]> {
  const me = await portalAuth();
  if (!me) return [];
  return listSubmissions(me.agencyId);
}

export async function approvePortalIntake(id: string, force?: boolean): Promise<PortalApproveResult> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const { me } = gate;
  // Brain history names the actor: the staff member, or the team member's email (the portal shows that as "Platform team").
  const name =
    me.viewer === "team"
      ? ((await auth())?.user?.email ?? "Platform team")
      : ((await agencyUserName(me.userId)) ?? "Agency staff");
  const r = await approveSubmission(me.agencyId, String(id), { userId: me.userId, name }, { force: force === true });
  if (r.ok) {
    refresh();
    return r;
  }
  if ("duplicate" in r) return r;
  return { ok: false, error: intakeErrorText(r.error) };
}

export async function rejectPortalIntake(id: string, reason: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const { me } = gate;
  const r = await rejectSubmission(me.agencyId, String(id), { userId: me.userId }, String(reason ?? "").trim().slice(0, 500));
  if (r.ok) {
    refresh();
    return r;
  }
  return { ok: false, error: intakeErrorText(r.error) };
}
