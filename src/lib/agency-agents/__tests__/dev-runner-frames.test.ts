import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outFiles, sseFrame } from "../dev-runner-frames";

describe("dev runner frames", () => {
  it("frames an event as one SSE data line", () => {
    expect(sseFrame({ type: "done" })).toBe('data: {"type":"done"}\n\n');
  });

  it("lists small files, skips bad names and oversize files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dev-runner-frames-"));
    try {
      await writeFile(join(dir, "plan.md"), "# Plan");
      await writeFile(join(dir, "bad name.md"), "x");
      await writeFile(join(dir, "big.bin"), Buffer.alloc(6 * 1024 * 1024));
      const out = await outFiles(dir);
      expect(out.files).toEqual([{ name: "plan.md", size: 6, base64: Buffer.from("# Plan").toString("base64") }]);
      expect(out.skipped).toEqual([
        { name: "bad name.md", reason: "bad name" },
        { name: "big.bin", reason: "too large" },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
