"use client";

import { useEffect, useState, useTransition } from "react";
import {
  getProjectForSettings,
  addProjectMembers,
  removeProjectMember,
} from "@/actions/projects";
import { getAssignableUsers } from "@/actions/projects";
import { getDepartmentsWithUsers, assignDepartmentsToProject } from "@/actions/departments";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Building2,
  Loader2,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  Users,
  Briefcase,
  User,
  Search,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

interface Member {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
  departments: { id: string; name: string }[];
}

interface Department {
  id: string;
  name: string;
  _count: { users: number };
}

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

interface ProjectMembersSettingsProps {
  projectId: string;
  ownerId: string;
}

const getRoleBadge = (role: string) => {
  switch (role) {
    case "ADMIN":
      return (
        <Badge variant="default" className="text-xs gap-1">
          <Shield className="h-3 w-3" /> Admin
        </Badge>
      );
    case "MANAGER":
      return (
        <Badge variant="default" className="text-xs bg-blue-600 gap-1">
          <UserCheck className="h-3 w-3" /> Manager
        </Badge>
      );
    case "MEMBER":
      return (
        <Badge variant="secondary" className="text-xs gap-1">
          <User className="h-3 w-3" /> Member
        </Badge>
      );
    case "CLIENT":
      return (
        <Badge variant="outline" className="text-xs gap-1">
          <Briefcase className="h-3 w-3" /> Client
        </Badge>
      );
    default:
      return null;
  }
};

