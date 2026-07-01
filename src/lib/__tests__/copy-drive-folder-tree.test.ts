import { copyFolderTreeWith } from "@/lib/google-drive";

// Minimal fake Drive: a source tree of folder "Root" { file A, folder "Sub" { file B } }.
function makeFakeDrive() {
  const created: { name: string; parent: string; mimeType: string }[] = [];
  const copied: { fileId: string; parent: string }[] = [];
  const childrenByParent: Record<string, { id: string; name: string; mimeType: string }[]> = {
    src_root: [
      { id: "file_a", name: "A.pdf", mimeType: "application/pdf" },
      { id: "src_sub", name: "Sub", mimeType: "application/vnd.google-apps.folder" },
    ],
    src_sub: [{ id: "file_b", name: "B.docx", mimeType: "application/vnd.google-apps.document" }],
  };
  const names: Record<string, string> = { src_root: "Root", src_sub: "Sub" };
  let counter = 0;
  const drive = {
    files: {
      get: async ({ fileId }: { fileId: string }) => ({ data: { id: fileId, name: names[fileId] ?? "x" } }),
      list: async ({ q }: { q: string }) => {
        const m = q.match(/'([^']+)' in parents/);
        const parent = m ? m[1] : "";
        return { data: { files: childrenByParent[parent] ?? [] } };
      },
      create: async ({ requestBody }: { requestBody: { name: string; parents: string[] } }) => {
        counter += 1;
        const id = `new_${counter}`;
        created.push({ name: requestBody.name, parent: requestBody.parents[0], mimeType: "folder" });
        return { data: { id } };
      },
      copy: async ({ fileId, requestBody }: { fileId: string; requestBody: { parents: string[] } }) => {
        copied.push({ fileId, parent: requestBody.parents[0] });
        return { data: { id: `copy_${fileId}` } };
      },
    },
  };
  return { drive, created, copied };
}

it("mirrors folders and copies files recursively", async () => {
  const { drive, created, copied } = makeFakeDrive();
  const res = await copyFolderTreeWith(drive as never, "src_root", "dest_parent");
  // Root folder created under dest, Sub created under new root.
  expect(created.map((c) => c.name)).toEqual(["Root", "Sub"]);
  // Both files copied.
  expect(copied.map((c) => c.fileId).sort()).toEqual(["file_a", "file_b"]);
  expect(res.filesCopied).toBe(2);
});

it("stops at the depth guard", async () => {
  const { drive } = makeFakeDrive();
  // depth already at max → copies files at this level, does not recurse into Sub
  const res = await copyFolderTreeWith(drive as never, "src_root", "dest_parent", 20);
  expect(res.filesCopied).toBe(1);
});
