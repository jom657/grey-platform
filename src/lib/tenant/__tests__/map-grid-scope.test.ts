import { scopeArgs } from "@/lib/tenant/scope";
import { TENANT_MODELS, PLATFORM_ONLY_MODELS } from "@/lib/tenant/model-paths";

describe("map grid tenant scope", () => {
  it("scopes MapGridRun through grid.clientAccount.agencyId", () => {
    const args = scopeArgs("MapGridRun", "findMany", {}, "A");
    expect(args.where.AND).toEqual([{ grid: { clientAccount: { agencyId: "A" } } }]);
  });

  it("scopes MapGridKeyword through run.grid.clientAccount.agencyId", () => {
    const args = scopeArgs("MapGridKeyword", "findMany", {}, "A");
    expect(args.where.AND).toEqual([{ run: { grid: { clientAccount: { agencyId: "A" } } } }]);
  });

  it("scopes MapGrid directly through clientAccount", () => {
    expect(scopeArgs("MapGrid", "findMany", {}, "A").where.AND).toEqual([{ clientAccount: { agencyId: "A" } }]);
  });

  it("MapGrid's parent is the client account", () => {
    expect(TENANT_MODELS.MapGrid.parent).toEqual({ relation: "clientAccount", fk: "clientAccountId", model: "ClientAccount" });
  });

  it("none of the three is platform-only", () => {
    for (const m of ["MapGrid", "MapGridRun", "MapGridKeyword"]) expect(PLATFORM_ONLY_MODELS).not.toContain(m);
  });
});
