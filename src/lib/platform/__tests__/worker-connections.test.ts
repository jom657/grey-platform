// Final review I-1: every BullMQ Worker must use the worker Redis connection
// (maxRetriesPerRequest null, offline queue on, reconnects forever), never the
// fail-fast producer connection that queues and request paths share.
import fs from "node:fs";
import path from "node:path";

const SRC = path.join(__dirname, "..", "..", "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "generated") continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

it("every new Worker(...) in src uses the worker connection", () => {
  const files = walk(SRC).filter((f) => /new Worker(<[^>]*>)?\(/.test(fs.readFileSync(f, "utf8")));
  expect(files.length).toBeGreaterThanOrEqual(8);
  const offenders = files.filter((f) => {
    const text = fs.readFileSync(f, "utf8");
    return !/getWorkerRedisConnection|workerRedis\(/.test(text) || /connection:\s*getRedisConnection\(\)/.test(text);
  });
  expect(offenders.map((f) => path.relative(SRC, f))).toEqual([]);
});
