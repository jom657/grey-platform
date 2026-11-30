// Every Prisma model must be classified, so a new model without a tenant
// decision fails the build (spec §9 static checks).
import fs from "fs";
import path from "path";
import { CATALOG_MODELS, PLATFORM_ONLY_MODELS, TENANT_MODELS } from "@/lib/tenant/model-paths";

const schema = fs.readFileSync(path.join(__dirname, "..", "..", "..", "..", "prisma", "schema.prisma"), "utf8");
const models = [...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]);

describe("tenant model coverage", () => {
  it.each(models)("%s is in exactly one list", (model) => {
    const lists = [model in TENANT_MODELS, PLATFORM_ONLY_MODELS.includes(model), CATALOG_MODELS.includes(model)];
    expect(lists.filter(Boolean)).toHaveLength(1);
  });

  it("lists no model that isn't in the schema", () => {
    const all = [...Object.keys(TENANT_MODELS), ...PLATFORM_ONLY_MODELS, ...CATALOG_MODELS];
    expect(all.filter((m) => !models.includes(m))).toEqual([]);
  });

  it("every tenant chain walks real relations down to ClientAccount", () => {
    const relationTarget = (model: string, field: string): string | undefined => {
      const body = schema.match(new RegExp(`^model ${model} \\{([\\s\\S]*?)^\\}`, "m"))?.[1] ?? "";
      const line = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l.split(/\s+/)[0] === field);
      return line?.split(/\s+/)[1]?.replace(/[?[\]]/g, "");
    };
    for (const [model, spec] of Object.entries(TENANT_MODELS)) {
      let current = model;
      for (const rel of spec.chain) {
        const next = relationTarget(current, rel);
        expect({ model, rel, next }).toEqual({ model, rel, next: expect.any(String) });
        current = next!;
      }
      expect({ model, endsAt: current }).toEqual({ model, endsAt: "ClientAccount" });
    }
  });
});
