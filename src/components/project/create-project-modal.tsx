"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createProject, getAssignableUsers, ProjectState } from "@/actions/projects";
import { getDepartmentsWithUsers } from "@/actions/departments";
import { listAgencies } from "@/actions/agencies";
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
import { useIsHidden } from "@/components/shared/modules-context";
import {
  getPackages,
  formatServicePrice,
  offeringCadence,
  resolvePackageLabel,
} from "@/lib/onboarding/catalog";
import { useCatalog } from "@/components/onboarding/catalog-context";
import { usePlatformBrand } from "@/components/shared/brand-context";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  ArrowLeft,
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

// Loose email shape check — the client's contact email is required so the
// account is provisioned with a reachable address on creation.
const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

type AgencyOption = { id: string; name: string; kind: "HOUSE" | "WHITE_LABEL" };

// Per-service accent icon for the service picker.
const SERVICE_ICON: Record<string, typeof Package> = {
  PACKAGES: Package,
  SEO: TrendingUp,
  ADS: Megaphone,
  WEB: Globe,
  AUTOMATION: Sparkles,
  WEB_OWEN: Sparkles,
};

type StepId = "type" | "basics" | "client" | "services" | "team";

interface StepMeta {
  id: StepId;
  /** Short label for the stepper rail. */
  label: string;
  /** Big question that opens the step. */
  title: string;
  /** Plain-language explanation of what this step does + why it matters. */
  blurb: string;
}

