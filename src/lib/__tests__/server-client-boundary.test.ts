/**
 * @jest-environment node
 */
// A server component may render components from a "use client" module, but it
// can't call that module's functions or read its constants: Next.js turns them
// into client references and the page crashes at request time ("Attempted to
// call fmtNum() from the server"), which no unit test sees. This scans every
// server file under src/app and src/components and fails when it imports a
// non-component (not PascalCase) value from a "use client" module.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "..", "..", "..");
const SRC = path.join(ROOT, "src");
const EXTS = [".tsx", ".ts", "/index.tsx", "/index.ts"];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "__tests__" && e.name !== "node_modules") walk(p, out);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

const isClient = (src: string) => /^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(src);

function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  if (/\.tsx?$/.test(base) && fs.existsSync(base)) return base;
  for (const ext of EXTS) if (fs.existsSync(base + ext)) return base + ext;
  return null;
}

const IMPORT = /import\s+(type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g;

it("server files import only components from \"use client\" modules", () => {
  const files = [...walk(path.join(SRC, "app")), ...walk(path.join(SRC, "components"))];
  const problems: string[] = [];
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    if (isClient(src)) continue;
    for (const m of src.matchAll(IMPORT)) {
      if (m[1]) continue; // import type { ... }
      const target = resolve(file, m[3]);
      if (!target || !isClient(fs.readFileSync(target, "utf8"))) continue;
      const names = m[2]
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith("type "))
        .map((s) => s.split(/\s+as\s+/)[0].trim());
      for (const name of names) {
        if (!/^[A-Z]/.test(name)) problems.push(`${path.relative(ROOT, file)}: ${name} from ${m[3]}`);
      }
    }
  }
  expect(problems).toEqual([]);
});
