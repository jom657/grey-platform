// Pure helpers for scripts/dev-agent-runner.ts (the local agent runner). Kept under src/ so
// tsc and jest cover them. Same limits as the sidecar's collectOutFiles.
import { readdir, open } from "node:fs/promises";
import { join } from "node:path";
import { isAgentFileName } from "./file-name";

const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 10 * 1024 * 1024;
const MAX_FILES = 20;

export type OutFile = { name: string; size: number; base64: string };

export function sseFrame(o: object): string {
  return `data: ${JSON.stringify(o)}\n\n`;
}

/** Reads the run's out/ files for the `done` frame. Bad names and over-limit files are skipped with a reason. */
export async function outFiles(
  dir: string,
): Promise<{ files: OutFile[]; skipped: { name: string; reason: string }[] }> {
  const files: OutFile[] = [];
  const skipped: { name: string; reason: string }[] = [];
  let total = 0;
  for (const name of (await readdir(dir)).sort()) {
    const skip = (reason: string) => skipped.push({ name, reason });
    if (!isAgentFileName(name)) {
      skip("bad name");
      continue;
    }
    const handle = await open(join(dir, name), "r");
    try {
      const st = await handle.stat();
      if (!st.isFile()) {
        skip("not a file");
        continue;
      }
      if (st.size > MAX_FILE) {
        skip("too large");
        continue;
      }
      if (files.length >= MAX_FILES) {
        skip("too many files");
        continue;
      }
      if (total + st.size > MAX_TOTAL) {
        skip("total too large");
        continue;
      }
      const body = await handle.readFile();
      total += body.length;
      files.push({ name, size: body.length, base64: body.toString("base64") });
    } finally {
      await handle.close();
    }
  }
  return { files, skipped };
}
