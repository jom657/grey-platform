import fs from "fs";
import path from "path";

const SRC = path.join(__dirname, "..", "..");
const css = fs.readFileSync(path.join(SRC, "app/globals.css"), "utf8");
const layout = fs.readFileSync(path.join(SRC, "app/layout.tsx"), "utf8");

it("uses the Agency SEO red as primary in light and dark", () => {
  expect(css).toMatch(/:root\s*{[^}]*--primary:\s*#f40300/i);
  expect(css).toMatch(/\.dark\s*{[^}]*--primary:\s*#f40300/i);
});
it("no longer pins the MagnetOS cyan", () => expect(css).not.toMatch(/#18cfe3/i));
it("loads Outfit locally", () => {
  expect(layout).toMatch(/outfit-latin-wght-normal\.woff2/);
  expect(layout).not.toMatch(/next\/font\/google/);
});

describe("no MagnetOS cyan left in src", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "__tests__" || e.name === "generated" || e.name === "node_modules") continue;
        walk(full);
      } else if (/\.(tsx?|css|mjs|js|json|md)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        files.push(full);
      }
    }
  };
  walk(SRC);
  it("has no 24,207,227 or 18cfe3", () => {
    const hits = files.filter((f) => /24,\s*207,\s*227|18cfe3/i.test(fs.readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});

it("brand-logo only uses font variables that layout.tsx defines", () => {
  const logo = fs.readFileSync(path.join(SRC, "components/shared/brand-logo.tsx"), "utf8");
  const used = [...logo.matchAll(/var\((--font-[a-z-]+)/g)].map((m) => m[1]);
  expect(used.length).toBeGreaterThan(0);
  for (const v of used) expect(layout).toContain(`variable: "${v}"`);
});

it("keeps --accent neutral (red is only --primary and --bad)", () => {
  expect(css).toMatch(/:root\s*{[^}]*--accent:\s*#64748b/i);
  expect(css).toMatch(/\.dark\s*{[^}]*--accent:\s*#94a3b8/i);
});

it("paints a flat dark canvas with solid cards", () => {
  expect(css).not.toMatch(/rgba\(22, 28, 34/);
  expect(css).not.toMatch(/rgba\(23, 61, 115, 0\.38\)/);
});
