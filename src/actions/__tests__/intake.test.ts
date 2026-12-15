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
const prismaMock = {
  intakeSubmission: { create: submissionCreate, findUnique: submissionFindUnique, update: submissionUpdate },
  user: { findUnique: userFindUnique },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

class ProvisionError extends Error {
  constructor(message: string, public statusCode: number) {
    super(message);
  }
}
const provisionProject = jest.fn();
jest.mock("@/lib/projects/provision", () => ({ provisionProject, ProvisionError }));
const setProjectFormAnswers = jest.fn();
jest.mock("@/lib/onboarding/forms", () => ({ setProjectFormAnswers }));
const queueClientDriveFolder = jest.fn();
jest.mock("@/lib/agencies/drive-folders", () => ({ queueClientDriveFolder }));
const sendEmail = jest.fn();
jest.mock("@/lib/email", () => ({ sendEmail }));
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth }));
jest.mock("next/headers", () => ({ headers: async () => new Map([["x-forwarded-for", "1.2.3.4, 10.0.0.1"]]) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { approveIntake, rejectIntake, submitIntake } from "../intake";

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

  it("refuses an invalid link", async () => {
    findAgencyByIntakeToken.mockResolvedValue(null);
    await expect(submitIntake("bad", { answers: good })).resolves.toEqual({ ok: false, error: "invalid_link" });
  });
});

describe("approveIntake", () => {
  const pending = {
    id: "s1",
    agencyId: "agA",
    status: "PENDING",
    businessName: "Joe's Roofing",
    contactName: "Joe",
    contactEmail: "joe@roof.test",
    services: [{ code: "SEO", packageKey: "local" }],
    answers: { companyName: "Joe's Roofing" },
    agency: { kind: "WHITE_LABEL" },
  };

  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "team1" } });
    userFindUnique.mockResolvedValue({ role: "MEMBER" });
    submissionFindUnique.mockResolvedValue(pending);
  });

  it("provisions under the submission's agency, writes answers, marks APPROVED", async () => {
    provisionProject.mockResolvedValue({ status: 201, data: { projectId: "p1", clientAccountId: "c1" } });
    await expect(approveIntake("s1")).resolves.toEqual({ ok: true, projectId: "p1" });
    expect(provisionProject).toHaveBeenCalledWith(
      expect.objectContaining({ agencyId: "agA", ownerId: "team1", name: "Joe's Roofing", clientEmail: "joe@roof.test", services: [{ code: "SEO", package: "local" }] }),
    );
    expect(setProjectFormAnswers).toHaveBeenCalledWith("p1", { companyName: "Joe's Roofing" });
    expect(submissionUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "s1" }, data: expect.objectContaining({ status: "APPROVED", projectId: "p1", reviewedById: "team1" }) }));
  });

  it("sends no email and queues the client's Drive folder (grey account Drive, see drive-folders-platform.test)", async () => {
    provisionProject.mockResolvedValue({ status: 201, data: { projectId: "p1", clientAccountId: "c1" } });
    await approveIntake("s1");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(queueClientDriveFolder).toHaveBeenCalledWith("c1");
  });

  it("flags a business that belongs to another agency and keeps it PENDING (Review Focus 3)", async () => {
    provisionProject.mockRejectedValue(new ProvisionError("This client belongs to another agency", 409));
    await expect(approveIntake("s1")).resolves.toEqual({ ok: false, duplicate: true });
    expect(submissionUpdate).toHaveBeenCalledWith({ where: { id: "s1" }, data: { duplicateOfOtherAgency: true } });
    expect(setProjectFormAnswers).not.toHaveBeenCalled();
  });

  it("is refused for a non-team session", async () => {
    auth.mockResolvedValue(null);
    await expect(approveIntake("s1")).resolves.toMatchObject({ ok: false });
    userFindUnique.mockResolvedValue({ role: "CLIENT" });
    auth.mockResolvedValue({ user: { id: "c" } });
    await expect(approveIntake("s1")).resolves.toMatchObject({ ok: false });
    expect(provisionProject).not.toHaveBeenCalled();
  });

  it("won't approve twice", async () => {
    submissionFindUnique.mockResolvedValue({ ...pending, status: "APPROVED" });
    await expect(approveIntake("s1")).resolves.toMatchObject({ ok: false });
    expect(provisionProject).not.toHaveBeenCalled();
  });
});

describe("rejectIntake", () => {
  it("marks a pending submission REJECTED with the reason (team only)", async () => {
    auth.mockResolvedValue({ user: { id: "team1" } });
    userFindUnique.mockResolvedValue({ role: "ADMIN" });
    submissionFindUnique.mockResolvedValue({ id: "s1", status: "PENDING" });
    await expect(rejectIntake("s1", "Spam")).resolves.toEqual({ ok: true });
    expect(submissionUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "REJECTED", rejectReason: "Spam", reviewedById: "team1" }) }));
  });
});
