"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { PortalNotFoundError, savePortalOnboarding } from "@/lib/portal/onboarding";
import { FormWriteError } from "@/lib/onboarding/forms";

// Agency portal actions. The agency always comes from requirePortalWrite()
// (the signed-in agency user, or a team viewer's picked agency, re-read on
// every call), never from the request. Every action here calls it first: it
// refuses a read-only team MEMBER (enforced by portal-write-guard.test.ts).

const MAX_KEYS = 200;
const MAX_JSON = 20_000;

const valuesSchema = z
  .record(z.string().min(1).max(200), z.unknown())
  .refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= MAX_KEYS, "Too many fields")
  .refine((v) => JSON.stringify(v).length <= MAX_JSON, "Answers are too long");

type Completion = { completedSections: number; totalSections: number; pct: number };

export async function savePortalOnboardingAnswers(
  clientId: string,
  values: Record<string, unknown>
): Promise<{ ok: true; completion: Completion } | { ok: false; error: string }> {
  const gate = await requirePortalWrite();
  if (!gate.ok) return gate;
  const me = gate.me;

  const id = z.string().min(1).max(64).safeParse(clientId);
  const parsed = valuesSchema.safeParse(values);
  if (!id.success || !parsed.success) return { ok: false, error: "Those answers couldn't be saved. Check them and try again." };

  try {
    const result = await savePortalOnboarding(me.agencyId, id.data, parsed.data);
    revalidatePath(`/portal/clients/${id.data}`);
    revalidatePath("/portal");
    return { ok: true, completion: result.completion };
  } catch (err) {
    if (err instanceof PortalNotFoundError) return { ok: false, error: "Client not found" };
    const message = err instanceof FormWriteError && err.statusCode === 400 ? err.message : null;
    console.error("[portal] save onboarding failed:", err);
    return { ok: false, error: message ?? "Couldn't save right now. Try again in a moment." };
  }
}
