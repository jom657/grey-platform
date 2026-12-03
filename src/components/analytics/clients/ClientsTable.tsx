"use client";

import { useIsHidden } from "@/components/shared/modules-context";
import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  ChevronRight,
  CircleDollarSign,
  Compass,
  ExternalLink,
  FileText,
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
  Bot,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConnectionDots } from "./ConnectionDots";
import { ProjectInlinePicker } from "./ProjectInlinePicker";
import { StripeCustomerPicker } from "./StripeCustomerPicker";
import { MuseConnectorDialog } from "@/components/project/muse-connector-card";
import {
  BillingPill,
  BILLING_STYLE,
  fmtCents,
  fmtUnix,
} from "@/components/analytics/billing/billing-ui";
import type {
  ClientAccountWithProject,
  HubProjectOption,
  ServiceSummary,
} from "@/actions/clients";

const COL_SPAN = 7;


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
  onEditAiContext,
  onRefresh,
  onCreateProject,
  isAdmin,
}: {
  clients: ClientAccountWithProject[];
  projectOptions: HubProjectOption[];
  onEdit: (client: ClientAccountWithProject) => void;
  onEditAiContext: (client: ClientAccountWithProject) => void;
  onRefresh: () => void;
  onCreateProject: (client: ClientAccountWithProject) => void;
  isAdmin: boolean;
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
              <th className="font-medium px-4 py-2.5 text-right w-[160px]">Actions</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <ClientRow
                key={c.id}
                client={c}
                projectOptions={projectOptions}
                onEdit={onEdit}
                onEditAiContext={onEditAiContext}
                onRefresh={onRefresh}
                onCreateProject={onCreateProject}
                isAdmin={isAdmin}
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
  onEditAiContext,
  onRefresh,
  onCreateProject,
  isAdmin,
}: {
  client: ClientAccountWithProject;
  projectOptions: HubProjectOption[];
  onEdit: (client: ClientAccountWithProject) => void;
  onEditAiContext: (client: ClientAccountWithProject) => void;
  onRefresh: () => void;
  onCreateProject: (client: ClientAccountWithProject) => void;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const billingHidden = useIsHidden()("/analytics/billing");
  const [expanded, setExpanded] = useState(false);
  const [museOpen, setMuseOpen] = useState(false);
  const detailId = `client-detail-${c.id}`;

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
      {/* Row-wide click is a mouse convenience; the real, keyboard-focusable
          toggle is the chevron button in the Actions cell (aria-expanded). */}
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

        {/* Billing — coarse pill for everyone; admins deep-link to full billing. */}
        <td className="px-3 py-2.5 align-middle hidden md:table-cell">
          {c.billingStatusCoarse ? (
            isAdmin && !billingHidden ? (
              <a
                href={`/analytics/billing?client=${c.id}`}
                onClick={stop}
                title="Open full billing"
                className="inline-flex hover:opacity-80 transition-opacity"
              >
                <BillingPill status={c.billingStatusCoarse} />
              </a>
            ) : (
              <BillingPill status={c.billingStatusCoarse} />
            )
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
            {c.status === "ACTIVE" && (
              <IconBtn
                title="View on dashboard"
                onClick={() => router.push(`/analytics?clientId=${encodeURIComponent(c.id)}`)}
              >
                <BarChart3 className="h-3.5 w-3.5" />
              </IconBtn>
            )}
            {c.linkedProject && (
              <IconBtn title="MagBot connector" onClick={() => setMuseOpen(true)}>
                <Bot className="h-3.5 w-3.5" />
              </IconBtn>
            )}
            {c.linkedProject && museOpen && (
              <MuseConnectorDialog
                projectId={c.linkedProject.id}
                title={c.businessName}
                open={museOpen}
                onOpenChange={setMuseOpen}
              />
            )}
            <IconBtn title="Brain" onClick={() => onEditAiContext(c)}>
              <Sparkles className="h-3.5 w-3.5" />
            </IconBtn>
            <IconBtn title="Edit client" onClick={() => onEdit(c)}>
              <Pencil className="h-3.5 w-3.5" />
            </IconBtn>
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
          <td colSpan={COL_SPAN} className="border-b border-border/40 px-5 py-5">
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

                <section>
                  <SectionLabel icon={FolderOpen}>Project</SectionLabel>
                  {c.linkedProject ? (
                    <a
                      href={`/projects/${c.linkedProject.id}`}
                      className="inline-flex items-center gap-1 text-[12.5px] text-primary hover:underline"
                    >
                      {c.linkedProject.name}
                      <ExternalLink className="h-3 w-3 opacity-60" />
                    </a>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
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
                </section>
              </div>

              {/* ── Commercial ─────────────────────────────── billing + plans */}
              <div className="flex flex-col gap-5">
                {isAdmin && (
                  <section>
                    <SectionLabel icon={CircleDollarSign}>Billing</SectionLabel>
                    {c.liveBilling ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-baseline gap-1">
                            <span className="text-[21px] font-semibold leading-none tracking-tight tabular-nums">
                              {c.liveBilling.mrrCents != null
                                ? fmtCents(c.liveBilling.mrrCents)
                                : "—"}
                            </span>
                            {c.liveBilling.mrrCents != null && (
                              <span className="text-[11px] text-muted-foreground">/mo</span>
                            )}
                          </div>
                          <BillingPill status={c.liveBilling.status} />
                        </div>

                        {c.liveBilling.pastDueCents > 0 && (
                          <div className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-rose-500/12 px-2.5 py-1.5 text-[12px] font-medium text-rose-400 ring-1 ring-inset ring-rose-500/25">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            {fmtCents(c.liveBilling.pastDueCents)} past due
                          </div>
                        )}

                        {(c.liveBilling.lastPaymentAt || c.liveBilling.nextInvoiceAt) && (
                          <dl className="mt-2.5 space-y-1">
                            {c.liveBilling.lastPaymentAt && (
                              <MiniRow
                                label="Last payment"
                                value={`${fmtCents(c.liveBilling.lastPaymentCents)} · ${fmtUnix(c.liveBilling.lastPaymentAt)}`}
                              />
                            )}
                            {c.liveBilling.nextInvoiceAt && (
                              <MiniRow
                                label="Next invoice"
                                value={fmtUnix(c.liveBilling.nextInvoiceAt)}
                              />
                            )}
                          </dl>
                        )}

                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                          <StripeCustomerPicker
                            clientAccountId={c.id}
                            currentCustomerId={c.stripeCustomerId}
                            currentCustomerName={null}
                          />
                          {c.stripeCustomerId && (
                            <a
                              href={`https://dashboard.stripe.com/customers/${c.stripeCustomerId}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-primary"
                            >
                              Stripe <ExternalLink className="h-3 w-3 opacity-60" />
                            </a>
                          )}
                          {!billingHidden && (
                            <a
                              href={`/analytics/billing?client=${c.id}`}
                              className="text-[11.5px] text-primary hover:underline"
                            >
                              Full billing →
                            </a>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        <StripeCustomerPicker
                          clientAccountId={c.id}
                          currentCustomerId={c.stripeCustomerId}
                          currentCustomerName={null}
                        />
                        <span className="text-[11.5px] text-muted-foreground/60">
                          Not linked to Stripe
                        </span>
                      </div>
                    )}
                  </section>
                )}

                {/* Services — full breakdown w/ per-plan billing state */}
                {(c.servicePlans.length > 0 || (c.services && c.services.trim())) && (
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
                            <span className="ml-auto shrink-0">
                              <BillingPill status={p.billingStatus} />
                            </span>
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
                  </section>
                )}
              </div>

              {/* Notes — spans the row; prose capped for readability */}
              {c.notes && (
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

/** Compact label/value row for the billing card. */
function MiniRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2 text-[12px]">
      <dt className="w-[84px] shrink-0 text-muted-foreground/70">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{value}</dd>
    </div>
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
