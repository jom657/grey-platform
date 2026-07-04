"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  ChevronRight,
  Compass,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  Globe,
  LayoutDashboard,
  Pencil,
  Plug,
  Sheet as SheetIcon,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConnectionDots } from "./ConnectionDots";
import { ProjectInlinePicker } from "./ProjectInlinePicker";
import { StripeCustomerPicker } from "./StripeCustomerPicker";
import type {
  ClientAccountWithProject,
  HubProjectOption,
  ServiceSummary,
} from "@/actions/clients";

const COL_SPAN = 6;

// Billing status → label + chip classes.
const BILLING_STYLE: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAID: { label: "Paid", cls: "bg-sky-500/15 text-sky-400 ring-sky-500/25" },
  PENDING: { label: "Pending", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
  CANCELED: { label: "Canceled", cls: "bg-rose-500/12 text-rose-400 ring-rose-500/20" },
  // Live Stripe-derived variants:
  PAYING: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAST_DUE: { label: "Past due", cls: "bg-rose-500/15 text-rose-400 ring-rose-500/25" },
  LAPSED: { label: "Lapsed", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
};

function fmtCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}
function fmtUnix(secs: number | null | undefined): string {
  if (secs == null) return "—";
  return new Date(secs * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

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
  projectOptions,
  onEdit,
  onRefresh,
  onCreateProject,
}: {
  clients: ClientAccountWithProject[];
  projectOptions: HubProjectOption[];
  onEdit: (client: ClientAccountWithProject) => void;
  onRefresh: () => void;
  onCreateProject: (client: ClientAccountWithProject) => void;
}) {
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
              <th className="font-medium px-4 py-2.5">Client</th>
              <th className="font-medium px-3 py-2.5 hidden md:table-cell">Services</th>
              <th className="font-medium px-3 py-2.5 hidden md:table-cell">Billing</th>
              <th className="font-medium px-3 py-2.5 hidden lg:table-cell text-center">Integrations</th>
              <th className="font-medium px-3 py-2.5 hidden sm:table-cell">Project</th>
              <th className="font-medium px-4 py-2.5 text-right w-[130px]">Actions</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <ClientRow
                key={c.id}
                client={c}
                projectOptions={projectOptions}
                onEdit={onEdit}
                onRefresh={onRefresh}
                onCreateProject={onCreateProject}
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
  projectOptions,
  onEdit,
  onRefresh,
  onCreateProject,
}: {
  client: ClientAccountWithProject;
  projectOptions: HubProjectOption[];
  onEdit: (client: ClientAccountWithProject) => void;
  onRefresh: () => void;
  onCreateProject: (client: ClientAccountWithProject) => void;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);

  const website = normUrl(c.website);
  const drive = driveUrl(c.clientDrive);
  const sheet = sheetUrl(c.clientSheet);
  const gmb = normUrl(c.reviewLink);

  const integrationCount = [
    c.gaId,
    c.googleAdsId,
    c.fbAccountId,
    c.lsaCustomerId,
    c.ghlLocationId,
    c.geogrids || c.geogridLinks,
    c.adviceLocalLink,
  ].filter((v) => !!v?.toString().trim()).length;

  const secondary = c.contactName || hostOf(c.website);
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <Fragment>
      <tr
        onClick={() => setExpanded((v) => !v)}
        className={cn(
          "group cursor-pointer border-b border-border/40 transition-colors",
          expanded ? "bg-card/60" : "hover:bg-muted/20"
        )}
      >
        {/* Client */}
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
                <span className="font-semibold text-[13.5px] truncate">
                  {c.businessName || "Unnamed client"}
                </span>
                {c.status !== "ACTIVE" && (
                  <span className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide bg-muted/50 text-muted-foreground/80 ring-1 ring-inset ring-border/50">
                    Archived
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[12px] text-muted-foreground truncate">
                {secondary || <span className="text-muted-foreground/40">No contact set</span>}
              </div>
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

        {/* Billing — live Stripe status wins when the client is linked. */}
        <td className="px-3 py-2.5 align-middle hidden md:table-cell">
          {c.liveBilling ? (
            <BillingPill status={c.liveBilling.status} />
          ) : c.billing ? (
            <BillingPill status={c.billing} />
          ) : (
            <span className="text-[12px] text-muted-foreground/40">—</span>
          )}
        </td>

        {/* Connected */}
        <td className="px-3 py-2.5 align-middle hidden lg:table-cell text-center">
          {integrationCount > 0 ? (
            <span
              title={`${integrationCount} platform integration${integrationCount === 1 ? "" : "s"}`}
              className="inline-flex items-center gap-1 rounded-full bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground ring-1 ring-inset ring-border/50 tabular-nums"
            >
              <Plug className="h-3 w-3" />
              {integrationCount}
            </span>
          ) : (
            <span className="text-[12px] text-muted-foreground/30">—</span>
          )}
        </td>

        {/* Project */}
        <td className="px-3 py-2.5 align-middle hidden sm:table-cell">
          {c.linkedProject ? (
            <a
              href={`/projects/${c.linkedProject.id}`}
              onClick={stop}
              title={`Open ${c.linkedProject.name}`}
              className="inline-flex items-center gap-1 max-w-[180px] rounded-md bg-primary/10 px-2 py-1 text-[11.5px] text-primary hover:bg-primary/15 transition-colors"
            >
              <span className="truncate">{c.linkedProject.name}</span>
              <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
            </a>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                stop(e);
                onCreateProject(c);
              }}
              className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground/70 hover:text-primary transition-colors"
            >
              <FolderPlus className="h-3.5 w-3.5" /> Create
            </button>
          )}
        </td>

        {/* Actions */}
        <td className="px-4 py-2.5 align-middle">
          <div className="flex items-center justify-end gap-0.5" onClick={stop}>
            {c.magnetClientId != null && (
              <IconBtn
                title="View on dashboard"
                onClick={() => router.push(`/analytics?clientId=${c.magnetClientId}`)}
              >
                <BarChart3 className="h-3.5 w-3.5" />
              </IconBtn>
            )}
            <IconBtn title="Edit client" onClick={() => onEdit(c)}>
              <Pencil className="h-3.5 w-3.5" />
            </IconBtn>
            <ChevronRight
              className={cn(
                "h-4 w-4 ml-0.5 text-muted-foreground/50 transition-transform",
                expanded && "rotate-90 text-primary"
              )}
            />
          </div>
        </td>
      </tr>

      {expanded && (
        <tr className="bg-background/30">
          <td colSpan={COL_SPAN} className="px-5 py-5 border-b border-border/40">
            {/* Packed multi-column flow — sections tile tightly across the full
                width so sparse clients don't leave large empty bands. */}
            <div className="gap-x-8 sm:columns-2 lg:columns-3 [&>*]:mb-5 [&>*]:break-inside-avoid">
              {/* Contact */}
              <DetailGroup
                title="Contact"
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

              {/* Services & billing */}
              {(c.servicePlans.length > 0 || (c.services && c.services.trim())) && (
                <div>
                  <SectionLabel>Services &amp; billing</SectionLabel>
                  {c.servicePlans.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                      {c.servicePlans.map((p) => (
                        <div
                          key={p.code}
                          className="inline-flex items-center gap-2 rounded-lg border border-border/60 bg-card/50 px-2.5 py-1 text-[12px]"
                        >
                          <span className="font-medium">{p.label}</span>
                          {p.packageLabel && (
                            <span className="text-muted-foreground truncate">· {p.packageLabel}</span>
                          )}
                          <span className="ml-auto shrink-0">
                            <BillingPill status={p.billingStatus} />
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] italic text-muted-foreground">{c.services}</p>
                  )}
                </div>
              )}

              {/* Billing (Stripe) */}
              <div>
                <SectionLabel>Billing (Stripe)</SectionLabel>
                {c.liveBilling ? (
                  <div className="flex flex-col gap-2 text-[12.5px]">
                    <div className="flex items-center gap-2">
                      <BillingPill status={c.liveBilling.status} />
                      {c.stripeCustomerId && (
                        <a
                          href={`https://dashboard.stripe.com/customers/${c.stripeCustomerId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          View in Stripe <ExternalLink className="h-3 w-3 opacity-60" />
                        </a>
                      )}
                    </div>
                    <dl className="space-y-1">
                      {[
                        {
                          label: "MRR",
                          value:
                            c.liveBilling.mrrCents != null
                              ? `${fmtCents(c.liveBilling.mrrCents)}/mo`
                              : null,
                        },
                        {
                          label: "Last payment",
                          value: c.liveBilling.lastPaymentAt
                            ? `${fmtCents(c.liveBilling.lastPaymentCents)} · ${fmtUnix(c.liveBilling.lastPaymentAt)}`
                            : null,
                        },
                        {
                          label: "Next invoice",
                          value: c.liveBilling.nextInvoiceAt
                            ? fmtUnix(c.liveBilling.nextInvoiceAt)
                            : null,
                        },
                        {
                          label: "Past due",
                          value:
                            c.liveBilling.pastDueCents > 0
                              ? fmtCents(c.liveBilling.pastDueCents)
                              : null,
                        },
                      ]
                        .filter((i) => i.value != null)
                        .map((i) => (
                          <div key={i.label} className="flex items-baseline gap-2 text-[12px]">
                            <dt className="w-[84px] shrink-0 text-muted-foreground/70">
                              {i.label}
                            </dt>
                            <dd className="min-w-0 flex-1 break-words">{i.value}</dd>
                          </div>
                        ))}
                    </dl>
                    <StripeCustomerPicker
                      clientAccountId={c.id}
                      currentCustomerId={c.stripeCustomerId}
                      currentCustomerName={null}
                    />
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-[12px] text-muted-foreground/70">Not linked to Stripe.</p>
                    <StripeCustomerPicker
                      clientAccountId={c.id}
                      currentCustomerId={c.stripeCustomerId}
                      currentCustomerName={null}
                    />
                  </div>
                )}
              </div>

              {/* Project */}
              <div>
                <SectionLabel>Project</SectionLabel>
                {c.linkedProject ? (
                  <a
                    href={`/projects/${c.linkedProject.id}`}
                    className="inline-flex items-center gap-1 text-[12.5px] text-primary hover:underline"
                  >
                    {c.linkedProject.name}
                    <ExternalLink className="h-3 w-3 opacity-60" />
                  </a>
                ) : (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1.5 text-[12px]"
                      onClick={() => onCreateProject(c)}
                    >
                      <FolderPlus className="h-3.5 w-3.5" /> Create project
                    </Button>
                    <ProjectInlinePicker
                      clientAccountId={c.id}
                      linkedProjectId={null}
                      linkedProjectName={null}
                      projectOptions={projectOptions}
                      onChanged={onRefresh}
                    />
                  </div>
                )}
              </div>

              {/* Links & dashboards */}
              {(website || drive || sheet || normUrl(c.swydoDashboardLink) || gmb || normUrl(c.adviceLocalLink)) && (
                <div>
                  <SectionLabel>Links &amp; dashboards</SectionLabel>
                  <div className="flex flex-wrap gap-1.5">
                    <LinkChip href={website} icon={Globe} label="Website" />
                    <LinkChip href={drive} icon={FolderOpen} label="Drive" />
                    <LinkChip href={sheet} icon={SheetIcon} label="Sheet" />
                    <LinkChip href={normUrl(c.swydoDashboardLink)} icon={LayoutDashboard} label="Swydo" />
                    <LinkChip href={gmb} icon={Star} label="Review / GMB" />
                    <LinkChip href={normUrl(c.adviceLocalLink)} icon={Compass} label="AdviceLocal" />
                  </div>
                </div>
              )}

              {/* Integrations */}
              {integrationCount > 0 && (
                <div>
                  <SectionLabel>Integrations</SectionLabel>
                  <ConnectionDots
                    ga={c.gaId}
                    gads={c.googleAdsId}
                    fb={c.fbAccountId}
                    lsa={c.lsaCustomerId}
                    ghl={c.ghlLocationId}
                    geogrids={c.geogrids}
                    geogridLinks={c.geogridLinks}
                    adviceLocal={c.adviceLocalLink}
                  />
                </div>
              )}

              {/* Notes */}
              {c.notes && (
                <div>
                  <SectionLabel>Notes</SectionLabel>
                  <p className="text-[12px] text-foreground/90 whitespace-pre-wrap leading-relaxed">
                    {c.notes}
                  </p>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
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
      className="h-8 w-8 rounded-full text-muted-foreground/70 hover:text-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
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

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] uppercase tracking-wide text-muted-foreground/70 mb-1.5">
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

function DetailGroup({ title, items }: { title: string; items: DetailItem[] }) {
  const present = items.filter((i) => (i.value && i.value.trim()) || i.href);
  return (
    <div>
      <SectionLabel>{title}</SectionLabel>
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
    </div>
  );
}

function BillingPill({ status }: { status: string }) {
  const style = BILLING_STYLE[status];
  if (!style) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide shrink-0 ring-1 ring-inset",
        style.cls
      )}
    >
      {style.label}
    </span>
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
