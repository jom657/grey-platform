// Discord digest for open platform problems (operator console Task 7).
// One message per run, grouped by agency. A problem alerts when it is new
// (lastAlertedAt null) or has been open more than 24 h and was last alerted
// more than 24 h ago. lastAlertedAt is set only after a successful send, so
// OUTBOUND_MODE=off (or a missing webhook / Discord error) leaves rows alone.
import prisma from "@/lib/prisma";
import { notifyDiscordResult } from "@/lib/notifications/discord";
import { SETUP_KINDS } from "./kinds";

const DAY_MS = 24 * 3_600_000;
const MAX_LINES = 25;
const PLATFORM_GROUP = "Platform";

export async function sendHealthDigest(now: Date = new Date()): Promise<{ sent: boolean; count: number }> {
  const open = await prisma.platformIssue.findMany({
    // Setup still to finish (client email not set up) isn't a problem: no alert for it.
    where: { resolvedAt: null, kind: { notIn: [...SETUP_KINDS] } },
    orderBy: [{ agencyId: "asc" }, { firstSeenAt: "asc" }],
  });
  const cutoff = now.getTime() - DAY_MS;
  const due = open.filter(
    (i) =>
      i.lastAlertedAt === null ||
      (i.lastAlertedAt.getTime() < cutoff && i.firstSeenAt.getTime() < cutoff),
  );
  if (due.length === 0) return { sent: false, count: 0 };

  const agencies = await prisma.agency.findMany({ select: { id: true, name: true } });
  const nameById = new Map(agencies.map((a) => [a.id, a.name]));

  const groups = new Map<string, string[]>();
  for (const i of due) {
    const g = (i.agencyId && nameById.get(i.agencyId)) || PLATFORM_GROUP;
    const list = groups.get(g) ?? [];
    list.push(i.message);
    groups.set(g, list);
  }

  const lines: string[] = [`**Platform problems: ${due.length} need attention**`];
  let used = 0;
  for (const [name, msgs] of groups) {
    if (used >= MAX_LINES) break;
    lines.push("", `**${name}**`);
    for (const m of msgs) {
      if (used >= MAX_LINES) break;
      lines.push(`- ${m.slice(0, 120)}`);
      used++;
    }
  }
  if (due.length > used) lines.push("", `and ${due.length - used} more`);

  const sent = await notifyDiscordResult("platform-health", { content: lines.join("\n").slice(0, 1900) });
  if (!sent) return { sent: false, count: due.length };

  await prisma.platformIssue.updateMany({
    where: { id: { in: due.map((i) => i.id) } },
    data: { lastAlertedAt: now },
  });
  return { sent: true, count: due.length };
}
