"use server";

import { revalidatePath } from "next/cache";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { auth } from "@/lib/auth";
import { readAgencyPlaybook, type AgencyPlaybook } from "@/lib/agencies/playbook";
import { saveAgencyPlaybook } from "@/lib/agencies/settings-writes";

export async function getAgencyPlaybook(agencyId: string): Promise<AgencyPlaybook | null> {
  await requireAdminOrManager();
  return readAgencyPlaybook(agencyId);
}

export async function updateAgencyPlaybook(
  agencyId: string,
  input: unknown,
): Promise<{ ok: true; playbook: AgencyPlaybook } | { error: string }> {
  await requireAdminOrManager();
  const session = await auth();
  try {
    const playbook = await saveAgencyPlaybook(agencyId, input, session?.user?.id ?? "");
    revalidatePath(`/admin/agencies/${agencyId}`);
    return { ok: true, playbook };
  } catch {
    return { error: "Couldn't save. Each field can be up to 4000 characters." };
  }
}
