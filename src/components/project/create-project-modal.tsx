"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { createProject, getAssignableUsers, ProjectState } from "@/actions/projects";
import { getDepartmentsWithUsers } from "@/actions/departments";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getTemplatesForSelect } from "@/actions/templates";
import { AlertCircle, ArrowRight, Building2, FolderOpen, LayoutTemplate, Loader2, Plus, Users, Briefcase } from "lucide-react";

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

export function CreateProjectModal() {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(createProject, initialState);
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [departments, setDepartments] = useState<DepartmentWithUsers[]>([]);
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>([]);
  const [templates, setTemplates] = useState<{ id: string; name: string; description: string | null; _count: { tasks: number } }[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>("");

  // Load users and departments when dialog opens
  useEffect(() => {
    if (open) {
      setLoadingUsers(true);
      Promise.all([getAssignableUsers(), getDepartmentsWithUsers(), getTemplatesForSelect()])
        .then(([usersData, deptsData, templatesData]) => {
          setUsers(usersData);
          setDepartments(deptsData);
          setTemplates(templatesData);
        })
        .finally(() => setLoadingUsers(false));
    } else {
      setSelectedMembers([]);
      setUsers([]);
      setSelectedDepartments([]);
      setDepartments([]);
      setTemplates([]);
      setSelectedTemplate("");
    }
  }, [open]);

  // Close dialog on success
  useEffect(() => {
    if (state.success) {
      setOpen(false);
      setSelectedMembers([]);
    }
  }, [state.success]);

  const teamMembers = users.filter((u) => u.role === "ADMIN" || u.role === "MANAGER" || u.role === "MEMBER");
  const clients = users.filter((u) => u.role === "CLIENT");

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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="group transition-all duration-200 hover:scale-105 hover:shadow-md">
          <Plus className="mr-2 h-4 w-4 transition-transform duration-200 group-hover:rotate-90" />
          New Project
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[500px] max-h-[90vh] overflow-y-auto">
        <form action={formAction}>
          <DialogHeader>
            <DialogTitle>Create Project</DialogTitle>
            <DialogDescription>
              Create a new project and assign team members and clients.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {state.error && !state.duplicate && (
              <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="h-4 w-4" />
                {state.error}
              </div>
            )}
            {state.duplicate && (
              <div className="space-y-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3.5">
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
                <Button
                  asChild
                  size="sm"
                  className="w-full gap-1.5"
                  onClick={() => setOpen(false)}
                >
                  <Link href={`/projects/${state.duplicate.id}`}>
                    <FolderOpen className="h-4 w-4" />
                    Open &ldquo;{state.duplicate.name}&rdquo;
                    <ArrowRight className="ml-auto h-4 w-4" />
                  </Link>
                </Button>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="name">Project Name</Label>
              <Input
                id="name"
                name="name"
                placeholder="My Awesome Project"
                required
                disabled={isPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Description (optional)</Label>
              <Textarea
                id="description"
                name="description"
                placeholder="What is this project about?"
                disabled={isPending}
              />
            </div>

            {/* Hidden inputs for selected members */}
            {selectedMembers.map((id) => (
              <input key={id} type="hidden" name="memberIds" value={id} />
            ))}

            {/* Hidden inputs for selected departments */}
            {selectedDepartments.map((id) => (
              <input key={id} type="hidden" name="departmentIds" value={id} />
            ))}

            {/* Hidden input for template */}
            {selectedTemplate && (
              <input type="hidden" name="templateId" value={selectedTemplate} />
            )}

            {/* Template Selector */}
            {templates.length > 0 && (
              <div className="space-y-2">
                <Label className="flex items-center gap-2">
                  <LayoutTemplate className="h-4 w-4" />
                  Template (optional)
                </Label>
                <Select
                  value={selectedTemplate || "none"}
                  onValueChange={(val) => setSelectedTemplate(val === "none" ? "" : val)}
                  disabled={isPending}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="No template - start blank" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No template</SelectItem>
                    {templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name} ({t._count.tasks} tasks)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Template columns and tasks will be cloned into the new project.
                </p>
              </div>
            )}

            {/* Team Members Selection */}
            {loadingUsers ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <div className="space-y-4">
                {/* Team Members */}
                {teamMembers.length > 0 && (
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      <Users className="h-4 w-4" />
                      Team Members
                    </Label>
                    <SearchableCheckboxList
                      items={teamMembers}
                      getKey={(user) => user.id}
                      filter={(user, q) =>
                        (user.name ?? "").toLowerCase().includes(q) ||
                        user.email.toLowerCase().includes(q)
                      }
                      placeholder="Search team members…"
                      listClassName="border rounded-md max-h-32 space-y-0"
                      renderItem={(user) => (
                        <label className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer">
                          <Checkbox
                            checked={selectedMembers.includes(user.id)}
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedMembers((prev) => [...prev, user.id]);
                              } else {
                                setSelectedMembers((prev) => prev.filter((id) => id !== user.id));
                              }
                            }}
                          />
                          <UserAvatar
                            name={user.name}
                            image={user.image}
                            className="h-6 w-6"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">
                              {user.name || user.email}
                            </p>
                          </div>
                          {getRoleBadge(user.role)}
                        </label>
                      )}
                    />
                  </div>
                )}

                {/* Clients */}
                {clients.length > 0 && (
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4" />
                      Clients
                    </Label>
                    <SearchableCheckboxList
                      items={clients}
                      getKey={(user) => user.id}
                      filter={(user, q) =>
                        (user.name ?? "").toLowerCase().includes(q) ||
                        user.email.toLowerCase().includes(q)
                      }
                      placeholder="Search clients…"
                      listClassName="border rounded-md max-h-32 space-y-0"
                      renderItem={(user) => (
                        <label className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer">
                          <Checkbox
                            checked={selectedMembers.includes(user.id)}
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedMembers((prev) => [...prev, user.id]);
                              } else {
                                setSelectedMembers((prev) => prev.filter((id) => id !== user.id));
                              }
                            }}
                          />
                          <UserAvatar
                            name={user.name}
                            image={user.image}
                            className="h-6 w-6"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">
                              {user.name || user.email}
                            </p>
                          </div>
                          {getRoleBadge(user.role)}
                        </label>
                      )}
                    />
                  </div>
                )}

                {teamMembers.length === 0 && clients.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-2">
                    No users available to assign
                  </p>
                )}

                {/* Department Selection */}
                {departments.length > 0 && (
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      <Building2 className="h-4 w-4" />
                      Assign by Department
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      All active users in selected departments will be automatically added.
                    </p>
                    <SearchableCheckboxList
                      items={departments}
                      getKey={(dept) => dept.id}
                      filter={(dept, q) => dept.name.toLowerCase().includes(q)}
                      placeholder="Search departments…"
                      listClassName="border rounded-md max-h-32 space-y-0"
                      renderItem={(dept) => (
                        <label className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer">
                          <Checkbox
                            checked={selectedDepartments.includes(dept.id)}
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedDepartments((prev) => [...prev, dept.id]);
                              } else {
                                setSelectedDepartments((prev) =>
                                  prev.filter((id) => id !== dept.id)
                                );
                              }
                            }}
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium">{dept.name}</p>
                          </div>
                          <Badge variant="secondary" className="text-xs">
                            {dept.users.length} member{dept.users.length !== 1 ? "s" : ""}
                          </Badge>
                        </label>
                      )}
                    />
                    {selectedDepartments.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {selectedDepartments.reduce(
                          (sum, id) =>
                            sum + (departments.find((d) => d.id === id)?.users.length ?? 0),
                          0
                        )}{" "}
                        user(s) will be auto-added from selected departments
                      </p>
                    )}
                  </div>
                )}

                {selectedMembers.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {selectedMembers.length} member{selectedMembers.length !== 1 ? "s" : ""} selected
                  </p>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Create Project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
