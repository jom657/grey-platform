const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth(), auth: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin: jest.fn() }));
const findFirst = jest.fn();
const update = jest.fn();
const tenantDb = jest.fn(() => ({ clientAccount: { findFirst, update } }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (...a: unknown[]) => (tenantDb as (...x: unknown[]) => unknown)(...a) }));

import { setPortalClientReportDay } from "../client-report-day";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue({ userId: "u1", agencyId: "B", agencyRole: "OWNER", viewer: "agency", canWrite: true });
  update.mockResolvedValue({});
});

it("refuses another agency's client", async () => {
  findFirst.mockResolvedValue(null);
  await expect(setPortalClientReportDay("cA", "5")).resolves.toEqual({ ok: false, error: "Forbidden" });
  expect(tenantDb).toHaveBeenCalledWith("B");
  expect(update).not.toHaveBeenCalled();
});

it("refuses a read-only team MEMBER", async () => {
  portalAuth.mockResolvedValue({ userId: "u1", agencyId: "B", viewer: "team", teamRole: "MEMBER", canWrite: false });
  await expect(setPortalClientReportDay("c1", "5")).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
  expect(update).not.toHaveBeenCalled();
});

it("rejects 32", async () => {
  findFirst.mockResolvedValue({ id: "c1" });
  await expect(setPortalClientReportDay("c1", "32")).resolves.toMatchObject({ ok: false });
  expect(update).not.toHaveBeenCalled();
});

it("clears with an empty string", async () => {
  findFirst.mockResolvedValue({ id: "c1" });
  await expect(setPortalClientReportDay("c1", "")).resolves.toEqual({ ok: true, reportDay: null });
  expect(update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { reportDay: null } });
});

it("sets on its own client", async () => {
  findFirst.mockResolvedValue({ id: "c1" });
  await expect(setPortalClientReportDay("c1", "15")).resolves.toEqual({ ok: true, reportDay: 15 });
  expect(update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { reportDay: 15 } });
});

it("revalidates the board and the client page", async () => {
  const { revalidatePath } = jest.requireMock("next/cache") as { revalidatePath: jest.Mock };
  findFirst.mockResolvedValue({ id: "c1" });
  await setPortalClientReportDay("c1", "15");
  expect(revalidatePath).toHaveBeenCalledWith("/portal");
  expect(revalidatePath).toHaveBeenCalledWith("/portal/clients/c1");
});
