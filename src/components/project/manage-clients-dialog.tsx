"use client";

import { useState, useEffect, useTransition } from "react";
import { Loader2, Trash2, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  addProjectClient,
  removeProjectClient,
  listClientUsers,
  getProjectClientLinks,
} from "@/actions/projects";
import { toast } from "sonner";

type ClientUser = {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
};

function getInitials(name: string | null, email: string): string {
  if (name) {
    return name
      .split(" ")
      .map((n) => n[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
  }
  return email.charAt(0).toUpperCase();
}

interface ManageClientsDialogProps {
  projectId: string;
  projectName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange?: () => void;
}

export function ManageClientsDialog({
  projectId,
  projectName,
  open,
  onOpenChange,
  onChange,
}: ManageClientsDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [loading, setLoading] = useState(true);
  const [linked, setLinked] = useState<ClientUser[]>([]);
  const [available, setAvailable] = useState<ClientUser[]>([]);
  const [selectedToAdd, setSelectedToAdd] = useState<string>("");

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setSelectedToAdd("");
    Promise.all([getProjectClientLinks(projectId), listClientUsers()]).then(
      ([linkedRows, allClients]) => {
        setLinked(linkedRows);
        setAvailable(
          allClients.filter((u) => !linkedRows.some((l) => l.id === u.id))
        );
        setLoading(false);
      }
    );
  }, [open, projectId]);

  const refresh = async () => {
    const [linkedRows, allClients] = await Promise.all([
      getProjectClientLinks(projectId),
      listClientUsers(),
    ]);
    setLinked(linkedRows);
    setAvailable(
      allClients.filter((u) => !linkedRows.some((l) => l.id === u.id))
    );
  };

  const handleAdd = () => {
    if (!selectedToAdd) return;
    startTransition(async () => {
      const result = await addProjectClient(projectId, selectedToAdd);
      if (result.success) {
        toast.success("Client added");
        setSelectedToAdd("");
        await refresh();
        onChange?.();
      } else {
        toast.error(result.error ?? "Failed to add client");
      }
    });
  };

  const handleRemove = (userId: string) => {
    startTransition(async () => {
      const result = await removeProjectClient(projectId, userId);
      if (result.success) {
        toast.success("Client removed");
        setLinked((prev) => prev.filter((l) => l.id !== userId));
        await refresh();
        onChange?.();
      } else {
        toast.error(result.error ?? "Failed to remove client");
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-4 w-4" />
            Manage clients — {projectName}
          </DialogTitle>
          <DialogDescription>
            CLIENT-role users linked here can view this project&apos;s board and add comments. They cannot edit tasks.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                Linked clients ({linked.length})
              </p>
              {linked.length === 0 ? (
                <p className="text-sm text-muted-foreground py-2 text-center">
                  No clients linked yet
                </p>
              ) : (
                linked.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between rounded-md border px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar className="h-7 w-7 shrink-0">
                        <AvatarImage src={u.image ?? undefined} />
                        <AvatarFallback className="text-xs bg-primary/10 text-primary">
                          {getInitials(u.name, u.email)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="text-sm font-medium leading-none truncate">
                          {u.name || u.email}
                        </p>
                        {u.name && (
                          <p className="text-xs text-muted-foreground truncate">
                            {u.email}
                          </p>
                        )}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      disabled={isPending}
                      onClick={() => handleRemove(u.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))
              )}
            </div>

            {available.length > 0 ? (
              <div className="space-y-2 border-t pt-3">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Add client
                </p>
                <div className="flex items-center gap-2">
                  <Select
                    value={selectedToAdd}
                    onValueChange={setSelectedToAdd}
                  >
                    <SelectTrigger className="flex-1">
                      <SelectValue placeholder="Select a CLIENT user…" />
                    </SelectTrigger>
                    <SelectContent>
                      {available.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          <span className="flex items-center gap-2">
                            <span className="truncate max-w-[280px]">
                              {u.name || u.email}
                            </span>
                            {u.name && (
                              <span className="text-xs text-muted-foreground">
                                · {u.email}
                              </span>
                            )}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    onClick={handleAdd}
                    disabled={!selectedToAdd || isPending}
                  >
                    {isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5" />
                    )}
                    <span className="ml-1.5">Add</span>
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground text-center border-t pt-3">
                No more CLIENT users to add. Create one in Admin → Users.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
