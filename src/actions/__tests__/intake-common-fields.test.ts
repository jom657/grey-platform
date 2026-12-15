// The team's common start-form list (basic intake form, Task 5).
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth }));
const teamMayConnectReportingLogin = jest.fn();
jest.mock("@/lib/agency-workspace/team-access", () => ({ teamMayConnectReportingLogin }));
const loadCatalog = jest.fn();
jest.mock("@/lib/onboarding/load-catalog", () => ({ loadCatalog }));
const upsert = jest.fn(async () => ({}));
const prismaMock = { systemSettings: { upsert }, user: { findUnique: jest.fn() } };
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
jest.mock("@/lib/intake/links", () => ({ findAgencyByIntakeToken: jest.fn(), rotateIntakeLink: jest.fn() }));
jest.mock("@/lib/intake/rate-limit", () => ({ checkIntakeRateLimit: jest.fn(), recordIntakeSubmission: jest.fn() }));
jest.mock("@/lib/projects/provision", () => ({ provisionProject: jest.fn(), ProvisionError: class extends Error {} }));
jest.mock("@/lib/onboarding/forms", () => ({ setProjectFormAnswers: jest.fn() }));
jest.mock("@/lib/agencies/drive-folders", () => ({ queueClientDriveFolder: jest.fn() }));
jest.mock("next/headers", () => ({ headers: async () => new Map() }));
const revalidatePath = jest.fn();
jest.mock("next/cache", () => ({ revalidatePath }));

import { setIntakeCommonFields } from "../intake";

const field = (key: string) => ({ key, label: key, type: "text" });
const CATALOG = {
  commonSectionKeys: ["basics"],
  sectionsByKey: {
    basics: { fields: [field("companyName"), field("businessEmail"), field("website"), field("clientName")] },
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  auth.mockResolvedValue({ user: { id: "u1" } });
  teamMayConnectReportingLogin.mockResolvedValue(true);
  loadCatalog.mockResolvedValue(CATALOG);
});

describe("setIntakeCommonFields", () => {
  it("refuses a team MEMBER and writes nothing", async () => {
    teamMayConnectReportingLogin.mockResolvedValue(false);
    expect(await setIntakeCommonFields(["website"])).toEqual({ ok: false, error: "Forbidden" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses a signed-out caller", async () => {
    auth.mockResolvedValue(null);
    expect(await setIntakeCommonFields(["website"])).toEqual({ ok: false, error: "Forbidden" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("drops unknown keys and duplicates", async () => {
    await setIntakeCommonFields(["nope", "website", "website", "clientName"]);
    const arg = (upsert.mock.calls[0] as unknown as [{ update: { intakeCommonFields: string[] } }])[0];
    expect(arg.update.intakeCommonFields).toEqual(["companyName", "businessEmail", "website", "clientName"]);
  });

  it("forces the always-required fields in, first", async () => {
    const r = await setIntakeCommonFields(["website"]);
    expect(r).toEqual({ ok: true });
    expect(upsert).toHaveBeenCalledWith({
      where: { id: "singleton" },
      create: { id: "singleton", intakeCommonFields: ["companyName", "businessEmail", "website"] },
      update: { intakeCommonFields: ["companyName", "businessEmail", "website"] },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/agencies");
    expect(revalidatePath).toHaveBeenCalledWith("/portal/settings");
  });
});
