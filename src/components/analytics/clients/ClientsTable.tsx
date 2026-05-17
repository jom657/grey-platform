"use client";

import { useRouter } from "next/navigation";
import { ArrowRight, ExternalLink, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConnectionDots } from "./ConnectionDots";
import { ProjectInlinePicker } from "./ProjectInlinePicker";
import type {
  ClientWithProject,
  ProjectOption,
} from "@/actions/analytics-clients";

export function ClientsTable({
  clients,
  projectOptions,
  onEdit,
  onRefresh,
}: {
  clients: ClientWithProject[];
  projectOptions: ProjectOption[];
  onEdit: (client: ClientWithProject) => void;
  onRefresh: () => void;
}) {
  if (clients.length === 0) {
    return (
      <div className="py-14 text-center text-[13px] text-muted-foreground">
        No clients match your filters.
      </div>
    );
  }

  return (
    <ul className="space-y-2">
      {clients.map((c) => (
        <ClientRow
          key={c.id}
          client={c}
          projectOptions={projectOptions}
          onEdit={onEdit}
          onRefresh={onRefresh}
        />
      ))}
    </ul>
  );
}

function ClientRow({
  client: c,
  projectOptions,
  onEdit,
  onRefresh,
}: {
  client: ClientWithProject;
  projectOptions: ProjectOption[];
  onEdit: (client: ClientWithProject) => void;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const businessName = c.business_name ?? c.client_name ?? `Client #${c.id}`;
  const services = c.services?.trim() || null;

  const goToDashboard = () => router.push(`/analytics?clientId=${c.id}`);

  return (
    <li
      onClick={goToDashboard}
      title="View on dashboard"
      className={cn(
        "group cursor-pointer rounded-xl border border-border/60 bg-card/40",
        "hover:bg-card/70 hover:border-border transition-colors",
        "px-4 py-3 flex items-center gap-4"
      )}
    >
            {/* Name + services tag */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold text-[14px] truncate">
                  {businessName}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-primary opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                <StatusPill active={!!c.client_status} />
              </div>
              {services && (
                <p className="mt-0.5 text-[12px] italic text-muted-foreground truncate">
                  ({services})
                </p>
              )}
            </div>

            {/* Platform chips */}
            <div className="shrink-0">
              <ConnectionDots
                ga={c.ga_id}
                gads={c.google_ads_id}
                fb={c.fb_account_id}
                lsa={c.lsa_customer_id}
                ghl={c.ghl_location_id}
                geogrids={c.geogrids}
                geogridLinks={c.geogrid_links}
                adviceLocal={c.advice_local_link}
              />
            </div>

            {/* Project picker */}
            <div
              className="shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <ProjectInlinePicker
                magnetClientId={c.id}
                linkedProjectId={c.linkedProject?.id ?? null}
                linkedProjectName={c.linkedProject?.name ?? null}
                projectOptions={projectOptions}
                onChanged={onRefresh}
              />
            </div>

            {/* Website */}
            <div
              className="shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {c.website ? (
                <a
                  href={
                    c.website.startsWith("http")
                      ? c.website
                      : `https://${c.website}`
                  }
                  target="_blank"
                  rel="noreferrer"
                  title={c.website}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground/70 hover:text-primary hover:bg-primary/10 transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : (
                <span
                  className="inline-flex h-8 w-8 items-center justify-center text-muted-foreground/30"
                  title="No website"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </span>
              )}
            </div>

            {/* Edit */}
            <Button
              variant="ghost"
              size="icon"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(c);
              }}
              title="Edit client"
              className="shrink-0 h-8 w-8 rounded-full text-muted-foreground/70 hover:text-foreground opacity-70 group-hover:opacity-100 transition-opacity"
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
    </li>
  );
}

function StatusPill({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide shrink-0",
        active
          ? "bg-emerald-500/15 text-emerald-400 ring-1 ring-inset ring-emerald-500/25"
          : "bg-muted/30 text-muted-foreground/70 ring-1 ring-inset ring-muted-foreground/15"
      )}
    >
      <span
        className={cn(
          "h-1 w-1 rounded-full",
          active ? "bg-emerald-400" : "bg-muted-foreground/40"
        )}
      />
      {active ? "Active" : "Inactive"}
    </span>
  );
}
