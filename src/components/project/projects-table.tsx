"use client";

import { useState, useEffect, useRef, useTransition, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  format,
  formatDistanceToNowStrict,
  formatDistanceStrict,
} from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchableCheckboxList } from "@/components/ui/searchable-checkbox-list";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UserAvatar } from "@/components/shared/user-avatar";
import {
  FolderKanban,
  MoreVertical,
  Copy,
  Trash2,
  Users,
  Building2,
  Loader2,
  UserPlus,
  Search,
  ChevronDown,
  X,
  SlidersHorizontal,
  CheckIcon,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Wand2,
  Plug,
  Bot,
} from "lucide-react";
import {
  deleteProject,
  copyProject,
  updateProjectStatus,
  getProjectForSettings,
  addProjectMembers,
  removeProjectMember,
  getAssignableUsers,
} from "@/actions/projects";
import type { ServiceCode, BillingStatus, ProjectKind } from "@prisma/client";
import {
  resolvePackageLabel,
  formatServicePrice,
  type Catalog,
} from "@/lib/onboarding/catalog";
import { useCatalog } from "@/components/onboarding/catalog-context";
import { cn } from "@/lib/utils";
import { ProjectLinkChips } from "./project-link-chips";
import { ManageClientsDialog } from "./manage-clients-dialog";
import { ProjectIntegrationsDialog } from "./project-integrations-dialog";
import { MuseConnectorDialog } from "./muse-connector-card";
import {
  getDepartmentsWithUsers,
  assignDepartmentsToProject,
} from "@/actions/departments";
import { toast } from "sonner";
import { loadProjectsPage } from "@/actions/projects-list";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ProjectStatusValue = "ONBOARDING" | "IN_PROGRESS" | "IN_REVIEW" | "COMPLETED" | "CANCELED";

export type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatusValue;
  kind: ProjectKind;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  magnetClientId: number | null;
  /** The project's client (analytics is keyed on it). */
  clientAccountId: string | null;
  magnetBusinessName: string | null;
  departments: { name: string }[];
  services: { code: ServiceCode; packageKey: string | null; billingStatus: BillingStatus }[];
  members: { id: string; name: string | null; image: string | null }[];
  clientUsers: { id: string; name: string | null; image: string | null }[];
  owner: { name: string | null };
  columns: { name: string; isDone: boolean; _count: { tasks: number } }[];
  _count: { tasks: number; members: number; clientUsers: number };
};

interface ProjectsTableProps {
  projects: ProjectRow[];
  initialNextCursor?: string | null;
  initialTotal?: number;
  /** Department / member choices for the filters, from the server (all of them, not just loaded rows). */
  filterOptions?: {
    departments: string[];
    members: { id: string; name: string | null; image: string | null }[];
  } | null;
  canManage: boolean;
}

// ---------------------------------------------------------------------------
// Status config
// ---------------------------------------------------------------------------

const STATUS_CONFIG: Record<
  ProjectStatusValue,
  { label: string; dot: string; chip: string }
> = {
  ONBOARDING: {
    label: "Onboarding",
    dot: "bg-slate-400",
    chip: "bg-slate-500/10 text-slate-600 dark:text-slate-300 ring-1 ring-inset ring-slate-500/20",
  },
  IN_PROGRESS: {
    label: "In Progress",
    dot: "bg-blue-500",
    chip: "bg-blue-500/10 text-blue-700 dark:text-blue-300 ring-1 ring-inset ring-blue-500/25",
  },
  IN_REVIEW: {
    label: "In Review",
    dot: "bg-amber-500",
    chip: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25",
  },
  COMPLETED: {
    label: "Completed",
    dot: "bg-emerald-500",
    chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-1 ring-inset ring-emerald-500/25",
  },
  CANCELED: {
    label: "Canceled",
    dot: "bg-rose-400",
    chip: "bg-rose-500/10 text-rose-600 dark:text-rose-300 ring-1 ring-inset ring-rose-500/20",
  },
};

