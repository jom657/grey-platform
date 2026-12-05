// setTeamClientReportDay: team ADMIN/MANAGER only, the client must belong to the agency.
const updateMany = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { updateMany } } }));
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: authFn, portalAuth: jest.fn(), agencyAuth: jest.fn() }));
const teamMay = jest.fn();
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin: teamMay }));

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { setTeamClientReportDay } from "@/actions/client-report-day";

beforeEach(() => {
  jest.clearAllMocks();
  authFn.mockResolvedValue({ user: { id: "u1" } });
  teamMay.mockResolvedValue(true);
  updateMany.mockResolvedValue({ count: 1 });
});

describe("setTeamClientReportDay", () => {
  it("saves the day, scoped to the agency", async () => {
    expect(await setTeamClientReportDay("a1", "c1", " 5 ")).toEqual({ ok: true, reportDay: 5 });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: "c1", agencyId: "a1" }, data: { reportDay: 5 } });
  });

  it("clears the day when empty", async () => {
    expect(await setTeamClientReportDay("a1", "c1", "")).toEqual({ ok: true, reportDay: null });
  });

  it("refuses a bad day without writing", async () => {
    const r = await setTeamClientReportDay("a1", "c1", "32");
    expect(r.ok).toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("refuses a team MEMBER or a signed-out caller", async () => {
    teamMay.mockResolvedValue(false);
    expect((await setTeamClientReportDay("a1", "c1", "5")).ok).toBe(false);
    authFn.mockResolvedValue(null);
    expect((await setTeamClientReportDay("a1", "c1", "5")).ok).toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("refuses another agency's client (agency B can't set agency A's client)", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    expect(await setTeamClientReportDay("agencyB", "clientOfA", "5")).toEqual({ ok: false, error: "Client not found" });
  });
});
