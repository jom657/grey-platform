"use client";

// Every client's Local Services leads per day for the last 30 days.
import type { LsaDay, LsaLeadKind } from "@/lib/tool-pages/lsa-insights";
import { ActivityChart, count, type ActivityKind } from "../ActivityChart";

const KINDS: ActivityKind<LsaLeadKind>[] = [
  { key: "message", one: "message", many: "messages", label: "Messages" },
  { key: "call", one: "call", many: "calls", label: "Calls" },
  { key: "other", one: "other lead", many: "other leads", label: "Other" },
];

export function LsaActivity({ days, waiting }: { days: LsaDay[]; waiting: number }) {
  return (
    <ActivityChart
      buckets={days}
      kinds={KINDS}
      one="lead"
      many="leads"
      suffix="in the last 30 days"
      idle={waiting > 0 ? `${count(waiting, "lead is", "leads are")} waiting for a reply` : undefined}
    />
  );
}
