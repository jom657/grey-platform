import fs from "fs";
import path from "path";

// Client components must not value-import server code (prisma, server-only
// catalog loader): Turbopack would pull pg/fs/net into the browser bundle.
const root = path.join(__dirname, "..", "..", "..", "..");
const clientDirs = ["src/components/admin/agencies", "src/components/intake"];
const FORBIDDEN = [
  "@/lib/intake/basic-form",
  "@/lib/intake/submissions",
  "@/lib/intake/links",
  "@/lib/prisma",
  "@/lib/onboarding/load-catalog",
];

function clientFiles(): string[] {
  const out: string[] = [];
  for (const dir of clientDirs) {
    const abs = path.join(root, dir);
    for (const name of fs.readdirSync(abs)) {
      if (!name.endsWith(".tsx")) continue;
      if (dir.endsWith("agencies") && !name.startsWith("Intake")) continue;
      const file = path.join(abs, name);
      if (/^\s*["']use client["']/.test(fs.readFileSync(file, "utf8"))) out.push(file);
    }
  }
  const start = path.join(root, "src/app/start/[token]/IntakeForm.tsx");
  if (fs.existsSync(start)) out.push(start);
  return out;
}

/** Import statements (possibly multi-line) that are not `import type`. */
function valueImports(src: string): string[] {
  const found: string[] = [];
  const re = /import\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[1]) continue;
    // `import { type A, type B }` is erased too
    const names = m[2].replace(/[{}]/g, "").split(",").map((s) => s.trim()).filter(Boolean);
    if (names.length > 0 && names.every((n) => n.startsWith("type "))) continue;
    found.push(m[3]);
  }
  return found;
}

describe("intake client components stay free of server code", () => {
  const files = clientFiles();

  it("finds the client files", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it.each(files.map((f) => [path.relative(root, f), f]))("%s has no server value imports", (_n, file) => {
    const bad = valueImports(fs.readFileSync(file, "utf8")).filter((spec) => FORBIDDEN.includes(spec));
    expect(bad).toEqual([]);
  });

  it("basic-form-shared.ts has no server imports", () => {
    const shared = path.join(root, "src/lib/intake/basic-form-shared.ts");
    expect(fs.existsSync(shared)).toBe(true);
    const src = fs.readFileSync(shared, "utf8");
    expect(src).not.toMatch(/@\/lib\/prisma/);
    expect(src).not.toMatch(/load-catalog/);
    expect(src).not.toMatch(/server-only/);
  });
});
