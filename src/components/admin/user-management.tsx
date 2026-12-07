"use client";

import { useState, useTransition } from "react";
import { format } from "date-fns";
import { Role } from "@prisma/client";
import {
  updateUserRole,
  deleteUser,
  toggleUserActive,
  resetUserPassword,
  createUser,
  assignUserToProjects,
} from "@/actions/users";
import { assignUserToDepartment } from "@/actions/departments";
import {
  sendInvitation,
  inviteClient,
  getPendingInvitations,
  revokeInvitation,
  resendInvitation,
} from "@/actions/invitations";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchableCheckboxList } from "@/components/ui/searchable-checkbox-list";
import {
  Loader2,
  Search,
  Shield,
  Trash2,
  User,
  Users,
  Plus,
  Key,
  Power,
  FolderOpen,
  MoreHorizontal,
  UserCheck,
  UserX,
  Briefcase,
  Mail,
  Clock,
  RefreshCw,
  X,
  Building2,
  Copy,
  Check,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";

interface UserWithDetails {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: Role;
  isActive: boolean;
  departments: { id: string; name: string }[];
  createdAt: Date;
  updatedAt: Date;
  _count: {
    ownedProjects: number;
    projects: number;
    assignedTasks: number;
  };
  projects: {
    id: string;
    name: string;
  }[];
}

interface Project {
  id: string;
  name: string;
}

interface Department {
  id: string;
  name: string;
}

type UserFilter = "all" | "ADMIN" | "MANAGER" | "MEMBER" | "CLIENT" | "active";

interface UserManagementProps {
  users: UserWithDetails[];
  projects: Project[];
  departments: Department[];
  currentUserId: string;
}

export function UserManagement({ users, projects, departments, currentUserId }: UserManagementProps) {
  const [isPending, startTransition] = useTransition();
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<UserFilter>("all");
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);

  // Create user dialog
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newUserData, setNewUserData] = useState({
    name: "",
    email: "",
    password: "",
    role: "MEMBER" as Role,
  });

  // Reset password dialog
  const [isResetPasswordOpen, setIsResetPasswordOpen] = useState(false);
  const [resetPasswordUserId, setResetPasswordUserId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");

  // Assign projects dialog
  const [isAssignProjectsOpen, setIsAssignProjectsOpen] = useState(false);
  const [assignProjectsUserId, setAssignProjectsUserId] = useState<string | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);

  // Assign department dialog
  const [isAssignDeptOpen, setIsAssignDeptOpen] = useState(false);
  const [assignDeptUserId, setAssignDeptUserId] = useState<string | null>(null);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);

  // Invite user dialog
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteData, setInviteData] = useState({
    name: "",
    email: "",
    role: "MEMBER" as Role,
  });

  // Invite client dialog
  const [isInviteClientOpen, setIsInviteClientOpen] = useState(false);
  const [inviteClientData, setInviteClientData] = useState({
    name: "",
    email: "",
  });
  const [inviteClientProjectIds, setInviteClientProjectIds] = useState<string[]>([]);

  // Pending invitations
  const [showPendingInvitations, setShowPendingInvitations] = useState(false);
  const [pendingInvitations, setPendingInvitations] = useState<Array<{
    id: string;
    email: string;
    name: string | null;
    role: Role;
    expiresAt: Date;
    createdAt: Date;
  }>>([]);
  const [loadingInvitations, setLoadingInvitations] = useState(false);

  const filteredUsers = users.filter((user) => {
    const query = searchQuery.toLowerCase();
    const matchesSearch =
      user.email.toLowerCase().includes(query) ||
      user.name?.toLowerCase().includes(query);
    if (!matchesSearch) return false;

    if (activeFilter === "all") return true;
    if (activeFilter === "active") return user.isActive;
    return user.role === activeFilter;
  });

  const handleCreateUser = () => {
    if (!newUserData.email || !newUserData.name || !newUserData.password) {
      toast.error("Please fill in all fields");
      return;
    }

    startTransition(async () => {
      const result = await createUser(newUserData);
      if (result.success) {
        toast.success("User created successfully");
        setIsCreateOpen(false);
        setNewUserData({ name: "", email: "", password: "", role: "MEMBER" });
      } else {
        toast.error(result.error || "Failed to create user");
      }
    });
  };

  const handleRoleChange = (userId: string, newRole: Role) => {
    setPendingUserId(userId);
    startTransition(async () => {
      const result = await updateUserRole(userId, newRole);
      if (result.success) {
        toast.success("Role updated successfully");
      } else {
        toast.error(result.error || "Failed to update role");
      }
      setPendingUserId(null);
    });
  };

  const handleToggleActive = (userId: string, currentlyActive: boolean) => {
    setPendingUserId(userId);
    startTransition(async () => {
      const result = await toggleUserActive(userId);
      if (result.success) {
        toast.success(result.isActive ? "User enabled" : "User disabled");
      } else {
        toast.error(result.error || "Failed to toggle user status");
      }
      setPendingUserId(null);
    });
  };

  const handleResetPassword = () => {
    if (!resetPasswordUserId || !newPassword) {
      toast.error("Please enter a new password");
      return;
    }

    startTransition(async () => {
      const result = await resetUserPassword(resetPasswordUserId, newPassword);
      if (result.success) {
        toast.success("Password reset successfully");
        setIsResetPasswordOpen(false);
        setResetPasswordUserId(null);
        setNewPassword("");
      } else {
        toast.error(result.error || "Failed to reset password");
      }
    });
  };

  const handleAssignProjects = () => {
    if (!assignProjectsUserId) return;

    startTransition(async () => {
      const result = await assignUserToProjects(assignProjectsUserId, selectedProjectIds);
      if (result.success) {
        toast.success("Projects assigned successfully");
        setIsAssignProjectsOpen(false);
        setAssignProjectsUserId(null);
        setSelectedProjectIds([]);
      } else {
        toast.error(result.error || "Failed to assign projects");
      }
    });
  };

  const handleAssignDepartment = () => {
    if (!assignDeptUserId) return;
    startTransition(async () => {
      const result = await assignUserToDepartment(assignDeptUserId, selectedDeptIds);
      if (result.success) {
        toast.success("Departments updated successfully");
        setIsAssignDeptOpen(false);
        setAssignDeptUserId(null);
        setSelectedDeptIds([]);
      } else {
        toast.error(result.error || "Failed to assign departments");
      }
    });
  };

  const openAssignDeptDialog = (user: UserWithDetails) => {
    setAssignDeptUserId(user.id);
    setSelectedDeptIds(user.departments.map((d) => d.id));
    setIsAssignDeptOpen(true);
  };

  const handleInviteUser = () => {
    if (!inviteData.email) {
      toast.error("Please enter an email address");
      return;
    }

    startTransition(async () => {
      const result = await sendInvitation(inviteData);
      if (result.success) {
        toast.success("Invitation sent successfully");
        setIsInviteOpen(false);
        setInviteData({ name: "", email: "", role: "MEMBER" });
        // Refresh pending invitations if showing
        if (showPendingInvitations) {
          loadPendingInvitations();
        }
      } else {
        toast.error(result.error || "Failed to send invitation");
      }
    });
  };

  const handleInviteClient = () => {
    if (!inviteClientData.email) {
      toast.error("Please enter an email address");
      return;
    }
    if (inviteClientProjectIds.length === 0) {
      toast.error("Select at least one project to link");
      return;
    }

    startTransition(async () => {
      const result = await inviteClient({
        email: inviteClientData.email,
        name: inviteClientData.name || undefined,
        projectIds: inviteClientProjectIds,
      });
      if (result.success) {
        toast.success("Client invited — welcome email sent");
        setIsInviteClientOpen(false);
        setInviteClientData({ name: "", email: "" });
        setInviteClientProjectIds([]);
      } else {
        toast.error(result.error || "Failed to invite client");
      }
    });
  };

  const loadPendingInvitations = async () => {
    setLoadingInvitations(true);
    const result = await getPendingInvitations();
    if (result.invitations) {
      setPendingInvitations(result.invitations);
    }
    setLoadingInvitations(false);
  };

  const handleShowPendingInvitations = () => {
    if (!showPendingInvitations) {
      loadPendingInvitations();
    }
    setShowPendingInvitations(!showPendingInvitations);
  };

  const handleRevokeInvitation = (invitationId: string) => {
    startTransition(async () => {
      const result = await revokeInvitation(invitationId);
      if (result.success) {
        toast.success("Invitation revoked");
        setPendingInvitations(pendingInvitations.filter((i) => i.id !== invitationId));
      } else {
        toast.error(result.error || "Failed to revoke invitation");
      }
    });
  };

  const handleResendInvitation = (invitationId: string) => {
    startTransition(async () => {
      const result = await resendInvitation(invitationId);
      if (result.success) {
        toast.success("Invitation resent");
        loadPendingInvitations();
      } else {
        toast.error(result.error || "Failed to resend invitation");
      }
    });
  };

  const handleDeleteUser = (userId: string) => {
    setPendingUserId(userId);
    startTransition(async () => {
      const result = await deleteUser(userId);
      if (result.success) {
        toast.success("User deleted successfully");
      } else {
        toast.error(result.error || "Failed to delete user");
      }
      setPendingUserId(null);
    });
  };

  const openResetPasswordDialog = (userId: string) => {
    setResetPasswordUserId(userId);
    setNewPassword("");
    setIsResetPasswordOpen(true);
  };

  const openAssignProjectsDialog = (user: UserWithDetails) => {
    setAssignProjectsUserId(user.id);
    setSelectedProjectIds(user.projects.map((p) => p.id));
    setIsAssignProjectsOpen(true);
  };

  const adminCount = users.filter((u) => u.role === "ADMIN").length;
  const managerCount = users.filter((u) => u.role === "MANAGER").length;
  const memberCount = users.filter((u) => u.role === "MEMBER").length;
  const clientCount = users.filter((u) => u.role === "CLIENT").length;
  const activeCount = users.filter((u) => u.isActive).length;

  const statCards: {
    key: UserFilter;
    label: string;
    value: number;
    icon: typeof Users;
  }[] = [
    { key: "all", label: "Total Users", value: users.length, icon: Users },
    { key: "ADMIN", label: "Admins", value: adminCount, icon: Shield },
    { key: "MANAGER", label: "Managers", value: managerCount, icon: UserCheck },
    { key: "MEMBER", label: "Members", value: memberCount, icon: User },
    { key: "CLIENT", label: "Clients", value: clientCount, icon: Briefcase },
    { key: "active", label: "Active", value: activeCount, icon: UserCheck },
  ];

  return (
    <div className="space-y-6 p-6">
      {/* Stats Cards — click to filter the table */}
      <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
        {statCards.map((stat) => {
          const Icon = stat.icon;
          const isActive = activeFilter === stat.key;
          return (
            <Card
              key={stat.key}
              role="button"
              tabIndex={0}
              aria-pressed={isActive}
              onClick={() =>
                setActiveFilter((prev) => (prev === stat.key ? "all" : stat.key))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveFilter((prev) =>
                    prev === stat.key ? "all" : stat.key
                  );
                }
              }}
              className={cn(
                "cursor-pointer transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isActive && "border-primary ring-1 ring-primary"
              )}
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{stat.label}</CardTitle>
                <Icon
                  className={cn(
                    "h-4 w-4",
                    isActive ? "text-primary" : "text-muted-foreground"
                  )}
                />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stat.value}</div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* User List */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>All Users</CardTitle>
              <CardDescription>
                Manage user accounts, roles, and permissions
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Dialog open={isInviteClientOpen} onOpenChange={setIsInviteClientOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline">
                    <Briefcase className="mr-2 h-4 w-4" />
                    Invite Client
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Invite Client</DialogTitle>
                    <DialogDescription>
                      Create a client account, link them to projects, and send a
                      welcome email with a portal sign-in link — all in one step.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <div className="space-y-2">
                      <Label htmlFor="invite-client-email">Email</Label>
                      <Input
                        id="invite-client-email"
                        type="email"
                        value={inviteClientData.email}
                        onChange={(e) =>
                          setInviteClientData({
                            ...inviteClientData,
                            email: e.target.value,
                          })
                        }
                        placeholder="client@example.com"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="invite-client-name">Name (optional)</Label>
                      <Input
                        id="invite-client-name"
                        value={inviteClientData.name}
                        onChange={(e) =>
                          setInviteClientData({
                            ...inviteClientData,
                            name: e.target.value,
                          })
                        }
                        placeholder="Jane Doe"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Link to projects</Label>
                      <SearchableCheckboxList
                        items={projects}
                        getKey={(project) => project.id}
                        filter={(project, q) =>
                          project.name.toLowerCase().includes(q)
                        }
                        placeholder="Search projects…"
                        emptyText="No projects available"
                        listClassName="rounded-md border p-3"
                        renderItem={(project) => (
                          <div className="flex items-center space-x-3">
                            <Checkbox
                              id={`invite-client-project-${project.id}`}
                              checked={inviteClientProjectIds.includes(project.id)}
                              onCheckedChange={(checked) => {
                                setInviteClientProjectIds((prev) =>
                                  checked
                                    ? [...prev, project.id]
                                    : prev.filter((id) => id !== project.id)
                                );
                              }}
                            />
                            <Label
                              htmlFor={`invite-client-project-${project.id}`}
                              className="flex-1 cursor-pointer font-normal"
                            >
                              {project.name}
                            </Label>
                          </div>
                        )}
                      />
                      {inviteClientProjectIds.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          {inviteClientProjectIds.length} project
                          {inviteClientProjectIds.length !== 1 ? "s" : ""} selected
                        </p>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground rounded-md bg-muted/50 px-3 py-2">
                      No password needed — the client signs in with a 6-digit email
                      code. They&apos;ll get a welcome email with a link to their
                      portal.
                    </p>
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => setIsInviteClientOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button onClick={handleInviteClient} disabled={isPending}>
                      {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Invite Client
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              <Dialog open={isInviteOpen} onOpenChange={setIsInviteOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline">
                    <Mail className="mr-2 h-4 w-4" />
                    Invite User
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Invite User</DialogTitle>
                    <DialogDescription>
                      Send an invitation email to a new user
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4">
                    <div className="space-y-2">
                      <Label htmlFor="invite-name">Name (optional)</Label>
                      <Input
                        id="invite-name"
                        value={inviteData.name}
                        onChange={(e) =>
                          setInviteData({ ...inviteData, name: e.target.value })
                        }
                        placeholder="John Doe"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="invite-email">Email</Label>
                      <Input
                        id="invite-email"
                        type="email"
                        value={inviteData.email}
                        onChange={(e) =>
                          setInviteData({ ...inviteData, email: e.target.value })
                        }
                        placeholder="john@example.com"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="invite-role">Role</Label>
                      <Select
                        value={inviteData.role}
                        onValueChange={(value: Role) =>
                          setInviteData({ ...inviteData, role: value })
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ADMIN">Admin</SelectItem>
                          <SelectItem value="MANAGER">Manager</SelectItem>
                          <SelectItem value="MEMBER">Member</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setIsInviteOpen(false)}>
                      Cancel
                    </Button>
                    <Button onClick={handleInviteUser} disabled={isPending}>
                      {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Send Invitation
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
                <DialogTrigger asChild>
                  <Button>
                    <Plus className="mr-2 h-4 w-4" />
                    Add User
                  </Button>
                </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Create New User</DialogTitle>
                  <DialogDescription>
                    Add a new user to the system
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="space-y-2">
                    <Label htmlFor="name">Name</Label>
                    <Input
                      id="name"
                      value={newUserData.name}
                      onChange={(e) =>
                        setNewUserData({ ...newUserData, name: e.target.value })
                      }
                      placeholder="John Doe"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      type="email"
                      value={newUserData.email}
                      onChange={(e) =>
                        setNewUserData({ ...newUserData, email: e.target.value })
                      }
                      placeholder="john@example.com"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="password">Password</Label>
                    <Input
                      id="password"
                      type="password"
                      value={newUserData.password}
                      onChange={(e) =>
                        setNewUserData({ ...newUserData, password: e.target.value })
                      }
                      placeholder="Min 6 characters"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="role">Role</Label>
                    <Select
                      value={newUserData.role}
                      onValueChange={(value: Role) =>
                        setNewUserData({ ...newUserData, role: value })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ADMIN">Admin</SelectItem>
                        <SelectItem value="MANAGER">Manager</SelectItem>
                        <SelectItem value="MEMBER">Member</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setIsCreateOpen(false)}>
                    Cancel
                  </Button>
                  <Button onClick={handleCreateUser} disabled={isPending}>
                    {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Create User
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {/* Search and Pending Invitations Toggle */}
          <div className="mb-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <div className="relative max-w-sm">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search users..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9"
                />
              </div>
              {activeFilter !== "all" && (
                <Badge
                  variant="secondary"
                  className="gap-1 cursor-pointer"
                  onClick={() => setActiveFilter("all")}
                >
                  {statCards.find((s) => s.key === activeFilter)?.label}
                  <X className="h-3 w-3" />
                </Badge>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleShowPendingInvitations}
              className="gap-2"
            >
              <Clock className="h-4 w-4" />
              {showPendingInvitations ? "Hide" : "Show"} Pending Invitations
            </Button>
          </div>

          {/* Pending Invitations */}
          {showPendingInvitations && (
            <div className="mb-4 rounded-md border bg-muted/50 p-4">
              <h4 className="mb-3 font-medium flex items-center gap-2">
                <Mail className="h-4 w-4" />
                Pending Invitations
              </h4>
              {loadingInvitations ? (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              ) : pendingInvitations.length === 0 ? (
                <p className="text-sm text-muted-foreground py-2">
                  No pending invitations
                </p>
              ) : (
                <div className="space-y-2">
                  {pendingInvitations.map((invitation) => (
                    <div
                      key={invitation.id}
                      className="flex items-center justify-between rounded-md bg-background p-3"
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                          <Mail className="h-4 w-4 text-muted-foreground" />
                        </div>
                        <div>
                          <div className="font-medium">
                            {invitation.name || invitation.email}
                          </div>
                          {invitation.name && (
                            <div className="text-sm text-muted-foreground">
                              {invitation.email}
                            </div>
                          )}
                        </div>
                        <Badge variant="secondary">
                          {invitation.role.charAt(0) + invitation.role.slice(1).toLowerCase()}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          Expires {format(new Date(invitation.expiresAt), "MMM d, yyyy")}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleResendInvitation(invitation.id)}
                          disabled={isPending}
                          title="Resend invitation"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRevokeInvitation(invitation.id)}
                          disabled={isPending}
                          title="Revoke invitation"
                          className="text-destructive hover:text-destructive"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Table */}
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Projects</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.map((user) => (
                  <TableRow key={user.id} className={!user.isActive ? "opacity-50" : ""}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <UserAvatar
                          name={user.name}
                          image={user.image}
                          className="h-8 w-8"
                        />
                        <div>
                          <div className="font-medium flex items-center gap-2">
                            {user.name || "No name"}
                            {user.id === currentUserId && (
                              <Badge variant="outline" className="text-xs">
                                You
                              </Badge>
                            )}
                          </div>
                          <div className="text-sm text-muted-foreground">
                            {user.email}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Select
                        value={user.role}
                        onValueChange={(value: Role) =>
                          handleRoleChange(user.id, value)
                        }
                        disabled={
                          (isPending && pendingUserId === user.id) ||
                          user.id === currentUserId
                        }
                      >
                        <SelectTrigger className="w-28">
                          {isPending && pendingUserId === user.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <SelectValue />
                          )}
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ADMIN">
                            <div className="flex items-center gap-2">
                              <Shield className="h-4 w-4" />
                              Admin
                            </div>
                          </SelectItem>
                          <SelectItem value="MANAGER">
                            <div className="flex items-center gap-2">
                              <UserCheck className="h-4 w-4" />
                              Manager
                            </div>
                          </SelectItem>
                          <SelectItem value="MEMBER">
                            <div className="flex items-center gap-2">
                              <User className="h-4 w-4" />
                              Member
                            </div>
                          </SelectItem>
                          <SelectItem value="CLIENT">
                            <div className="flex items-center gap-2">
                              <Briefcase className="h-4 w-4" />
                              Client
                            </div>
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      {user.departments.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {user.departments.map((d) => (
                            <Badge key={d.id} variant="outline" className="gap-1">
                              <Building2 className="h-3 w-3" />
                              {d.name}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={user.isActive ? "default" : "secondary"}
                        className={user.isActive ? "bg-green-500" : ""}
                      >
                        {user.isActive ? "Active" : "Disabled"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <FolderOpen className="h-4 w-4 text-muted-foreground" />
                        <span>{user._count.projects}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {format(new Date(user.createdAt), "MMM d, yyyy")}
                    </TableCell>
                    <TableCell className="text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={isPending && pendingUserId === user.id}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Actions</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => {
                              navigator.clipboard.writeText(user.id);
                              setCopiedUserId(user.id);
                              toast.success("User ID copied");
                              setTimeout(() => setCopiedUserId(null), 2000);
                            }}
                          >
                            {copiedUserId === user.id ? (
                              <Check className="mr-2 h-4 w-4 text-green-500" />
                            ) : (
                              <Copy className="mr-2 h-4 w-4" />
                            )}
                            Copy ID
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => openAssignProjectsDialog(user)}
                          >
                            <FolderOpen className="mr-2 h-4 w-4" />
                            Assign Projects
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => openAssignDeptDialog(user)}
                          >
                            <Building2 className="mr-2 h-4 w-4" />
                            Assign Department
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => openResetPasswordDialog(user.id)}
                          >
                            <Key className="mr-2 h-4 w-4" />
                            Reset Password
                          </DropdownMenuItem>
                          {user.id !== currentUserId && (
                            <>
                              <DropdownMenuItem
                                onClick={() =>
                                  handleToggleActive(user.id, user.isActive)
                                }
                              >
                                {user.isActive ? (
                                  <>
                                    <UserX className="mr-2 h-4 w-4" />
                                    Disable User
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="mr-2 h-4 w-4" />
                                    Enable User
                                  </>
                                )}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <DropdownMenuItem
                                    className="text-destructive focus:text-destructive"
                                    onSelect={(e) => e.preventDefault()}
                                  >
                                    <Trash2 className="mr-2 h-4 w-4" />
                                    Delete User
                                  </DropdownMenuItem>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>Delete User</AlertDialogTitle>
                                    <AlertDialogDescription>
                                      Are you sure you want to delete{" "}
                                      <strong>{user.name || user.email}</strong>?
                                      This will permanently delete their account
                                      and all associated data.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction
                                      onClick={() => handleDeleteUser(user.id)}
                                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                    >
                                      Delete
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
                {filteredUsers.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="h-24 text-center text-muted-foreground"
                    >
                      No users found.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Reset Password Dialog */}
      <Dialog open={isResetPasswordOpen} onOpenChange={setIsResetPasswordOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset Password</DialogTitle>
            <DialogDescription>
              Enter a new password for the user
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="newPassword">New Password</Label>
              <Input
                id="newPassword"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 6 characters"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsResetPasswordOpen(false)}
            >
              Cancel
            </Button>
            <Button onClick={handleResetPassword} disabled={isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Reset Password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign Department Dialog */}
      <Dialog open={isAssignDeptOpen} onOpenChange={setIsAssignDeptOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Assign Departments</DialogTitle>
            <DialogDescription>
              Select one or more departments this user belongs to
            </DialogDescription>
          </DialogHeader>
          <div className="py-4 space-y-2">
            <Label>Departments</Label>
            <SearchableCheckboxList
              items={departments}
              getKey={(dept) => dept.id}
              filter={(dept, q) => dept.name.toLowerCase().includes(q)}
              placeholder="Search departments…"
              emptyText="No departments available"
              listClassName="rounded-md border p-3"
              renderItem={(dept) => (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`dept-${dept.id}`}
                    checked={selectedDeptIds.includes(dept.id)}
                    onCheckedChange={(checked) => {
                      setSelectedDeptIds((prev) =>
                        checked
                          ? [...prev, dept.id]
                          : prev.filter((id) => id !== dept.id)
                      );
                    }}
                  />
                  <label
                    htmlFor={`dept-${dept.id}`}
                    className="text-sm cursor-pointer select-none"
                  >
                    {dept.name}
                  </label>
                </div>
              )}
            />
            {selectedDeptIds.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {selectedDeptIds.length} department{selectedDeptIds.length !== 1 ? "s" : ""} selected
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAssignDeptOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleAssignDepartment} disabled={isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign Projects Dialog */}
      <Dialog open={isAssignProjectsOpen} onOpenChange={setIsAssignProjectsOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assign Projects</DialogTitle>
            <DialogDescription>
              Select which projects this user should have access to
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <SearchableCheckboxList
              items={projects}
              getKey={(project) => project.id}
              filter={(project, q) => project.name.toLowerCase().includes(q)}
              placeholder="Search projects…"
              emptyText="No projects available"
              listClassName="max-h-[300px]"
              renderItem={(project) => (
                <div className="flex items-center space-x-3 p-2 rounded hover:bg-muted">
                  <Checkbox
                    id={`project-${project.id}`}
                    checked={selectedProjectIds.includes(project.id)}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setSelectedProjectIds([...selectedProjectIds, project.id]);
                      } else {
                        setSelectedProjectIds(
                          selectedProjectIds.filter((id) => id !== project.id)
                        );
                      }
                    }}
                  />
                  <Label
                    htmlFor={`project-${project.id}`}
                    className="flex-1 cursor-pointer"
                  >
                    {project.name}
                  </Label>
                </div>
              )}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsAssignProjectsOpen(false)}
            >
              Cancel
            </Button>
            <Button onClick={handleAssignProjects} disabled={isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
