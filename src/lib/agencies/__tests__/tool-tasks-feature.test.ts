import { TOOL_FEATURES, TOOL_FEATURE_LABELS, DEFAULT_AGENCY_FEATURES } from "@/lib/agencies/constants";

it("tool:tasks is a feature, labelled Projects, on by default", () => {
  expect(TOOL_FEATURES).toContain("tool:tasks");
  expect(TOOL_FEATURE_LABELS["tool:tasks"]).toBe("Projects");
  expect(DEFAULT_AGENCY_FEATURES).toContain("tool:tasks");
});
