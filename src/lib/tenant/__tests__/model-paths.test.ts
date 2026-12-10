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

  const relationTarget = (model: string, field: string): string | undefined => {
    const body = schema.match(new RegExp(`^model ${model} \\{([\\s\\S]*?)^\\}`, "m"))?.[1] ?? "";
    const line = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l.split(/\s+/)[0] === field);
    return line?.split(/\s+/)[1]?.replace(/[?[\]]/g, "");
  };

  it("every tenant path walks real relations to its carrier, which has agencyId", () => {
    for (const [model, spec] of Object.entries(TENANT_MODELS)) {
      let current = model;
      for (const rel of spec.path) {
        const next = relationTarget(current, rel);
        expect({ model, rel, next }).toEqual({ model, rel, next: expect.any(String) });
        current = next!;
      }
      expect({ model, endsAt: current }).toEqual({ model, endsAt: spec.carrier });
      expect({ model, carrierHasAgencyId: relationTarget(spec.carrier, "agencyId") }).toEqual({ model, carrierHasAgencyId: "String" });
    }
  });

  it("the parent link is a real relation to the parent model", () => {
    for (const [model, spec] of Object.entries(TENANT_MODELS)) {
      if (!spec.parent) continue;
      expect({ model, target: relationTarget(model, spec.parent.relation) }).toEqual({ model, target: spec.parent.model });
    }
  });

  it("Project carries its own agency; project children are one hop from it", () => {
    expect(TENANT_MODELS.ClientAccount).toMatchObject({ carrier: "ClientAccount", path: [] });
    expect(TENANT_MODELS.Project).toMatchObject({ carrier: "Project", path: [] });
    for (const m of ["Task", "Column", "ActivityLog"]) {
      expect({ m, ...TENANT_MODELS[m] }).toMatchObject({ m, carrier: "Project", path: ["project"] });
    }
    for (const m of ["Subtask", "Comment"]) {
      expect({ m, ...TENANT_MODELS[m] }).toMatchObject({ m, carrier: "Project", path: ["task", "project"] });
    }
    expect(TENANT_MODELS.BlogPost).toMatchObject({ carrier: "ClientAccount", path: ["clientAccount"] });
  });

  it("ClientSocialPost is a client tenant model", () => {
    expect(TENANT_MODELS.ClientSocialPost.carrier).toBe("ClientAccount");
    expect(TENANT_MODELS.ClientSocialPost.path).toEqual(["clientAccount"]);
  });
});
