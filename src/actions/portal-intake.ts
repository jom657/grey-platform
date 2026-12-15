"use server";

// Agency portal action for the start form's customisation. The agency id always comes from the
// session through requirePortalWrite() (a team MEMBER is refused), never from the input.
import { revalidatePath } from "next/cache";
import { requirePortalWrite } from "@/lib/portal/write-guard";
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
