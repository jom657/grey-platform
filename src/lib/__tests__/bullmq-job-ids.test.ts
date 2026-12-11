/**
 * BullMQ refuses a custom jobId that contains ":" unless it splits into exactly 3 parts
 * ("Custom Id cannot contain :"). A refused add() fails every run of that queue in production
 * (the agent chat failed this way on 2026-12-12), while tests that mock the queue still pass.
 * This scans the source for literal job ids and applies BullMQ's own rule to each.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const SRC = path.resolve(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (name === "node_modules" || name === "generated" || name === "__tests__") continue;
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/** BullMQ 5's check (classes/job.js): a ":" is allowed only when the id splits into exactly 3 parts. */
function bullmqRefuses(id: string): boolean {
  return id.includes(":") && id.split(":").length !== 3;
}

describe("BullMQ job ids", () => {
  it("applies BullMQ's rule the way BullMQ does", () => {
    expect(bullmqRefuses("run:m1")).toBe(true);
    expect(bullmqRefuses("run-m1")).toBe(false);
    expect(bullmqRefuses("provision:p1:all")).toBe(false);
  });

  it("no literal jobId in src is one BullMQ refuses", () => {
    const bad: string[] = [];
    // `jobId: "…"`, `jobId: '…'` or `jobId: \`…\`` (also `const jobId = \`…\``).
    const re = /jobId\s*[:=]\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(re)) {
        // A placeholder stands for a value without ":" (ids and keys here are cuids and slugs).
        const id = m[2].replace(/\$\{[^}]*\}/g, "x");
        if (bullmqRefuses(id)) bad.push(`${path.relative(SRC, file)}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
