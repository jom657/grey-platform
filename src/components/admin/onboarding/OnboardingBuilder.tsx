"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { BuilderData } from "@/actions/onboarding-builder-data";
import { ServicesTab } from "./ServicesTab";
import { FormsTab } from "./FormsTab";

type Tab = "services" | "forms";

export function OnboardingBuilder({ data }: { data: BuilderData }) {
  const [tab, setTab] = useState<Tab>("services");

  return (
    <div className="space-y-5">
      <div className="flex gap-1 border-b border-border/60">
        {(
          [
            { id: "services", label: "Services" },
            { id: "forms", label: "Forms & questions" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "relative -mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === t.id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "services" ? <ServicesTab data={data} /> : <FormsTab data={data} />}
    </div>
  );
}
