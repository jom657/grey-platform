"use client";

import { BarChart3 } from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import { MagnetClientPicker } from "./MagnetClientPicker";

export function UnlinkedAnalyticsState({
  projectId,
  projectName,
  canManage,
  reason,
  onLinked,
}: {
  projectId: string;
  projectName: string;
  canManage: boolean;
  reason: "no-match" | "not-configured";
  onLinked?: () => void;
}) {
  if (reason === "not-configured") {
    return (
      <AnalyticsCard accent="amber">
        <div className="flex flex-col items-center text-center py-6 gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/12 ring-1 ring-inset ring-amber-500/25 text-amber-600 dark:text-amber-300">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div className="max-w-[44ch]">
            <p className="text-[14px] font-semibold">Analytics is not configured</p>
            <p className="text-[12px] text-muted-foreground mt-1">
              Ask an admin to set <code className="px-1 py-0.5 rounded bg-muted/70 text-[11px]">MAGNET_DATABASE_URL</code> in the environment.
            </p>
          </div>
        </div>
      </AnalyticsCard>
    );
  }

  return (
    <AnalyticsCard accent="primary">
      <div className="flex flex-col items-center text-center py-6 gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/12 ring-1 ring-inset ring-primary/25 text-primary">
          <BarChart3 className="h-5 w-5" />
        </div>
        <div className="max-w-[48ch]">
          <p className="text-[14px] font-semibold">No analytics data linked yet</p>
          <p className="text-[12px] text-muted-foreground mt-1">
            This project doesn&rsquo;t match a client in the analytics database. Project name{" "}
            <span className="font-medium text-foreground">&ldquo;{projectName}&rdquo;</span>{" "}
            wasn&rsquo;t found.{" "}
            {canManage
              ? "Pick the matching client below to wire it up."
              : "Ask an admin to link a client to see paid spend, leads, sessions, and GSC clicks here."}
          </p>
        </div>
        {canManage && (
          <MagnetClientPicker
            projectId={projectId}
            currentMagnetClientId={null}
            currentBusinessName={null}
            onLinked={onLinked}
          />
        )}
      </div>
    </AnalyticsCard>
  );
}
