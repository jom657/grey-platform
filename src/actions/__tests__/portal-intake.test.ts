const requirePortalWrite = jest.fn();
jest.mock("@/lib/portal/write-guard", () => ({ requirePortalWrite }));
const setIntakeFormConfig = jest.fn();
jest.mock("@/lib/agencies/settings-writes", () => ({ setIntakeFormConfig }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const portalAuth = jest.fn();
const agencyUserName = jest.fn();
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth, agencyUserName, auth }));
const listSubmissions = jest.fn();
const approveSubmission = jest.fn();
const rejectSubmission = jest.fn();
jest.mock("@/lib/intake/submissions", () => ({ listSubmissions, approveSubmission, rejectSubmission }));

import { setPortalIntakeForm, listPortalIntake, approvePortalIntake, rejectPortalIntake } from "../portal-intake";

const input = { hidden: [], required: [], custom: [] };

beforeEach(() => {
  jest.clearAllMocks();
});

describe("setPortalIntakeForm", () => {
  it("returns the guard's error and writes nothing when refused", async () => {
    requirePortalWrite.mockResolvedValue({ ok: false, error: "Only admins and managers can change this" });
    await expect(setPortalIntakeForm(input)).resolves.toEqual({ ok: false, error: "Only admins and managers can change this" });
    expect(setIntakeFormConfig).not.toHaveBeenCalled();
  });

  it("passes the session's agency id, never an argument", async () => {
    requirePortalWrite.mockResolvedValue({ ok: true, me: { agencyId: "agB", userId: "u1" } });
    setIntakeFormConfig.mockResolvedValue({ ok: true });
    // A second argument (as a hostile caller might add) is ignored.
    await expect((setPortalIntakeForm as (i: unknown, a?: string) => Promise<unknown>)(input, "agA")).resolves.toEqual({ ok: true });
    expect(setIntakeFormConfig).toHaveBeenCalledWith("agB", input);
  });
});

describe("listPortalIntake", () => {
  it("returns nothing without a portal session and reads the session's agency otherwise", async () => {
    portalAuth.mockResolvedValue(null);
    await expect(listPortalIntake()).resolves.toEqual([]);
    expect(listSubmissions).not.toHaveBeenCalled();
    portalAuth.mockResolvedValue({ viewer: "agency", agencyId: "agB", userId: "u1" });
    listSubmissions.mockResolvedValue([{ id: "s1" }]);
    await expect(listPortalIntake()).resolves.toEqual([{ id: "s1" }]);
    expect(listSubmissions).toHaveBeenCalledWith("agB");
  });
});

describe("approvePortalIntake", () => {
  it("refuses and calls nothing when the guard refuses (team MEMBER)", async () => {
    requirePortalWrite.mockResolvedValue({ ok: false, error: "Read only" });
    await expect(approvePortalIntake("s1")).resolves.toEqual({ ok: false, error: "Read only" });
    expect(approveSubmission).not.toHaveBeenCalled();
  });

  it("passes the session's agency, the staff member's name and force", async () => {
    requirePortalWrite.mockResolvedValue({ ok: true, me: { viewer: "agency", agencyId: "agB", userId: "u1" } });
    agencyUserName.mockResolvedValue("Dana");
    approveSubmission.mockResolvedValue({ ok: true, clientAccountId: "c1" });
    await expect(approvePortalIntake("s1", true)).resolves.toEqual({ ok: true, clientAccountId: "c1" });
    expect(approveSubmission).toHaveBeenCalledWith("agB", "s1", { userId: "u1", name: "Dana" }, { force: true });
  });

  it("falls back to 'Agency staff' and uses the team member's email for a team viewer", async () => {
    requirePortalWrite.mockResolvedValue({ ok: true, me: { viewer: "agency", agencyId: "agB", userId: "u1" } });
    agencyUserName.mockResolvedValue(null);
    approveSubmission.mockResolvedValue({ ok: true, clientAccountId: "c1" });
    await approvePortalIntake("s1");
    expect(approveSubmission).toHaveBeenCalledWith("agB", "s1", { userId: "u1", name: "Agency staff" }, { force: false });
    requirePortalWrite.mockResolvedValue({ ok: true, me: { viewer: "team", agencyId: "agB", userId: "t1" } });
    auth.mockResolvedValue({ user: { id: "t1", email: "lead@team.test" } });
    await approvePortalIntake("s1");
    expect(approveSubmission).toHaveBeenLastCalledWith("agB", "s1", { userId: "t1", name: "lead@team.test" }, { force: false });
  });

  it("maps the helper's errors to readable texts and passes a duplicate through", async () => {
    requirePortalWrite.mockResolvedValue({ ok: true, me: { viewer: "agency", agencyId: "agB", userId: "u1" } });
    agencyUserName.mockResolvedValue("Dana");
    approveSubmission.mockResolvedValue({ ok: false, error: "not_found" });
    await expect(approvePortalIntake("s1")).resolves.toEqual({ ok: false, error: "Not found." });
    approveSubmission.mockResolvedValue({ ok: false, error: "already_reviewed" });
    await expect(approvePortalIntake("s1")).resolves.toEqual({ ok: false, error: "Already reviewed." });
    const duplicate = { clientAccountId: "c9", name: "Joe" };
    approveSubmission.mockResolvedValue({ ok: false, duplicate });
    await expect(approvePortalIntake("s1")).resolves.toEqual({ ok: false, duplicate });
  });
});

describe("rejectPortalIntake", () => {
  it("refuses when the guard refuses", async () => {
    requirePortalWrite.mockResolvedValue({ ok: false, error: "Read only" });
    await expect(rejectPortalIntake("s1", "Spam")).resolves.toEqual({ ok: false, error: "Read only" });
    expect(rejectSubmission).not.toHaveBeenCalled();
  });

  it("passes the session's agency and a reason cut to 500 characters", async () => {
    requirePortalWrite.mockResolvedValue({ ok: true, me: { viewer: "agency", agencyId: "agB", userId: "u1" } });
    rejectSubmission.mockResolvedValue({ ok: true });
    await expect(rejectPortalIntake("s1", "  " + "x".repeat(600))).resolves.toEqual({ ok: true });
    expect(rejectSubmission).toHaveBeenCalledWith("agB", "s1", { userId: "u1" }, "x".repeat(500));
    rejectSubmission.mockResolvedValue({ ok: false, error: "already_reviewed" });
    await expect(rejectPortalIntake("s1", "x")).resolves.toEqual({ ok: false, error: "Already reviewed." });
  });
});
