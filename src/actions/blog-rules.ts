"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";
import {
  buildImprovePrompt,
  cleanImproved,
  getHouseRules,
  listRuleVersions,
  saveHouseRules,
  RULES_MAX_CHARS,
  type RuleVersion,
} from "@/lib/blog/rules";

// Blog & Social house rules (Automations → Blog & Social → Settings). Every team
// role can read them; only ADMIN/MANAGER can change them.

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const PATH = "/automations/blog-social";
const fail = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });

async function requireEditor() {
  const s = await requireAdminOrManager();
  if (s.role !== "ADMIN" && s.role !== "MANAGER") throw new Error("Only admins and managers can change the house rules");
  const user = await prisma.user.findUnique({ where: { id: s.userId }, select: { name: true } });
  return { id: s.userId, name: user?.name ?? null };
}

export async function getBlogRules(): Promise<{ rules: string; versions: RuleVersion[]; canEdit: boolean }> {
  const s = await requireAdminOrManager();
  const [rules, versions] = await Promise.all([getHouseRules(), listRuleVersions()]);
  return { rules, versions, canEdit: s.role === "ADMIN" || s.role === "MANAGER" };
}

/** `fromAi` = the text came from "Improve with AI" (possibly edited after). */
export async function saveBlogRules(body: string, note?: string, fromAi = false): Promise<Result<{ changed: boolean }>> {
  try {
    const user = await requireEditor();
    const { changed } = await saveHouseRules({ body, source: fromAi ? "AI" : "UI", note, user });
    revalidatePath(PATH);
    return { ok: true, changed };
  } catch (e) {
    return fail(e);
  }
}

export async function restoreBlogRules(versionId: string): Promise<Result<{ changed: boolean }>> {
  try {
    const user = await requireEditor();
    const v = await prisma.automationRuleVersion.findFirst({
      where: { id: versionId, automationKey: BLOG_AUTOMATION_KEY },
      select: { body: true, createdAt: true },
    });
    if (!v) return { ok: false, error: "Version not found" };
    const when = v.createdAt.toISOString().slice(0, 16).replace("T", " ");
    const { changed } = await saveHouseRules({ body: v.body, source: "RESTORE", note: `Restored the version from ${when} UTC`, user });
    revalidatePath(PATH);
    return { ok: true, changed };
  } catch (e) {
    return fail(e);
  }
}

/**
 * "Improve with AI": Claude Code on the sidecar merges the idea into the rules
 * (30-90 s). Returns a draft only; nothing is saved until the person clicks Save.
 */
export async function improveBlogRules(current: string, idea: string): Promise<Result<{ draft: string }>> {
  try {
    await requireEditor();
    if (!idea.trim()) return { ok: false, error: "Describe what you want to change" };
    if (current.length > RULES_MAX_CHARS) return { ok: false, error: `The rules are over ${RULES_MAX_CHARS} characters` };
    const automation = await prisma.automation.findUnique({
      where: { key: BLOG_AUTOMATION_KEY },
      select: { skill: { select: { promptTemplate: true } } },
    });
    const { runSidecarPrompt } = await import("@/lib/agents/skills/sidecar");
    const out = await runSidecarPrompt({
      runId: `blog-rules-${randomUUID()}`,
      skillName: "blog-house-rules",
      prompt: buildImprovePrompt({ current, idea, process: automation?.skill?.promptTemplate ?? "" }),
    });
    const draft = cleanImproved(out);
    if (!draft) return { ok: false, error: "The AI returned nothing. Try again or rephrase the idea." };
    if (draft.length > RULES_MAX_CHARS) return { ok: false, error: "The AI's draft is too long. Try a shorter idea." };
    return { ok: true, draft };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/fetch failed|ECONNREFUSED/i.test(msg))
      return { ok: false, error: `Couldn't reach the Claude Code sidecar (${process.env.CLAUDE_SIDECAR_URL ?? "CLAUDE_SIDECAR_URL unset"})` };
    return { ok: false, error: msg };
  }
}
