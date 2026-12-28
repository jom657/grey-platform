"use client";

import { Fragment, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  Bot,
  ChevronRight,
  Compass,
  ExternalLink,
  FileText,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  Globe,
  LayoutDashboard,
  Link2,
  Mail,
  Package,
  Pencil,
  Plug,
  Sheet as SheetIcon,
  Sparkles,
  Star,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { ConnectionDots } from "./ConnectionDots";
import { clientIntegrations, INTEGRATION_LABELS } from "@/lib/clients/integrations";
import { CopyReportLinkButton } from "@/components/agency-workspace/CopyReportLinkButton";
import { ReportReadyPill } from "@/components/agency-workspace/StatusPill";
import Link from "next/link";
import { toast } from "sonner";
import { createProjectForClient } from "@/actions/projects";
import {
  CLIENTS_COLUMNS,
  CLIENTS_COL_SPAN,
  clientProjectHref,
  clientRowHref,
  type ClientsHost,
} from "./clients-page-config";
import { opensAgency } from "@/lib/agencies/constants";
import { BILLING_STYLE } from "@/components/analytics/billing/billing-ui";
import type {
  ClientAccountWithProject,
  ServiceSummary,
} from "@/actions/clients";

// Deterministic monogram palette (chip pattern — theme-safe).
const MONO = [
  "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25",
  "bg-sky-500/15 text-sky-400 ring-sky-500/25",
  "bg-violet-500/15 text-violet-400 ring-violet-500/25",
  "bg-amber-500/15 text-amber-400 ring-amber-500/25",
  "bg-rose-500/15 text-rose-400 ring-rose-500/25",
  "bg-teal-500/15 text-teal-400 ring-teal-500/25",
  "bg-indigo-500/15 text-indigo-400 ring-indigo-500/25",
  "bg-fuchsia-500/15 text-fuchsia-400 ring-fuchsia-500/25",
];
function monoClass(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return MONO[h % MONO.length];
}
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// ── URL helpers ──────────────────────────────────────────────────────────────
function normUrl(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  if (!t) return null;
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}
function driveUrl(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  if (!t) return null;
  return /^https?:\/\//i.test(t) ? t : `https://drive.google.com/drive/folders/${t}`;
}
function sheetUrl(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  if (!t) return null;
  return /^https?:\/\//i.test(t) ? t : `https://docs.google.com/spreadsheets/d/${t}`;
}
function hostOf(v: string | null | undefined): string | null {
  const u = normUrl(v);
  if (!u) return null;
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return v ?? null;
  }
}

