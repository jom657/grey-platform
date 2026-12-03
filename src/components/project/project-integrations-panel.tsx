"use client";

// Self-loading panel that bundles a project's three integration setups —
// Google Drive folder, HighLevel sub-account, and WhatsApp group — into one
// reusable surface. Mounted both on the project Settings page and inside the
// Projects-list "Setup integrations" dialog so the two never drift.

import { useEffect, useState, useTransition } from "react";
import {
  getProjectWhatsappGroup,
  getAvailableGroups,
  linkGroupToProject,
  unlinkGroupFromProject,
  updateGroupDefaultSubproject,
  getProjectSubprojects,
} from "@/actions/whatsapp";
import {
  validateDriveFolder,
  updateProjectDriveFolder,
  removeProjectDriveFolder,
} from "@/actions/google-drive";
import { createPlatformDriveFolder, getProjectDriveStatus } from "@/actions/client-drive-folder";
import { setProjectGhlLocation } from "@/actions/crm";
import { CrmLocationPicker } from "@/components/crm/CrmLocationPicker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  FolderPlus,
  HardDrive,
  Link as LinkIcon,
  Loader2,
  Plug,
  Trash2,
  X,
} from "lucide-react";

interface ProjectIntegrationsPanelProps {
  projectId: string;
}

export function ProjectIntegrationsPanel({ projectId }: ProjectIntegrationsPanelProps) {
  const [loaded, setLoaded] = useState(false);
  const [ghl, setGhl] = useState<{
    locationId: string | null;
    name: string | null;
  }>({ locationId: null, name: null });

  // WhatsApp state
  const [waGroup, setWaGroup] = useState<{
    id: string;
    waGroupId: string;
    name: string;
    defaultSubprojectId: string | null;
  } | null>(null);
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
  // drive.file: whether the agency's Drive login can see the linked folder, and
  // whether "Create platform folder" applies (client projects only).
  const [driveStatus, setDriveStatus] = useState<Awaited<ReturnType<typeof getProjectDriveStatus>>>(null);
  const [driveCreateError, setDriveCreateError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function loadData() {
      try {
        const res = await fetch(`/api/projects/${projectId}`);
        const data = await res.json();
        if (!cancelled && data.project) {
          setDriveFolderId(data.project.googleDriveFolderId ?? null);
          setGhl({
            locationId: data.project.ghlLocationId ?? null,
            name: data.project.ghlLocation?.name ?? null,
          });
        }
        const [g, groups, subs, ds] = await Promise.all([
          getProjectWhatsappGroup(projectId),
          getAvailableGroups(projectId),
          getProjectSubprojects(projectId),
          getProjectDriveStatus(projectId).catch(() => null),
        ]);
        if (cancelled) return;
        setDriveStatus(ds);
        setWaGroup(
          g ? { ...g, defaultSubprojectId: g.defaultSubprojectId ?? null } : null
        );
        setSubprojects(subs);
        if ("groups" in groups) {
          setWaGroups(groups.groups);
        } else if (groups.error && groups.error !== "WhatsApp not connected") {
          setWaError(groups.error);
        }
      } catch {
        if (!cancelled) setWaError("Failed to load integration data");
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }
    loadData();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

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
    if (!confirm("Are you sure you want to remove the Drive folder for this project?"))
      return;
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

  const handleCreatePlatformFolder = () => {
    setDriveCreateError("");
    startDriveTransition(async () => {
      const result = await createPlatformDriveFolder(projectId);
      if (result.ok) {
        setDriveFolderId(result.folderId);
        setDriveStatus({ state: "visible", folderId: result.folderId, url: result.url });
        if (result.warnings.length) setDriveCreateError(result.warnings.join("; "));
      } else {
        setDriveCreateError(result.error);
      }
    });
  };

  const canCreatePlatformFolder =
    !!driveStatus && "canCreate" in driveStatus && driveStatus.canCreate;

  const createPlatformFolderButton = canCreatePlatformFolder ? (
    <Button variant="outline" size="sm" onClick={handleCreatePlatformFolder} disabled={isDrivePending}>
      {isDrivePending ? (
        <Loader2 className="h-4 w-4 mr-1 animate-spin" />
      ) : (
        <FolderPlus className="h-4 w-4 mr-1" />
      )}
      Create platform folder
    </Button>
  ) : null;

  if (!loaded) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Drive Folder */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5" />
            Google Drive Folder
          </CardTitle>
          <CardDescription>
            Connect a Google Drive folder to enable file uploads for tasks in this
            project.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {driveEditing ? (
            <div className="space-y-3">
              <div className="rounded-md border bg-muted/50 p-3">
                <p className="text-sm text-muted-foreground">
                  Open Google Drive, navigate to the folder, and copy the URL from
                  your browser&apos;s address bar.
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
                    driveValidationStatus === "valid"
                      ? "text-green-600"
                      : "text-red-600"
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
            <div className="space-y-3">
            {driveStatus?.state === "not_visible" && driveStatus.folderId === driveFolderId && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{driveStatus.message}</span>
              </div>
            )}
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
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDriveEditing(true);
                  setDriveFolderUrl(
                    `https://drive.google.com/drive/folders/${driveFolderId}`
                  );
                  setDriveValidationStatus("idle");
                  setDriveValidationMessage("");
                }}
              >
                <LinkIcon className="h-4 w-4 mr-1" />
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
              {driveStatus?.state === "not_visible" && driveStatus.folderId === driveFolderId && createPlatformFolderButton}
            </div>
            {driveCreateError && <p className="text-sm text-destructive">{driveCreateError}</p>}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                No Drive folder connected.{" "}
                {canCreatePlatformFolder
                  ? "Create the client's platform folder (Blogs, Media, Reports, Brand), shared view-only by link."
                  : "Connect one to enable file uploads for tasks."}
              </p>
              <div className="flex flex-wrap gap-2">
                {createPlatformFolderButton}
                <Button variant="outline" size={canCreatePlatformFolder ? "sm" : "default"} onClick={() => setDriveEditing(true)}>
                  <LinkIcon className="h-4 w-4 mr-2" />
                  Connect Drive Folder
                </Button>
              </div>
              {driveCreateError && <p className="text-sm text-destructive">{driveCreateError}</p>}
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
            Link a HighLevel sub-account so this project can surface messages,
            calendar, and contacts (when those features ship).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CrmLocationPicker
            currentLocationId={ghl.locationId}
            currentLocationName={ghl.name}
            onSelect={async (locationId) => {
              await setProjectGhlLocation(projectId, locationId);
              setGhl((prev) => ({
                locationId,
                name: locationId ? prev.name : null,
              }));
            }}
          />
        </CardContent>
      </Card>

      {/* WhatsApp Section */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span>📱</span> WhatsApp Group
          </CardTitle>
          <CardDescription>
            Link a WhatsApp group chat to this project. Messages will appear in the
            chat widget.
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
                  <Label className="text-xs text-muted-foreground">
                    Tasks go to subproject
                  </Label>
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
                      else
                        setWaGroup((prev) =>
                          prev ? { ...prev, defaultSubprojectId: val } : prev
                        );
                      setWaLoading(false);
                    }}
                  >
                    <option value="">Client Requests (default, auto-created)</option>
                    {subprojects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {waGroups.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No groups available (connect WhatsApp in Admin).
                </p>
              ) : (
                <SearchableSelect
                  options={waGroups.map((g) => ({ value: g.id, label: g.name }))}
                  value={selectedWaGroup || null}
                  onChange={setSelectedWaGroup}
                  placeholder="Select a group…"
                  searchPlaceholder="Search groups…"
                  emptyText="No groups found"
                />
              )}
              {subprojects.length > 0 && (
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">
                    Tasks go to subproject
                  </Label>
                  <select
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                    value={selectedSubproject}
                    onChange={(e) => setSelectedSubproject(e.target.value)}
                  >
                    <option value="">Client Requests (default, auto-created)</option>
                    {subprojects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <Button
                disabled={!selectedWaGroup || waLoading}
                onClick={async () => {
                  setWaLoading(true);
                  setWaError("");
                  const res = await linkGroupToProject(
                    selectedWaGroup,
                    projectId,
                    selectedSubproject || null
                  );
                  if (res.error) {
                    setWaError(res.error);
                  } else {
                    const linked = waGroups.find((g) => g.id === selectedWaGroup);
                    if (linked) {
                      setWaGroup({
                        id: linked.id,
                        waGroupId: linked.id,
                        name: linked.name,
                        defaultSubprojectId: selectedSubproject || null,
                      });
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
    </div>
  );
}
