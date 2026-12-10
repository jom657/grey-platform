import fs from "fs";
import path from "path";

// SEO Fixes and Content topics read Search Console from the analytics store. Nothing here may reach the
// magnet database again (MagnetOS data is off limits).
const ROOT = path.resolve(__dirname, "../../../..");
const abs = (p: string) => path.join(ROOT, p);

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : walk(full);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [full] : [];
  });
}

const FILES = [
  ...walk(abs("src/lib/seo-autopilot")),
  ...[
    "src/lib/blog/topics.ts",
    "src/lib/blog/context.ts",
    "src/lib/blog/local-context.ts",
    "src/lib/blog/research/submit.ts",
    "src/actions/seo-fixes.ts",
    "src/actions/blog.ts",
    "src/actions/portal-tools/seo-fixes.ts",
  ].map(abs),
];

describe("no magnet database in SEO Fixes and Content topics", () => {
  it("covers the files it should", () => {
    expect(FILES.length).toBeGreaterThan(10);
    for (const f of FILES) expect(fs.existsSync(f)).toBe(true);
  });

  it.each(FILES.map((f) => [path.relative(ROOT, f).replace(/\\/g, "/"), f]))("%s", (_name, file) => {
    const src = fs.readFileSync(file, "utf8");
    expect(src).not.toContain("@/lib/magnet/");
    expect(src).not.toContain("magnetClientId");
  });
});
