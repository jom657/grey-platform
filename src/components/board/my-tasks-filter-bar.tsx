"use client";

import { useMemo } from "react";
import {
  Search,
  Filter,
  X,
  Flag,
  User,
  Calendar,
  ChevronDown,
  CircleDashed,
  ArrowDownUp,
  Check,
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
import { Priority } from "@prisma/client";
import type { MyTasksColumn } from "./my-tasks-board";

type DueDateFilter = "all" | "overdue" | "today" | "this_week" | "no_date";

export type MyTasksSortOption =
  | "default"
  | "priority-desc"
  | "priority-asc"
  | "due-asc"
  | "due-desc"
  | "created-desc"
  | "created-asc"
  | "title-asc"
  | "title-desc";

const SORT_OPTIONS: { value: MyTasksSortOption; label: string }[] = [
  { value: "default", label: "Default (Position)" },
  { value: "created-desc", label: "Date Added (Newest)" },
  { value: "created-asc", label: "Date Added (Oldest)" },
  { value: "priority-desc", label: "Priority (High to Low)" },
  { value: "priority-asc", label: "Priority (Low to High)" },
  { value: "due-asc", label: "Due Date (Earliest)" },
  { value: "due-desc", label: "Due Date (Latest)" },
  { value: "title-asc", label: "Title (A - Z)" },
  { value: "title-desc", label: "Title (Z - A)" },
];

interface MyTasksFilterBarProps {
  columns: MyTasksColumn[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  priorities: Priority[];
  setPriorities: (priorities: Priority[]) => void;
  assigneeIds: string[];
  setAssigneeIds: (ids: string[]) => void;
  dueDateFilter: DueDateFilter;
  setDueDateFilter: (filter: DueDateFilter) => void;
  completionFilter: "all" | "pending" | "completed";
  setCompletionFilter: (v: "all" | "pending" | "completed") => void;
  sortBy: MyTasksSortOption;
  setSortBy: (v: MyTasksSortOption) => void;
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

export function MyTasksFilterBar({
  columns,
  searchQuery,
  setSearchQuery,
  priorities,
  setPriorities,
  assigneeIds,
  setAssigneeIds,
  dueDateFilter,
  setDueDateFilter,
  completionFilter,
  setCompletionFilter,
  sortBy,
  setSortBy,
}: MyTasksFilterBarProps) {
  // Derive unique assignees from all tasks across all columns
  const allAssignees = useMemo(() => {
    const seen = new Map<string, { id: string; name: string | null; email: string; image: string | null }>();
    for (const col of columns) {
      for (const task of col.tasks) {
        for (const assignee of task.assignees) {
          if (!seen.has(assignee.id)) {
            seen.set(assignee.id, assignee);
          }
        }
      }
    }
    return Array.from(seen.values()).sort((a, b) =>
      (a.name || a.email).localeCompare(b.name || b.email)
    );
  }, [columns]);

  const togglePriority = (priority: Priority) => {
    setPriorities(
      priorities.includes(priority)
        ? priorities.filter((p) => p !== priority)
        : [...priorities, priority]
    );
  };

  const toggleAssignee = (id: string) => {
    setAssigneeIds(
      assigneeIds.includes(id)
        ? assigneeIds.filter((a) => a !== id)
        : [...assigneeIds, id]
    );
  };

  const activeFilterCount =
    (priorities.length > 0 ? 1 : 0) +
    (assigneeIds.length > 0 ? 1 : 0) +
    (dueDateFilter !== "all" ? 1 : 0) +
    (completionFilter !== "all" ? 1 : 0);

  const hasActiveFilters = searchQuery !== "" || activeFilterCount > 0;

  const clearFilters = () => {
    setSearchQuery("");
    setPriorities([]);
    setAssigneeIds([]);
    setDueDateFilter("all");
    setCompletionFilter("all");
  };

  const COMPLETION_OPTIONS: { value: "all" | "pending" | "completed"; label: string; dot?: string }[] = [
    { value: "all",       label: "All tasks" },
    { value: "pending",   label: "Active",    dot: "bg-yellow-500" },
    { value: "completed", label: "Completed", dot: "bg-green-500" },
  ];

  const currentCompletion = COMPLETION_OPTIONS.find((o) => o.value === completionFilter)!;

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
      <Popover>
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
                  id={`my-tasks-priority-${option.value}`}
                  checked={priorities.includes(option.value)}
                  onCheckedChange={() => togglePriority(option.value)}
                />
                <Label
                  htmlFor={`my-tasks-priority-${option.value}`}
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
      {allAssignees.length > 0 && (
        <Popover>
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
            <div className="space-y-2 max-h-[200px] overflow-y-auto">
              {allAssignees.map((member) => (
                <div key={member.id} className="flex items-center space-x-2">
                  <Checkbox
                    id={`my-tasks-assignee-${member.id}`}
                    checked={assigneeIds.includes(member.id)}
                    onCheckedChange={() => toggleAssignee(member.id)}
                  />
                  <Label
                    htmlFor={`my-tasks-assignee-${member.id}`}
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
            </div>
          </PopoverContent>
        </Popover>
      )}

      {/* Due Date Filter */}
      <Popover>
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
                onClick={() => setDueDateFilter(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      {/* Completion Filter */}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant={completionFilter !== "all" ? "secondary" : "outline"}
            size="sm"
            className="h-9"
          >
            <CircleDashed className="h-4 w-4 mr-2" />
            {completionFilter === "all" ? "Progress" : currentCompletion.label}
            {completionFilter !== "all" && currentCompletion.dot && (
              <div className={`ml-2 h-2 w-2 rounded-full ${currentCompletion.dot}`} />
            )}
            <ChevronDown className="h-4 w-4 ml-2" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-52 p-2" align="start">
          <div className="space-y-1">
            {COMPLETION_OPTIONS.map((option) => (
              <Button
                key={option.value}
                variant={completionFilter === option.value ? "secondary" : "ghost"}
                size="sm"
                className="w-full justify-start gap-2"
                onClick={() => setCompletionFilter(option.value)}
              >
                {option.dot
                  ? <div className={`h-2 w-2 rounded-full shrink-0 ${option.dot}`} />
                  : <div className="h-2 w-2 rounded-full shrink-0 bg-muted-foreground/30" />
                }
                {option.label}
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      {/* Sort */}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant={sortBy !== "default" ? "secondary" : "outline"}
            size="sm"
            className="h-9"
          >
            <ArrowDownUp className="h-4 w-4 mr-2" />
            Sort
            {sortBy !== "default" && (
              <Badge variant="default" className="ml-2 h-5 px-1.5 text-xs">
                1
              </Badge>
            )}
            <ChevronDown className="h-4 w-4 ml-2" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-2" align="start">
          <div className="space-y-1">
            {SORT_OPTIONS.map((option) => (
              <Button
                key={option.value}
                variant={sortBy === option.value ? "secondary" : "ghost"}
                size="sm"
                className="w-full justify-start"
                onClick={() => setSortBy(option.value)}
              >
                {sortBy === option.value ? (
                  <Check className="mr-2 h-4 w-4" />
                ) : (
                  <span className="mr-2 w-4" />
                )}
                {option.label}
              </Button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      {/* Clear Filters */}
      {hasActiveFilters && (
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
