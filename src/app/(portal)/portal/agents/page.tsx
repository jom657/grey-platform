import { redirect } from "next/navigation";
import { Bot } from "lucide-react";
import { portalAuth } from "@/lib/auth";
import { loadAgentAvailable } from "@/lib/agency-agents/enabled";
import { getAgentUsage } from "@/actions/agency-agent-chat";
import { AgencyAgentsWorkspace } from "@/components/agency-agents/AgencyAgentsWorkspace";
import { AgentUsageCard } from "@/components/agency-agents/AgentUsageCard";

export const dynamic = "force-dynamic";

// The AI agent, not tied to one client: its agency-level chats. Every viewer
// also sees this month's runs and token usage; the dollar figures show for the platform team only,
// and an ADMIN / MANAGER can change the cap.
export default async function PortalAgentsPage() {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const available = await loadAgentAvailable(me.agencyId, me.viewer);
  const usage = await getAgentUsage();

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex items-center gap-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
          <Bot className="h-5 w-5" aria-hidden />
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">AI agent</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Work across all your clients. The agent asks which client when it needs one.
          </p>
        </div>
      </div>

      {usage && !("error" in usage) && (
        <AgentUsageCard
          key={`${usage.cap ?? "none"}-${usage.dataSpend?.capUsd ?? "none"}-${usage.imageCap ?? "none"}`}
          agencyId={me.agencyId}
          runs={usage.runs}
          cap={usage.cap}
          images={usage.images}
          imageCap={usage.imageCap}
          canEdit={me.viewer === "team" && me.canWrite}
          report={usage.report}
          showCost={me.viewer === "team"}
          dataSpend={usage.dataSpend}
          {...(usage.teamUse ? { teamUse: usage.teamUse } : {})}
          canEditDataCap={me.viewer === "team" && me.canWrite}
          canEditImageCap={me.viewer === "team" && me.canWrite}
        />
      )}

      {available ? (
        <AgencyAgentsWorkspace viewer={me.viewer} canWrite={me.canWrite} />
      ) : (
        <p className="rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">
          AI agents are off for this agency.
        </p>
      )}
    </div>
  );
}