export function ProjectMembersSettings({ projectId, ownerId }: ProjectMembersSettingsProps) {
  const [isPending, startTransition] = useTransition();
  const [loading, setLoading] = useState(true);

  // Project data
  const [members, setMembers] = useState<Member[]>([]);
  const [assignedDepts, setAssignedDepts] = useState<Department[]>([]);
  const [canManage, setCanManage] = useState(false);

  // Add members dialog
  const [isAddMembersOpen, setIsAddMembersOpen] = useState(false);
  const [allUsers, setAllUsers] = useState<AssignableUser[]>([]);
  const [selectedToAdd, setSelectedToAdd] = useState<string[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [addMembersSearch, setAddMembersSearch] = useState("");

  // Manage departments dialog
  const [isManageDeptsOpen, setIsManageDeptsOpen] = useState(false);
  const [allDepts, setAllDepts] = useState<DepartmentWithUsers[]>([]);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [loadingDepts, setLoadingDepts] = useState(false);

  // Load project members & departments on mount
  useEffect(() => {
    setLoading(true);
    getProjectForSettings(projectId).then((data) => {
      if (data) {
        setMembers(data.members);
        setAssignedDepts(data.departments);
        setCanManage(data.canManageMembers);
      }
      setLoading(false);
    });
  }, [projectId]);

  // Open add members dialog
  const openAddMembers = () => {
    setSelectedToAdd([]);
    setLoadingUsers(true);
    setIsAddMembersOpen(true);
    getAssignableUsers().then((users) => {
      setAllUsers(users);
      setLoadingUsers(false);
    });
  };

  // Open manage departments dialog
  const openManageDepts = () => {
    setLoadingDepts(true);
    setIsManageDeptsOpen(true);
    setSelectedDeptIds(assignedDepts.map((d) => d.id));
    getDepartmentsWithUsers().then((depts) => {
      setAllDepts(depts);
      setLoadingDepts(false);
    });
  };

  const handleAddMembers = () => {
    if (selectedToAdd.length === 0) {
      toast.error("Select at least one member to add");
      return;
    }
    startTransition(async () => {
      const result = await addProjectMembers(projectId, selectedToAdd);
      if (result.success) {
        toast.success("Members added successfully");
        setIsAddMembersOpen(false);
        // Refresh member list
        const data = await getProjectForSettings(projectId);
        if (data) setMembers(data.members);
      } else {
        toast.error(result.error || "Failed to add members");
      }
    });
  };

  const handleRemoveMember = (memberId: string) => {
    startTransition(async () => {
      const result = await removeProjectMember(projectId, memberId);
      if (result.success) {
        toast.success("Member removed");
        setMembers((prev) => prev.filter((m) => m.id !== memberId));
      } else {
        toast.error(result.error || "Failed to remove member");
      }
    });
  };

  const handleSaveDepartments = () => {
    startTransition(async () => {
      const result = await assignDepartmentsToProject(projectId, selectedDeptIds);
      if (result.success) {
        toast.success("Departments updated — members auto-assigned");
        setIsManageDeptsOpen(false);
        // Refresh both members and departments
        const data = await getProjectForSettings(projectId);
        if (data) {
          setMembers(data.members);
          setAssignedDepts(data.departments);
        }
      } else {
        toast.error(result.error || "Failed to update departments");
      }
    });
  };

  // Users not yet in the project
  const availableToAdd = allUsers.filter((u) => !members.some((m) => m.id === u.id));
  const memberSearchFilter = (u: AssignableUser) => {
    const q = addMembersSearch.toLowerCase();
    return !q || (u.name ?? "").toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  };
  const teamUsers = availableToAdd.filter(
    (u) => (u.role === "ADMIN" || u.role === "MANAGER" || u.role === "MEMBER") && memberSearchFilter(u)
  );
  const clientUsers = availableToAdd.filter((u) => u.role === "CLIENT" && memberSearchFilter(u));

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Team Members Card */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                Team Members
              </CardTitle>
              <CardDescription>
                Manage who has access to this project
              </CardDescription>
            </div>
            {canManage && (
              <Button size="sm" onClick={openAddMembers} disabled={isPending}>
                <Plus className="mr-2 h-4 w-4" />
                Add Members
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {members.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">
              No members yet
            </p>
          ) : (
            <div className="space-y-2">
              {members.map((member) => (
                <div
                  key={member.id}
                  className="flex items-center justify-between rounded-md border p-3"
                >
                  <div className="flex items-center gap-3">
                    <UserAvatar
                      name={member.name}
                      image={member.image}
                      className="h-8 w-8"
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">
                          {member.name || member.email}
                        </span>
                        {member.id === ownerId && (
                          <Badge variant="outline" className="text-xs">
                            Owner
                          </Badge>
                        )}
                        {getRoleBadge(member.role)}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{member.email}</span>
                        {member.departments.length > 0 && (
                          <>
                            <span>·</span>
                            <span className="flex items-center gap-1">
                              <Building2 className="h-3 w-3" />
                              {member.departments.map((d) => d.name).join(", ")}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {canManage && member.id !== ownerId && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-destructive hover:text-destructive"
                          disabled={isPending}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Remove Member</AlertDialogTitle>
                          <AlertDialogDescription>
                            Remove{" "}
                            <strong>{member.name || member.email}</strong> from
                            this project? They will lose access to all tasks.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => handleRemoveMember(member.id)}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          >
                            Remove
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Department Assignment Card */}
      {canManage && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-5 w-5" />
                  Department Assignment
                </CardTitle>
                <CardDescription>
                  All active users from assigned departments are automatically
                  added as project members
                </CardDescription>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={openManageDepts}
                disabled={isPending}
              >
                Manage Departments
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {assignedDepts.length === 0 ? (
              <p className="text-sm text-muted-foreground py-2">
                No departments assigned. Click &quot;Manage Departments&quot; to assign
                departments and auto-add their members.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {assignedDepts.map((dept) => (
                  <Badge key={dept.id} variant="secondary" className="gap-1 py-1 px-3">
                    <Building2 className="h-3 w-3" />
                    {dept.name}
                    <span className="text-muted-foreground ml-1">
                      ({dept._count.users})
                    </span>
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Add Members Dialog */}
      <Dialog open={isAddMembersOpen} onOpenChange={(o) => { setIsAddMembersOpen(o); if (!o) setAddMembersSearch(""); }}>
        <DialogContent className="sm:max-w-[460px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Members</DialogTitle>
            <DialogDescription>
              Select users to add to this project
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-4">
            {!loadingUsers && availableToAdd.length > 0 && (
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by name or email..."
                  value={addMembersSearch}
                  onChange={(e) => setAddMembersSearch(e.target.value)}
                  className="pl-8"
                />
              </div>
            )}
            {loadingUsers ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : availableToAdd.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                All users are already members of this project.
              </p>
            ) : (
              <>
                {teamUsers.length > 0 && (
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground uppercase tracking-wider">
                      Team Members
                    </Label>
                    <div className="border rounded-md max-h-48 overflow-y-auto">
                      {teamUsers.map((user) => (
                        <label
                          key={user.id}
                          className="flex items-center gap-3 p-2.5 hover:bg-muted cursor-pointer"
                        >
                          <Checkbox
                            checked={selectedToAdd.includes(user.id)}
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedToAdd((prev) => [...prev, user.id]);
                              } else {
                                setSelectedToAdd((prev) =>
                                  prev.filter((id) => id !== user.id)
                                );
                              }
                            }}
                          />
                          <UserAvatar
                            name={user.name}
                            image={user.image}
                            className="h-7 w-7"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">
                              {user.name || user.email}
                            </p>
                            {user.name && (
                              <p className="text-xs text-muted-foreground truncate">
                                {user.email}
                              </p>
                            )}
                          </div>
                          {getRoleBadge(user.role)}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {clientUsers.length > 0 && (
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground uppercase tracking-wider">
                      Clients
                    </Label>
                    <div className="border rounded-md max-h-32 overflow-y-auto">
                      {clientUsers.map((user) => (
                        <label
                          key={user.id}
                          className="flex items-center gap-3 p-2.5 hover:bg-muted cursor-pointer"
                        >
                          <Checkbox
                            checked={selectedToAdd.includes(user.id)}
                            onCheckedChange={(checked) => {
                              if (checked) {
                                setSelectedToAdd((prev) => [...prev, user.id]);
                              } else {
                                setSelectedToAdd((prev) =>
                                  prev.filter((id) => id !== user.id)
                                );
                              }
                            }}
                          />
                          <UserAvatar
                            name={user.name}
                            image={user.image}
                            className="h-7 w-7"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">
                              {user.name || user.email}
                            </p>
                          </div>
                          {getRoleBadge(user.role)}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {teamUsers.length === 0 && clientUsers.length === 0 && addMembersSearch && (
                  <p className="text-sm text-muted-foreground text-center py-2">No users found</p>
                )}
                {selectedToAdd.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {selectedToAdd.length} user{selectedToAdd.length !== 1 ? "s" : ""} selected
                  </p>
                )}
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddMembersOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleAddMembers}
              disabled={isPending || selectedToAdd.length === 0}
            >
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Add Selected
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manage Departments Dialog */}
      <Dialog open={isManageDeptsOpen} onOpenChange={setIsManageDeptsOpen}>
        <DialogContent className="sm:max-w-[460px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Manage Departments</DialogTitle>
            <DialogDescription>
              Select departments to assign to this project. All active users in
              selected departments will be automatically added as members.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            {loadingDepts ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : allDepts.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                No departments found. Create departments in Admin → Departments first.
              </p>
            ) : (
              <div className="border rounded-md max-h-64 overflow-y-auto">
                {allDepts.map((dept) => (
                  <label
                    key={dept.id}
                    className="flex items-center gap-3 p-3 hover:bg-muted cursor-pointer border-b last:border-0"
                  >
                    <Checkbox
                      checked={selectedDeptIds.includes(dept.id)}
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setSelectedDeptIds((prev) => [...prev, dept.id]);
                        } else {
                          setSelectedDeptIds((prev) =>
                            prev.filter((id) => id !== dept.id)
                          );
                        }
                      }}
                    />
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 flex-shrink-0">
                      <Building2 className="h-4 w-4 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium">{dept.name}</p>
                    </div>
                    <Badge variant="secondary" className="text-xs">
                      {dept.users.length} member{dept.users.length !== 1 ? "s" : ""}
                    </Badge>
                  </label>
                ))}
              </div>
            )}
            {selectedDeptIds.length > 0 && allDepts.length > 0 && (
              <p className="text-xs text-muted-foreground mt-3">
                {selectedDeptIds.reduce(
                  (sum, id) =>
                    sum + (allDepts.find((d) => d.id === id)?.users.length ?? 0),
                  0
                )}{" "}
                user(s) from selected departments will be auto-added
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsManageDeptsOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveDepartments} disabled={isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
