import { TOOL_FEATURES, TOOL_FEATURE_LABELS, DEFAULT_AGENCY_FEATURES, AI_VISIBILITY_FEATURE } from "@/lib/agencies/constants";
import { TENANT_MODELS } from "@/lib/tenant/model-paths";
import { parseResults } from "@/lib/ai-visibility/types";

it("tool:ai-visibility is a feature, labelled AI visibility, off by default", () => {
  expect(AI_VISIBILITY_FEATURE).toBe("tool:ai-visibility");
  expect(TOOL_FEATURES).toContain("tool:ai-visibility");
  expect(TOOL_FEATURE_LABELS["tool:ai-visibility"]).toBe("AI visibility");
  expect(DEFAULT_AGENCY_FEATURES).not.toContain("tool:ai-visibility");
});

it("AiVisibilityRun belongs to a client (tenant model)", () => {
  expect(TENANT_MODELS.AiVisibilityRun).toMatchObject({ path: ["clientAccount"], carrier: "ClientAccount" });
});

it("parseResults rejects malformed results", () => {
  expect(parseResults(null)).toBeNull();
  expect(parseResults({ v: 2 })).toBeNull();
  const ok = { v: 1, brand: { names: ["acme"], domain: null }, questions: [], engines: [] };
  expect(parseResults(ok)).toEqual(ok);
});
