"use client";

import { use, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateProject, deleteProject } from "@/actions/projects";
import { getProjectWhatsappGroup, getAvailableGroups, linkGroupToProject, unlinkGroupFromProject, updateGroupDefaultSubproject, getProjectSubprojects } from "@/actions/whatsapp";
import {
  validateDriveFolder,
  updateProjectDriveFolder,
  removeProjectDriveFolder,
} from "@/actions/google-drive";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ExternalLink,
  HardDrive,
  Link,
  Loader2,
  Plug,
  Save,
  Trash2,
  X,
} from "lucide-react";
import NextLink from "next/link";
import { ProjectMembersSettings } from "@/components/project/project-members-settings";
import { CrmLocationPicker } from "@/components/crm/CrmLocationPicker";
import { setProjectGhlLocation } from "@/actions/crm";

interface ProjectSettingsPageProps {
  params: Promise<{ projectId: string }>;
}

export default function ProjectSettingsPage({ params }: ProjectSettingsPageProps) {
  const { projectId } = use(params);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [project, setProject] = useState<{
    name: string;
    description: string | null;
    ownerId: string;
    googleDriveFolderId: string | null;
    ghlLocationId: string | null;
    ghlLocation: { locationId: string; name: string | null } | null;
  } | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  // WhatsApp state
  const [waGroup, setWaGroup] = useState<{ id: string; waGroupId: string; name: string; defaultSubprojectId: string | null } | null>(null);
  const [waGroups, setWaGroups] = useState<{ id: string; name: string }[]>([]);
  const [selectedWaGroup, setSelectedWaGroup] = useState("");
  const [selectedSubproject, setSelectedSubproject] = useState("");
  const [waLoading, setWaLoading] = useState(false);
  const [waError, setWaError] = useState("");
  const [subprojects, setSubprojects] = useState<{ id: string; name: string }[]>([]);

  // Drive folder state
  const [driveFolderId, setDriveFolderId] = useState<string | null>(null);
  const [driveEditing, setDriveEditing] = useState(false);
  const [driveFolderUrl, setDriveFolderUrl] = useState("");
  const [driveValidationStatus, setDriveValidationStatus] = useState<
    "idle" | "validating" | "valid" | "invalid"
  >("idle");
  const [driveValidationMessage, setDriveValidationMessage] = useState("");
  const [isDrivePending, startDriveTransition] = useTransition();

  useEffect(() => {
    async function loadData() {
      try {
        const res = await fetch(`/api/projects/${projectId}`);
        const data = await res.json();
        if (data.project) {
          setProject(data.project);
          setName(data.project.name);
          setDescription(data.project.description || "");
          setDriveFolderId(data.project.googleDriveFolderId ?? null);
        }
        const [g, groups, subs] = await Promise.all([
          getProjectWhatsappGroup(projectId),
          getAvailableGroups(),
          getProjectSubprojects(projectId),
        ]);
        setWaGroup(g ? { ...g, defaultSubprojectId: g.defaultSubprojectId ?? null } : null);
        setSubprojects(subs);
        if ("groups" in groups) {
          setWaGroups(groups.groups);
        } else if (groups.error && groups.error !== "WhatsApp not connected") {
          setWaError(groups.error);
        }
      } catch {
        setError("Failed to load project");
      }
    }
    loadData();
  }, [projectId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess(false);

    const formData = new FormData();
    formData.set("name", name);
    formData.set("description", description);

    startTransition(async () => {
      const result = await updateProject(projectId, formData);
      if (result.error) {
        setError(result.error);
      } else {
        setSuccess(true);
        setTimeout(() => setSuccess(false), 3000);
      }
    });
  };

  const handleDelete = async () => {
    if (!confirm("Are you sure you want to delete this project? This action cannot be undone.")) return;
    startTransition(async () => {
      const result = await deleteProject(projectId);
      if (result.error) {
        setError(result.error);
      } else {
        router.push("/projects");
      }
    });
  };

  const handleDriveValidate = async () => {
    if (!driveFolderUrl.trim()) {
      setDriveValidationStatus("invalid");
      setDriveValidationMessage("Please enter a folder URL");
      return;
    }
    setDriveValidationStatus("validating");
    const result = await validateDriveFolder(driveFolderUrl);
    if (result.success) {
      setDriveValidationStatus("valid");
      setDriveValidationMessage(`Folder: ${result.folderName}`);
    } else {
      setDriveValidationStatus("invalid");
      setDriveValidationMessage(result.error || "Validation failed");
    }
  };

  const handleDriveSave = () => {
    if (driveValidationStatus !== "valid") return;
    startDriveTransition(async () => {
      const result = await updateProjectDriveFolder(projectId, driveFolderUrl);
      if (result.success) {
        const extracted =
          driveFolderUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1] || driveFolderUrl;
        setDriveFolderId(extracted);
        setDriveEditing(false);
        setDriveFolderUrl("");
        setDriveValidationStatus("idle");
        setDriveValidationMessage("");
      } else {
        setDriveValidationStatus("invalid");
        setDriveValidationMessage(result.error || "Failed to save");
      }
    });
  };

  const handleDriveRemove = () => {
    if (!confirm("Are you sure you want to remove the Drive folder for this project?")) return;
    startDriveTransition(async () => {
      const result = await removeProjectDriveFolder(projectId);
      if (result.success) {
        setDriveFolderId(null);
        setDriveEditing(false);
        setDriveFolderUrl("");
        setDriveValidationStatus("idle");
        setDriveValidationMessage("");
      }
    });
  };

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="p-6">
      <div className="mb-6">
        <NextLink
          href={`/projects/${projectId}`}
          className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to project
        </NextLink>
      </div>

      <div className="mx-auto max-w-2xl space-y-6">
        {/* Project details */}
        <Card>
          <CardHeader>
            <CardTitle>Project Settings</CardTitle>
            <CardDescription>Update your project details and preferences</CardDescription>
          </CardHeader>
          <form onSubmit={handleSave}>
            <CardContent className="space-y-4">
              {error && (
                <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4" />
                  {error}
                </div>
              )}
              {success && (
                <div className="rounded-md bg-green-100 p-3 text-sm text-green-700">
                  Project updated successfully!
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="name">Project Name</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  disabled={isPending}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isPending}
                  rows={4}
                />
              </div>
            </CardContent>
            <CardFooter>
              <Button type="submit" disabled={isPending}>
                {isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Save Changes
              </Button>
            </CardFooter>
          </form>
        </Card>

        {/* Drive Folder */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HardDrive className="h-5 w-5" />
              Google Drive Folder
            </CardTitle>
            <CardDescription>
              Connect a Google Drive folder to enable file uploads for tasks in this project.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {driveEditing ? (
              <div className="space-y-3">
                <div className="rounded-md border bg-muted/50 p-3">
                  <p className="text-sm text-muted-foreground">
                    Open Google Drive, navigate to the folder, and copy the URL from your browser&apos;s address bar.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="https://drive.google.com/drive/folders/..."
                    value={driveFolderUrl}
                    onChange={(e) => {
                      setDriveFolderUrl(e.target.value);
                      setDriveValidationStatus("idle");
                      setDriveValidationMessage("");
                    }}
                    className="flex-1"
                    disabled={isDrivePending}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleDriveValidate}
                    disabled={driveValidationStatus === "validating" || isDrivePending}
                  >
                    {driveValidationStatus === "validating" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Validate"
                    )}
                  </Button>
                </div>
                {driveValidationMessage && (
                  <div
                    className={`flex items-center gap-2 text-sm ${
                      driveValidationStatus === "valid" ? "text-green-600" : "text-red-600"
                    }`}
                  >
                    {driveValidationStatus === "valid" ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <X className="h-4 w-4" />
                    )}
                    {driveValidationMessage}
                  </div>
                )}
                <div className="flex gap-2">
                  <Button
                    onClick={handleDriveSave}
                    disabled={driveValidationStatus !== "valid" || isDrivePending}
                  >
                    {isDrivePending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="mr-2 h-4 w-4" />
                    )}
                    Save
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDriveEditing(false);
                      setDriveValidationStatus("idle");
                      setDriveValidationMessage("");
                    }}
                    disabled={isDrivePending}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : driveFolderId ? (
              <div className="flex items-center gap-3 flex-wrap">
                <Badge variant="secondary" className="gap-1">
                  <HardDrive className="h-3 w-3" />
                  Connected
                </Badge>
                <a
                  href={`https://drive.google.com/drive/folders/${driveFolderId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                >
                  Open folder
                  <ExternalLink className="h-3 w-3" />
                </a>
                <Button variant="outline" size="sm" onClick={() => {
                  setDriveEditing(true);
                  setDriveFolderUrl(`https://drive.google.com/drive/folders/${driveFolderId}`);
                  setDriveValidationStatus("idle");
                  setDriveValidationMessage("");
                }}>
                  <Link className="h-4 w-4 mr-1" />
                  Change
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleDriveRemove}
                  disabled={isDrivePending}
                  className="text-destructive hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4 mr-1" />
                  Remove
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  No Drive folder connected. Connect one to enable file uploads for tasks.
                </p>
                <Button variant="outline" onClick={() => setDriveEditing(true)}>
                  <Link className="h-4 w-4 mr-2" />
                  Connect Drive Folder
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* HighLevel (CRM) sub-account linkage */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plug className="h-5 w-5" />
              HighLevel Sub-Account
            </CardTitle>
            <CardDescription>
              Link a HighLevel sub-account so this project can surface
              messages, calendar, and contacts (when those features ship).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CrmLocationPicker
              currentLocationId={project.ghlLocationId}
              currentLocationName={project.ghlLocation?.name ?? null}
              onSelect={async (locationId) => {
                await setProjectGhlLocation(projectId, locationId);
                setProject((prev) =>
                  prev
                    ? {
                        ...prev,
                        ghlLocationId: locationId,
                        ghlLocation: locationId
                          ? {
                              locationId,
                              // Optimistic: we don't have the name on
                              // hand. Picker shows the locationId until
                              // the next reload pulls the real name.
                              name: prev.ghlLocation?.name ?? null,
                            }
                          : null,
                      }
                    : prev
                );
              }}
            />
          </CardContent>
        </Card>

        {/* Members */}
        <ProjectMembersSettings projectId={projectId} ownerId={project.ownerId} />

        {/* WhatsApp Section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span>📱</span> WhatsApp Group
            </CardTitle>
            <CardDescription>
              Link a WhatsApp group chat to this project. Messages will appear in the chat widget.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {waError && (
              <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                {waError}
              </div>
            )}

            {waGroup ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg border p-3">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-green-500" />
                    <span className="text-sm font-medium">{waGroup.name}</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={waLoading}
                    onClick={async () => {
                      setWaLoading(true);
                      setWaError("");
                      const res = await unlinkGroupFromProject(projectId);
                      if (res.error) setWaError(res.error);
                      else setWaGroup(null);
                      setWaLoading(false);
                    }}
                  >
                    {waLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Unlink
                  </Button>
                </div>
                {subprojects.length > 0 && (
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Tasks go to subproject</Label>
                    <select
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                      value={waGroup.defaultSubprojectId ?? ""}
                      disabled={waLoading}
                      onChange={async (e) => {
                        const val = e.target.value || null;
                        setWaLoading(true);
                        setWaError("");
                        const res = await updateGroupDefaultSubproject(projectId, val);
                        if (res.error) setWaError(res.error);
                        else setWaGroup((prev) => prev ? { ...prev, defaultSubprojectId: val } : prev);
                        setWaLoading(false);
                      }}
                    >
                      <option value="">First subproject (default)</option>
                      {subprojects.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <select
                    className="flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                    value={selectedWaGroup}
                    onChange={(e) => setSelectedWaGroup(e.target.value)}
                    disabled={waGroups.length === 0}
                  >
                    <option value="">
                      {waGroups.length === 0
                        ? "No groups available (connect WhatsApp in Admin)"
                        : "Select a group…"}
                    </option>
                    {waGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
                {subprojects.length > 0 && (
                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">Tasks go to subproject</Label>
                    <select
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                      value={selectedSubproject}
                      onChange={(e) => setSelectedSubproject(e.target.value)}
                    >
                      <option value="">First subproject (default)</option>
                      {subprojects.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <Button
                  disabled={!selectedWaGroup || waLoading}
                  onClick={async () => {
                    setWaLoading(true);
                    setWaError("");
                    const res = await linkGroupToProject(selectedWaGroup, projectId, selectedSubproject || null);
                    if (res.error) {
                      setWaError(res.error);
                    } else {
                      const linked = waGroups.find((g) => g.id === selectedWaGroup);
                      if (linked) {
                        setWaGroup({ id: linked.id, waGroupId: linked.id, name: linked.name, defaultSubprojectId: selectedSubproject || null });
                      }
                      setSelectedWaGroup("");
                      setSelectedSubproject("");
                    }
                    setWaLoading(false);
                  }}
                >
                  {waLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Link"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Separator />

        {/* Danger Zone */}
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">Danger Zone</CardTitle>
            <CardDescription>Irreversible and destructive actions</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Once you delete a project, there is no going back. All tasks, subtasks, and comments
              will be permanently deleted.
            </p>
          </CardContent>
          <CardFooter>
            <Button variant="destructive" onClick={handleDelete} disabled={isPending}>
              {isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              Delete Project
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
