"use client";

import { useEffect, useState, useTransition, useRef } from "react";
import { format } from "date-fns";
import {
  Paperclip,
  Upload,
  Trash2,
  Download,
  FileText,
  FileImage,
  FileSpreadsheet,
  File,
  Loader2,
  X,
  HardDrive,
  ExternalLink,
  AlertCircle,
  Check,
  Link,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  getTaskAttachments,
  createAttachment,
  deleteAttachment,
  AttachmentType,
} from "@/actions/attachments";
import {
  getProjectDriveFolder,
  validateDriveFolder,
  updateProjectDriveFolder,
} from "@/actions/google-drive";

interface AttachmentListProps {
  taskId: string;
  projectId: string;
  onCountChange?: (count: number) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function getFileIcon(mimeType: string) {
  if (mimeType.startsWith("image/")) return <FileImage className="h-4 w-4 text-blue-500" />;
  if (mimeType.includes("spreadsheet") || mimeType.includes("excel") || mimeType === "text/csv")
    return <FileSpreadsheet className="h-4 w-4 text-green-500" />;
  if (mimeType.includes("document") || mimeType.includes("word") || mimeType === "application/pdf")
    return <FileText className="h-4 w-4 text-red-500" />;
  return <File className="h-4 w-4 text-muted-foreground" />;
}

export function AttachmentList({ taskId, projectId, onCountChange }: AttachmentListProps) {
  const [attachments, setAttachments] = useState<AttachmentType[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Drive status
  const [hasDrive, setHasDrive] = useState<boolean | null>(null);
  const [folderUrl, setFolderUrl] = useState("");
  const [validationStatus, setValidationStatus] = useState<"idle" | "validating" | "valid" | "invalid">("idle");
  const [validationMessage, setValidationMessage] = useState("");
  const [isSavingDrive, startDriveTransition] = useTransition();

  useEffect(() => {
    if (taskId) {
      setIsLoading(true);
      getTaskAttachments(taskId).then((data) => {
        setAttachments(data);
        onCountChange?.(data.length);
        setIsLoading(false);
      });
    }
  }, [taskId]);

  useEffect(() => {
    if (projectId) {
      getProjectDriveFolder(projectId).then((folderId) => {
        setHasDrive(folderId !== null);
      });
    }
  }, [projectId]);

  const handleValidateDrive = async () => {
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

  const handleConnectDrive = () => {
    if (validationStatus !== "valid") return;
    startDriveTransition(async () => {
      const result = await updateProjectDriveFolder(projectId, folderUrl);
      if (result.success) {
        setHasDrive(true);
        setFolderUrl("");
        setValidationStatus("idle");
        setValidationMessage("");
      } else {
        setValidationStatus("invalid");
        setValidationMessage(result.error || "Failed to connect folder");
      }
    });
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("taskId", taskId);
      formData.append("uploadType", "attachment");

      const response = await fetch("/api/upload", { method: "POST", body: formData });
      const data = await response.json();

      if (response.status === 422 && data.error === "no_project_drive") {
        setHasDrive(false);
        setUploadError("No Google Drive folder linked. Please connect one below.");
        return;
      }

      if (!response.ok) throw new Error(data.error || "Upload failed");
      if (!data.file) throw new Error("Invalid upload response");

      const result = await createAttachment(taskId, {
        filename: data.file.filename,
        originalName: data.file.originalName,
        mimeType: data.file.mimeType,
        size: data.file.size,
        url: data.file.url,
        driveFileId: data.file.driveFileId,
        storageType: data.file.storageType,
      });

      if (result.success && result.attachment) {
        setAttachments((prev) => {
          const updated = [result.attachment!, ...prev];
          onCountChange?.(updated.length);
          return updated;
        });
      } else {
        throw new Error(result.error || "Failed to save attachment");
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = (attachmentId: string) => {
    if (!confirm("Are you sure you want to delete this attachment?")) return;
    startTransition(async () => {
      const result = await deleteAttachment(attachmentId);
      if (result.success) {
        setAttachments((prev) => {
          const updated = prev.filter((a) => a.id !== attachmentId);
          onCountChange?.(updated.length);
          return updated;
        });
      }
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label className="flex items-center gap-2">
          <Paperclip className="h-4 w-4" />
          Attachments
          {attachments.length > 0 && (
            <span className="text-xs text-muted-foreground">({attachments.length})</span>
          )}
        </Label>
        {hasDrive && (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileSelect}
              className="hidden"
              accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar"
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
            >
              {isUploading ? (
                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              ) : (
                <Upload className="h-4 w-4 mr-1" />
              )}
              {isUploading ? "Uploading..." : "Upload"}
            </Button>
          </div>
        )}
      </div>

      {/* No Drive banner */}
      {hasDrive === false && (
        <div className="rounded-md border border-yellow-200 bg-yellow-50 dark:border-yellow-900 dark:bg-yellow-950 p-3 space-y-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-yellow-600 dark:text-yellow-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-yellow-800 dark:text-yellow-200">
                No Google Drive folder linked
              </p>
              <p className="text-xs text-yellow-700 dark:text-yellow-300 mt-0.5">
                File uploads require a connected Drive folder. Paste the folder URL below to connect one.
              </p>
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex gap-2">
              <Input
                placeholder="https://drive.google.com/drive/folders/..."
                value={folderUrl}
                onChange={(e) => {
                  setFolderUrl(e.target.value);
                  setValidationStatus("idle");
                  setValidationMessage("");
                }}
                className="flex-1 h-8 text-sm"
              />
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={handleValidateDrive}
                disabled={validationStatus === "validating"}
              >
                {validationStatus === "validating" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  "Validate"
                )}
              </Button>
            </div>
            {validationMessage && (
              <div
                className={`flex items-center gap-1.5 text-xs ${
                  validationStatus === "valid" ? "text-green-600" : "text-red-600"
                }`}
              >
                {validationStatus === "valid" ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <X className="h-3.5 w-3.5" />
                )}
                {validationMessage}
              </div>
            )}
            <Button
              size="sm"
              className="h-7 w-full"
              onClick={handleConnectDrive}
              disabled={validationStatus !== "valid" || isSavingDrive}
            >
              {isSavingDrive ? (
                <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
              ) : (
                <Link className="h-3.5 w-3.5 mr-1" />
              )}
              Connect Drive Folder
            </Button>
          </div>
        </div>
      )}

      {uploadError && (
        <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2 rounded">
          <X className="h-3 w-3" />
          {uploadError}
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-4">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : attachments.length > 0 ? (
        <div className="space-y-2">
          {attachments.map((attachment) => (
            <div
              key={attachment.id}
              className="flex items-center gap-3 rounded-md border p-2 text-sm"
            >
              {attachment.mimeType.startsWith("image/") ? (
                <img
                  src={attachment.url}
                  alt={attachment.originalName}
                  className="h-10 w-10 rounded object-cover"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded bg-muted">
                  {getFileIcon(attachment.mimeType)}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium truncate">{attachment.originalName}</p>
                  {attachment.storageType === "google_drive" && (
                    <Badge variant="secondary" className="gap-1 text-xs py-0 h-5">
                      <HardDrive className="h-3 w-3" />
                      Drive
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatFileSize(attachment.size)} &middot;{" "}
                  {format(new Date(attachment.createdAt), "MMM d, yyyy")}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {attachment.storageType === "google_drive" ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => window.open(attachment.url, "_blank")}
                    title="Open in Google Drive"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => {
                      const link = document.createElement("a");
                      link.href = attachment.url;
                      link.download = attachment.originalName;
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                    }}
                    title="Download"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-destructive hover:text-destructive"
                  onClick={() => handleDelete(attachment.id)}
                  disabled={isPending}
                  title="Delete"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : hasDrive ? (
        <p className="text-xs text-muted-foreground">No attachments yet. Click upload to add files.</p>
      ) : null}
    </div>
  );
}
