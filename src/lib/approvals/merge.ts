import type { DriveFileInfo } from "@/lib/google-drive";
import type { ApprovalItemStatus } from "@prisma/client";

export interface PersistedDecision {
  id: string;
  driveFileId: string;
  status: ApprovalItemStatus;
  reason: string | null;
  decidedAt: Date | null;
  decidedByName: string | null;
  submittedAt: Date | null;
}

export interface MergedDriveItem {
  itemId: string | null; // null until a decision row exists
  driveFileId: string;
  label: string;
  mimeType: string;
  webViewLink: string;
  thumbnailLink: string | null;
  status: ApprovalItemStatus;
  reason: string | null;
  decidedAt: Date | null;
  decidedByName: string | null;
  submittedAt: Date | null;
}

// Merge a live Drive listing with persisted decision rows. Drive is the source
// of truth for *which files exist*; persisted rows supply decisions. Files with
// no row render as PENDING (itemId null). Rows whose file no longer exists in
// Drive are dropped. Drive ordering is preserved.
export function mergeDriveItems(
  files: DriveFileInfo[],
  decisions: PersistedDecision[],
): MergedDriveItem[] {
  const byFileId = new Map(decisions.map((d) => [d.driveFileId, d]));
  return files.map((f) => {
    const d = byFileId.get(f.id);
    return {
      itemId: d?.id ?? null,
      driveFileId: f.id,
      label: f.name,
      mimeType: f.mimeType,
      webViewLink: f.webViewLink,
      thumbnailLink: f.thumbnailLink,
      status: d?.status ?? ("PENDING" as ApprovalItemStatus),
      reason: d?.reason ?? null,
      decidedAt: d?.decidedAt ?? null,
      decidedByName: d?.decidedByName ?? null,
      submittedAt: d?.submittedAt ?? null,
    };
  });
}
