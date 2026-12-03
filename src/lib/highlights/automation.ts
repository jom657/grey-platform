import { HIGHLIGHTS_KEY } from "./constants";
import { featureClientWhere } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import prisma from "@/lib/prisma";
import { isMagnetConfigured, magnetQuery } from "@/lib/magnet/db";
import { notifyDiscord, type DiscordChannelKey } from "@/lib/notifications/discord";
import { expireStaleDrafts, requestHighlightDraft, runHighlightDraft } from "./draft";
import { monthLabel, previousMonth } from "./month";

/**
 * Monthly Highlights as an automation. Branched from the shared runAutomation
 * by key (like SEO Autopilot): it drafts through the highlights pipeline, not a
 * plain skill run, and needs a linked analytics client instead of AI Context.
 * Every client run is logged as a SkillRun so the Automations run history and
 * per-client logs show it.
 */

type AutomationRef = {
  id: string;
  name: string;
  skillId: string;
  skill: { name: string };
  digestChannel: string | null;
};

export type ClientRunResult = { ok: boolean; status: "drafted" | "skipped" | "failed"; summary: string };

const SKIP: Record<string, string> = {
  READY: "is already ready to review",
  APPROVED: "is already approved",
  DRAFTING: "is already being drafted",
};

/** The month a run drafts: the last finished month before `now`. */
export function monthToDraft(now: Date = new Date()): string {
  const m = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  return previousMonth(m);
}

/**
 * Draft one client's month and log it as a SkillRun. Skips a month that is
 * already drafting, ready or approved (team edits are never overwritten);
 * retries a failed one. Never throws.
 */
export async function runHighlightsForClient(p: {
  automationId: string;
  skillId: string;
  skillName: string;
  clientAccountId: string;
  month?: string;
}): Promise<ClientRunResult> {
  const month = p.month ?? monthToDraft();
  const label = monthLabel(month);
  const client = await prisma.clientAccount.findUnique({
    where: { id: p.clientAccountId },
    select: { businessName: true, status: true, magnetClientId: true },
  });
  if (!client) return { ok: false, status: "failed", summary: "Client not found." };
  if (client.status !== "ACTIVE") {
    return { ok: false, status: "failed", summary: "This client is cancelled and is excluded from automation runs." };
  }
  if (client.magnetClientId == null) {
    return { ok: false, status: "failed", summary: "This client is not linked to analytics." };
  }

  const started = Date.now();
  const run = await prisma.skillRun.create({
    data: {
      automationId: p.automationId,
      skillId: p.skillId,
      skillName: p.skillName,
      clientAccountId: p.clientAccountId,
      input: { clientAccountId: p.clientAccountId, clientName: client.businessName, month },
      status: "RUNNING",
      startedAt: new Date(),
    },
    select: { id: true },
  });
  const finish = async (r: ClientRunResult) => {
    await prisma.skillRun.update({
      where: { id: run.id },
      data: {
        status: r.status === "failed" ? "FAILED" : "COMPLETED",
        output: { result: r.summary },
        error: r.status === "failed" ? r.summary : null,
        completedAt: new Date(),
        durationMs: Date.now() - started,
      },
    });
    if (r.status !== "failed") {
      // A later success clears this automation's failure on Health now.
      void import("@/lib/platform-health/after-fix")
        .then((m) => m.reconcileAfterFix([`run:${p.clientAccountId}:${p.automationId}`]))
        .catch(() => {});
    }
    return r;
  };

  try {
    const where = { magnetClientId_month: { magnetClientId: client.magnetClientId, month } };
    const before = await prisma.monthlyHighlight.findUnique({ where, select: { status: true } });
    if (before && SKIP[before.status]) {
      return finish({ ok: true, status: "skipped", summary: `Skipped: ${label} ${SKIP[before.status]}.` });
    }
    const claim = await requestHighlightDraft(client.magnetClientId, month, { inline: true });
    if (!claim.started) {
      return finish({ ok: true, status: "skipped", summary: `Skipped: ${label} ${SKIP.DRAFTING}.` });
    }
    await runHighlightDraft(claim.id);
    const after = await prisma.monthlyHighlight.findUnique({ where, select: { status: true, error: true } });
    if (after?.status === "READY") {
      return finish({ ok: true, status: "drafted", summary: `${label} drafted, ready to review.` });
    }
    return finish({ ok: false, status: "failed", summary: after?.error ?? `${label} couldn't be drafted.` });
  } catch (e) {
    return finish({ ok: false, status: "failed", summary: e instanceof Error ? e.message : String(e) });
  }
}

/** Enrolled clients that can run: hub ACTIVE, linked to analytics, active in magnet. */
async function runnableClients(automationId: string) {
  const rows = await prisma.automationClient.findMany({
    where: {
      automationId,
      enabled: true,
      clientAccount: {
        status: "ACTIVE",
        magnetClientId: { not: null },
        ...featureClientWhere(automationFeature(HIGHLIGHTS_KEY)),
      },
    },
    select: { clientAccount: { select: { id: true, businessName: true, magnetClientId: true } } },
    orderBy: { clientAccount: { businessName: "asc" } },
  });
  const clients = rows.map((r) => r.clientAccount);
  if (!isMagnetConfigured() || clients.length === 0) return clients;
  const active = await magnetQuery<{ id: number }>(
    "SELECT id FROM clients WHERE id = ANY($1::int[]) AND client_status IS DISTINCT FROM false",
    [clients.map((c) => c.magnetClientId!)]
  );
  const ok = new Set(active.map((a) => a.id));
  return clients.filter((c) => ok.has(c.magnetClientId!));
}

/** Scheduled run: last month for every runnable enrolled client, one at a time. */
export async function runHighlightsFanout(
  automation: AutomationRef,
  now: Date
): Promise<{ ran: number; failed: number }> {
  await expireStaleDrafts(now); // a draft orphaned by a redeploy is retried, not skipped
  const month = monthToDraft(now);
  const counts = { drafted: 0, skipped: 0, failed: 0 };
  const failures: string[] = [];

  for (const c of await runnableClients(automation.id)) {
    const r = await runHighlightsForClient({
      automationId: automation.id,
      skillId: automation.skillId,
      skillName: automation.skill.name,
      clientAccountId: c.id,
      month,
    });
    counts[r.status] += 1;
    if (r.status === "failed") failures.push(`**${c.businessName}**: ${r.summary.split("\n")[0]}`);
  }

  await prisma.automation.update({
    where: { id: automation.id },
    data: {
      lastRunOk: counts.failed === 0,
      lastRunError: counts.failed === 0 ? null : `${counts.failed} client(s) failed`,
    },
  });

  if (automation.digestChannel) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
    const link = appUrl ? `\nReview: ${appUrl}/automations/monthly-highlights` : "";
    const body =
      `${automation.name} for ${monthLabel(month)}: ${counts.drafted} drafted (ready to review), ` +
      `${counts.failed} failed, ${counts.skipped} skipped.` +
      (failures.length ? `\n\n${failures.join("\n")}` : "") +
      link;
    await notifyDiscord(automation.digestChannel as DiscordChannelKey, { content: body.slice(0, 1900) });
  }
  return { ran: counts.drafted, failed: counts.failed };
}
