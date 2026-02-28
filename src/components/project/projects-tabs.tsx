"use client";

import { useState } from "react";
import { LayoutGrid, BarChart2 } from "lucide-react";
import { ProjectsTable, type ProjectRow } from "@/components/project/projects-table";
import { ProjectsOverviewTab, type OverviewStats } from "@/components/project/projects-overview-tab";

type Tab = "projects" | "overview";

interface Props {
  projects: ProjectRow[];
  canManage: boolean;
  overviewStats: OverviewStats;
}

export function ProjectsTabs({ projects, canManage, overviewStats }: Props) {
  const [activeTab, setActiveTab] = useState<Tab>("projects");

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "projects", label: "Projects",  icon: <LayoutGrid className="h-4 w-4" /> },
    { id: "overview", label: "Overview",  icon: <BarChart2  className="h-4 w-4" /> },
  ];

  return (
    <div>
      {/* Tab nav */}
      <div className="border-b mb-6">
        <nav className="flex gap-1 -mb-px">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={[
                "flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors",
                activeTab === tab.id
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/40",
              ].join(" ")}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Content */}
      {activeTab === "projects" && (
        <ProjectsTable projects={projects} canManage={canManage} />
      )}
      {activeTab === "overview" && (
        <ProjectsOverviewTab stats={overviewStats} />
      )}
    </div>
  );
}