export function CreateProjectModal({
  presetClient,
  open: openProp,
  onOpenChange,
  hideTrigger = false,
  defaultAgencyId,
}: {
  /** Pre-select a client + lock to a client project (from the Clients page). */
  presetClient?: { id: string; businessName: string };
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  /** Agency for a new client; defaults to the house agency. */
  defaultAgencyId?: string | null;
} = {}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = onOpenChange ?? setOpenState;
  const [state, formAction, isPending] = useActionState(createProject, initialState);
  const templatesOn = !useIsHidden()("/templates");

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
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const [pickedAgencyId, setPickedAgencyId] = useState(defaultAgencyId ?? "");
  // With one agency there's nothing to choose. With several, someone must choose.
  const newClientAgencyId = agencies.length === 1 ? agencies[0].id : pickedAgencyId;
  const newClientIsWhiteLabel =
    agencies.find((a) => a.id === newClientAgencyId)?.kind === "WHITE_LABEL";

  // Offerings attached to the client at creation — a SET of "code::packageKey"
  // ids (à-la-carte: any mix of packages + individual services).
  const catalog = useCatalog();
  const brand = usePlatformBrand();
  const [offerings, setOfferings] = useState<Set<string>>(new Set());

  // Wizard position.
  const [stepIdx, setStepIdx] = useState(0);

  // Load users and departments when dialog opens
  useEffect(() => {
    if (open) {
      setLoadingUsers(true);
      Promise.all([
        getAssignableUsers(),
        getDepartmentsWithUsers(),
        templatesOn ? getTemplatesForSelect() : Promise.resolve([]),
        listUnlinkedClientAccounts().catch(() => [] as ClientOption[]),
        listAgencies().catch(() => [] as AgencyOption[]),
      ])
        .then(([usersData, deptsData, templatesData, clientsData, agenciesData]) => {
          setAgencies(agenciesData);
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
      setOfferings(new Set());
      setStepIdx(0);
    }
  }, [open, presetClient, templatesOn]);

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

  const isClient = projectType === "client";

  // Selected offerings as {code, packageKey}, in catalog order.
  const selectedOfferings = useMemo(() => {
    const out: { code: string; packageKey: string }[] = [];
    for (const g of catalog.groups) {
      for (const pkg of getPackages(catalog, g.key)) {
        if (offerings.has(`${g.key}::${pkg.key}`)) out.push({ code: g.key, packageKey: pkg.key });
      }
    }
    return out;
  }, [offerings, catalog]);

  const deptMemberCount = selectedDepartments.reduce(
    (sum, id) => sum + (departments.find((d) => d.id === id)?.users.length ?? 0),
    0
  );
  const clientLabel =
    projectType === "client"
      ? clientMode === "new"
        ? newClientName.trim() || "New client"
        : clientAccounts.find((c) => c.id === selectedClientId)?.businessName ?? null
      : null;

  // ── Wizard steps (derived from project type; type step hidden when preset) ──
  const steps = useMemo<StepMeta[]>(() => {
    const s: StepMeta[] = [];
    if (!presetClient) {
      s.push({
        id: "type",
        label: "Project type",
        title: "What kind of project is this?",
        blurb:
          "This decides what the project comes with. Pick the one that matches the work — you set it once here.",
      });
    }
    s.push({
      id: "basics",
      label: "Basics",
      title: "Name your project",
      blurb:
        "A clear name helps your team find it later. A description and starter template are optional.",
    });
    if (isClient) {
      s.push({
        id: "client",
        label: "Client",
        title: "Who is this project for?",
        blurb:
          "Pick the business this work belongs to — their onboarding, services, and analytics connect here. Not in the list yet? Search their name and create them on the spot.",
      });
      s.push({
        id: "services",
        label: "Services",
        title: "What has the client signed up for?",
        blurb:
          "Pick the services and package tiers they're paying for. This sets up their billing and the exact onboarding questions they'll answer. You can change it anytime.",
      });
    }
    s.push({
      id: "team",
      label: "Team",
      title: "Add your team",
      blurb:
        "Choose who should have access. You're added as the owner automatically, so this step is optional.",
    });
    return s;
  }, [isClient, presetClient]);

  const safeIdx = Math.min(stepIdx, steps.length - 1);
  const current = steps[safeIdx];
  const isFirst = safeIdx === 0;
  const isLast = safeIdx === steps.length - 1;

  // Can the user leave the current step? Keeps them from advancing past a
  // required choice — the guard, not just the copy, stops random clicking.
  const canAdvance = (id: StepId): boolean => {
    switch (id) {
      case "basics":
        return name.trim().length > 0;
      case "client":
        return clientMode === "existing"
          ? !!selectedClientId
          : newClientName.trim().length > 0 &&
              !!newClientAgencyId &&
              (isValidEmail(newClientEmail) || (newClientIsWhiteLabel && !newClientEmail.trim()));
      default:
        return true;
    }
  };
  const advanceOk = canAdvance(current.id);

  const goNext = () => {
    if (!advanceOk || isLast) return;
    setStepIdx(safeIdx + 1);
  };
  const goBack = () => {
    if (isFirst) return;
    setStepIdx(safeIdx - 1);
  };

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

  const toggleOffering = (id: string) => {
    setOfferings((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const serviceSelectionsJson = JSON.stringify(
    selectedOfferings.map((o) => ({ code: o.code, package: o.packageKey })),
  );

  // Enter advances instead of submitting early (except inside a textarea, and on
  // the final step where Enter should genuinely create).
  const handleKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter") return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "TEXTAREA") return;
    if (!isLast) {
      e.preventDefault();
      goNext();
    }
  };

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
        className="gap-0 overflow-hidden p-0 sm:max-w-[560px] md:max-w-[820px]"
      >
        <div className="flex max-h-[92vh] flex-col md:flex-row">
          {/* ── Left rail: step navigator ─────────────────────────────── */}
          <aside className="relative hidden w-[260px] shrink-0 flex-col overflow-hidden border-r border-border/60 bg-gradient-to-b from-primary/[0.08] via-card to-card p-6 md:flex">
            <div
              aria-hidden
              className="pointer-events-none absolute -top-16 -left-16 h-48 w-48 rounded-full bg-primary/20 blur-3xl"
            />
            <div className="relative">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/15 text-primary ring-1 ring-inset ring-primary/25 shadow-[0_0_24px_-6px_var(--primary)]">
                <FolderPlus className="h-5 w-5" />
              </span>
              <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary/80">
                <Sparkles className="mr-1 inline h-3 w-3" />
                {brand.name}
              </p>
              <h2 className="mt-1 text-lg font-bold tracking-tight">New project</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                A few quick steps — each one is explained as you go.
              </p>
            </div>

            {/* Step tracker */}
            <ol className="relative mt-7 space-y-1">
              {steps.map((s, i) => {
                const done = i < safeIdx;
                const active = i === safeIdx;
                const clickable = done;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      disabled={!clickable || isPending}
                      onClick={() => clickable && setStepIdx(i)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors",
                        active && "bg-primary/[0.07]",
                        clickable && "cursor-pointer hover:bg-muted/50",
                        !clickable && !active && "cursor-default"
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ring-1 ring-inset transition-colors",
                          active
                            ? "bg-primary text-primary-foreground ring-primary"
                            : done
                              ? "bg-primary/15 text-primary ring-primary/30"
                              : "bg-muted text-muted-foreground ring-border/60"
                        )}
                      >
                        {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                      </span>
                      <span
                        className={cn(
                          "text-[13px] font-medium",
                          active
                            ? "text-foreground"
                            : done
                              ? "text-foreground/80"
                              : "text-muted-foreground"
                        )}
                      >
                        {s.label}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </aside>

          {/* ── Right panel (form) ────────────────────────────────────── */}
          <form
            action={formAction}
            onKeyDown={handleKeyDown}
            className="flex min-w-0 flex-1 flex-col"
          >
            {/* Header: current step title + explanation */}
            <div className="border-b border-border/60 px-6 py-5 pr-12">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">
                Step {safeIdx + 1} of {steps.length}
              </p>
              <DialogTitle className="mt-0.5 text-lg font-bold tracking-tight md:mt-0">
                {current.title}
              </DialogTitle>
              <DialogDescription className="mt-1 text-[13px] leading-relaxed">
                {current.blurb}
              </DialogDescription>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
              {/* Errors / duplicate — surface on any step (submit only fires on last) */}
              {state.error && !state.duplicate && (
                <div className="mb-5 flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {state.error}
                </div>
              )}
              {state.duplicate && (
                <div className="mb-5 space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5">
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

              {/* Hidden inputs — always mounted so the final submit carries them */}
              <input type="hidden" name="kind" value={isClient ? "CLIENT" : "INTERNAL"} />
              {isClient && clientMode === "existing" && selectedClientId && (
                <input type="hidden" name="clientAccountId" value={selectedClientId} />
              )}
              {isClient && clientMode === "new" && (
                <>
                  <input type="hidden" name="newClientName" value={newClientName} />
                  <input type="hidden" name="newClientEmail" value={newClientEmail} />
                  <input type="hidden" name="newClientAgencyId" value={newClientAgencyId} />
                </>
              )}
              {isClient && selectedOfferings.length > 0 && (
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

              {/* Step bodies — all mounted, only the active one shown, so no
                  form field ever drops out of the submission. */}
              <div
                key={current.id}
                className="animate-in fade-in-0 slide-in-from-right-1 duration-200 motion-reduce:animate-none"
              >
                {/* ── Step: type ─────────────────────────────────────── */}
                <div className={cn(current.id !== "type" && "hidden")}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TypeCard
                      active={isClient}
                      disabled={isPending || !!presetClient}
                      onClick={() => setProjectType("client")}
                      icon={Briefcase}
                      title="Client project"
                      subtitle="Work you deliver to a paying client. Adds their services, billing, and a guided onboarding form."
                    />
                    <TypeCard
                      active={!isClient}
                      disabled={isPending || !!presetClient}
                      onClick={() => setProjectType("internal")}
                      icon={Users}
                      title="Internal / team"
                      subtitle="Your own team's work. No client, services, or billing attached."
                    />
                  </div>
                </div>

                {/* ── Step: basics ───────────────────────────────────── */}
                <div className={cn("space-y-5", current.id !== "basics" && "hidden")}>
                  <div className="space-y-2">
                    <Label htmlFor="name" className="text-[13px] font-medium">
                      Project name <span className="text-rose-500">*</span>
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
                  {templates.length > 0 && (
                    <div className="space-y-2">
                      <Label className="flex items-center gap-1.5 text-[13px] font-medium">
                        <LayoutTemplate className="h-3.5 w-3.5 text-muted-foreground" />
                        Start from a template{" "}
                        <span className="text-muted-foreground">(optional)</span>
                      </Label>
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
                      <p className="text-[11.5px] text-muted-foreground">
                        Templates prefill the board with ready-made columns and tasks.
                      </p>
                    </div>
                  )}
                </div>

                {/* ── Step: client (required) ────────────────────────── */}
                <div className={cn("space-y-4", current.id !== "client" && "hidden")}>
                  {presetClient ? (
                    <div className="flex items-center gap-2.5 rounded-lg border border-primary/30 bg-primary/[0.05] px-3.5 py-3 text-sm">
                      <Briefcase className="h-4 w-4 text-primary" />
                      <span className="font-medium">{presetClient.businessName}</span>
                      <span className="ml-auto text-[12px] text-muted-foreground">Locked to this client</span>
                    </div>
                  ) : clientMode === "new" ? (
                    // Creating a new client — reached by searching a name that
                    // doesn't exist, so people don't duplicate an existing one.
                    <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/[0.04] p-4">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/25">
                          <UserPlus className="h-4 w-4" />
                        </span>
                        <p className="text-sm font-semibold">New client</p>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => {
                            setClientMode("existing");
                            setNewClientName("");
                            setNewClientEmail("");
                          }}
                          className="ml-auto text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        >
                          Pick an existing client instead
                        </button>
                      </div>
                      {agencies.length > 1 && (
                        <div className="space-y-1.5">
                          <Label htmlFor="newClientAgency" className="text-[12.5px] font-medium">
                            Agency <span className="text-rose-500">*</span>
                          </Label>
                          <select
                            id="newClientAgency"
                            value={newClientAgencyId}
                            onChange={(e) => setPickedAgencyId(e.target.value)}
                            disabled={isPending}
                            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                          >
                            <option value="" disabled>
                              Choose an agency
                            </option>
                            {agencies.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="newClientName" className="text-[12.5px] font-medium">
                            Business name <span className="text-rose-500">*</span>
                          </Label>
                          <Input
                            id="newClientName"
                            value={newClientName}
                            onChange={(e) => setNewClientName(e.target.value)}
                            placeholder="Bloom Roofing"
                            disabled={isPending}
                            autoFocus
                            className="h-10 bg-background"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="newClientEmail" className="text-[12.5px] font-medium">
                            Contact email{" "}
                            {!newClientIsWhiteLabel && <span className="text-rose-500">*</span>}
                          </Label>
                          <Input
                            id="newClientEmail"
                            type="email"
                            value={newClientEmail}
                            onChange={(e) => setNewClientEmail(e.target.value)}
                            placeholder="owner@bloomroofing.com"
                            disabled={isPending}
                            aria-invalid={newClientEmail.length > 0 && !isValidEmail(newClientEmail)}
                            className="h-10 bg-background"
                          />
                          {newClientEmail.length > 0 && !isValidEmail(newClientEmail) && (
                            <p className="text-[11px] text-rose-500">Enter a valid email address.</p>
                          )}
                        </div>
                      </div>
                      <p className="text-[11.5px] text-muted-foreground">
                        We&apos;ll create the client account with this email and link it to the project. Their portal access and emails come in their agency&apos;s name.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label className="text-[12.5px] font-medium text-muted-foreground">
                        Choose the client <span className="text-rose-500">*</span>
                      </Label>
                      <SearchableSelect
                        value={selectedClientId || null}
                        onChange={setSelectedClientId}
                        disabled={isPending}
                        placeholder="Search or select a client…"
                        searchPlaceholder="Search clients…"
                        className="h-11"
                        emptyText="No clients found"
                        onCreate={(q) => {
                          setSelectedClientId("");
                          setNewClientName(q);
                          setClientMode("new");
                        }}
                        createHint="Create new client"
                        options={clientAccounts.map((c) => ({
                          value: c.id,
                          label: c.businessName,
                          sublabel: c.contactEmail ?? undefined,
                        }))}
                      />
                      <p className="rounded-lg bg-muted/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                        Client doesn&apos;t exist yet? Type their name in the search — if
                        there&apos;s no match, choose{" "}
                        <span className="font-medium text-foreground">Create new client</span>.
                      </p>
                    </div>
                  )}
                </div>

                {/* ── Step: services (grouped à-la-carte offerings) ──── */}
                <div className={cn("space-y-4", current.id !== "services" && "hidden")}>
                  {catalog.groups.map((g) => {
                    const code = g.key;
                    const Icon = SERVICE_ICON[code] ?? Package;
                    const pkgs = getPackages(catalog, code);
                    if (pkgs.length === 0) return null;
                    return (
                      <div key={code} className="space-y-2">
                        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          <Icon className="h-3.5 w-3.5" />
                          {g.label}
                          {g.internalOnly && (
                            <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[9px] font-medium normal-case tracking-normal text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                              Internal
                            </span>
                          )}
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {pkgs.map((pkg) => {
                            const id = `${code}::${pkg.key}`;
                            const on = offerings.has(id);
                            const price = formatServicePrice(catalog, code, pkg.key);
                            const cadence = offeringCadence(catalog, code, pkg.key);
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => toggleOffering(id)}
                                disabled={isPending}
                                aria-pressed={on}
                                className={cn(
                                  "flex items-center gap-3 rounded-xl border p-3 text-left transition-colors",
                                  on ? "border-primary/40 bg-primary/[0.05]" : "border-border/70 hover:bg-muted/40",
                                )}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1.5 text-[13px] font-medium">
                                    {pkg.label}
                                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-muted-foreground">
                                      {cadence === "MONTHLY" ? "Monthly" : "One-time"}
                                    </span>
                                  </span>
                                  {(pkg.blurb || price) && (
                                    <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                                      {price && <span className="tabular-nums text-foreground/70">{price}</span>}
                                      {price && pkg.blurb && " · "}
                                      {pkg.blurb}
                                    </span>
                                  )}
                                </span>
                                <span
                                  className={cn(
                                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                                    on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
                                  )}
                                >
                                  {on && <Check className="h-3.5 w-3.5" />}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                  {selectedOfferings.length === 0 && (
                    <p className="pt-1 text-[12px] text-muted-foreground">
                      No services yet — that&apos;s fine. You can add them later from the
                      client&apos;s plan.
                    </p>
                  )}
                </div>

                {/* ── Step: team ─────────────────────────────────────── */}
                <div className={cn("space-y-5", current.id !== "team" && "hidden")}>
                  {/* Review — reassures the user what they're about to create */}
                  <div className="rounded-xl border border-border/60 bg-muted/25 p-3.5">
                    <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      You&apos;re about to create
                    </p>
                    <div className="space-y-1.5 text-[13px]">
                      <ReviewRow label="Name" value={name.trim() || "Untitled project"} muted={!name.trim()} />
                      <ReviewRow label="Type" value={isClient ? "Client project" : "Internal / team"} />
                      {isClient && (
                        <ReviewRow label="Client" value={clientLabel || "—"} muted={!clientLabel} />
                      )}
                      {isClient && (
                        <ReviewRow
                          label="Services"
                          value={
                            selectedOfferings.length
                              ? selectedOfferings
                                  .map(
                                    (o) =>
                                      resolvePackageLabel(catalog, o.code, o.packageKey) ??
                                      catalog.groups.find((g) => g.key === o.code)?.label ??
                                      o.code,
                                  )
                                  .join(", ")
                              : "None yet"
                          }
                          muted={!selectedOfferings.length}
                        />
                      )}
                    </div>
                  </div>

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
                </div>
              </div>
            </div>

            {/* ── Sticky footer: Back · progress · Continue/Create ──────── */}
            <div className="flex items-center gap-2.5 border-t border-border/60 bg-background/80 px-6 py-4 backdrop-blur">
              {isFirst ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setOpen(false)}
                  disabled={isPending}
                >
                  Cancel
                </Button>
              ) : (
                <Button type="button" variant="ghost" onClick={goBack} disabled={isPending} className="gap-1.5">
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </Button>
              )}

              <span className="ml-1 hidden text-[12px] text-muted-foreground sm:inline">
                Step {safeIdx + 1} of {steps.length}
              </span>

              <div className="ml-auto flex items-center gap-2.5">
                {isLast ? (
                  <Button type="submit" disabled={isPending || !name.trim()} className="min-w-[150px] gap-1.5">
                    {isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    Create project
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={goNext}
                    disabled={isPending || !advanceOk}
                    className="min-w-[120px] gap-1.5"
                  >
                    Continue
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// One line in the final-step review card.
function ReviewRow({
  label,
  value,
  muted,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-[11.5px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <span
        className={cn(
          "min-w-0 truncate text-right font-medium",
          muted ? "text-muted-foreground/70" : "text-foreground"
        )}
      >
        {value}
      </span>
    </div>
  );
}

// A selectable project-type card (used on the type step).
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
        "group relative flex flex-col items-start gap-2.5 rounded-xl border p-4 text-left transition-all",
        active
          ? "border-primary/50 bg-primary/[0.06] ring-1 ring-inset ring-primary/20"
          : "border-border/70 hover:border-border hover:bg-muted/40",
        disabled && "cursor-not-allowed opacity-60"
      )}
    >
      <span
        className={cn(
          "flex h-10 w-10 items-center justify-center rounded-lg ring-1 ring-inset transition-colors",
          active
            ? "bg-primary/15 text-primary ring-primary/25"
            : "bg-muted text-muted-foreground ring-border/60"
        )}
      >
        <Icon className="h-5 w-5" />
      </span>
      <span className="text-sm font-semibold tracking-tight">{title}</span>
      <span className="text-[12px] leading-relaxed text-muted-foreground">{subtitle}</span>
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
