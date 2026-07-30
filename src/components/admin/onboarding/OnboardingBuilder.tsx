"use client";

import { useState } from "react";
import { Layers, FileText, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BuilderData } from "@/actions/onboarding-builder-data";
import { ServicesTab } from "./ServicesTab";
import { FormsTab } from "./FormsTab";

type Tab = "services" | "forms";

export function OnboardingBuilder({ data }: { data: BuilderData }) {
  const [tab, setTab] = useState<Tab>("services");

  const offeringCount = data.groups.reduce((n, g) => n + g.offerings.length, 0);

  const tabs = [
    { id: "services" as const, label: "Services", icon: Layers, count: offeringCount },
    { id: "forms" as const, label: "Forms & questions", icon: FileText, count: data.forms.length },
  ];

  return (
    <div className="space-y-5">
      {/* How it works — the mental model, stated once so nobody hunts for a
          "link question to service" control that doesn't exist. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-border/60 bg-muted/30 px-3.5 py-2.5 text-xs">
        <span className="font-medium text-foreground/80">How it flows</span>
        <span className="text-muted-foreground/50">·</span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <FileText className="h-3.5 w-3.5 text-primary" /> Questions live in a <b className="font-medium text-foreground/80">form</b>
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/50" />
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <Layers className="h-3.5 w-3.5 text-primary" /> Forms attach to a <b className="font-medium text-foreground/80">service</b>
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/50" />
        <span className="text-muted-foreground">the client fills them at onboarding.</span>
      </div>

      <div className="flex items-center gap-1 border-b border-border/60">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "group relative -mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
                active
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <t.icon className={cn("h-4 w-4 transition-colors", active ? "text-primary" : "text-muted-foreground/70 group-hover:text-foreground")} />
              {t.label}
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums transition-colors",
                  active ? "bg-primary/12 text-primary" : "bg-muted/70 text-muted-foreground",
                )}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {tab === "services" ? <ServicesTab data={data} /> : <FormsTab data={data} />}
    </div>
  );
}
