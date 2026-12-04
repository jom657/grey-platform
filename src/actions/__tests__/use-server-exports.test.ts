// A "use server" file may export only async functions at runtime. The server-action transform
// turns `export type { X };` (no `from`) into a value export, so every action in the file then
// throws "X is not defined". tsc and Jest can't see it; this scan does (regex-based, simple).
import fs from "fs";
import path from "path";

const ROOT = path.join(process.cwd(), "src", "actions");

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : files(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

function problems(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^export\s+type\s*\{[^}]*\}(?!\s*from)/gm)) out.push(`type re-export without from: ${m[0].trim()}`);
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}(?!\s*from)/gm)) {
    for (const raw of m[1].split(",")) {
      const name = raw.trim().split(/\s+as\s+/)[0];
      if (name && !new RegExp(`^async function ${name}\\b`, "m").test(src)) out.push(`export { ${name} } is not an async function declared in this file`);
    }
  }
  for (const m of src.matchAll(/^export\s+(const|let|var|class|enum|default)\b.*$/gm)) out.push(`non-function value export: ${m[0].trim().slice(0, 60)}`);
  return out;
}

describe("use server files export only async functions", () => {
  const useServer = files(ROOT).filter((f) => /^\s*["']use server["']/.test(fs.readFileSync(f, "utf8")));

  it("scans the actions", () => expect(useServer.length).toBeGreaterThan(50));

  it("the scan catches the bug", () => {
    expect(problems('export type { Foo };\n')).toHaveLength(1);
    expect(problems('export type { Foo } from "./x";\nexport async function a() {}\n')).toHaveLength(0);
    expect(problems("export const x = 1;\n")).toHaveLength(1);
  });

  it.each(useServer.map((f) => [path.relative(ROOT, f), f]))("%s", (_n, f) => {
    expect(problems(fs.readFileSync(f, "utf8"))).toEqual([]);
  });
});
