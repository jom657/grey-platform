"use client";

import { useState, useEffect, useTransition, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
  CalendarDays,
  BarChart3,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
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
import {
  getDepartmentsWithUsers,
  assignDepartmentsToProject,
} from "@/actions/departments";
import { toast } from "sonner";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ProjectStatusValue = "ONBOARDING" | "IN_PROGRESS" | "IN_REVIEW" | "COMPLETED" | "CANCELED";

export type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatusValue;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  departments: { name: string }[];
  members: { id: string; name: string | null; image: string | null }[];
  owner: { name: string | null };
  columns: { name: string; _count: { tasks: number } }[];
  _count: { tasks: number; members: number };
};

interface ProjectsTableProps {
  projects: ProjectRow[];
  canManage: boolean;
}

// ---------------------------------------------------------------------------
// Status config
// ---------------------------------------------------------------------------

const STATUS_CONFIG: Record<
  ProjectStatusValue,
  { label: string; dot: string; badge: string; select: string }
> = {
  ONBOARDING: {
    label: "Onboarding",
    dot: "bg-gray-400",
    badge: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400 border-gray-200 dark:border-gray-700",
    select: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
  },
  IN_PROGRESS: {
    label: "In Progress",
    dot: "bg-blue-500",
    badge: "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border-blue-200 dark:border-blue-800",
    select: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  },
  IN_REVIEW: {
    label: "In Review",
    dot: "bg-amber-500",
    badge: "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 border-amber-200 dark:border-amber-800",
    select: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  },
  COMPLETED: {
    label: "Completed",
    dot: "bg-emerald-500",
    badge: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800",
    select: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300",
  },
  CANCELED: {
    label: "Canceled",
    dot: "bg-red-400",
    badge: "bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800",
    select: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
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

function getInitials(name: string | null): string {
  if (!name) return "?";
  return name
    .split(" ")
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function getProgress(project: ProjectRow): number {
  const total = project._count.tasks;
  if (total === 0) return 0;
  const done =
    project.columns.find((c) => c.name === "Done")?._count.tasks ?? 0;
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

type SortColumn = "name" | "progress" | "status" | "started" | "ended";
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
      case "started":
        cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        break;
      case "ended": {
        const ea = a.endedAt ? new Date(a.endedAt).getTime() : Infinity;
        const eb = b.endedAt ? new Date(b.endedAt).getTime() : Infinity;
        cmp = ea - eb;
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
  icon: Icon,
  currentSort,
  currentDir,
  onSort,
  className,
}: {
  column: SortColumn;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  currentSort: SortColumn | null;
  currentDir: SortDir;
  onSort: (column: SortColumn) => void;
  className?: string;
}) {
  const isActive = currentSort === column;

  return (
    <TableHead className={className}>
      <button
        className="flex items-center gap-1.5 font-semibold text-xs uppercase tracking-wide text-muted-foreground hover:text-foreground transition-colors select-none"
        onClick={() => onSort(column)}
      >
        {Icon && <Icon className="h-3.5 w-3.5" />}
        {label}
        {isActive ? (
          currentDir === "asc" ? (
            <ArrowUp className="h-3 w-3 text-primary" />
          ) : (
            <ArrowDown className="h-3 text-primary" />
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
// Members cell
// ---------------------------------------------------------------------------

function MembersCell({ members }: { members: ProjectRow["members"] }) {
  const MAX_VISIBLE = 4;
  const visible = members.slice(0, MAX_VISIBLE);
  const overflow = members.length - MAX_VISIBLE;

  if (members.length === 0) {
    return <span className="text-xs text-muted-foreground/60 italic">None</span>;
  }

  return (
    <div className="flex items-center">
      {visible.map((m, i) => (
        <Avatar
          key={m.id}
          className="h-7 w-7 border-2 border-background ring-0"
          style={{ marginLeft: i === 0 ? 0 : "-8px" }}
          title={m.name ?? undefined}
        >
          <AvatarImage src={m.image ?? undefined} />
          <AvatarFallback className="text-[10px] font-semibold bg-primary/10 text-primary">
            {getInitials(m.name)}
          </AvatarFallback>
        </Avatar>
      ))}
      {overflow > 0 && (
        <span className="ml-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-background bg-muted text-[10px] font-medium text-muted-foreground">
          +{overflow}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status cell
// ---------------------------------------------------------------------------

function StatusCell({
  project,
  canManage,
}: {
  project: ProjectRow;
  canManage: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const { status: effectiveStatus, auto } = getEffectiveStatus(project);
  const config = STATUS_CONFIG[effectiveStatus];

  if (!canManage) {
    return (
      <div className="flex flex-col gap-0.5">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium w-fit ${config.badge}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${config.dot}`} />
          {config.label}
        </span>
        {auto && (
          <span className="text-[10px] text-muted-foreground leading-none pl-1">
            auto
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0.5">
      <Select
        value={effectiveStatus}
        onValueChange={(val) => {
          startTransition(async () => {
            const result = await updateProjectStatus(project.id, val);
            if (result.error) toast.error(result.error);
          });
        }}
        disabled={isPending}
      >
        <SelectTrigger
          className={`h-7 w-[116px] text-xs border rounded-full px-2.5 font-medium gap-1.5 ${config.select}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ALL_STATUSES.map((s) => (
            <SelectItem key={s.value} value={s.value}>
              {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {auto && (
        <span className="text-[10px] text-muted-foreground leading-none pl-1">
          auto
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
              <div className="flex-1 overflow-y-auto space-y-1 min-h-0">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">
                  Current Members
                </p>
                {members.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-2 text-center">
                    No members yet
                  </p>
                ) : (
                  members.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded-md border px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <Avatar className="h-7 w-7">
                          <AvatarImage src={m.image ?? undefined} />
                          <AvatarFallback className="text-xs bg-primary/10 text-primary">
                            {getInitials(m.name)}
                          </AvatarFallback>
                        </Avatar>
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
                  ))
                )}
              </div>

              {availableToAdd.length > 0 && (
                <div className="shrink-0 border-t pt-3 space-y-2">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    Add Members
                  </p>
                  <div className="border rounded-md max-h-40 overflow-y-auto">
                    {availableToAdd.map((u) => (
                      <label
                        key={u.id}
                        className="flex items-center gap-3 px-3 py-2 hover:bg-muted cursor-pointer border-b last:border-0"
                      >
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
                        <Avatar className="h-6 w-6">
                          <AvatarImage src={u.image ?? undefined} />
                          <AvatarFallback className="text-xs bg-primary/10 text-primary">
                            {getInitials(u.name)}
                          </AvatarFallback>
                        </Avatar>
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
                    ))}
                  </div>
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
                <div className="flex-1 overflow-y-auto border rounded-md min-h-0">
                  {allDepts.map((dept) => (
                    <label
                      key={dept.id}
                      className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted cursor-pointer border-b last:border-0"
                    >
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
                  ))}
                </div>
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
  const done = project.columns.find((c) => c.name === "Done")?._count.tasks ?? 0;
  const total = project._count.tasks;

  const color =
    progress === 100
      ? "bg-emerald-500"
      : progress >= 60
      ? "bg-blue-500"
      : progress >= 30
      ? "bg-amber-500"
      : "bg-gray-300";

  return (
    <div className="flex flex-col gap-1 min-w-[100px]">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold tabular-nums">{progress}%</span>
        <span className="text-[10px] text-muted-foreground tabular-nums">
          {done}/{total}
        </span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${color}`}
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main table
// ---------------------------------------------------------------------------

export function ProjectsTable({ projects, canManage }: ProjectsTableProps) {
  const router = useRouter();
  const [deleteTarget, setDeleteTarget] = useState<ProjectRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<ProjectRow | null>(null);

  // Filter state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [deptFilter, setDeptFilter] = useState<string[]>([]);
  const [memberFilter, setMemberFilter] = useState<string[]>([]);

  // Sort state
  const [sortBy, setSortBy] = useState<SortColumn | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const handleSort = (column: SortColumn) => {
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

  // Derive filter options from all projects
  const allDeptOptions = useMemo(() => {
    const names = new Set<string>();
    projects.forEach((p) => p.departments.forEach((d) => names.add(d.name)));
    return Array.from(names).sort().map((n) => ({ value: n, label: n }));
  }, [projects]);

  const allMemberOptions = useMemo(() => {
    const seen = new Map<string, { id: string; name: string | null; image: string | null }>();
    projects.forEach((p) =>
      p.members.forEach((m) => {
        if (!seen.has(m.id)) seen.set(m.id, m);
      })
    );
    return Array.from(seen.values())
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))
      .map((m) => ({ value: m.id, label: m.name ?? m.id, image: m.image }));
  }, [projects]);

  // Apply filters + sorting
  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = projects.filter((project) => {
      if (q) {
        const nameMatch = project.name.toLowerCase().includes(q);
        const descMatch = project.description?.toLowerCase().includes(q) ?? false;
        if (!nameMatch && !descMatch) return false;
      }

      if (statusFilter.length > 0) {
        const { status: effectiveStatus } = getEffectiveStatus(project);
        if (!statusFilter.includes(effectiveStatus)) return false;
      }

      if (deptFilter.length > 0) {
        const projectDeptNames = project.departments.map((d) => d.name);
        if (!deptFilter.some((df) => projectDeptNames.includes(df))) return false;
      }

      if (memberFilter.length > 0) {
        const projectMemberIds = project.members.map((m) => m.id);
        if (!memberFilter.some((mf) => projectMemberIds.includes(mf))) return false;
      }

      return true;
    });

    return sortProjects(filtered, sortBy, sortDir);
  }, [projects, search, statusFilter, deptFilter, memberFilter, sortBy, sortDir]);

  const hasActiveFilters =
    search.trim() !== "" ||
    statusFilter.length > 0 ||
    deptFilter.length > 0 ||
    memberFilter.length > 0;

  const clearAll = () => {
    setSearch("");
    setStatusFilter([]);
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
                  <Avatar className="h-5 w-5">
                    <AvatarImage src={m?.image ?? undefined} />
                    <AvatarFallback className="text-[9px] bg-primary/10 text-primary">
                      {getInitials(m?.label ?? null)}
                    </AvatarFallback>
                  </Avatar>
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
          {hasActiveFilters && ` / ${projects.length}`} project
          {projects.length !== 1 ? "s" : ""}
        </span>
      </div>

      {/* ── Empty state (no projects at all) ────────────────────── */}
      {projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 p-16 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
            <FolderKanban className="h-8 w-8 text-muted-foreground/50" />
          </div>
          <h3 className="text-lg font-semibold">No projects yet</h3>
          <p className="mt-1 text-sm text-muted-foreground max-w-xs">
            {canManage
              ? "Create your first project to get started"
              : "You haven't been assigned to any projects yet"}
          </p>
        </div>
      ) : (
        <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40 border-b group/sortable">
                <SortableHeader
                  column="name"
                  label="Project"
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[240px] pl-4"
                />
                <TableHead className="w-[160px] font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5" />
                    Departments
                  </span>
                </TableHead>
                <TableHead className="w-[140px] font-semibold text-xs uppercase tracking-wide text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" />
                    Members
                  </span>
                </TableHead>
                <SortableHeader
                  column="progress"
                  label="Progress"
                  icon={BarChart3}
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[140px]"
                />
                <SortableHeader
                  column="status"
                  label="Status"
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[130px]"
                />
                <SortableHeader
                  column="started"
                  label="Started"
                  icon={CalendarDays}
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[110px]"
                />
                <SortableHeader
                  column="ended"
                  label="Ended"
                  currentSort={sortBy}
                  currentDir={sortDir}
                  onSort={handleSort}
                  className="w-[110px]"
                />
                <TableHead className="w-[50px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredProjects.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-16">
                    <div className="flex flex-col items-center gap-2">
                      <SlidersHorizontal className="h-8 w-8 text-muted-foreground/40" />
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
                filteredProjects.map((project, idx) => {
                  const isCopying = copyingId === project.id;

                  return (
                    <TableRow
                      key={project.id}
                      className={`group transition-colors hover:bg-muted/30 ${
                        idx % 2 === 1 ? "bg-muted/10" : ""
                      }`}
                    >
                      {/* Project name */}
                      <TableCell className="pl-4 py-3">
                        <Link
                          href={`/projects/${project.id}`}
                          className="group/link flex items-start gap-2.5 font-medium hover:text-primary transition-colors"
                        >
                          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                            <FolderKanban className="h-3.5 w-3.5 text-primary" />
                          </span>
                          <span>
                            <span className="line-clamp-1 group-hover/link:underline underline-offset-2">
                              {project.name}
                            </span>
                            {project.description && (
                              <span className="mt-0.5 block text-xs text-muted-foreground font-normal line-clamp-1">
                                {project.description}
                              </span>
                            )}
                          </span>
                        </Link>
                      </TableCell>

                      {/* Departments */}
                      <TableCell className="py-3">
                        {project.departments.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {project.departments.map((d) => (
                              <Badge
                                key={d.name}
                                variant="secondary"
                                className="text-[11px] py-0 h-5 font-normal"
                              >
                                {d.name}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground/60 italic">
                            None
                          </span>
                        )}
                      </TableCell>

                      {/* Members */}
                      <TableCell className="py-3">
                        <MembersCell members={project.members} />
                      </TableCell>

                      {/* Progress */}
                      <TableCell className="py-3">
                        <ProgressCell project={project} />
                      </TableCell>

                      {/* Status */}
                      <TableCell className="py-3">
                        <StatusCell project={project} canManage={canManage} />
                      </TableCell>

                      {/* Started At */}
                      <TableCell className="py-3 text-xs text-muted-foreground tabular-nums">
                        {format(new Date(project.createdAt), "MMM d, yyyy")}
                      </TableCell>

                      {/* End At */}
                      <TableCell className="py-3 text-xs tabular-nums">
                        {project.endedAt ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            {format(new Date(project.endedAt), "MMM d, yyyy")}
                          </span>
                        ) : (
                          <span className="text-muted-foreground/60">—</span>
                        )}
                      </TableCell>

                      {/* Actions */}
                      <TableCell className="py-3 pr-3">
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
