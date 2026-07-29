"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createProject, getAssignableUsers, ProjectState } from "@/actions/projects";
import { getDepartmentsWithUsers } from "@/actions/departments";
import { listUnlinkedClientAccounts } from "@/actions/clients";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchableCheckboxList } from "@/components/ui/searchable-checkbox-list";
import { Badge } from "@/components/ui/badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { getTemplatesForSelect } from "@/actions/templates";
import { ServiceCode } from "@prisma/client";
import {
  SERVICE_META,
  SERVICE_ORDER,
  getPackages,
  formatServicePrice,
} from "@/lib/onboarding/catalog";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  FolderOpen,
  FolderPlus,
  Globe,
  LayoutTemplate,
  Loader2,
  Megaphone,
  Package,
  Plus,
  Sparkles,
  TrendingUp,
  UserPlus,
  Users,
  Briefcase,
} from "lucide-react";

const initialState: ProjectState = {};

interface AssignableUser {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
}

interface DepartmentWithUsers {
  id: string;
  name: string;
  users: AssignableUser[];
}

interface ClientOption {
  id: string;
  businessName: string;
  contactEmail: string | null;
}

// Per-service accent icon for the service picker. Keeps the surface legible at a
// glance without inventing new brand colors (all ride the primary accent).
const SERVICE_ICON: Record<string, typeof Package> = {
  SEO: TrendingUp,
  WEB: Globe,
  ADS: Megaphone,
  WEB_OWEN: Sparkles,
};

// Small reusable section header: icon chip + label + optional trailing slot.
function SectionHeader({
  icon: Icon,
  label,
  hint,
  trailing,
}: {
  icon: typeof Package;
  label: string;
  hint?: string;
  trailing?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold leading-tight tracking-tight">{label}</p>
        {hint && <p className="text-[11.5px] text-muted-foreground">{hint}</p>}
      </div>
      {trailing}
    </div>
  );
}

