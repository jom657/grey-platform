"use client";

import { useState } from "react";
import {
  Search,
  Filter,
  X,
  Flag,
  User,
  Calendar,
  ChevronDown,
  Building2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useFilterStore, DueDateFilter } from "@/stores/filter-store";
import { getDepartmentColor } from "@/lib/department-colors";

import { Priority } from "@prisma/client";

interface TaskFilterBarProps {
  projectMembers: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  projectDepartments: {
    id: string;
    name: string;
  }[];
}

const PRIORITY_OPTIONS: { value: Priority; label: string; color: string }[] = [
  { value: "LOW", label: "Low", color: "bg-green-500" },
  { value: "MEDIUM", label: "Medium", color: "bg-yellow-500" },
  { value: "HIGH", label: "High", color: "bg-orange-500" },
  { value: "URGENT", label: "Urgent", color: "bg-red-500" },
];

const DUE_DATE_OPTIONS: { value: DueDateFilter; label: string }[] = [
  { value: "all", label: "All dates" },
  { value: "overdue", label: "Overdue" },
  { value: "today", label: "Due today" },
  { value: "this_week", label: "Due this week" },
  { value: "no_date", label: "No due date" },
];

export function TaskFilterBar({ projectMembers, projectDepartments }: TaskFilterBarProps) {
  const {
    searchQuery,
    setSearchQuery,
    priorities,
    togglePriority,
    assigneeIds,
    toggleAssignee,
    departmentIds,
    toggleDepartment,
    dueDateFilter,
    setDueDateFilter,
    clearFilters,
    hasActiveFilters,
  } = useFilterStore();

  const [isPriorityOpen, setIsPriorityOpen] = useState(false);
  const [isAssigneeOpen, setIsAssigneeOpen] = useState(false);
  const [isDepartmentOpen, setIsDepartmentOpen] = useState(false);
  const [isDueDateOpen, setIsDueDateOpen] = useState(false);
  const [assigneeSearch, setAssigneeSearch] = useState("");
  const [deptSearch, setDeptSearch] = useState("");

  const activeFilterCount =
    (priorities.length > 0 ? 1 : 0) +
    (assigneeIds.length > 0 ? 1 : 0) +
    (departmentIds.length > 0 ? 1 : 0) +
    (dueDateFilter !== "all" ? 1 : 0);

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 md:px-6 py-3 border-b bg-transparent dark:bg-transparent">
      {/* Search Input */}
      <div className="relative flex-1 min-w-[140px] max-w-sm">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Search tasks..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-9 h-9"
        />
        {searchQuery && (
          <Button
            variant="ghost"
            size="icon"
            className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7"
            onClick={() => setSearchQuery("")}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      {/* Filter Icon with count */}
      <div className="flex items-center gap-1 text-muted-foreground">
        <Filter className="h-4 w-4" />
        {activeFilterCount > 0 && (
          <Badge variant="secondary" className="h-5 px-1.5 text-xs">
            {activeFilterCount}
          </Badge>
        )}
      </div>

      {/* Priority Filter */}
      <Popover open={isPriorityOpen} onOpenChange={setIsPriorityOpen}>
        <PopoverTrigger asChild>
          <Button
            variant={priorities.length > 0 ? "secondary" : "outline"}
            size="sm"
            className="h-9"
          >
            <Flag className="h-4 w-4 mr-2" />
            Priority
            {priorities.length > 0 && (
              <Badge variant="default" className="ml-2 h-5 px-1.5 text-xs">
                {priorities.length}
              </Badge>
            )}
            <ChevronDown className="h-4 w-4 ml-2" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-48 p-2" align="start">
          <div className="space-y-2">
            {PRIORITY_OPTIONS.map((option) => (
              <div key={option.value} className="flex items-center space-x-2">
                <Checkbox
                  id={`priority-${option.value}`}
                  checked={priorities.includes(option.value)}
                  onCheckedChange={() => togglePriority(option.value)}
                />
                <Label
                  htmlFor={`priority-${option.value}`}
                  className="flex items-center gap-2 cursor-pointer flex-1"
                >
                  <div className={`h-2 w-2 rounded-full ${option.color}`} />
                  {option.label}
                </Label>
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      {/* Assignee Filter */}
      <Popover open={isAssigneeOpen} onOpenChange={(o) => { setIsAssigneeOpen(o); if (!o) setAssigneeSearch(""); }}>
        <PopoverTrigger asChild>
          <Button
            variant={assigneeIds.length > 0 ? "secondary" : "outline"}
            size="sm"
            className="h-9"
          >
            <User className="h-4 w-4 mr-2" />
            Assignee
            {assigneeIds.length > 0 && (
              <Badge variant="default" className="ml-2 h-5 px-1.5 text-xs">
                {assigneeIds.length}
              </Badge>
            )}
            <ChevronDown className="h-4 w-4 ml-2" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-2" align="start">
          <div className="relative mb-2">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Search members..."
              value={assigneeSearch}
              onChange={(e) => setAssigneeSearch(e.target.value)}
              className="h-8 pl-7 text-sm"
            />
          </div>
          <div className="space-y-2 max-h-[200px] overflow-y-auto">
            {projectMembers
              .filter((m) => {
                const q = assigneeSearch.toLowerCase();
                return !q || (m.name ?? "").toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
              })
              .map((member) => (
                <div key={member.id} className="flex items-center space-x-2">
                  <Checkbox
                    id={`assignee-${member.id}`}
                    checked={assigneeIds.includes(member.id)}
                    onCheckedChange={() => toggleAssignee(member.id)}
                  />
                  <Label
                    htmlFor={`assignee-${member.id}`}
                    className="flex items-center gap-2 cursor-pointer flex-1"
                  >
                    <UserAvatar
                      name={member.name}
                      image={member.image}
                      className="h-5 w-5"
                    />
                    <span className="truncate">{member.name || member.email}</span>
                  </Label>
                </div>
              ))}
            {projectMembers.filter((m) => {
              const q = assigneeSearch.toLowerCase();
              return !q || (m.name ?? "").toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
            }).length === 0 && (
              <p className="text-xs text-muted-foreground text-center py-1">No members found</p>
            )}
          </div>
        </PopoverContent>
      </Popover>

      {/* Department Filter */}
      {projectDepartments.length > 0 && (
        <Popover open={isDepartmentOpen} onOpenChange={(o) => { setIsDepartmentOpen(o); if (!o) setDeptSearch(""); }}>
          <PopoverTrigger asChild>
            <Button
              variant={departmentIds.length > 0 ? "secondary" : "outline"}
              size="sm"
              className="h-9"
            >
              <Building2 className="h-4 w-4 mr-2" />
              Department
              {departmentIds.length > 0 && (
                <Badge variant="default" className="ml-2 h-5 px-1.5 text-xs">
                  {departmentIds.length}
                </Badge>
              )}
              <ChevronDown className="h-4 w-4 ml-2" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-56 p-2" align="start">
            <div className="relative mb-2">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search departments..."
                value={deptSearch}
                onChange={(e) => setDeptSearch(e.target.value)}
                className="h-8 pl-7 text-sm"
              />
            </div>
            <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
              {projectDepartments
                .filter((d) => !deptSearch || d.name.toLowerCase().includes(deptSearch.toLowerCase()))
                .map((dept) => {
                  const color = getDepartmentColor(dept.id);
                  return (
                    <div key={dept.id} className="flex items-center space-x-2">
                      <Checkbox
                        id={`dept-${dept.id}`}
                        checked={departmentIds.includes(dept.id)}
                        onCheckedChange={() => toggleDepartment(dept.id)}
                      />
                      <Label
                        htmlFor={`dept-${dept.id}`}
                        className="cursor-pointer flex-1"
                      >
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${color.bg} ${color.text}`}>
                          <Building2 className="h-3 w-3" />
                          {dept.name}
                        </span>
                      </Label>
                    </div>
                  );
                })}
              {projectDepartments.filter((d) => !deptSearch || d.name.toLowerCase().includes(deptSearch.toLowerCase())).length === 0 && (
                <p className="text-xs text-muted-foreground text-center py-1">No departments found</p>
              )}
            </div>
          </PopoverContent>
        </Popover>
      )}

      {/* Due Date Filter */}
      <Popover open={isDueDateOpen} onOpenChange={setIsDueDateOpen}>
        <PopoverTrigger asChild>
          <Button
            variant={dueDateFilter !== "all" ? "secondary" : "outline"}
            size="sm"
            className="h-9"
          >
            <Calendar className="h-4 w-4 mr-2" />
            Due Date
            {dueDateFilter !== "all" && (
              <Badge variant="default" className="ml-2 h-5 px-1.5 text-xs">
                1
              </Badge>
            )}
            <ChevronDown className="h-4 w-4 ml-2" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-48 p-2" align="start">
          <div className="space-y-1">
            {DUE_DATE_OPTIONS.map((option) => (
              <Button
                key={option.value}
                variant={dueDateFilter === option.value ? "secondary" : "ghost"}
                size="sm"
                className="w-full justify-start"
                onClick={() => {
                  setDueDateFilter(option.value);
                  setIsDueDateOpen(false);
                }}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      {/* Clear Filters */}
      {hasActiveFilters() && (
        <>
          <Separator orientation="vertical" className="h-6" />
          <Button
            variant="ghost"
            size="sm"
            onClick={clearFilters}
            className="h-9 text-muted-foreground"
          >
            <X className="h-4 w-4 mr-2" />
            Clear filters
          </Button>
        </>
      )}
    </div>
  );
}
