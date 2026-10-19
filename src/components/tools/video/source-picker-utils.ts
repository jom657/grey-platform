// Pure selection helpers for the New video file picker (folders, search, kinds).
import type { SourceFile, SourceKind } from "@/lib/video-editor/sources";

export type FolderGroup = { folder: string; files: SourceFile[] };
export type FolderState = "all" | "some" | "none";

/** Top-level files first, then each subfolder in first-seen order. */
export function groupByFolder(files: SourceFile[]): FolderGroup[] {
  const map = new Map<string, SourceFile[]>();
  for (const file of files) map.set(file.folder, [...(map.get(file.folder) ?? []), file]);
  return [...map.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0))
    .map(([folder, list]) => ({ folder, files: list }));
}

/** Case-insensitive match on file or folder name, optionally one kind. */
export function filterFiles(files: SourceFile[], query: string, kind: SourceKind | null): SourceFile[] {
  const q = query.trim().toLowerCase();
  return files.filter(
    (f) => (!kind || f.kind === kind) && (!q || f.name.toLowerCase().includes(q) || f.folder.toLowerCase().includes(q))
  );
}

export function folderState(files: SourceFile[], selected: Set<string>): FolderState {
  const n = files.filter((f) => selected.has(f.driveFileId)).length;
  return n === 0 ? "none" : n === files.length ? "all" : "some";
}

/** Selects every file in the group, or clears them when all were already selected. */
export function toggleFolder(files: SourceFile[], selected: Set<string>): Set<string> {
  return toggleAll(files, selected, folderState(files, selected) !== "all");
}

/** Selects or clears exactly these files, leaving the rest of the selection alone. */
export function toggleAll(files: SourceFile[], selected: Set<string>, on: boolean): Set<string> {
  const next = new Set(selected);
  for (const f of files) {
    if (on) next.add(f.driveFileId);
    else next.delete(f.driveFileId);
  }
  return next;
}

export const fmtBytes = (b: number) =>
  b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b >= 1024 ** 2 ? `${Math.round(b / 1024 ** 2)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
