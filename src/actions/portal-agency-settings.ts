"use server";

// Agency portal actions for the agency's own settings (brand fields, playbook, intake form). The
// agency id always comes from the session through requirePortalWrite() (a team MEMBER is refused),
// never from the input; the input is stripped to the listed fields. The writes are the team's
// (src/lib/agencies/settings-writes.ts).
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import {
  rotateIntakeLink,
  saveAgencyPlaybook,
  setIntakeOfferings,
  updateAgencyBrandFields,
} from "@/lib/agencies/settings-writes";
import type { AgencyPlaybook } from "@/lib/agencies/playbook";

const brandSchema = z.object({
  brandName: z.string().max(200).optional(),
  logoUrl: z.string().max(2000).nullable().optional(),
  accentColor: z.string().max(20).nullable().optional(),
  reportEmail: z.string().max(320).nullable().optional(),
  replyToEmail: z.string().max(320).nullable().optional(),
});

function refresh() {
  try {
    revalidatePath("/portal/settings");
    revalidatePath("/portal", "layout");
  } catch {
    // Outside a request scope.
  }
}

export async function updatePortalAgencySettings(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const parsed = brandSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the details and try again" };
  const r = await updateAgencyBrandFields(gate.me.agencyId, parsed.data);
  if (r.ok) refresh();
  return r;
}

export async function updatePortalAgencyPlaybook(
  input: unknown,
): Promise<{ ok: true; playbook: AgencyPlaybook } | { ok: false; error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  try {
    const playbook = await saveAgencyPlaybook(gate.me.agencyId, input, gate.me.userId);
    refresh();
    return { ok: true, playbook };
  } catch {
    return { ok: false, error: "Couldn't save. Each field can be up to 4000 characters." };
  }
}

export async function rotatePortalIntakeLink(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const { url } = await rotateIntakeLink(gate.me.agencyId);
  refresh();
  return { ok: true, url };
}

export async function setPortalIntakeOfferings(offerings: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const r = await setIntakeOfferings(gate.me.agencyId, Array.isArray(offerings) ? offerings : []);
  refresh();
  return r;
}
