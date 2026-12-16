"use server";

import { revalidatePath } from "next/cache";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { auth } from "@/lib/auth";
import { PLAYBOOK_CHANGED, PlaybookChangedError, readAgencyPlaybook, type AgencyPlaybook } from "@/lib/agencies/playbook";
import { saveAgencyPlaybook } from "@/lib/agencies/settings-writes";

export async function getAgencyPlaybook(agencyId: string): Promise<AgencyPlaybook | null> {
  await requireAdminOrManager();
  return readAgencyPlaybook(agencyId);
}

export async function updateAgencyPlaybook(
  agencyId: string,
  input: unknown,
  expectedUpdatedAt?: string | null,
): Promise<{ ok: true; playbook: AgencyPlaybook } | { error: string }> {
  await requireAdminOrManager();
  const session = await auth();
  try {
    const playbook = await saveAgencyPlaybook(agencyId, input, session?.user?.id ?? "", expectedUpdatedAt);
    revalidatePath(`/admin/agencies/${agencyId}`);
    return { ok: true, playbook };
  } catch (e) {
    if (e instanceof PlaybookChangedError) return { error: PLAYBOOK_CHANGED };
    return { error: "Couldn't save. Each field can be up to 4000 characters." };
  }
}
