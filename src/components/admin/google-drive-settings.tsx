"use client";

import { useState, useTransition } from "react";
import {
  HardDrive,
  Check,
  X,
  Loader2,
  Link,
  Trash2,
  AlertCircle,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  validateDriveFolder,
  updateProjectDriveFolder,
  removeProjectDriveFolder,
  updateGeneralDriveFolder,
  removeGeneralDriveFolder,
} from "@/actions/google-drive";

interface Project {
  id: string;
  name: string;
  googleDriveFolderId: string | null;
}

interface GoogleDriveSettingsProps {
  projects: Project[];
  isDriveConfigured: boolean;
  generalDriveFolderId: string | null;
}

// Reusable inline Drive folder editor
function DriveFolderEditor({
  currentFolderId,
  onSave,
  onRemove,
  isPending,
}: {
  currentFolderId: string | null;
  onSave: (url: string) => Promise<{ success: boolean; error?: string; folderName?: string }>;
  onRemove: () => void;
  isPending: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [folderUrl, setFolderUrl] = useState(
    currentFolderId
      ? `https://drive.google.com/drive/folders/${currentFolderId}`
      : ""
  );
  const [validationStatus, setValidationStatus] = useState<
    "idle" | "validating" | "valid" | "invalid"
  >("idle");
  const [validationMessage, setValidationMessage] = useState("");
  const [folderId, setFolderId] = useState(currentFolderId);

  const handleValidate = async () => {
    if (!folderUrl.trim()) {
      setValidationStatus("invalid");
      setValidationMessage("Please enter a folder URL");
      return;
    }
    setValidationStatus("validating");
    const result = await validateDriveFolder(folderUrl);
    if (result.success) {
      setValidationStatus("valid");
      setValidationMessage(`Folder: ${result.folderName}`);
    } else {
      setValidationStatus("invalid");
      setValidationMessage(result.error || "Validation failed");
    }
  };

  const handleSave = async () => {
    if (validationStatus !== "valid") return;
    const result = await onSave(folderUrl);
    if (result.success) {
      // Extract folder ID from URL for display
      const extracted = folderUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1] || folderUrl;
      setFolderId(extracted);
      setEditing(false);
      setValidationStatus("idle");
      setValidationMessage("");
    } else {
      setValidationStatus("invalid");
      setValidationMessage(result.error || "Failed to save");
    }
  };

  const handleRemove = () => {
    if (!confirm("Are you sure you want to remove this Drive folder?")) return;
    onRemove();
    setFolderId(null);
    setFolderUrl("");
    setValidationStatus("idle");
    setValidationMessage("");
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="space-y-2">
        <div className="flex gap-2">
          <Input
            placeholder="Paste Google Drive folder URL..."
            value={folderUrl}
            onChange={(e) => {
              setFolderUrl(e.target.value);
              setValidationStatus("idle");
              setValidationMessage("");
            }}
            className="flex-1"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={handleValidate}
            disabled={validationStatus === "validating"}
          >
            {validationStatus === "validating" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Validate"
            )}
          </Button>
        </div>
        {validationMessage && (
          <div
            className={`flex items-center gap-2 text-sm ${
              validationStatus === "valid" ? "text-green-600" : "text-red-600"
            }`}
          >
            {validationStatus === "valid" ? (
              <Check className="h-4 w-4" />
            ) : (
              <X className="h-4 w-4" />
            )}
            {validationMessage}
          </div>
        )}
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={handleSave}
            disabled={validationStatus !== "valid" || isPending}
          >
            {isPending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Check className="h-4 w-4 mr-1" />}
            Save
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditing(false);
              setValidationStatus("idle");
              setValidationMessage("");
            }}
            disabled={isPending}
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  if (folderId) {
    return (
      <div className="flex items-center gap-3 flex-wrap">
        <Badge variant="secondary" className="gap-1">
          <HardDrive className="h-3 w-3" />
          Connected
        </Badge>
        <a
          href={`https://drive.google.com/drive/folders/${folderId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        >
          Open folder
          <ExternalLink className="h-3 w-3" />
        </a>
        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
          <Link className="h-4 w-4 mr-1" />
          Change
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleRemove}
          disabled={isPending}
          className="text-destructive hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    );
  }

  return (
    <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
      <Link className="h-4 w-4 mr-1" />
      Connect
    </Button>
  );
}

export function GoogleDriveSettings({
  projects: initialProjects,
  isDriveConfigured,
  generalDriveFolderId: initialGeneralFolderId,
}: GoogleDriveSettingsProps) {
  const [projects, setProjects] = useState(initialProjects);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [folderUrl, setFolderUrl] = useState("");
  const [validationStatus, setValidationStatus] = useState<
    "idle" | "validating" | "valid" | "invalid"
  >("idle");
  const [validationMessage, setValidationMessage] = useState("");
  const [isPending, startTransition] = useTransition();
  const [isGeneralPending, startGeneralTransition] = useTransition();

  const handleValidate = async () => {
    if (!folderUrl.trim()) {
      setValidationStatus("invalid");
      setValidationMessage("Please enter a folder URL");
      return;
    }
    setValidationStatus("validating");
    const result = await validateDriveFolder(folderUrl);
    if (result.success) {
      setValidationStatus("valid");
      setValidationMessage(`Folder: ${result.folderName}`);
    } else {
      setValidationStatus("invalid");
      setValidationMessage(result.error || "Validation failed");
    }
  };

  const handleSave = (projectId: string) => {
    if (validationStatus !== "valid") return;
    startTransition(async () => {
      const result = await updateProjectDriveFolder(projectId, folderUrl);
      if (result.success) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  googleDriveFolderId:
                    folderUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1] || folderUrl,
                }
              : p
          )
        );
        setEditingProjectId(null);
        setFolderUrl("");
        setValidationStatus("idle");
        setValidationMessage("");
      } else {
        setValidationStatus("invalid");
        setValidationMessage(result.error || "Failed to save");
      }
    });
  };

  const handleRemove = (projectId: string) => {
    if (!confirm("Are you sure you want to remove the Drive folder for this project?")) return;
    startTransition(async () => {
      const result = await removeProjectDriveFolder(projectId);
      if (result.success) {
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? { ...p, googleDriveFolderId: null } : p))
        );
      }
    });
  };

  const handleStartEdit = (project: Project) => {
    setEditingProjectId(project.id);
    setFolderUrl(
      project.googleDriveFolderId
        ? `https://drive.google.com/drive/folders/${project.googleDriveFolderId}`
        : ""
    );
    setValidationStatus("idle");
    setValidationMessage("");
  };

  const handleCancelEdit = () => {
    setEditingProjectId(null);
    setFolderUrl("");
    setValidationStatus("idle");
    setValidationMessage("");
  };

  if (!isDriveConfigured) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5" />
            Google Drive Integration
          </CardTitle>
          <CardDescription>Store task attachments in Google Drive folders</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-3 rounded-md border border-yellow-200 bg-yellow-50 p-4 dark:border-yellow-900 dark:bg-yellow-950">
            <AlertCircle className="h-5 w-5 text-yellow-600 dark:text-yellow-400 mt-0.5" />
            <div className="space-y-2">
              <p className="font-medium text-yellow-800 dark:text-yellow-200">
                Google Drive Not Configured
              </p>
              <p className="text-sm text-yellow-700 dark:text-yellow-300">
                Google Drive uses the same OAuth credentials as Gmail. Ensure these environment variables are set:
              </p>
              <ul className="text-sm text-yellow-700 dark:text-yellow-300 list-disc list-inside space-y-1">
                <li><code className="bg-yellow-100 dark:bg-yellow-900 px-1 rounded">GMAIL_CLIENT_ID</code></li>
                <li><code className="bg-yellow-100 dark:bg-yellow-900 px-1 rounded">GMAIL_CLIENT_SECRET</code></li>
                <li><code className="bg-yellow-100 dark:bg-yellow-900 px-1 rounded">GMAIL_REFRESH_TOKEN</code></li>
              </ul>
              <p className="text-sm text-yellow-700 dark:text-yellow-300">
                The refresh token must include the{" "}
                <code className="bg-yellow-100 dark:bg-yellow-900 px-1 rounded">
                  https://www.googleapis.com/auth/drive.file
                </code>{" "}
                scope in addition to Gmail scopes.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* General Drive Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5" />
            General Drive (Comment Images)
          </CardTitle>
          <CardDescription>
            Images pasted into comments are saved here when a project has no dedicated Drive folder.
            This folder is <strong>not</strong> used for task file uploads.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DriveFolderEditor
            currentFolderId={initialGeneralFolderId}
            isPending={isGeneralPending}
            onSave={async (url) => {
              return new Promise((resolve) => {
                startGeneralTransition(async () => {
                  const result = await updateGeneralDriveFolder(url);
                  resolve(result);
                });
              });
            }}
            onRemove={() => {
              startGeneralTransition(async () => {
                await removeGeneralDriveFolder();
              });
            }}
          />
        </CardContent>
      </Card>

      {/* Per-project Drive Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="h-5 w-5" />
            Project Drive Folders
          </CardTitle>
          <CardDescription>
            Configure Google Drive folders for each project. Files uploaded to tasks will be stored
            in the project&apos;s designated folder. Projects without a folder cannot accept file uploads.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/50 p-3">
              <p className="text-sm text-muted-foreground">
                <strong>How to get a folder URL:</strong> Open Google Drive, navigate to the folder,
                and copy the URL from your browser&apos;s address bar. Example:{" "}
                <code className="bg-muted px-1 rounded text-xs">
                  https://drive.google.com/drive/folders/1MGA__bGE4N28zxP7wsIYd_y4PeapaaBX
                </code>
              </p>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Project</TableHead>
                  <TableHead>Drive Folder</TableHead>
                  <TableHead className="w-[200px]">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projects.map((project) => (
                  <TableRow key={project.id}>
                    <TableCell className="font-medium">{project.name}</TableCell>
                    <TableCell>
                      {editingProjectId === project.id ? (
                        <div className="space-y-2">
                          <div className="flex gap-2">
                            <Input
                              placeholder="Paste Google Drive folder URL..."
                              value={folderUrl}
                              onChange={(e) => {
                                setFolderUrl(e.target.value);
                                setValidationStatus("idle");
                                setValidationMessage("");
                              }}
                              className="flex-1"
                            />
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={handleValidate}
                              disabled={validationStatus === "validating"}
                            >
                              {validationStatus === "validating" ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                "Validate"
                              )}
                            </Button>
                          </div>
                          {validationMessage && (
                            <div
                              className={`flex items-center gap-2 text-sm ${
                                validationStatus === "valid" ? "text-green-600" : "text-red-600"
                              }`}
                            >
                              {validationStatus === "valid" ? (
                                <Check className="h-4 w-4" />
                              ) : (
                                <X className="h-4 w-4" />
                              )}
                              {validationMessage}
                            </div>
                          )}
                        </div>
                      ) : project.googleDriveFolderId ? (
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary" className="gap-1">
                            <HardDrive className="h-3 w-3" />
                            Connected
                          </Badge>
                          <a
                            href={`https://drive.google.com/drive/folders/${project.googleDriveFolderId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                          >
                            Open folder
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-sm">Not configured</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {editingProjectId === project.id ? (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            onClick={() => handleSave(project.id)}
                            disabled={validationStatus !== "valid" || isPending}
                          >
                            {isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin mr-1" />
                            ) : (
                              <Check className="h-4 w-4 mr-1" />
                            )}
                            Save
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={handleCancelEdit}
                            disabled={isPending}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleStartEdit(project)}
                          >
                            <Link className="h-4 w-4 mr-1" />
                            {project.googleDriveFolderId ? "Change" : "Connect"}
                          </Button>
                          {project.googleDriveFolderId && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRemove(project.id)}
                              disabled={isPending}
                              className="text-destructive hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {projects.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center text-muted-foreground py-8">
                      No projects found. Create a project first.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
