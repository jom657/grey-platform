/**
 * @jest-environment node
 */
// The REST and older MCP docs (api-docs-content.tsx) are written by hand. This fails when an endpoint or
// tool exists without docs, or the docs describe one that is gone. The team agent tools need no such list:
// their docs are built from the tools (src/lib/team-mcp/describe.ts).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const DOC = readFileSync(path.join(ROOT, "src/components/admin/api-docs-content.tsx"), "utf8");

function files(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "__tests__" ? [] : files(`${dir}/${e.name}`)) : [`${dir}/${e.name}`],
  );
}

/** "/projects/[projectId]" and "/projects/{projectId}" are the same endpoint. */
const plain = (p: string) => p.split("?")[0].replace(/\[[^\]]+\]|\{[^}]+\}|:[A-Za-z]+/g, "*");

function realEndpoints(): string[] {
  return files("src/app/api/ext")
    .filter((f) => f.endsWith("/route.ts"))
    .flatMap((f) => {
      const url = plain(f.replace(/^src\/app/, "").replace(/\/route\.ts$/, ""));
      const code = readFileSync(path.join(ROOT, f), "utf8");
      return [...code.matchAll(/export (?:async )?(?:function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => `${m[1]} ${url}`);
    })
    .sort();
}

function realTools(): string[] {
  const sources = ["src/app/api/mcp/route.ts", ...files("src/lib").filter((f) => f.endsWith("/mcp-tools.ts"))];
  const names = sources.flatMap((f) =>
    [...readFileSync(path.join(ROOT, f), "utf8").matchAll(/\.tool\(\s*["'`]([a-z0-9_]+)["'`]/g)].map((m) => m[1]),
  );
  return [...new Set(names)].sort();
}

describe("API docs cover the API", () => {
  it("every REST endpoint is documented, and none that is gone", () => {
    const documented = [...DOC.matchAll(/method="(\w+)"\s+path="([^"]+)"/g)].map((m) => `${m[1]} ${plain(m[2])}`);
    const real = realEndpoints();
    expect(real.length).toBeGreaterThan(20);
    expect([...new Set(documented)].sort()).toEqual(real);
  });

  it("every /api/mcp tool is documented", () => {
    const tools = realTools();
    expect(tools.length).toBeGreaterThan(40);
    expect(tools.filter((t) => !new RegExp(`\\b${t}\\b`).test(DOC))).toEqual([]);
  });

  it("the team page lists every answer the team endpoint gives besides a result", () => {
    const route = readFileSync(path.join(ROOT, "src/app/api/team-mcp/route.ts"), "utf8");
    const page = readFileSync(path.join(ROOT, "src/components/admin/team-api-docs.tsx"), "utf8");
    const real = [...route.matchAll(/\{ error: (['"])(.+?)\1 \},\s*\{ status: (\d+)/g)].map((m) => `${m[3]} ${m[2]}`).sort();
    const shown = [...page.matchAll(/code: "([^"]+)"/g)].map((m) => m[1]).sort();
    expect(real.length).toBeGreaterThan(3);
    expect(shown).toEqual(real);
  });
});
