import { resolveTabParam } from "../project-tabs";

const valid = ["boards", "content", "analytics"] as const;

test("blog maps to content", () => {
  expect(resolveTabParam("blog", valid, "boards")).toBe("content");
});

test("unknown tab falls back", () => {
  expect(resolveTabParam("nope", valid, "boards")).toBe("boards");
  expect(resolveTabParam(null, valid, "boards")).toBe("boards");
});

test("valid tab passes", () => {
  expect(resolveTabParam("analytics", valid, "boards")).toBe("analytics");
});
