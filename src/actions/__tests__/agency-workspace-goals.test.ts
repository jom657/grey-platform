// Auth and ownership for saveClientGoals (mocked).
const clients: Record<string, { id: string; agencyId: string }> = { cA: { id: "cA", agencyId: "A" } };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => null) },
    clientAccount: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => clients[where.id] ?? null) },
  },
}));
const portalAuth = jest.fn();
const authFn = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, auth: authFn, agencyAuth: jest.fn() }));
jest.mock("@/lib/agencies/google-oauth", () => ({ buildReportingLoginAuthUrl: jest.fn(), signReportingLoginState: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agency-workspace/load-add-clients", () => ({ computeRows: jest.fn(), loadAddClientsData: jest.fn() }));
jest.mock("@/lib/agency-workspace/create-and-link", () => ({ createAndLinkClients: jest.fn() }));
jest.mock("@/lib/reports/links", () => ({ issueReportLink: jest.fn(), getReportLinkOwner: jest.fn(), revokeReportLinkById: jest.fn() }));
jest.mock("@/lib/reports/notes", () => ({ addReportNote: jest.fn(), deleteReportNoteFor: jest.fn() }));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: jest.fn() }));

const setGoals = jest.fn(async () => undefined);
jest.mock("@/lib/reports/goals", () => ({ ...jest.requireActual("@/lib/reports/goals"), setGoals }));

import { saveClientGoals } from "../agency-workspace";

const staff = (agencyId: string) => ({ agencyId, userId: "u-" + agencyId, preview: false });

beforeEach(() => {
  jest.clearAllMocks();
  portalAuth.mockResolvedValue(null);
  authFn.mockResolvedValue(null);
});

describe("saveClientGoals", () => {
  it("saves normalized fields for the agency's own client", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(saveClientGoals("cA", { goal: "  Rank first ", startedOn: "2026-10-20" })).resolves.toEqual({ ok: true });
    expect(setGoals).toHaveBeenCalledWith(
      "A",
      "cA",
      { goal: "Rank first", strategy: null, roadmap90: null, roadmap3to6: null, roadmap7to9: null, roadmap12: null, startedOn: "2026-10-20" },
      "u-A",
    );
  });

  it("refuses another agency's client and writes nothing", async () => {
    portalAuth.mockResolvedValue(staff("B"));
    await expect(saveClientGoals("cA", { goal: "x" })).resolves.toEqual({ ok: false, error: "Forbidden" });
    expect(setGoals).not.toHaveBeenCalled();
  });

  it("a preview is read-only", async () => {
    portalAuth.mockResolvedValue({ ...staff("A"), preview: true });
    await expect(saveClientGoals("cA", { goal: "x" })).resolves.toEqual({ ok: false, error: "Preview is read-only" });
    expect(setGoals).not.toHaveBeenCalled();
  });

  it("returns the sentence for a goal that is too long", async () => {
    portalAuth.mockResolvedValue(staff("A"));
    await expect(saveClientGoals("cA", { goal: "x".repeat(201) })).resolves.toEqual({ ok: false, error: "The goal can be at most 200 characters" });
    expect(setGoals).not.toHaveBeenCalled();
  });
});