export function ClientsTable({
  clients,
  onEdit,
  onEditAiContext,
  onChatWithAi,
  host = "team",
  inPortal = false,
  selectedIds,
  onToggle,
  onToggleAll,
}: {
  clients: ClientAccountWithProject[];
  onEdit: (client: ClientAccountWithProject) => void;
  onEditAiContext: (client: ClientAccountWithProject) => void;
  /** Opens the AI agent's chat for the row's client. Omit to hide the button. */
  onChatWithAi?: (client: ClientAccountWithProject) => void;
  host?: ClientsHost;
  /** The team's table inside the agency's portal: rows open the portal client page. */
  inPortal?: boolean;
  /** Row selection for bulk actions. Omit all three to hide the checkboxes. */
  selectedIds?: ReadonlySet<string>;
  onToggle?: (id: string) => void;
  onToggleAll?: (checked: boolean) => void;
}) {
  const selectable = !!selectedIds && !!onToggle && !!onToggleAll;
  const allSelected = selectable && clients.length > 0 && clients.every((c) => selectedIds!.has(c.id));
  const someSelected = selectable && clients.some((c) => selectedIds!.has(c.id));
  if (clients.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border/60 py-16 text-center">
        <p className="text-[13px] text-muted-foreground">
          No clients match your filters.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/30">
      <div className="overflow-auto max-h-[calc(100vh-330px)] min-h-[280px]">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="text-[10.5px] uppercase tracking-wide text-muted-foreground/80 [&>th]:sticky [&>th]:top-0 [&>th]:z-[2] [&>th]:bg-card [&>th]:border-b [&>th]:border-border/60">
              {selectable && (
                <th className="w-9 pl-4 pr-0 py-2.5">
                  <Checkbox
                    aria-label="Select all clients"
                    checked={allSelected ? true : someSelected ? "indeterminate" : false}
                    onCheckedChange={(v) => onToggleAll!(v === true)}
                  />
                </th>
              )}
              {CLIENTS_COLUMNS.map((col) => (
                <th key={col.key} className={col.className}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <ClientRow
                key={c.id}
                client={c}
                onEdit={onEdit}
                onEditAiContext={onEditAiContext}
                onChatWithAi={onChatWithAi}
                host={host}
                inPortal={inPortal}
                selected={selectable ? selectedIds!.has(c.id) : undefined}
                onToggle={selectable ? () => onToggle!(c.id) : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ClientRow({
  client: c,
  onEdit,
  onEditAiContext,
  onChatWithAi,
  host,
  inPortal,
  selected,
  onToggle,
}: {
  client: ClientAccountWithProject;
  onEdit: (client: ClientAccountWithProject) => void;
  onEditAiContext: (client: ClientAccountWithProject) => void;
  onChatWithAi?: (client: ClientAccountWithProject) => void;
  host: ClientsHost;
  inPortal: boolean;
  selected?: boolean;
  onToggle?: () => void;
}) {
  const router = useRouter();
  const rowHref = clientRowHref(host, c.id, c.agency?.id, inPortal);
  const projectHref = clientProjectHref(host, c);
  const [expanded, setExpanded] = useState(false);
  const detailId = `client-detail-${c.id}`;

  const website = normUrl(c.website);
  const drive = driveUrl(c.clientDrive);
  const sheet = sheetUrl(c.clientSheet);
  const gmb = normUrl(c.reviewLink);

  const integrations = clientIntegrations(c);
  const integrationCount = integrations.length;

  const secondary = c.contactName || hostOf(c.website);
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <Fragment>
      {/* Row-wide click is a mouse convenience that opens the client's page (or toggles the
          details when there is none). The keyboard paths are the client-name link and the
          chevron button in the Actions cell (aria-expanded). */}
      <tr
        onClick={(e) => {
          if (!rowHref) return setExpanded((v) => !v);
          if (e.metaKey || e.ctrlKey) window.open(rowHref, "_blank", "noopener");
          else router.push(rowHref);
        }}
        className={cn(
          "group cursor-pointer border-b border-border/40 transition-colors",
          expanded ? "bg-card/60" : "hover:bg-muted/20"
        )}
      >
        {/* Client */}
        {onToggle && (
          <td className="w-9 pl-4 pr-0 py-2.5 align-middle" onClick={stop}>
            <Checkbox
              aria-label={`Select ${c.businessName}`}
              checked={!!selected}
              onCheckedChange={() => onToggle()}
            />
          </td>
        )}
        <td className="px-4 py-2.5 align-middle">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[12px] font-semibold ring-1 ring-inset",
                monoClass(c.businessName || c.id)
              )}
            >
              {initials(c.businessName || "?")}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {rowHref ? (
                  <Link
                    href={rowHref}
                    prefetch={opensAgency(rowHref) ? false : undefined}
                    onClick={stop}
                    className="rounded-sm font-semibold text-[13.5px] truncate outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-primary/50"
                  >
                    {c.businessName || "Unnamed client"}
                  </Link>
                ) : (
                  <span className="font-semibold text-[13.5px] truncate">
                    {c.businessName || "Unnamed client"}
                  </span>
                )}
                {c.reportReady && <ReportReadyPill />}
                {c.status !== "ACTIVE" && (
                  <span className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide bg-rose-500/15 text-rose-600 dark:text-rose-400 ring-1 ring-inset ring-rose-500/30">
                    Cancelled
                  </span>
                )}
              </div>
              {secondary ? (
                <div className="mt-0.5 truncate text-[12px] text-muted-foreground">
                  {secondary}
                </div>
              ) : !c.contactEmail ? (
                <div className="mt-0.5 truncate text-[12px] text-muted-foreground/40">
                  No contact set
                </div>
              ) : null}
              {c.contactEmail && (
                <a
                  href={`mailto:${c.contactEmail}`}
                  onClick={stop}
                  title={c.contactEmail}
                  className="mt-0.5 flex items-center gap-1 text-[11.5px] text-muted-foreground/70 transition-colors hover:text-primary"
                >
                  <Mail className="h-3 w-3 shrink-0 opacity-70" />
                  <span className="truncate">{c.contactEmail}</span>
                </a>
              )}
            </div>
          </div>
        </td>

        {/* Services */}
        <td className="px-3 py-2.5 align-middle hidden md:table-cell">
          {c.servicePlans.length > 0 ? (
            <div className="flex items-center gap-1 flex-wrap">
              {c.servicePlans.map((p) => (
                <ServiceChip key={p.code} plan={p} />
              ))}
            </div>
          ) : (
            <span className="text-[12px] text-muted-foreground/40">—</span>
          )}
        </td>

        {/* Connected */}
        <td className="px-3 py-2.5 align-middle hidden lg:table-cell text-center">
          {integrationCount > 0 ? (
            <span
              title={integrations.map((k) => INTEGRATION_LABELS[k]).join(", ")}
              className="inline-flex items-center gap-1 rounded-full bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground ring-1 ring-inset ring-border/50 tabular-nums"
            >
              <Plug className="h-3 w-3" />
              {integrationCount}
            </span>
          ) : (
            <span className="text-[12px] text-muted-foreground/30">—</span>
          )}
        </td>

        {/* Actions */}
        <td className="px-4 py-2.5 align-middle">
          <div className="flex items-center justify-end gap-0.5" onClick={stop}>
            {/* Hover-only buttons first; the always-visible Project and Report link sit at the end, by the chevron. */}
            {host === "portal" && rowHref && (
              <IconBtn title="Open client report" onClick={() => router.push(rowHref)}>
                <BarChart3 className="h-3.5 w-3.5" />
              </IconBtn>
            )}
            {host === "team" && c.status === "ACTIVE" && (
              <IconBtn
                title="View on dashboard"
                onClick={() => router.push(`/analytics?clientId=${encodeURIComponent(c.id)}`)}
              >
                <BarChart3 className="h-3.5 w-3.5" />
              </IconBtn>
            )}
            {onChatWithAi && (
              <IconBtn title="Chat with AI" onClick={() => onChatWithAi(c)}>
                <Bot className="h-3.5 w-3.5" />
              </IconBtn>
            )}
            <IconBtn title="Brain" onClick={() => onEditAiContext(c)}>
              <Sparkles className="h-3.5 w-3.5" />
            </IconBtn>
            <IconBtn title="Edit client" onClick={() => onEdit(c)}>
              <Pencil className="h-3.5 w-3.5" />
            </IconBtn>
            {projectHref && (
              <Link
                href={projectHref}
                title="Open project"
                aria-label={`Open ${c.businessName || "client"} project`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
              >
                <FolderKanban className="h-3.5 w-3.5" />
              </Link>
            )}
            {!projectHref && host === "team" && <CreateProjectButton clientAccountId={c.id} businessName={c.businessName} />}
            <CopyReportLinkButton clientAccountId={c.id} scope={host === "team" ? "team" : "portal"} businessName={c.businessName} />
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-controls={detailId}
              title={expanded ? "Collapse details" : "Expand details"}
              className="ml-0.5 flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground/50 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50"
            >
              <ChevronRight
                className={cn(
                  "h-4 w-4 transition-transform",
                  expanded && "rotate-90 text-primary"
                )}
              />
            </button>
          </div>
        </td>
      </tr>

      {expanded && (
        <tr id={detailId} className="bg-background/30">
          <td colSpan={CLIENTS_COL_SPAN + (onToggle ? 1 : 0)} className="border-b border-border/40 px-5 py-5">
            {/* Controlled column-stacks grouped by meaning (Commercial ·
                Relationship · Resources). Each column packs top-down so short
                sections never leave dead bands the way an auto-row grid does.
                Sections are flat + iconized; billing leads via a big MRR
                figure, not a floating box. */}
            <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-3">
              {/* ── Identity ────────────────────────────── contact + project */}
              <div className="flex flex-col gap-5">
                <DetailGroup
                  title="Contact"
                  icon={User}
                  items={[
                    { label: "Name", value: c.contactName },
                    {
                      label: "Email",
                      value: c.contactEmail,
                      href: c.contactEmail ? `mailto:${c.contactEmail}` : null,
                    },
                    {
                      label: "Phone",
                      value: c.phone,
                      href: c.phone ? `tel:${c.phone.replace(/\s+/g, "")}` : null,
                    },
                  ]}
                />
              </div>

              {/* ── Commercial ─────────────────────────────── billing + plans */}
              <div className="flex flex-col gap-5">
                {/* Services — full breakdown w/ per-plan billing state */}
                {host === "team" && (c.servicePlans.length > 0 || (c.services && c.services.trim())) && (
                  <section>
                    <SectionLabel icon={Package}>Services</SectionLabel>
                    {c.servicePlans.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        {c.servicePlans.map((p) => (
                          <div
                            key={p.code}
                            className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/50 px-2.5 py-1 text-[12px]"
                          >
                            <span className="font-medium">{p.label}</span>
                            {p.packageLabel && (
                              <span className="truncate text-muted-foreground">
                                · {p.packageLabel}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[12px] italic text-muted-foreground">{c.services}</p>
                    )}
                  </section>
                )}
              </div>

              {/* ── Resources ──────────────────────────── links + integrations */}
              <div className="flex flex-col gap-5">
                {(website || drive || sheet || normUrl(c.swydoDashboardLink) || gmb || normUrl(c.adviceLocalLink)) && (
                  <section>
                    <SectionLabel icon={Link2}>Links &amp; dashboards</SectionLabel>
                    <div className="flex flex-wrap gap-1.5">
                      <LinkChip href={website} icon={Globe} label="Website" />
                      <LinkChip href={drive} icon={FolderOpen} label="Drive" />
                      <LinkChip href={sheet} icon={SheetIcon} label="Sheet" />
                      <LinkChip href={normUrl(c.swydoDashboardLink)} icon={LayoutDashboard} label="Swydo" />
                      <LinkChip href={gmb} icon={Star} label="Review / GMB" />
                      <LinkChip href={normUrl(c.adviceLocalLink)} icon={Compass} label="AdviceLocal" />
                    </div>
                  </section>
                )}

                {integrationCount > 0 && (
                  <section>
                    <SectionLabel icon={Plug}>Integrations</SectionLabel>
                    <ConnectionDots items={integrations} />
                  </section>
                )}
              </div>

              {/* Notes — spans the row; prose capped for readability */}
              {host === "team" && c.notes && (
                <section className="lg:col-span-3">
                  <SectionLabel icon={FileText}>Notes</SectionLabel>
                  <p className="max-w-[70ch] whitespace-pre-wrap text-[12px] leading-relaxed text-foreground/90">
                    {c.notes}
                  </p>
                </section>
              )}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

/** Team only: a client with no project gets one here, then opens it. Always visible, like the Project link. */
function CreateProjectButton({ clientAccountId, businessName }: { clientAccountId: string; businessName: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      title="Create project"
      aria-label={`Create a project for ${businessName || "this client"}`}
      onClick={() =>
        start(async () => {
          const r = await createProjectForClient(clientAccountId);
          if ("error" in r) {
            toast.error(r.error);
            return;
          }
          router.push(`/projects/${encodeURIComponent(r.projectId)}`);
        })
      }
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50 disabled:opacity-50"
    >
      <FolderPlus className={cn("h-3.5 w-3.5", pending && "animate-pulse")} />
    </button>
  );
}

function IconBtn({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onClick}
      title={title}
      // Always visible on touch (no hover); reveal-on-hover only where a
      // pointer can hover, so mobile/tablet users can still reach actions.
      className="h-8 w-8 rounded-full text-muted-foreground/70 opacity-100 transition-opacity hover:text-foreground focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
    >
      {children}
    </Button>
  );
}

function LinkChip({
  href,
  icon: Icon,
  label,
}: {
  href: string | null;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
}) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card/50 px-2.5 py-1.5 text-[12px] text-foreground/90 transition-colors hover:border-primary/40 hover:text-primary"
    >
      <Icon className="h-3.5 w-3.5 opacity-70" />
      {label}
      <ExternalLink className="h-3 w-3 opacity-50" />
    </a>
  );
}

function SectionLabel({
  icon: Icon,
  children,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <p className="mb-1.5 flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted-foreground/70">
      {Icon && <Icon className="h-3 w-3 opacity-70" />}
      {children}
    </p>
  );
}

type DetailItem = {
  label: string;
  value?: string | null;
  href?: string | null;
  mono?: boolean;
};

function DetailGroup({
  title,
  icon,
  items,
}: {
  title: string;
  icon?: React.ComponentType<{ className?: string }>;
  items: DetailItem[];
}) {
  const present = items.filter((i) => (i.value && i.value.trim()) || i.href);
  return (
    <section>
      <SectionLabel icon={icon}>{title}</SectionLabel>
      {present.length === 0 ? (
        <p className="text-[12px] text-muted-foreground/40">—</p>
      ) : (
        <dl className="space-y-1">
          {present.map((i) => (
            <div key={i.label} className="flex items-baseline gap-2 text-[12px]">
              <dt className="w-[84px] shrink-0 text-muted-foreground/70">{i.label}</dt>
              <dd
                className={cn(
                  "min-w-0 flex-1 break-words",
                  i.mono && "font-mono text-[11px]"
                )}
              >
                {i.href ? (
                  /^https?:/i.test(i.href) ? (
                    <a
                      href={i.href}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary hover:underline inline-flex items-center gap-1"
                    >
                      {i.value ?? "Open"}
                      <ExternalLink className="h-3 w-3 opacity-60 shrink-0" />
                    </a>
                  ) : (
                    <a href={i.href} className="text-primary hover:underline">
                      {i.value}
                    </a>
                  )
                ) : (
                  i.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}


function ServiceChip({ plan }: { plan: ServiceSummary }) {
  const style = BILLING_STYLE[plan.billingStatus] ?? BILLING_STYLE.CANCELED;
  const title = `${plan.label}${plan.packageLabel ? " · " + plan.packageLabel : ""} — ${style.label}${plan.price ? " · " + plan.price : ""}`;
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset shrink-0",
        style.cls,
        plan.billingStatus === "CANCELED" && "line-through opacity-70"
      )}
    >
      {plan.code}
    </span>
  );
}
