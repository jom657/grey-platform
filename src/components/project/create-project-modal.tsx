"use client";

import { useActionState, useEffect, useState } from "react";
import { createProject, getAssignableUsers, ProjectState } from "@/actions/projects";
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
import { Badge } from "@/components/ui/badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { AlertCircle, Loader2, Plus, Users, Briefcase } from "lucide-react";

const initialState: ProjectState = {};

interface AssignableUser {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role: string;
}

export function CreateProjectModal() {
  const [open, setOpen] = useState(false);
  const [state, formAction, isPending] = useActionState(createProject, initialState);
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Load users when dialog opens
  useEffect(() => {
    if (open) {
      setLoadingUsers(true);
      getAssignableUsers()
        .then(setUsers)
        .finally(() => setLoadingUsers(false));
    } else {
      setSelectedMembers([]);
      setUsers([]);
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
            {state.error && (
              <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="h-4 w-4" />
                {state.error}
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
                    <div className="border rounded-md max-h-32 overflow-y-auto">
                      {teamMembers.map((user) => (
                        <label
                          key={user.id}
                          className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer"
                        >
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
                      ))}
                    </div>
                  </div>
                )}

                {/* Clients */}
                {clients.length > 0 && (
                  <div className="space-y-2">
                    <Label className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4" />
                      Clients
                    </Label>
                    <div className="border rounded-md max-h-32 overflow-y-auto">
                      {clients.map((user) => (
                        <label
                          key={user.id}
                          className="flex items-center gap-3 p-2 hover:bg-muted cursor-pointer"
                        >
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
                      ))}
                    </div>
                  </div>
                )}

                {teamMembers.length === 0 && clients.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-2">
                    No users available to assign
                  </p>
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