export function CreateProjectModal({
  presetClient,
  open: openProp,
  onOpenChange,
  hideTrigger = false,
}: {
  /** Pre-select a client + lock to a client project (from the Clients page). */
  presetClient?: { id: string; businessName: string };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
} = {}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = onOpenChange ?? setOpenState;
  const [state, formAction, isPending] = useActionState(createProject, initialState);

  // Controlled so the summary rail can preview it live.
  const [name, setName] = useState("");

  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [departments, setDepartments] = useState<DepartmentWithUsers[]>([]);
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>([]);
  const [templates, setTemplates] = useState<
    { id: string; name: string; description: string | null; _count: { tasks: number } }[]
  >([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>("");

  // Project kind: internal (team, default) vs client. Preset forces client.
  const [projectType, setProjectType] = useState<"internal" | "client">(
    presetClient ? "client" : "internal"
  );

  // Client: pick an existing account or create a new one inline.
  const [clientMode, setClientMode] = useState<"existing" | "new">("existing");
  const [clientAccounts, setClientAccounts] = useState<ClientOption[]>([]);
  const [selectedClientId, setSelectedClientId] = useState<string>(presetClient?.id ?? "");
  const [newClientName, setNewClientName] = useState("");
  const [newClientEmail, setNewClientEmail] = useState("");

  // Services attached to the client at creation. Presence in the map = selected;
  // the value is the chosen package key (or null when none picked yet).
  const [services, setServices] = useState<Partial<Record<ServiceCode, string | null>>>({});

  // Load users and departments when dialog opens
  useEffect(() => {
    if (open) {
      setLoadingUsers(true);
      Promise.all([
        getAssignableUsers(),
        getDepartmentsWithUsers(),
        getTemplatesForSelect(),
        listUnlinkedClientAccounts().catch(() => [] as ClientOption[]),
      ])
        .then(([usersData, deptsData, templatesData, clientsData]) => {
          setUsers(usersData);
          setDepartments(deptsData);
          setTemplates(templatesData);
          const list = [...clientsData];
          if (presetClient && !list.some((c) => c.id === presetClient.id)) {
            list.unshift({
              id: presetClient.id,
              businessName: presetClient.businessName,
              contactEmail: null,
            });
          }
          setClientAccounts(list);
        })
        .finally(() => setLoadingUsers(false));
    } else {
      setName("");
      setSelectedMembers([]);
      setUsers([]);
      setSelectedDepartments([]);
      setDepartments([]);
      setTemplates([]);
      setSelectedTemplate("");
      setClientAccounts([]);
      setProjectType(presetClient ? "client" : "internal");
      setClientMode("existing");
      setSelectedClientId(presetClient?.id ?? "");
      setNewClientName("");
      setNewClientEmail("");
      setServices({});
    }
  }, [open, presetClient]);

  // Close dialog on success
  useEffect(() => {
    if (state.success) {
      setOpen(false);
      setSelectedMembers([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.success]);

  const teamMembers = users.filter(
    (u) => u.role === "ADMIN" || u.role === "MANAGER" || u.role === "MEMBER"
  );
  const clients = users.filter((u) => u.role === "CLIENT");

  const selectedServiceCodes = useMemo(
    () => SERVICE_ORDER.filter((c) => c in services),
    [services]
  );

  // Live summary values for the left rail.
  const deptMemberCount = selectedDepartments.reduce(
    (sum, id) => sum + (departments.find((d) => d.id === id)?.users.length ?? 0),
    0
  );
  const totalPeople = new Set([...selectedMembers]).size + deptMemberCount;
  const clientLabel =
    projectType === "client"
      ? clientMode === "new"
        ? newClientName.trim() || "New client"
        : clientAccounts.find((c) => c.id === selectedClientId)?.businessName ?? null
      : null;

  const getRoleBadge = (role: string) => {
    switch (role) {
      case "ADMIN":
        return <Badge variant="default" className="text-xs">Admin</Badge>;
      case "MANAGER":
        return <Badge variant="default" className="text-xs bg-blue-600">Manager</Badge>;
      case "MEMBER":
        return <Badge variant="secondary" className="text-xs">Member</Badge>;
      case "CLIENT":
        return <Badge variant="outline" className="text-xs">Client</Badge>;
      default:
        return null;
    }
  };

  const toggleService = (code: ServiceCode) => {
    setServices((prev) => {
      const next = { ...prev };
      if (code in next) delete next[code];
      else next[code] = null;
      return next;
    });
  };

  const serviceSelectionsJson = JSON.stringify(
    selectedServiceCodes.map((code) => ({
      code,
      package: services[code] ?? undefined,
    }))
  );

  const isClient = projectType === "client";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button className="group transition-all duration-200 hover:scale-105 hover:shadow-md">
            <Plus className="mr-2 h-4 w-4 transition-transform duration-200 group-hover:rotate-90" />
            New Project
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        showCloseButton
        className="gap-0 overflow-hidden p-0 sm:max-w-[500px] md:max-w-[840px] lg:max-w-[900px]"
      >
        <div className="flex max-h-[92vh] flex-col md:flex-row">
          {/* ── Left rail (decorative + live summary) ─────────────────── */}
          <aside className="relative hidden w-[264px] shrink-0 flex-col overflow-hidden border-r border-border/60 bg-gradient-to-b from-primary/[0.08] via-card to-card p-6 md:flex">
            <div
              aria-hidden
              className="pointer-events-none absolute -top-16 -left-16 h-48 w-48 rounded-full bg-primary/20 blur-3xl"
            />
            <div className="relative flex-1">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary ring-1 ring-inset ring-primary/25 shadow-[0_0_24px_-6px_var(--primary)]">
                <FolderPlus className="h-6 w-6" />
              </span>
              <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary/80">
                <Sparkles className="mr-1 inline h-3 w-3" />
                MagnetOS
              </p>
              <h2 className="mt-1 text-xl font-bold tracking-tight">New project</h2>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
                Spin up a workspace, wire it to a client, and pick the services
                you&apos;re running — all in one step.
              </p>

              {/* Live summary */}
              <div className="mt-7 space-y-3.5">
                <SummaryRow label="Name" value={name.trim() || "Untitled project"} muted={!name.trim()} />
                <SummaryRow
                  label="Type"
                  value={isClient ? "Client project" : "Internal / team"}
                />
                {isClient && (
                  <SummaryRow label="Client" value={clientLabel || "—"} muted={!clientLabel} />
                )}
                {isClient && (
                  <SummaryRow
                    label="Services"
                    value={
                      selectedServiceCodes.length
                        ? `${selectedServiceCodes.length} selected`
                        : "None yet"
                    }
                    muted={!selectedServiceCodes.length}
                  />
                )}
                <SummaryRow
                  label="People"
                  value={totalPeople ? `${totalPeople} assigned` : "Just you"}
                  muted={!totalPeople}
                />
              </div>
            </div>
          </aside>

          {/* ── Right panel (form) ────────────────────────────────────── */}
          <form action={formAction} className="flex min-w-0 flex-1 flex-col">
            <div className="border-b border-border/60 px-6 py-5 pr-12">
              <DialogTitle className="text-lg font-bold tracking-tight">
                Create project
              </DialogTitle>
              <DialogDescription className="mt-1 text-[13px]">
                Set up the workspace, assign your team, and — for client work —
                attach the client and their services.
              </DialogDescription>
            </div>

            <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-6">
              {/* Errors / duplicate */}
              {state.error && !state.duplicate && (
                <div className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {state.error}
                </div>
              )}
              {state.duplicate && (
                <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    <div className="space-y-1 text-sm">
                      <p className="font-medium text-foreground">
                        A project named &ldquo;{state.duplicate.name}&rdquo; already exists.
                      </p>
                      <p className="text-[12.5px] text-muted-foreground">
                        No need to create another one — just open the existing
                        project and add additional boards (subprojects) inside it.
                      </p>
                    </div>
                  </div>
                  <Button asChild size="sm" className="w-full gap-1.5" onClick={() => setOpen(false)}>
                    <Link href={`/projects/${state.duplicate.id}`}>
                      <FolderOpen className="h-4 w-4" />
                      Open &ldquo;{state.duplicate.name}&rdquo;
                      <ArrowRight className="ml-auto h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              )}

              {/* ── Basics ──────────────────────────────────────────── */}
              <section className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="name" className="text-[13px] font-medium">
                    Project name
                  </Label>
                  <Input
                    id="name"
                    name="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Bloom Roofing — SEO & Web"
                    required
                    disabled={isPending}
                    className="h-11 text-[15px]"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="description" className="text-[13px] font-medium">
                    Description <span className="text-muted-foreground">(optional)</span>
                  </Label>
                  <Textarea
                    id="description"
                    name="description"
                    placeholder="What is this project about?"
                    disabled={isPending}
                    className="min-h-[72px] resize-none"
                  />
                </div>
              </section>

              {/* Hidden inputs */}
              <input type="hidden" name="kind" value={isClient ? "CLIENT" : "INTERNAL"} />
              {isClient && clientMode === "existing" && selectedClientId && (
                <input type="hidden" name="clientAccountId" value={selectedClientId} />
              )}
              {isClient && clientMode === "new" && (
                <>
                  <input type="hidden" name="newClientName" value={newClientName} />
                  <input type="hidden" name="newClientEmail" value={newClientEmail} />
                </>
              )}
              {isClient && selectedServiceCodes.length > 0 && (
                <input type="hidden" name="serviceSelections" value={serviceSelectionsJson} />
              )}
              {selectedMembers.map((id) => (
                <input key={id} type="hidden" name="memberIds" value={id} />
              ))}
              {selectedDepartments.map((id) => (
                <input key={id} type="hidden" name="departmentIds" value={id} />
              ))}
              {selectedTemplate && (
                <input type="hidden" name="templateId" value={selectedTemplate} />
              )}

              {/* ── Project type ────────────────────────────────────── */}
              <section className="space-y-3">
                <SectionHeader
                  icon={Briefcase}
                  label="Project type"
                  hint="Client projects unlock services, billing & onboarding."
                />
                <div className="grid grid-cols-2 gap-3">
                  <TypeCard
                    active={isClient}
                    disabled={isPending || !!presetClient}
                    onClick={() => setProjectType("client")}
                    icon={Briefcase}
                    title="Client project"
                    subtitle="Services, billing & onboarding"
                  />
                  <TypeCard
                    active={!isClient}
                    disabled={isPending || !!presetClient}
                    onClick={() => setProjectType("internal")}
                    icon={Users}
                    title="Internal / team"
                    subtitle="No client attached"
                  />
                </div>
              </section>

              {/* ── Client ──────────────────────────────────────────── */}
              {isClient && (
                <section className="space-y-3 rounded-xl border border-border/60 bg-muted/25 p-4">
                  <SectionHeader
                    icon={Briefcase}
                    label="Client"
                    hint="Link an existing client or create one on the fly."
                    trailing={
                      !presetClient ? (
                        <div className="flex rounded-lg border border-border/70 bg-background p-0.5 text-[12px] font-medium">
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => setClientMode("existing")}
                            className={cn(
                              "rounded-md px-2.5 py-1 transition-colors",
                              clientMode === "existing"
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            Existing
                          </button>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => setClientMode("new")}
                            className={cn(
                              "flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors",
                              clientMode === "new"
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <UserPlus className="h-3 w-3" /> New
                          </button>
                        </div>
                      ) : undefined
                    }
                  />

                  {presetClient ? (
                    <div className="rounded-lg border bg-background px-3 py-2.5 text-sm font-medium">
                      {presetClient.businessName}
                    </div>
                  ) : clientMode === "existing" ? (
                    <SearchableSelect
                      value={selectedClientId || null}
                      onChange={setSelectedClientId}
                      disabled={isPending}
                      placeholder="Select a client…"
                      searchPlaceholder="Search clients…"
                      className="h-11 bg-background"
                      emptyText={
                        clientAccounts.length === 0
                          ? "No unlinked clients — switch to “New” to create one."
                          : "No matches"
                      }
                      options={clientAccounts.map((c) => ({
                        value: c.id,
                        label: c.businessName,
                        sublabel: c.contactEmail ?? undefined,
                      }))}
                    />
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="newClientName" className="text-[12px] font-medium">
                          Business name
                        </Label>
                        <Input
                          id="newClientName"
                          value={newClientName}
                          onChange={(e) => setNewClientName(e.target.value)}
                          placeholder="Bloom Roofing"
                          disabled={isPending}
                          className="h-10 bg-background"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="newClientEmail" className="text-[12px] font-medium">
                          Contact email <span className="text-muted-foreground">(optional)</span>
                        </Label>
                        <Input
                          id="newClientEmail"
                          type="email"
                          value={newClientEmail}
                          onChange={(e) => setNewClientEmail(e.target.value)}
                          placeholder="owner@bloomroofing.com"
                          disabled={isPending}
                          className="h-10 bg-background"
                        />
                      </div>
                      <p className="text-[11.5px] text-muted-foreground sm:col-span-2">
                        We&apos;ll create the client account and link it to this project automatically.
                      </p>
                    </div>
                  )}
                </section>
              )}

              {/* ── Services ────────────────────────────────────────── */}
              {isClient && (
                <section className="space-y-3">
                  <SectionHeader
                    icon={Package}
                    label="Services"
                    hint="What this client is signing up for. You can adjust later."
                    trailing={
                      selectedServiceCodes.length ? (
                        <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary ring-1 ring-inset ring-primary/25">
                          {selectedServiceCodes.length} selected
                        </span>
                      ) : undefined
                    }
                  />
                  <div className="grid gap-2.5">
                    {SERVICE_ORDER.map((code) => {
                      const meta = SERVICE_META[code];
                      const Icon = SERVICE_ICON[code] ?? Package;
                      const on = code in services;
                      const pkgs = getPackages(code);
                      return (
                        <div
                          key={code}
                          className={cn(
                            "rounded-xl border transition-colors",
                            on ? "border-primary/40 bg-primary/[0.04]" : "border-border/70"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => toggleService(code)}
                            disabled={isPending}
                            aria-pressed={on}
                            className="flex w-full items-center gap-3 p-3 text-left"
                          >
                            <span
                              className={cn(
                                "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset transition-colors",
                                on
                                  ? "bg-primary/15 text-primary ring-primary/25"
                                  : "bg-muted text-muted-foreground ring-border/60"
                              )}
                            >
                              <Icon className="h-[18px] w-[18px]" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2 text-sm font-medium">
                                {meta.label}
                                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-muted-foreground">
                                  {meta.cadence === "MONTHLY" ? "Monthly" : "One-time"}
                                </span>
                                {meta.internalOnly && (
                                  <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                                    Internal
                                  </span>
                                )}
                              </span>
                              <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                                {meta.blurb}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                                on
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-background"
                              )}
                            >
                              {on && <Check className="h-3.5 w-3.5" />}
                            </span>
                          </button>

                          {on && pkgs.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 border-t border-border/50 px-3 py-2.5">
                              {pkgs.map((pkg) => {
                                const pkgOn = services[code] === pkg.key;
                                const price = formatServicePrice(code, pkg.key);
                                return (
                                  <button
                                    key={pkg.key}
                                    type="button"
                                    disabled={isPending}
                                    onClick={() =>
                                      setServices((prev) => ({
                                        ...prev,
                                        [code]: prev[code] === pkg.key ? null : pkg.key,
                                      }))
                                    }
                                    className={cn(
                                      "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors",
                                      pkgOn
                                        ? "border-primary/50 bg-primary/10 text-foreground"
                                        : "border-border/70 text-muted-foreground hover:bg-muted/50"
                                    )}
                                  >
                                    <span className="font-medium">{pkg.label}</span>
                                    {price && (
                                      <span className="tabular-nums text-muted-foreground">
                                        · {price}
                                      </span>
                                    )}
                                    {pkgOn && <Check className="h-3 w-3 text-primary" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* ── Template ────────────────────────────────────────── */}
              {templates.length > 0 && (
                <section className="space-y-3">
                  <SectionHeader
                    icon={LayoutTemplate}
                    label="Template"
                    hint="Clone columns & tasks into the new project."
                  />
                  <SearchableSelect
                    value={selectedTemplate || "none"}
                    onChange={(val) => setSelectedTemplate(val === "none" ? "" : val)}
                    disabled={isPending}
                    placeholder="No template — start blank"
                    searchPlaceholder="Search templates…"
                    className="h-11"
                    options={[
                      { value: "none", label: "No template — start blank" },
                      ...templates.map((t) => ({
                        value: t.id,
                        label: `${t.name} (${t._count.tasks} tasks)`,
                      })),
                    ]}
                  />
                </section>
              )}

              {/* ── Assignment ──────────────────────────────────────── */}
              <section className="space-y-4">
                <SectionHeader
                  icon={Users}
                  label="Assign people"
                  hint="You're added automatically as the owner."
                  trailing={
                    totalPeople ? (
                      <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary ring-1 ring-inset ring-primary/25">
                        {totalPeople}
                      </span>
                    ) : undefined
                  }
                />

                {loadingUsers ? (
                  <div className="flex items-center justify-center py-6">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {teamMembers.length > 0 && (
                      <div className="space-y-2">
                        <Label className="flex items-center gap-2 text-[12px] font-medium text-muted-foreground">
                          <Users className="h-3.5 w-3.5" />
                          Team members
                        </Label>
                        <SearchableCheckboxList
                          items={teamMembers}
                          getKey={(user) => user.id}
                          filter={(user, q) =>
                            (user.name ?? "").toLowerCase().includes(q) ||
                            user.email.toLowerCase().includes(q)
                          }
                          placeholder="Search team members…"
                          listClassName="border rounded-lg max-h-36 space-y-0"
                          renderItem={(user) => (
                            <label className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer">
                              <Checkbox
                                checked={selectedMembers.includes(user.id)}
                                onCheckedChange={(checked) => {
                                  if (checked)
                                    setSelectedMembers((prev) => [...prev, user.id]);
                                  else
                                    setSelectedMembers((prev) =>
                                      prev.filter((id) => id !== user.id)
                                    );
                                }}
                              />
                              <UserAvatar name={user.name} image={user.image} className="h-6 w-6" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium">
                                  {user.name || user.email}
                                </p>
                              </div>
                              {getRoleBadge(user.role)}
                            </label>
                          )}
                        />
                      </div>
                    )}

                    {clients.length > 0 && (
                      <div className="space-y-2">
                        <Label className="flex items-center gap-2 text-[12px] font-medium text-muted-foreground">
                          <Briefcase className="h-3.5 w-3.5" />
                          Client users
                        </Label>
                        <SearchableCheckboxList
                          items={clients}
                          getKey={(user) => user.id}
                          filter={(user, q) =>
                            (user.name ?? "").toLowerCase().includes(q) ||
                            user.email.toLowerCase().includes(q)
                          }
                          placeholder="Search clients…"
                          listClassName="border rounded-lg max-h-36 space-y-0"
                          renderItem={(user) => (
                            <label className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer">
                              <Checkbox
                                checked={selectedMembers.includes(user.id)}
                                onCheckedChange={(checked) => {
                                  if (checked)
                                    setSelectedMembers((prev) => [...prev, user.id]);
                                  else
                                    setSelectedMembers((prev) =>
                                      prev.filter((id) => id !== user.id)
                                    );
                                }}
                              />
                              <UserAvatar name={user.name} image={user.image} className="h-6 w-6" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium">
                                  {user.name || user.email}
                                </p>
                              </div>
                              {getRoleBadge(user.role)}
                            </label>
                          )}
                        />
                      </div>
                    )}

                    {departments.length > 0 && (
                      <div className="space-y-2 md:col-span-2">
                        <Label className="flex items-center gap-2 text-[12px] font-medium text-muted-foreground">
                          <Building2 className="h-3.5 w-3.5" />
                          Assign by department
                          {deptMemberCount > 0 && (
                            <span className="font-normal text-muted-foreground">
                              · +{deptMemberCount} user{deptMemberCount !== 1 ? "s" : ""}
                            </span>
                          )}
                        </Label>
                        <SearchableCheckboxList
                          items={departments}
                          getKey={(dept) => dept.id}
                          filter={(dept, q) => dept.name.toLowerCase().includes(q)}
                          placeholder="Search departments…"
                          listClassName="border rounded-lg max-h-32 space-y-0"
                          renderItem={(dept) => (
                            <label className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer">
                              <Checkbox
                                checked={selectedDepartments.includes(dept.id)}
                                onCheckedChange={(checked) => {
                                  if (checked)
                                    setSelectedDepartments((prev) => [...prev, dept.id]);
                                  else
                                    setSelectedDepartments((prev) =>
                                      prev.filter((id) => id !== dept.id)
                                    );
                                }}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium">{dept.name}</p>
                              </div>
                              <Badge variant="secondary" className="text-xs">
                                {dept.users.length} member{dept.users.length !== 1 ? "s" : ""}
                              </Badge>
                            </label>
                          )}
                        />
                      </div>
                    )}

                    {teamMembers.length === 0 && clients.length === 0 && (
                      <p className="py-2 text-center text-sm text-muted-foreground md:col-span-2">
                        No users available to assign
                      </p>
                    )}
                  </div>
                )}
              </section>
            </div>

            {/* ── Sticky footer ─────────────────────────────────────── */}
            <div className="flex items-center justify-end gap-2.5 border-t border-border/60 bg-background/80 px-6 py-4 backdrop-blur">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending} className="min-w-[140px]">
                {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create project
              </Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// One line in the left-rail live summary.
function SummaryRow({
  label,
  value,
  muted,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/40 pb-3 last:border-0">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <span
        className={cn(
          "min-w-0 truncate text-right text-[12.5px] font-medium",
          muted ? "text-muted-foreground/70" : "text-foreground"
        )}
      >
        {value}
      </span>
    </div>
  );
}

// A selectable project-type card (segmented control).
function TypeCard({
  active,
  disabled,
  onClick,
  icon: Icon,
  title,
  subtitle,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon: typeof Package;
  title: string;
  subtitle: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        "group relative flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-all",
        active
          ? "border-primary/50 bg-primary/[0.06] ring-1 ring-inset ring-primary/20"
          : "border-border/70 hover:border-border hover:bg-muted/40",
        disabled && "cursor-not-allowed opacity-60"
      )}
    >
      <span
        className={cn(
          "flex h-9 w-9 items-center justify-center rounded-lg ring-1 ring-inset transition-colors",
          active
            ? "bg-primary/15 text-primary ring-primary/25"
            : "bg-muted text-muted-foreground ring-border/60"
        )}
      >
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="text-sm font-semibold tracking-tight">{title}</span>
      <span className="text-[11.5px] leading-snug text-muted-foreground">{subtitle}</span>
      <span
        className={cn(
          "absolute right-3 top-3 flex h-4 w-4 items-center justify-center rounded-full border transition-colors",
          active ? "border-primary bg-primary text-primary-foreground" : "border-border"
        )}
      >
        {active && <Check className="h-2.5 w-2.5" />}
      </span>
    </button>
  );
}
