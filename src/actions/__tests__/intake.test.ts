// Public intake (spec §6.6, plan Task 8, Review Focus 2 and 3).
const findAgencyByIntakeToken = jest.fn();
jest.mock("@/lib/intake/links", () => ({ findAgencyByIntakeToken, rotateIntakeLink: jest.fn() }));
const checkIntakeRateLimit = jest.fn(async () => ({ ok: true }));
const recordIntakeSubmission = jest.fn(async () => undefined);
jest.mock("@/lib/intake/rate-limit", () => ({ checkIntakeRateLimit, recordIntakeSubmission }));
const loadBasicIntakeForm = jest.fn(async () => ({
  intro: null,
  fields: [
    { key: "companyName", label: "Business name", type: "text", required: true, custom: false },
    { key: "clientName", label: "Your name", type: "text", custom: false },
    { key: "businessEmail", label: "Best contact email", type: "text", required: true, custom: false },
    { key: "c_abcdefghij", label: "Budget", type: "select", options: ["Low", "High"], custom: true },
  ],
}));
jest.mock("@/lib/intake/basic-form", () => ({ loadBasicIntakeForm }));

const submissionCreate = jest.fn(async ({ data }) => ({ id: "s1", ...data }));
const submissionFindUnique = jest.fn();
const submissionUpdate = jest.fn();
const userFindUnique = jest.fn();
const agencyFindUnique = jest.fn();
const prismaMock = {
  intakeSubmission: { create: submissionCreate, findUnique: submissionFindUnique, update: submissionUpdate },
  user: { findUnique: userFindUnique },
  agency: { findUnique: agencyFindUnique },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

const setIntakeFormConfig = jest.fn(async () => ({ ok: true }));
const rotateIntakeLink = jest.fn(async () => ({ url: "https://x.test/start/new" }));
jest.mock("@/lib/agencies/settings-writes", () => ({ setIntakeFormConfig, rotateIntakeLink }));

const approveSubmission = jest.fn();
const rejectSubmission = jest.fn();
jest.mock("@/lib/intake/submissions", () => ({ approveSubmission, rejectSubmission }));
const teamMayConnectReportingLogin = jest.fn();
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin }));
const sendEmail = jest.fn();
jest.mock("@/lib/email", () => ({ sendEmail }));
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth }));
jest.mock("next/headers", () => ({ headers: async () => new Map([["x-forwarded-for", "1.2.3.4, 10.0.0.1"]]) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { readFileSync } from "fs";
import { join } from "path";
import { approveIntake, rejectIntake, rotateAgencyIntakeLink, setAgencyIntakeForm, submitIntake } from "../intake";

const AGENCY = { id: "agA", brandName: "Acme SEO", logoUrl: null, intakeOfferings: ["SEO:local"], kind: "WHITE_LABEL" };

beforeEach(() => {
  jest.clearAllMocks();
  findAgencyByIntakeToken.mockResolvedValue(AGENCY);
  checkIntakeRateLimit.mockResolvedValue({ ok: true });
});

describe("submitIntake", () => {
  const good = { companyName: "Joe's Roofing", clientName: "Joe", businessEmail: " Joe@Roof.test " };

  it("creates one PENDING submission under the token's agency with the question snapshot", async () => {
    const r = await submitIntake("tok", { answers: { ...good, c_abcdefghij: "High" } });
    expect(r).toEqual({ ok: true });
    expect(submissionCreate).toHaveBeenCalledTimes(1);
    expect(submissionCreate.mock.calls[0][0].data).toMatchObject({
      agencyId: "agA",
      businessName: "Joe's Roofing",
      contactName: "Joe",
      contactEmail: "joe@roof.test",
      services: [],
      questions: [{ id: "c_abcdefghij", label: "Budget" }],
    });
  });

  it("ignores an agencyId in the payload (Review Focus 2)", async () => {
    await submitIntake("tok", { answers: { ...good, agencyId: "other" }, agencyId: "other" } as never);
    const data = submissionCreate.mock.calls[0][0].data;
    expect(data.agencyId).toBe("agA");
    expect(JSON.stringify(data.answers)).not.toContain("other");
  });

  it("silently drops honeypot submissions", async () => {
    await expect(submitIntake("tok", { answers: good, website2: "http://spam" })).resolves.toEqual({ ok: true });
    expect(submissionCreate).not.toHaveBeenCalled();
  });

  it("refuses when rate limited", async () => {
    checkIntakeRateLimit.mockResolvedValue({ ok: false });
    await expect(submitIntake("tok", { answers: good })).resolves.toEqual({ ok: false, error: "rate_limited" });
    expect(submissionCreate).not.toHaveBeenCalled();
  });

  it("rate-limits by link and by the IP the trusted proxy saw (right-most entry)", async () => {
    await submitIntake("tok", { answers: good });
    expect(checkIntakeRateLimit).toHaveBeenCalledWith(expect.stringMatching(/^link:/), "10.0.0.1");
    expect(recordIntakeSubmission).toHaveBeenCalledWith(expect.stringMatching(/^link:/), "10.0.0.1");
  });

  it("doesn't count a submission that fails validation", async () => {
    await submitIntake("tok", { answers: {} });
    expect(recordIntakeSubmission).not.toHaveBeenCalled();
  });

  it("returns field errors for a missing email", async () => {
    await expect(submitIntake("tok", { answers: { companyName: "X" } })).resolves.toEqual({
      ok: false,
      fieldErrors: { businessEmail: "Required" },
    });
    expect(submissionCreate).not.toHaveBeenCalled();
  });

  it("stores nothing when the form lacks the always-required fields (empty catalog)", async () => {
    loadBasicIntakeForm.mockResolvedValueOnce({ intro: null, fields: [] });
    const r = await submitIntake("tok", { answers: good });
    expect(r).toEqual({ ok: false, fieldErrors: { companyName: "Required", businessEmail: "Required" } });
    expect(submissionCreate).not.toHaveBeenCalled();
    expect(recordIntakeSubmission).not.toHaveBeenCalled();
  });

  it("refuses an invalid link", async () => {
    findAgencyByIntakeToken.mockResolvedValue(null);
    await expect(submitIntake("bad", { answers: good })).resolves.toEqual({ ok: false, error: "invalid_link" });
  });
});

describe("approveIntake", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "team1", email: "lead@team.test" } });
    teamMayConnectReportingLogin.mockResolvedValue(true);
    submissionFindUnique.mockResolvedValue({ agencyId: "agA" });
  });

  it("approves under the submission's agency with the team member's email as the actor", async () => {
    approveSubmission.mockResolvedValue({ ok: true, clientAccountId: "c1" });
    await expect(approveIntake("s1", true)).resolves.toEqual({ ok: true, clientAccountId: "c1" });
    expect(approveSubmission).toHaveBeenCalledWith("agA", "s1", { userId: "team1", name: "lead@team.test" }, { force: true });
  });

  it("is refused for a MEMBER or a non-team session and approves nothing", async () => {
    teamMayConnectReportingLogin.mockResolvedValue(false);
    await expect(approveIntake("s1")).resolves.toMatchObject({ ok: false });
    auth.mockResolvedValue(null);
    await expect(approveIntake("s1")).resolves.toMatchObject({ ok: false });
    expect(approveSubmission).not.toHaveBeenCalled();
  });

  it("says not found for an unknown submission and maps helper errors", async () => {
    submissionFindUnique.mockResolvedValue(null);
    await expect(approveIntake("s1")).resolves.toEqual({ ok: false, error: "Not found." });
    submissionFindUnique.mockResolvedValue({ agencyId: "agA" });
    approveSubmission.mockResolvedValue({ ok: false, error: "already_reviewed" });
    await expect(approveIntake("s1")).resolves.toEqual({ ok: false, error: "Already reviewed." });
  });

  it("no longer provisions a project", async () => {
    const src = readFileSync(join(__dirname, "..", "intake.ts"), "utf8");
    expect(src).not.toMatch(/provisionProject|setProjectFormAnswers|queueClientDriveFolder/);
  });
});

