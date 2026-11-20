import { parseHexList, brandRoles, NEUTRAL_ROLES, type BrandRoles } from "@/lib/video-editor/brand-roles";
import { contrast, luminance } from "@/lib/blog/template/brand";

test("parseHexList reads free text, JSON and short hex", () => {
  expect(parseHexList("Blue #1962a3 and orange #F70")).toEqual(["#1962A3", "#FF7700"]);
  expect(parseHexList('["#112233","#112233"]')).toEqual(["#112233"]);
  expect(parseHexList(["#abc", "#AABBCC"])).toEqual(["#AABBCC"]);
  expect(parseHexList("navy and gold")).toEqual([]);
  expect(parseHexList(null)).toEqual([]);
});

const ok = (r: BrandRoles) => {
  expect(contrast(r.accent, r.bg)).toBeGreaterThanOrEqual(3);
  expect(contrast(r.text, r.bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(r.onAccent, r.accent)).toBeGreaterThanOrEqual(4.5);
  expect(luminance(r.bg)).toBeLessThan(0.06);
};

test.each([
  [["#1962A3", "#FF7700"]], // blue + orange
  [["#231129", "#FFC30C"]], // dark + yellow
  [["#FFD400"]], // single light colour
  [["#2E7D32"]], // single mid green
  [["#FFFFFF", "#000000", "#C62828"]], // neutrals + one brand red
  [["#0A2342", "#0B2545"]], // two near-identical darks
])("brandRoles keeps contrast for %j", (colors) => ok(brandRoles(colors)));

test("dark brand colour is used as bg as-is", () => {
  expect(brandRoles(["#231129", "#FFC30C"]).bg).toBe("#231129");
});

test("bg keeps the brand hue when derived", () => {
  const bg = brandRoles(["#2E7D32"]).bg; // green → deep green
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  expect(g).toBeGreaterThan(r);
  expect(g).toBeGreaterThan(b);
});

test("no colours → neutral roles", () => {
  expect(brandRoles([])).toEqual(NEUTRAL_ROLES);
  ok(NEUTRAL_ROLES);
});

test("black / white / grey brands get the neutral sky accent, not a red one", () => {
  const r = brandRoles(["#FFFFFF", "#000000", "#808080"]);
  expect(r.accent).toBe(NEUTRAL_ROLES.accent);
  ok(r);
});
