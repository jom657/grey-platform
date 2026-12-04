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
