import { takeAgencyRunNow } from "../run-now";
import type { PortalContext } from "@/lib/auth";
import type { TenantDb } from "@/lib/tenant/db";

type Row = { clientAccountId: string; tool: string; userId: string; ranAt: Date };
function fakeDb() {
  const rows: Row[] = [];
  const portalRunNow = {
    findFirst: jest.fn(async ({ where }: { where: { clientAccountId: string; tool: string; ranAt: { gt: Date } } }) =>
      rows.filter((r) => r.clientAccountId === where.clientAccountId && r.tool === where.tool && r.ranAt > where.ranAt.gt)
        .sort((a, b) => b.ranAt.getTime() - a.ranAt.getTime())[0] ?? null),
    create: jest.fn(async ({ data }: { data: Row }) => { rows.push(data); return data; }),
  };
  return { portalRunNow } as unknown as TenantDb & { portalRunNow: typeof portalRunNow };
}
const agencyMe = { viewer: "agency", userId: "u1", agencyId: "a1", agencyRole: "OWNER", canWrite: true } as PortalContext;
const teamMe = { viewer: "team", userId: "t1", agencyId: "a1", teamRole: "ADMIN", canWrite: true } as PortalContext;
const t0 = new Date("2026-12-10T10:00:00Z");
const plusHours = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);

describe("takeAgencyRunNow", () => {
  it("lets an agency user run once per client per tool per 24 h", async () => {
    const db = fakeDb();
    expect(await takeAgencyRunNow(agencyMe, db, "c1", "gbp", t0)).toBeNull();
    expect(await takeAgencyRunNow(agencyMe, db, "c1", "gbp", plusHours(t0, 23))).toMatch(/^You can run this again after .* UTC$/);
    expect(await takeAgencyRunNow(agencyMe, db, "c1", "lsa", plusHours(t0, 1))).toBeNull();
    expect(await takeAgencyRunNow(agencyMe, db, "c2", "gbp", plusHours(t0, 1))).toBeNull();
    expect(await takeAgencyRunNow(agencyMe, db, "c1", "gbp", plusHours(t0, 24))).toBeNull();
  });
  it("never limits or logs a team viewer", async () => {
    const db = fakeDb();
    for (let i = 0; i < 3; i++) expect(await takeAgencyRunNow(teamMe, db, "c1", "gbp", t0)).toBeNull();
    expect(db.portalRunNow.create).not.toHaveBeenCalled();
  });
});
