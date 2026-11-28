import { scopeArgs, tenantWhere } from "@/lib/tenant/scope";
import { TenantModelError } from "@/lib/tenant/model-paths";

describe("tenantWhere", () => {
  it("filters ClientAccount by its own agencyId", () => {
    expect(tenantWhere("ClientAccount", "A")).toEqual({ agencyId: "A" });
  });

  it("filters a direct client model through clientAccount", () => {
    expect(tenantWhere("BlogPost", "A")).toEqual({ clientAccount: { agencyId: "A" } });
  });

  it("filters a project model through project → clientAccount", () => {
    expect(tenantWhere("Task", "A")).toEqual({ project: { clientAccount: { agencyId: "A" } } });
  });

  it("filters a deep model through its whole chain", () => {
    expect(tenantWhere("OverviewCredential", "A")).toEqual({ overview: { project: { clientAccount: { agencyId: "A" } } } });
  });

  it.each(["User", "Agency", "AgencyConnection", "Agent", "Nope"])("throws for %s", (m) => {
    expect(() => tenantWhere(m, "A")).toThrow(TenantModelError);
  });

  it("refuses an empty agency id", () => {
    expect(() => tenantWhere("Task", "")).toThrow(TenantModelError);
  });
});

describe("scopeArgs", () => {
  const T = { project: { clientAccount: { agencyId: "A" } } };

  it("AND-merges the tenant filter into findMany, keeping the caller's filter", () => {
    expect(scopeArgs("Task", "findMany", { where: { title: "x" } }, "A")).toEqual({ where: { title: "x", AND: [T] } });
  });

  it("keeps the unique key at the top level for findUnique", () => {
    expect(scopeArgs("Task", "findUnique", { where: { id: "t1" } }, "A")).toEqual({ where: { id: "t1", AND: [T] } });
  });

  it("appends to an existing AND", () => {
    expect(scopeArgs("Task", "count", { where: { AND: [{ title: "x" }] } }, "A")).toEqual({ where: { AND: [{ title: "x" }, T] } });
  });

  it("adds a where when there is none", () => {
    expect(scopeArgs("ClientAccount", "updateMany", { data: { status: "ACTIVE" } }, "A")).toEqual({
      data: { status: "ACTIVE" },
      where: { AND: [{ agencyId: "A" }] },
    });
  });

  it.each(["findFirst", "findFirstOrThrow", "findUniqueOrThrow", "update", "delete", "deleteMany", "aggregate", "groupBy", "upsert"])(
    "scopes %s",
    (op) => {
      expect(scopeArgs("Task", op, { where: { id: "t1" } }, "A").where).toEqual({ id: "t1", AND: [T] });
    },
  );
});
