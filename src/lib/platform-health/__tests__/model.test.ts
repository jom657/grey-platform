/**
 * @jest-environment node
 */
import fs from "fs";
import path from "path";
import { PLATFORM_ONLY_MODELS } from "@/lib/tenant/model-paths";

const schema = fs.readFileSync(path.join(__dirname, "..", "..", "..", "..", "prisma", "schema.prisma"), "utf8");
const body = (model: string) => schema.match(new RegExp(`^model ${model} \\{([\\s\\S]*?)^\\}`, "m"))?.[1] ?? "";

describe("operator console data model", () => {
  it("PlatformIssue is platform-only", () => {
    expect(PLATFORM_ONLY_MODELS).toContain("PlatformIssue");
  });

  it("PlatformIssue has a unique subjectKey", () => {
    const b = body("PlatformIssue");
    expect(b).toMatch(/^\s*subjectKey\s+String\s+@unique/m);
  });

  it("ClientAccount.unusedServices is a scalar list defaulting to []", () => {
    expect(body("ClientAccount")).toMatch(/^\s*unusedServices\s+String\[\]\s+@default\(\[\]\)/m);
  });
});
