"use client";

import { ExternalLink, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr>
            <th className="text-left">Business</th>
            <th className="text-left">Status</th>
            <th className="text-left">Project</th>
            <th className="text-left">Connections</th>
            <th className="text-left">Website</th>
            <th className="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {clients.map((c) => {
            const businessName =
              c.business_name ?? c.client_name ?? `Client #${c.id}`;
            const subline =
              c.client_name && c.client_name !== c.business_name
                ? c.client_name
                : null;
            return (
              <tr
                key={c.id}
                className="cursor-pointer"
                onClick={() => onEdit(c)}
              >
                <td>
                  <div className="font-medium truncate max-w-[280px]">
                    {businessName}
                  </div>
                  {subline && (
                    <div className="text-[11px] text-muted-foreground truncate max-w-[280px]">
                      {subline}
                    </div>
                  )}
                </td>
                <td>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[11px]",
                      c.client_status
                        ? "bg-emerald-500/12 text-emerald-500 ring-1 ring-inset ring-emerald-500/25 border-transparent"
                        : "bg-muted/40 text-muted-foreground border-transparent"
                    )}
                  >
                    {c.client_status ? "Active" : "Inactive"}
                  </Badge>
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  <ProjectInlinePicker
                    magnetClientId={c.id}
                    linkedProjectId={c.linkedProject?.id ?? null}
                    linkedProjectName={c.linkedProject?.name ?? null}
                    projectOptions={projectOptions}
                    onChanged={onRefresh}
                  />
                </td>
                <td>
                  <ConnectionDots
                    ga={c.ga_id}
                    gads={c.google_ads_id}
                    fb={c.fb_account_id}
                    lsa={c.lsa_customer_id}
                    ghl={c.ghl_location_id}
                  />
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  {c.website ? (
                    <a
                      href={
                        c.website.startsWith("http")
                          ? c.website
                          : `https://${c.website}`
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[12px] text-primary hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  ) : (
                    <span className="text-[12px] text-muted-foreground/60">
                      —
                    </span>
                  )}
                </td>
                <td className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(c);
                    }}
                    className="h-7 gap-1 text-[12px]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
