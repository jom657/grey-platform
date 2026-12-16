import fs from "fs";
import path from "path";

// Client components must not value-import server code (prisma, server-only
// catalog loader): Turbopack would pull pg/fs/net into the browser bundle.
const root = path.join(__dirname, "..", "..", "..", "..");
const clientDirs = ["src/components/admin/agencies", "src/components/intake"];
// From @/lib/intake/ a client file may value-import only these (both free of server code).
const INTAKE_CLIENT_SAFE = ["@/lib/intake/basic-form-shared", "@/lib/intake/error-text"];
const FORBIDDEN = ["@/lib/prisma", "@/lib/onboarding/load-catalog"];

function isForbidden(spec: string): boolean {
  if (FORBIDDEN.includes(spec)) return true;
  return spec.startsWith("@/lib/intake/") && !INTAKE_CLIENT_SAFE.includes(spec);
}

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
    const bad = valueImports(fs.readFileSync(file, "utf8")).filter(isForbidden);
    expect(bad).toEqual([]);
  });

  it.each(["basic-form-shared.ts", "error-text.ts"])("%s has no server imports", (name) => {
    const shared = path.join(root, "src/lib/intake", name);
    expect(fs.existsSync(shared)).toBe(true);
    const src = fs.readFileSync(shared, "utf8");
    expect(src).not.toMatch(/@\/lib\/prisma/);
    expect(src).not.toMatch(/load-catalog/);
    expect(src).not.toMatch(/server-only/);
    expect(valueImports(src).filter((spec) => spec.startsWith("@/"))).toEqual([]);
  });

  it("refuses any other intake module in a client file", () => {
    expect(isForbidden("@/lib/intake/answers")).toBe(true);
    expect(isForbidden("@/lib/intake/basic-form")).toBe(true);
    expect(isForbidden("@/lib/intake/basic-form-shared")).toBe(false);
    expect(isForbidden("@/lib/intake/error-text")).toBe(false);
  });
});
