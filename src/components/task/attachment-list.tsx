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
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  getTaskAttachments,
  createAttachment,
  deleteAttachment,
  AttachmentType,
} from "@/actions/attachments";

interface AttachmentListProps {
  taskId: string;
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
  if (mimeType.startsWith("image/")) {
    return <FileImage className="h-4 w-4 text-blue-500" />;
  }
  if (mimeType.includes("spreadsheet") || mimeType.includes("excel") || mimeType === "text/csv") {
    return <FileSpreadsheet className="h-4 w-4 text-green-500" />;
  }
  if (mimeType.includes("document") || mimeType.includes("word") || mimeType === "application/pdf") {
    return <FileText className="h-4 w-4 text-red-500" />;
  }
  return <File className="h-4 w-4 text-muted-foreground" />;
}

export function AttachmentList({ taskId, onCountChange }: AttachmentListProps) {
  const [attachments, setAttachments] = useState<AttachmentType[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadError(null);

    try {
      // Upload file to API
      const formData = new FormData();
      formData.append("file", file);
      formData.append("taskId", taskId);

      const response = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      console.log("Upload response:", data);

      if (!response.ok) {
        throw new Error(data.error || "Upload failed");
      }

      if (!data.file) {
        throw new Error("Invalid upload response - no file data");
      }

      // Create attachment record in database
      console.log("Creating attachment with:", {
        taskId,
        filename: data.file.filename,
        originalName: data.file.originalName,
        mimeType: data.file.mimeType,
        size: data.file.size,
        url: data.file.url,
        driveFileId: data.file.driveFileId,
        storageType: data.file.storageType,
      });

      const result = await createAttachment(taskId, {
        filename: data.file.filename,
        originalName: data.file.originalName,
        mimeType: data.file.mimeType,
        size: data.file.size,
        url: data.file.url,
        driveFileId: data.file.driveFileId,
        storageType: data.file.storageType,
      });

      console.log("Create attachment result:", result);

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
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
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

  const handleDownload = (attachment: AttachmentType) => {
    // For Google Drive files, open in new tab (can't directly download)
    if (attachment.storageType === "google_drive") {
      window.open(attachment.url, "_blank");
      return;
    }

    // For local files, trigger download
    const link = document.createElement("a");
    link.href = attachment.url;
    link.download = attachment.originalName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleView = (attachment: AttachmentType) => {
    window.open(attachment.url, "_blank");
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label className="flex items-center gap-2">
          <Paperclip className="h-4 w-4" />
          Attachments
          {attachments.length > 0 && (
            <span className="text-xs text-muted-foreground">
              ({attachments.length})
            </span>
          )}
        </Label>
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
      </div>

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
              {attachment.mimeType.startsWith("image/") && attachment.storageType !== "google_drive" ? (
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
                    onClick={() => handleView(attachment)}
                    title="Open in Google Drive"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => handleDownload(attachment)}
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
      ) : (
        <p className="text-xs text-muted-foreground">
          No attachments yet. Click upload to add files.
        </p>
      )}
    </div>
  );
}