describe("rejectIntake", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "team1", email: "lead@team.test" } });
    teamMayConnectReportingLogin.mockResolvedValue(true);
    submissionFindUnique.mockResolvedValue({ agencyId: "agA" });
  });

  it("rejects under the submission's agency (ADMIN / MANAGER only)", async () => {
    rejectSubmission.mockResolvedValue({ ok: true });
    await expect(rejectIntake("s1", "Spam")).resolves.toEqual({ ok: true });
    expect(rejectSubmission).toHaveBeenCalledWith("agA", "s1", { userId: "team1" }, "Spam");
    teamMayConnectReportingLogin.mockResolvedValue(false);
    await expect(rejectIntake("s1", "Spam")).resolves.toMatchObject({ ok: false });
    expect(rejectSubmission).toHaveBeenCalledTimes(1);
  });
});

describe("team start-form settings (ADMIN / MANAGER only)", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "team1", email: "lead@team.test" } });
    agencyFindUnique.mockResolvedValue({ id: "agA" });
    userFindUnique.mockResolvedValue({ role: "MEMBER" });
  });

  it("refuses a MEMBER changing an agency's form", async () => {
    teamMayConnectReportingLogin.mockResolvedValue(false);
    await expect(setAgencyIntakeForm("agA", { hidden: [], required: [], custom: [] })).resolves.toEqual({ ok: false, error: "Forbidden" });
    expect(setIntakeFormConfig).not.toHaveBeenCalled();
  });

  it("refuses a MEMBER making a new link", async () => {
    teamMayConnectReportingLogin.mockResolvedValue(false);
    await expect(rotateAgencyIntakeLink("agA")).resolves.toEqual({ ok: false, error: "Forbidden" });
    expect(rotateIntakeLink).not.toHaveBeenCalled();
  });

  it("lets an ADMIN / MANAGER do both", async () => {
    teamMayConnectReportingLogin.mockResolvedValue(true);
    userFindUnique.mockResolvedValue({ role: "ADMIN" });
    await expect(setAgencyIntakeForm("agA", { hidden: [], required: [], custom: [] })).resolves.toEqual({ ok: true });
    await expect(rotateAgencyIntakeLink("agA")).resolves.toEqual({ ok: true, url: "https://x.test/start/new" });
  });
});