const ALL_STATUSES: { value: ProjectStatusValue; label: string }[] = [
  { value: "ONBOARDING", label: "Onboarding" },
  { value: "IN_PROGRESS", label: "In Progress" },
  { value: "IN_REVIEW", label: "In Review" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELED", label: "Canceled" },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getProgress(project: ProjectRow): number {
  const total = project._count.tasks;
  if (total === 0) return 0;
  const done = project.columns
    .filter((c) => c.isDone)
    .reduce((s, c) => s + c._count.tasks, 0);
  return Math.round((done / total) * 100);
}

function getEffectiveStatus(project: ProjectRow): {
  status: ProjectStatusValue;
  auto: boolean;
} {
  if (project.status === "ONBOARDING") {
    const hasInProgress = project.columns.some(
      (c) => c.name === "In Progress" && c._count.tasks > 0
    );
    if (hasInProgress) return { status: "IN_PROGRESS", auto: true };
  }
  return { status: project.status, auto: false };
}

// ---------------------------------------------------------------------------
// Sort types & helpers
// ---------------------------------------------------------------------------

type SortColumn = "name" | "progress" | "status" | "timeline";
type SortDir = "asc" | "desc";

const STATUS_ORDER: Record<ProjectStatusValue, number> = {
  ONBOARDING: 0,
  IN_PROGRESS: 1,
  IN_REVIEW: 2,
  COMPLETED: 3,
  CANCELED: 4,
};

function sortProjects(
  projects: ProjectRow[],
  sortBy: SortColumn | null,
  sortDir: SortDir
): ProjectRow[] {
  if (!sortBy) return projects;

  return [...projects].sort((a, b) => {
    let cmp = 0;

    switch (sortBy) {
      case "name":
        cmp = a.name.localeCompare(b.name);
        break;
      case "progress":
        cmp = getProgress(a) - getProgress(b);
        break;
      case "status": {
        const sa = getEffectiveStatus(a).status;
        const sb = getEffectiveStatus(b).status;
        cmp = STATUS_ORDER[sa] - STATUS_ORDER[sb];
        break;
      }
      case "timeline": {
        // Sort by ended date if present (most recently ended first when desc),
        // else by start date. Active projects sort against each other by start.
        const aKey = a.endedAt
          ? new Date(a.endedAt).getTime()
          : new Date(a.createdAt).getTime();
        const bKey = b.endedAt
          ? new Date(b.endedAt).getTime()
          : new Date(b.createdAt).getTime();
        cmp = aKey - bKey;
        break;
      }
    }

    return sortDir === "asc" ? cmp : -cmp;
  });
}

// ---------------------------------------------------------------------------
// Sortable header component
// ---------------------------------------------------------------------------

function SortableHeader({
  column,
  label,
  currentSort,
  currentDir,
  onSort,
  className,
  align = "left",
}: {
  column: SortColumn;
  label: string;
  currentSort: SortColumn | null;
  currentDir: SortDir;
  onSort: (column: SortColumn) => void;
  className?: string;
  align?: "left" | "right";
}) {
  const isActive = currentSort === column;

  return (
    <TableHead
      className={`${className ?? ""} ${align === "right" ? "text-right" : ""}`}
    >
      <button
        className={`inline-flex items-center gap-1 font-semibold text-[11px] uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground transition-colors select-none ${
          align === "right" ? "justify-end" : ""
        }`}
        onClick={() => onSort(column)}
      >
        {label}
        {isActive ? (
          currentDir === "asc" ? (
            <ArrowUp className="h-3 w-3 text-primary" />
          ) : (
            <ArrowDown className="h-3 w-3 text-primary" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-0 group-hover/sortable:opacity-40 transition-opacity" />
        )}
      </button>
    </TableHead>
  );
}

// ---------------------------------------------------------------------------
// Filter dropdown (DropdownMenu-based, no z-index issues)
// ---------------------------------------------------------------------------

function FilterDropdown({
  label,
  icon: Icon,
  options,
  selected,
  onChange,
  renderOption,
}: {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  options: { value: string; label: string; extra?: React.ReactNode }[];
  selected: string[];
  onChange: (values: string[]) => void;
  renderOption?: (opt: { value: string; label: string; extra?: React.ReactNode }) => React.ReactNode;
}) {
  const toggle = (value: string) => {
    onChange(
      selected.includes(value)
        ? selected.filter((v) => v !== value)
        : [...selected, value]
    );
  };

  const isActive = selected.length > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={isActive ? "secondary" : "outline"}
          size="sm"
          className={`h-9 gap-1.5 text-sm font-normal transition-all ${
            isActive
              ? "border-primary/30 bg-primary/5 text-primary hover:bg-primary/10"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {Icon && <Icon className="h-3.5 w-3.5" />}
          {label}
          {isActive && (
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
              {selected.length}
            </span>
          )}
          <ChevronDown className="h-3 w-3 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52 p-1" sideOffset={4}>
        {options.map((opt) => {
          const checked = selected.includes(opt.value);
          return (
            <div
              key={opt.value}
              role="menuitem"
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm hover:bg-muted select-none"
              onClick={() => toggle(opt.value)}
            >
              <div
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                  checked
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-background"
                }`}
              >
                {checked && <CheckIcon className="h-3 w-3" />}
              </div>
              {renderOption ? renderOption(opt) : (
                <span className="flex-1">{opt.label}</span>
              )}
              {opt.extra}
            </div>
          );
        })}
        {isActive && (
          <>
            <DropdownMenuSeparator className="my-1" />
            <div
              role="menuitem"
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground select-none"
              onClick={() => onChange([])}
            >
              <X className="h-3 w-3" />
              Clear filter
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Departments cell — capped at 2 visible + overflow chip
// ---------------------------------------------------------------------------

const DEPT_CHIP =
  "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-medium leading-[1.4] whitespace-nowrap " +
  // Light: visible muted chip with crisp ring
  "bg-muted/80 text-foreground/75 ring-1 ring-inset ring-border/70 " +
  // Dark: subtle translucent layer over card
  "dark:bg-foreground/[0.06] dark:text-foreground/80 dark:ring-foreground/[0.09]";

function DepartmentsCell({
  departments,
}: {
  departments: { name: string }[];
}) {
  const MAX = 2;

  if (departments.length === 0) {
    return <span className="text-[11px] text-muted-foreground">—</span>;
  }

  const visible = departments.slice(0, MAX);
  const overflow = departments.slice(MAX);

  return (
    <div className="flex items-center gap-1 min-w-0">
      {visible.map((d) => (
        <span key={d.name} className={DEPT_CHIP}>
          {d.name}
        </span>
      ))}
      {overflow.length > 0 && (
        <span
          title={overflow.map((d) => d.name).join(", ")}
          className={`${DEPT_CHIP} cursor-help`}
        >
          +{overflow.length}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Services cell — service pills (label · package tier), colored by billing
// status. Capped at 2 visible + overflow chip. Canceled services are hidden.
// ---------------------------------------------------------------------------

const SERVICE_BILLING_PILL: Record<string, string> = {
  ACTIVE: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  PAID: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  PENDING: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
  CANCELED: "bg-red-500/12 text-red-600 dark:text-red-400 ring-red-500/25",
};

const SVC_STATUS_TEXT: Record<string, string> = {
  ACTIVE: "Active",
  PAID: "Paid",
  PENDING: "Pending payment",
  CANCELED: "Canceled",
};

function serviceDetail(catalog: Catalog, s: ProjectRow["services"][number]): string {
  return [
    catalog.groups.find((g) => g.key === (s.code as string))?.label ?? s.code,
    resolvePackageLabel(catalog, s.code, s.packageKey),
    formatServicePrice(catalog, s.code, s.packageKey),
    SVC_STATUS_TEXT[s.billingStatus] ?? s.billingStatus,
  ]
    .filter(Boolean)
    .join(" · ");
}

function ServicesCell({ services }: { services: ProjectRow["services"] }) {
  const catalog = useCatalog();
  const MAX = 2;
  // Stable catalog order; hide canceled.
  const visible = catalog.groups
    .map((g) => services.find((s) => (s.code as string) === g.key))
    .filter(
      (s): s is ProjectRow["services"][number] => !!s && s.billingStatus !== "CANCELED",
    );

  if (visible.length === 0) {
    return <span className="text-[11px] text-muted-foreground">—</span>;
  }

  const shown = visible.slice(0, MAX);
  const overflow = visible.slice(MAX);

  return (
    <div className="flex items-center gap-1 min-w-0">
      {shown.map((s) => {
        const label = catalog.groups.find((g) => g.key === (s.code as string))?.label ?? s.code;
        const pkg = resolvePackageLabel(catalog, s.code, s.packageKey);
        return (
          <span
            key={s.code}
            title={serviceDetail(catalog, s)}
            className={cn(
              "inline-flex max-w-[150px] cursor-default items-center truncate rounded-full px-2 py-0.5 text-[10.5px] font-medium leading-[1.4] ring-1 ring-inset",
              SERVICE_BILLING_PILL[s.billingStatus] ?? SERVICE_BILLING_PILL.ACTIVE,
            )}
          >
            {label}
            {pkg && <span className="ml-1 font-normal opacity-75">· {pkg}</span>}
          </span>
        );
      })}
      {overflow.length > 0 && (
        <span
          title={overflow.map((s) => serviceDetail(catalog, s)).join("\n")}
          className="inline-flex cursor-help items-center rounded-full bg-muted/80 px-1.5 py-0.5 text-[10.5px] font-medium text-foreground/70 ring-1 ring-inset ring-border/70"
        >
          +{overflow.length}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Members cell
// ---------------------------------------------------------------------------

function MembersCell({ members }: { members: ProjectRow["members"] }) {
  const MAX_VISIBLE = 4;
  const visible = members.slice(0, MAX_VISIBLE);
  const overflow = members.length - MAX_VISIBLE;

  if (members.length === 0) {
    return <span className="text-xs text-muted-foreground italic">None</span>;
  }

  return (
    <div className="flex items-center">
      {visible.map((m, i) => (
        <span key={m.id} title={m.name ?? undefined} className={i === 0 ? "" : "-ml-2"}>
          <UserAvatar name={m.name} image={m.image} id={m.id} className="h-7 w-7 border-2 border-card" />
        </span>
      ))}
      {overflow > 0 && (
        <span className="-ml-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-card bg-muted/70 text-[10px] font-medium text-muted-foreground">
          +{overflow}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status cell
// ---------------------------------------------------------------------------

function StatusChip({
  status,
  trailing,
}: {
  status: ProjectStatusValue;
  trailing?: React.ReactNode;
}) {
  const config = STATUS_CONFIG[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ${config.chip}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${config.dot}`} />
      <span className="whitespace-nowrap">{config.label}</span>
      {trailing}
    </span>
  );
}

function StatusCell({
  project,
  canManage,
}: {
  project: ProjectRow;
  canManage: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const { status: effectiveStatus, auto } = getEffectiveStatus(project);

  if (!canManage) {
    return (
      <div className="flex items-center gap-1.5">
        <StatusChip status={effectiveStatus} />
        {auto && (
          <span
            title="Auto-detected from board state"
            className="flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground cursor-help"
          >
            <Wand2 className="h-3 w-3" />
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={isPending}
            className="cursor-pointer transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full disabled:opacity-50"
          >
            <StatusChip
              status={effectiveStatus}
              trailing={<ChevronDown className="h-3 w-3 opacity-60 -mr-0.5" />}
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-[160px]">
          {ALL_STATUSES.map((s) => {
            const cfg = STATUS_CONFIG[s.value];
            const isCurrent = effectiveStatus === s.value;
            return (
              <DropdownMenuItem
                key={s.value}
                onClick={() => {
                  if (isCurrent) return;
                  startTransition(async () => {
                    const result = await updateProjectStatus(
                      project.id,
                      s.value
                    );
                    if (result.error) toast.error(result.error);
                  });
                }}
                className="gap-2 text-sm"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${cfg.dot}`}
                />
                <span className="flex-1">{s.label}</span>
                {isCurrent && (
                  <CheckIcon className="h-3.5 w-3.5 text-primary" />
                )}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {auto && (
        <span
          title="Auto-detected from board state"
          className="flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground cursor-help"
        >
          <Wand2 className="h-3 w-3" />
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Assign Dialog
// ---------------------------------------------------------------------------

type AssignableMember = {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
};

type DeptWithUsers = {
  id: string;
  name: string;
  users: AssignableMember[];
};

type ProjectMember = {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
};

function AssignDialog({
  project,
  open,
  onOpenChange,
}: {
  project: ProjectRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [loading, setLoading] = useState(true);
  const [ownerId, setOwnerId] = useState<string>("");

  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [allUsers, setAllUsers] = useState<AssignableMember[]>([]);
  const [selectedToAdd, setSelectedToAdd] = useState<string[]>([]);

  const [allDepts, setAllDepts] = useState<DeptWithUsers[]>([]);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setSelectedToAdd([]);

    Promise.all([
      getProjectForSettings(project.id),
      getAssignableUsers(),
      getDepartmentsWithUsers(),
    ]).then(([projectData, users, depts]) => {
      if (projectData) {
        setMembers(projectData.members);
        setOwnerId(projectData.ownerId);
        setSelectedDeptIds(projectData.departments.map((d) => d.id));
      }
      setAllUsers(users);
      setAllDepts(depts);
      setLoading(false);
    });
  }, [open, project.id]);

  const availableToAdd = allUsers.filter(
    (u) => !members.some((m) => m.id === u.id)
  );

  const handleAddMembers = () => {
    if (selectedToAdd.length === 0) return;
    startTransition(async () => {
      const result = await addProjectMembers(project.id, selectedToAdd);
      if (result.success) {
        toast.success("Members added");
        setSelectedToAdd([]);
        const data = await getProjectForSettings(project.id);
        if (data) setMembers(data.members);
      } else {
        toast.error(result.error ?? "Failed to add members");
      }
    });
  };

  const handleRemoveMember = (memberId: string) => {
    startTransition(async () => {
      const result = await removeProjectMember(project.id, memberId);
      if (result.success) {
        toast.success("Member removed");
        setMembers((prev) => prev.filter((m) => m.id !== memberId));
      } else {
        toast.error(result.error ?? "Failed to remove member");
      }
    });
  };

  const handleSaveDepartments = () => {
    startTransition(async () => {
      const result = await assignDepartmentsToProject(
        project.id,
        selectedDeptIds
      );
      if (result.success) {
        toast.success("Departments updated — members auto-assigned");
        const data = await getProjectForSettings(project.id);
        if (data) {
          setMembers(data.members);
          setSelectedDeptIds(data.departments.map((d) => d.id));
        }
      } else {
        toast.error(result.error ?? "Failed to update departments");
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px] max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-4 w-4" />
            Assign — {project.name}
          </DialogTitle>
          <DialogDescription>
            Manage members and department assignments for this project.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <Tabs defaultValue="members" className="flex-1 overflow-hidden flex flex-col">
            <TabsList className="grid w-full grid-cols-2 shrink-0">
              <TabsTrigger value="members" className="gap-1.5">
                <Users className="h-3.5 w-3.5" />
                Members ({members.length})
              </TabsTrigger>
              <TabsTrigger value="departments" className="gap-1.5">
                <Building2 className="h-3.5 w-3.5" />
                Departments ({selectedDeptIds.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent
              value="members"
              className="flex-1 overflow-hidden flex flex-col gap-3 mt-3"
            >
              <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">
                  Current Members
                </p>
                <SearchableCheckboxList
                  items={members}
                  getKey={(m) => m.id}
                  filter={(m, q) =>
                    (m.name ?? "").toLowerCase().includes(q) ||
                    m.email.toLowerCase().includes(q)
                  }
                  placeholder="Search members…"
                  emptyText="No members yet"
                  searchThreshold={2}
                  className="flex-1 flex flex-col min-h-0"
                  listClassName="flex-1 min-h-0 max-h-none overflow-y-auto space-y-1"
                  renderItem={(m) => (
                    <div className="flex items-center justify-between rounded-md border px-3 py-2">
                      <div className="flex items-center gap-2">
                        <UserAvatar name={m.name} image={m.image} id={m.id} className="h-7 w-7" />
                        <div>
                          <p className="text-sm font-medium leading-none">
                            {m.name || m.email}
                          </p>
                          {m.name && (
                            <p className="text-xs text-muted-foreground">
                              {m.email}
                            </p>
                          )}
                        </div>
                      </div>
                      {m.id !== ownerId && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          disabled={isPending}
                          onClick={() => handleRemoveMember(m.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  )}
                />
              </div>

              {availableToAdd.length > 0 && (
                <div className="shrink-0 border-t pt-3 space-y-2">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    Add Members
                  </p>
                  <SearchableCheckboxList
                    items={availableToAdd}
                    getKey={(u) => u.id}
                    filter={(u, q) =>
                      (u.name ?? "").toLowerCase().includes(q) ||
                      u.email.toLowerCase().includes(q)
                    }
                    placeholder="Search users…"
                    searchThreshold={2}
                    listClassName="border rounded-md max-h-40 space-y-0"
                    renderItem={(u) => (
                      <label className="flex items-center gap-3 px-3 py-2 hover:bg-muted cursor-pointer border-b last:border-0">
                        <Checkbox
                          checked={selectedToAdd.includes(u.id)}
                          onCheckedChange={(checked) => {
                            setSelectedToAdd((prev) =>
                              checked
                                ? [...prev, u.id]
                                : prev.filter((id) => id !== u.id)
                            );
                          }}
                        />
                        <UserAvatar name={u.name} image={u.image} id={u.id} className="h-6 w-6" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">
                            {u.name || u.email}
                          </p>
                          {u.name && (
                            <p className="text-xs text-muted-foreground truncate">
                              {u.email}
                            </p>
                          )}
                        </div>
                        <Badge variant="outline" className="text-xs shrink-0">
                          {u.role.charAt(0) + u.role.slice(1).toLowerCase()}
                        </Badge>
                      </label>
                    )}
                  />
                  <Button
                    size="sm"
                    className="w-full"
                    disabled={selectedToAdd.length === 0 || isPending}
                    onClick={handleAddMembers}
                  >
                    {isPending ? (
                      <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UserPlus className="mr-2 h-3.5 w-3.5" />
                    )}
                    Add {selectedToAdd.length > 0 ? selectedToAdd.length : ""} Selected
                  </Button>
                </div>
              )}
            </TabsContent>

            <TabsContent
              value="departments"
              className="flex-1 overflow-hidden flex flex-col gap-3 mt-3"
            >
              <p className="text-xs text-muted-foreground shrink-0">
                All active users in selected departments are automatically added
                as project members.
              </p>
              {allDepts.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No departments found. Create departments in Admin →
                  Departments.
                </p>
              ) : (
                <SearchableCheckboxList
                  items={allDepts}
                  getKey={(dept) => dept.id}
                  filter={(dept, q) => dept.name.toLowerCase().includes(q)}
                  placeholder="Search departments…"
                  searchThreshold={2}
                  className="flex-1 flex flex-col min-h-0"
                  listClassName="flex-1 min-h-0 max-h-none overflow-y-auto border rounded-md space-y-0"
                  renderItem={(dept) => (
                    <label className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted cursor-pointer border-b last:border-0">
                      <Checkbox
                        checked={selectedDeptIds.includes(dept.id)}
                        onCheckedChange={(checked) => {
                          setSelectedDeptIds((prev) =>
                            checked
                              ? [...prev, dept.id]
                              : prev.filter((id) => id !== dept.id)
                          );
                        }}
                      />
                      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 shrink-0">
                        <Building2 className="h-3.5 w-3.5 text-primary" />
                      </div>
                      <span className="flex-1 text-sm font-medium">
                        {dept.name}
                      </span>
                      <Badge variant="secondary" className="text-xs">
                        {dept.users.length} member
                        {dept.users.length !== 1 ? "s" : ""}
                      </Badge>
                    </label>
                  )}
                />
              )}

              <DialogFooter className="shrink-0 pt-1">
                <Button
                  onClick={handleSaveDepartments}
                  disabled={isPending}
                  className="w-full"
                >
                  {isPending && (
                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                  )}
                  Save Departments
                </Button>
              </DialogFooter>
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Progress cell
// ---------------------------------------------------------------------------

function ProgressCell({ project }: { project: ProjectRow }) {
  const progress = getProgress(project);
  const done = project.columns
    .filter((c) => c.isDone)
    .reduce((s, c) => s + c._count.tasks, 0);
  const total = project._count.tasks;

  // Three-tier visual progression: starting → almost-there → complete
  let fillClass: string;
  let numberClass: string;
  if (progress === 100) {
    fillClass = "bg-gradient-to-r from-emerald-500/80 to-emerald-400";
    numberClass = "text-emerald-500 dark:text-emerald-400";
  } else if (progress >= 60) {
    fillClass = "bg-gradient-to-r from-cyan-500/75 to-cyan-400";
    numberClass = "text-cyan-600 dark:text-cyan-300";
  } else {
    fillClass = "bg-gradient-to-r from-primary/70 to-primary";
    numberClass = "text-foreground/85";
  }

  return (
    <div
      className="flex flex-col items-end gap-1.5 min-w-[110px] ml-auto"
      title={`${done} of ${total} task${total === 1 ? "" : "s"} complete`}
    >
      <span
        className={`text-[10.5px] font-semibold tabular-nums tracking-[0.04em] ${numberClass}`}
      >
        {progress}%
      </span>
      <div className="h-[5px] w-full rounded-full bg-muted-foreground/15 overflow-hidden ring-1 ring-inset ring-foreground/[0.03]">
        <div
          className={`h-full rounded-full transition-[width] duration-500 ease-out ${fillClass}`}
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Timeline cell — replaces separate Started + Ended columns
// ---------------------------------------------------------------------------

function TimelineCell({ project }: { project: ProjectRow }) {
  const start = new Date(project.createdAt);
  const ended = project.endedAt ? new Date(project.endedAt) : null;

  if (ended) {
    return (
      <div className="flex flex-col items-end gap-0.5 tabular-nums">
        <span className="text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
          Ended {format(ended, "MMM d, yyyy")}
        </span>
        <span className="text-[10px] text-muted-foreground">
          Ran {formatDistanceStrict(start, ended)}
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end gap-0.5 tabular-nums">
      <span className="text-[12px] text-foreground/90">
        {format(start, "MMM d, yyyy")}
      </span>
      <span className="text-[10px] text-muted-foreground">
        Started {formatDistanceToNowStrict(start)} ago
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main table
// ---------------------------------------------------------------------------

export function ProjectsTable({
  projects: initialProjects,
  initialNextCursor = null,
  initialTotal = initialProjects.length,
  filterOptions = null,
  canManage,
}: ProjectsTableProps) {
  const router = useRouter();
  // The list is paginated on the server (50 per page, name search server-side).
  const [projects, setProjects] = useState<ProjectRow[]>(initialProjects);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [total, setTotal] = useState(initialTotal);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<ProjectRow | null>(null);
  const [manageClientsTarget, setManageClientsTarget] = useState<ProjectRow | null>(null);
  const [integrationsTarget, setIntegrationsTarget] = useState<ProjectRow | null>(null);
  const [museTarget, setMuseTarget] = useState<ProjectRow | null>(null);

  // Filter state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [kindFilter, setKindFilter] = useState<string[]>([]);
  const [deptFilter, setDeptFilter] = useState<string[]>([]);
  const [memberFilter, setMemberFilter] = useState<string[]>([]);

  // Search and filters are server-side where-clauses: any change re-queries from page 1.
  const filtersRef = useRef({ q: "", status: [] as string[], kind: [] as string[], departments: [] as string[], members: [] as string[] });
  const isFiltered = () => {
    const f = filtersRef.current;
    return !!(f.q || f.status.length || f.kind.length || f.departments.length || f.members.length);
  };
  const queryArgs = (cursor?: string | null) => {
    const f = filtersRef.current;
    return { cursor, q: f.q, filters: { status: f.status, kind: f.kind, departments: f.departments, members: f.members } };
  };

  // router.refresh() delivers a fresh unfiltered first page; re-apply the active filters over it.
  useEffect(() => {
    if (isFiltered()) {
      loadProjectsPage(queryArgs()).then((r) => {
        setProjects(r.items as ProjectRow[]);
        setNextCursor(r.nextCursor);
        setTotal(r.total);
      });
    } else {
      setProjects(initialProjects);
      setNextCursor(initialNextCursor);
      setTotal(initialTotal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the filter ref on purpose
  }, [initialProjects, initialNextCursor, initialTotal]);

  useEffect(() => {
    const next = { q: search.trim(), status: statusFilter, kind: kindFilter, departments: deptFilter, members: memberFilter };
    if (JSON.stringify(next) === JSON.stringify(filtersRef.current)) return;
    const t = setTimeout(async () => {
      const r = await loadProjectsPage({
        q: next.q,
        filters: { status: next.status, kind: next.kind, departments: next.departments, members: next.members },
      });
      filtersRef.current = next;
      setProjects(r.items as ProjectRow[]);
      setNextCursor(r.nextCursor);
      setTotal(r.total);
    }, 250);
    return () => clearTimeout(t);
  }, [search, statusFilter, kindFilter, deptFilter, memberFilter]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await loadProjectsPage(queryArgs(nextCursor));
      setProjects((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...(r.items as ProjectRow[]).filter((p) => !seen.has(p.id))];
      });
      setNextCursor(r.nextCursor);
      setTotal(r.total);
    } catch {
      toast.error("Couldn't load more projects");
    } finally {
      setLoadingMore(false);
    }
  }

  // Sort state
  const [sortBy, setSortBy] = useState<SortColumn | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const handleSort = (column: SortColumn) => {
    if (nextCursor) {
      toast.info("Load all projects to sort by this column. The list is ordered by name.");
      return;
    }
    if (sortBy === column) {
      if (sortDir === "asc") {
        setSortDir("desc");
      } else {
        // Third click clears sort
        setSortBy(null);
        setSortDir("asc");
      }
    } else {
      setSortBy(column);
      setSortDir("asc");
    }
  };

  // More pages exist: a client-side sort would only reorder what is loaded, so drop it.
  useEffect(() => {
    if (nextCursor && sortBy) {
      setSortBy(null);
      setSortDir("asc");
    }
  }, [nextCursor, sortBy]);

  // Filter options: server-provided for the team; derived from the (small) loaded list for clients.
  const allDeptOptions = useMemo(() => {
    if (filterOptions) return filterOptions.departments.map((n) => ({ value: n, label: n }));
    const names = new Set<string>();
    projects.forEach((p) => p.departments.forEach((d) => names.add(d.name)));
    return Array.from(names).sort().map((n) => ({ value: n, label: n }));
  }, [projects, filterOptions]);

  const allMemberOptions = useMemo(() => {
    if (filterOptions) {
      return filterOptions.members.map((m) => ({ value: m.id, label: m.name ?? m.id, image: m.image }));
    }
    const seen = new Map<string, { id: string; name: string | null; image: string | null }>();
    projects.forEach((p) =>
      p.members.forEach((m) => {
        if (!seen.has(m.id)) seen.set(m.id, m);
      })
    );
    return Array.from(seen.values())
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))
      .map((m) => ({ value: m.id, label: m.name ?? m.id, image: m.image }));
  }, [projects, filterOptions]);

  // Apply filters + sorting
  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = projects.filter((project) => {
      if (q) {
        const nameMatch = project.name.toLowerCase().includes(q);
        const descMatch = project.description?.toLowerCase().includes(q) ?? false;
        if (!nameMatch && !descMatch) return false;
      }

      return true;
    });

    return sortProjects(filtered, sortBy, sortDir);
  }, [projects, search, sortBy, sortDir]);

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter.length > 0 ||
    kindFilter.length > 0 ||
    deptFilter.length > 0 ||
    memberFilter.length > 0;

  const clearAll = () => {
    setSearch("");
    setStatusFilter([]);
    setKindFilter([]);
    setDeptFilter([]);
    setMemberFilter([]);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    const result = await deleteProject(deleteTarget.id);
    setIsDeleting(false);
    setDeleteTarget(null);
    if (result.error) toast.error(result.error);
  };

  const handleCopy = async (projectId: string) => {
    setCopyingId(projectId);
    const result = await copyProject(projectId);
    setCopyingId(null);
    if (result.error) toast.error(result.error);
    else router.refresh();
  };

  return (
    <>
      {/* ── Filter toolbar ──────────────────────────────────────── */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
          <Input
            placeholder="Search projects…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 text-sm bg-background"
          />
          {search && (
            <button
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setSearch("")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Divider */}
        <div className="h-6 w-px bg-border hidden sm:block" />

        {/* Status filter */}
        <FilterDropdown
          label="Status"
          options={ALL_STATUSES}
          selected={statusFilter}
          onChange={setStatusFilter}
          renderOption={(opt) => (
            <span className="flex items-center gap-2 flex-1">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  STATUS_CONFIG[opt.value as ProjectStatusValue].dot
                }`}
              />
              {opt.label}
            </span>
          )}
        />

        {/* Type filter (client vs internal) */}
        <FilterDropdown
          label="Type"
          options={[
            { value: "CLIENT", label: "Client" },
            { value: "INTERNAL", label: "Internal" },
          ]}
          selected={kindFilter}
          onChange={setKindFilter}
        />

        {/* Department filter */}
        {allDeptOptions.length > 0 && (
          <FilterDropdown
            label="Department"
            icon={Building2}
            options={allDeptOptions}
            selected={deptFilter}
            onChange={setDeptFilter}
          />
        )}

        {/* Member filter */}
        {allMemberOptions.length > 0 && (
          <FilterDropdown
            label="Member"
            icon={Users}
            options={allMemberOptions}
            selected={memberFilter}
            onChange={setMemberFilter}
            renderOption={(opt) => {
              const m = allMemberOptions.find((x) => x.value === opt.value);
              return (
                <span className="flex items-center gap-2 flex-1">
                  <UserAvatar name={m?.label} image={m?.image} id={m?.value} className="h-5 w-5" />
                  <span className="truncate">{opt.label}</span>
                </span>
              );
            }}
          />
        )}

        {/* Clear all */}
        {hasActiveFilters && (
          <Button
            variant="ghost"
            size="sm"
            className="h-9 text-muted-foreground gap-1.5 hover:text-foreground"
            onClick={clearAll}
          >
            <X className="h-3.5 w-3.5" />
            Clear all
          </Button>
        )}

        {/* Count */}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {filteredProjects.length}
          {nextCursor && ` / ${total}`} project
          {total !== 1 ? "s" : ""}
        </span>
      </div>

      {/* ── Empty state (no projects at all) ────────────────────── */}
      {projects.length === 0 && !hasActiveFilters ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 p-16 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
            <FolderKanban className="h-8 w-8 text-muted-foreground" />
          </div>
          <h3 className="text-lg font-semibold">No projects yet</h3>
          <p className="mt-1 text-sm text-muted-foreground max-w-xs">
            {canManage
              ? "Create your first project to get started"
              : "You haven't been assigned to any projects yet"}
          </p>
        </div>
      ) : (
        <div
          className={[
            "relative isolate overflow-hidden rounded-2xl",
            // Ring — softer in light, crisper in dark for edge definition
            "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
            // Light surface: subtle blue wash on white
            "bg-gradient-to-b from-primary/[0.04] via-card to-card",
            // Dark surface: subtle lift above canvas (0.115), softens into it at bottom
            // top hint above --card (0.155) → middle just below → bottom near canvas
            "dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015]",
            // Light shadow: clean, low-key
            "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
            // Dark shadow: softer inset highlight + ambient drop (less floating, more nested)
            "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
          ].join(" ")}
        >
          {/* Top accent line — luminous brand edge */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/60 to-transparent"
          />
          {/* Soft corner glows — atmospheric depth */}
          <span
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-24 h-56 w-56 rounded-full bg-primary/[0.06] dark:bg-primary/[0.10] blur-3xl"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -bottom-24 -left-24 h-56 w-56 rounded-full bg-cyan-500/[0.04] dark:bg-cyan-500/[0.07] blur-3xl"
          />
          <Table>
            <TableHeader>
              <TableRow className="relative bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent hover:bg-transparent border-b border-border/50 group/sortable [&_th]:h-11 [&_th+th]:border-l [&_th+th]:border-foreground/[0.04]">
                <SortableHeader
                  column="name"
                  label="Project"
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="min-w-[260px] pl-5"
                />
                <TableHead className="w-[170px] font-semibold text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                  Departments
                </TableHead>
                <TableHead className="w-[200px] font-semibold text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                  Services
                </TableHead>
                <TableHead className="w-[130px] font-semibold text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                  Members
                </TableHead>
                <SortableHeader
                  column="progress"
                  label="Progress"
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[150px]"
                  align="right"
                />
                <SortableHeader
                  column="status"
                  label="Status"
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[140px]"
                />
                <SortableHeader
                  column="timeline"
                  label="Timeline"
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[150px] pr-5"
                  align="right"
                />
                <TableHead className="w-[44px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredProjects.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={8} className="text-center py-16">
                    <div className="flex flex-col items-center gap-2">
                      <SlidersHorizontal className="h-8 w-8 text-muted-foreground" />
                      <p className="text-sm font-medium text-muted-foreground">
                        No projects match your filters
                      </p>
                      <button
                        className="text-xs text-primary hover:underline"
                        onClick={clearAll}
                      >
                        Clear all filters
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filteredProjects.map((project) => {
                  const isCopying = copyingId === project.id;

                  return (
                    <TableRow
                      key={project.id}
                      className="group relative h-[68px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/30 after:content-[''] after:absolute after:left-0 after:top-1.5 after:bottom-1.5 after:w-[2px] after:rounded-r-full after:bg-gradient-to-b after:from-primary/0 after:via-primary after:to-primary/0 after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100 after:pointer-events-none after:z-[1]"
                    >
                      {/* Project name — link's ::before spans the whole row */}
                      <TableCell className="pl-5 py-4 align-middle">
                        <Link
                          href={`/projects/${project.id}`}
                          className="block min-w-0 max-w-[360px] before:absolute before:inset-0 before:content-[''] before:cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[13.5px] font-semibold text-foreground truncate leading-tight group-hover:text-primary transition-colors">
                              {project.name}
                            </span>
                            {project.kind === "INTERNAL" && (
                              <span className="relative z-[2] shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide bg-muted/60 text-muted-foreground ring-1 ring-inset ring-border/60">
                                Internal
                              </span>
                            )}
                            {/* Chips: relative + z-index so tooltip hover lifts off the row-link overlay */}
                            <span className="relative z-[2] shrink-0">
                              <ProjectLinkChips
                                clientCount={project._count.clientUsers}
                                clientNames={project.clientUsers.map((c) => c.name)}
                                hasAnalytics={project.clientAccountId != null}
                                analyticsBusinessName={project.magnetBusinessName}
                              />
                            </span>
                          </div>
                          <span className="mt-1 block text-[11.5px] truncate leading-tight text-muted-foreground">
                            {project.description || "—"}
                          </span>
                        </Link>
                      </TableCell>

                      {/* Departments — capped so row stays single-line */}
                      <TableCell className="py-4">
                        <DepartmentsCell departments={project.departments} />
                      </TableCell>

                      {/* Services — label · package tier, colored by billing status */}
                      <TableCell className="py-4">
                        <ServicesCell services={project.services} />
                      </TableCell>

                      {/* Members */}
                      <TableCell className="py-4">
                        <MembersCell members={project.members} />
                      </TableCell>

                      {/* Progress */}
                      <TableCell className="py-4 text-right">
                        <ProgressCell project={project} />
                      </TableCell>

                      {/* Status — relative so dropdown sits above row-link overlay */}
                      <TableCell className="py-4 relative z-10">
                        <StatusCell project={project} canManage={canManage} />
                      </TableCell>

                      {/* Timeline (merged Started + Ended) */}
                      <TableCell className="py-4 pr-5 text-right">
                        <TimelineCell project={project} />
                      </TableCell>

                      {/* Actions — relative so menu sits above row-link overlay */}
                      <TableCell className="py-4 pr-3 relative z-10">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity data-[state=open]:opacity-100"
                            >
                              <MoreVertical className="h-4 w-4" />
                              <span className="sr-only">Open menu</span>
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            {canManage && (
                              <DropdownMenuItem
                                onClick={() => setAssignTarget(project)}
                              >
                                <UserPlus className="mr-2 h-4 w-4" />
                                Assign
                              </DropdownMenuItem>
                            )}
                            {canManage && (
                              <DropdownMenuItem
                                onClick={() => setManageClientsTarget(project)}
                              >
                                <Users className="mr-2 h-4 w-4" />
                                Manage clients
                              </DropdownMenuItem>
                            )}
                            {canManage && (
                              <DropdownMenuItem
                                onClick={() => setIntegrationsTarget(project)}
                              >
                                <Plug className="mr-2 h-4 w-4" />
                                Setup integrations
                              </DropdownMenuItem>
                            )}
                            {canManage && (
                              <DropdownMenuItem
                                onClick={() => setMuseTarget(project)}
                              >
                                <Bot className="mr-2 h-4 w-4" />
                                MagBot connector
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onClick={() => handleCopy(project.id)}
                              disabled={isCopying}
                            >
                              <Copy className="mr-2 h-4 w-4" />
                              {isCopying ? "Copying…" : "Copy"}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => setDeleteTarget(project)}
                              className="text-destructive focus:text-destructive"
                            >
                              <Trash2 className="mr-2 h-4 w-4" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          {nextCursor && (
            <div className="flex justify-center border-t border-border bg-card p-3">
              <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
                {loadingMore && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                Load more
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Assign Dialog */}
      {assignTarget && (
        <AssignDialog
          project={assignTarget}
          open={!!assignTarget}
          onOpenChange={(open) => !open && setAssignTarget(null)}
        />
      )}

      {/* Manage Clients Dialog */}
      {manageClientsTarget && (
        <ManageClientsDialog
          projectId={manageClientsTarget.id}
          projectName={manageClientsTarget.name}
          open={!!manageClientsTarget}
          onOpenChange={(open) => !open && setManageClientsTarget(null)}
          onChange={() => router.refresh()}
        />
      )}

      {/* Setup Integrations Dialog */}
      {integrationsTarget && (
        <ProjectIntegrationsDialog
          projectId={integrationsTarget.id}
          projectName={integrationsTarget.name}
          open={!!integrationsTarget}
          onOpenChange={(open) => !open && setIntegrationsTarget(null)}
        />
      )}

      {/* MagBot (Muse) connector keys */}
      {museTarget && (
        <MuseConnectorDialog
          projectId={museTarget.id}
          title={museTarget.name}
          open={!!museTarget}
          onOpenChange={(open) => !open && setMuseTarget(null)}
        />
      )}

      {/* Delete Confirmation */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete project?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete &quot;{deleteTarget?.name}&quot; and
              all its tasks. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
