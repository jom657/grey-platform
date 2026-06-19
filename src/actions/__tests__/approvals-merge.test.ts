import { mergeDriveItems, type PersistedDecision } from "@/lib/approvals/merge";
import type { DriveFileInfo } from "@/lib/google-drive";

const file = (id: string, name: string): DriveFileInfo => ({
  id,
  name,
  mimeType: "image/png",
  webViewLink: `https://drive.google.com/file/d/${id}/view`,
  thumbnailLink: null,
  size: "100",
  modifiedTime: "2026-06-19T00:00:00Z",
});

test("a file with no decision row renders as PENDING", () => {
  const merged = mergeDriveItems([file("f1", "a.png")], []);
  expect(merged).toHaveLength(1);
  expect(merged[0]).toMatchObject({ driveFileId: "f1", label: "a.png", status: "PENDING", itemId: null });
});

test("a decided file carries its persisted status + reason + itemId", () => {
  const decisions: PersistedDecision[] = [
    { id: "i1", driveFileId: "f1", status: "CHANGES_REQUESTED", reason: "fix logo", decidedAt: new Date("2026-06-18"), decidedByName: "Client A", submittedAt: null },
  ];
  const merged = mergeDriveItems([file("f1", "a.png")], decisions);
  expect(merged[0]).toMatchObject({
    itemId: "i1",
    driveFileId: "f1",
    status: "CHANGES_REQUESTED",
    reason: "fix logo",
    decidedByName: "Client A",
  });
});

test("a decision row whose file was deleted from Drive is dropped", () => {
  const decisions: PersistedDecision[] = [
    { id: "i1", driveFileId: "gone", status: "APPROVED", reason: null, decidedAt: new Date(), decidedByName: "Client A", submittedAt: null },
  ];
  const merged = mergeDriveItems([file("f1", "a.png")], decisions);
  expect(merged.map((m) => m.driveFileId)).toEqual(["f1"]);
});

test("preserves Drive file order", () => {
  const merged = mergeDriveItems([file("f1", "a.png"), file("f2", "b.png")], []);
  expect(merged.map((m) => m.driveFileId)).toEqual(["f1", "f2"]);
});
