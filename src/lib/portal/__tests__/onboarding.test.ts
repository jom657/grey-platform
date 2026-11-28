// Portal onboarding: ownership through tenantDb first, then the shared form
// helpers; agency clients never see Magnet's grant-access address.
const clientFindFirst = jest.fn();
jest.mock("@/lib/tenant/db", () => ({
  tenantDb: jest.fn(() => ({ clientAccount: { findFirst: clientFindFirst } })),
}));
const getProjectFormsData = jest.fn();
const setProjectFormAnswers = jest.fn();
jest.mock("@/lib/onboarding/forms", () => ({ getProjectFormsData, setProjectFormAnswers }));

import { tenantDb } from "@/lib/tenant/db";
import { getPortalOnboarding, PortalNotFoundError, savePortalOnboarding } from "@/lib/portal/onboarding";

const ENV = { ...process.env };
beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV };
});

const view = () => ({
  projectId: "p1",
  projectName: "P",
  services: [],
  completion: { completedSections: 0, totalSections: 1, pct: 0 },
  groups: [
    {
      code: "GENERAL",
      label: "General",
      packageKey: null,
      packageLabel: null,
      steps: [
        {
          key: "access",
          title: "Access",
          status: "PENDING",
          fields: [
            {
              key: "gbp",
              label: "GBP",
              type: "grant-access",
              value: null,
              grantTo: "access@house.example",
              instructions: ["Open your profile.", "Add access@house.example as a Manager."],
            },
            { key: "name", label: "Name", type: "text", value: "Acme" },
          ],
        },
      ],
    },
  ],
});

describe("getPortalOnboarding", () => {
  it("checks ownership with the agency's tenantDb", async () => {
    clientFindFirst.mockResolvedValue(null);
    await expect(getPortalOnboarding("B", "clientOfA")).resolves.toBeNull();
    expect(tenantDb).toHaveBeenCalledWith("B");
    expect(clientFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "clientOfA" } }));
    expect(getProjectFormsData).not.toHaveBeenCalled();
  });

  it("replaces grant-access addresses with PLATFORM_ACCESS_EMAIL", async () => {
    process.env.PLATFORM_ACCESS_EMAIL = "info@platform.example";
    clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1" } });
    getProjectFormsData.mockResolvedValue(view());
    const r = await getPortalOnboarding("B", "c1");
    expect(getProjectFormsData).toHaveBeenCalledWith("p1");
    const fields = r!.groups[0].steps[0].fields;
    expect(fields[0].grantTo).toBe("info@platform.example");
    expect(fields[0].instructions).toEqual(["Open your profile.", "Add info@platform.example as a Manager."]);
    expect(JSON.stringify(r)).not.toContain("house.example");
  });

  it("hides the address when PLATFORM_ACCESS_EMAIL is unset", async () => {
    delete process.env.PLATFORM_ACCESS_EMAIL;
    clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1" } });
    getProjectFormsData.mockResolvedValue(view());
    const r = await getPortalOnboarding("B", "c1");
    expect(r!.groups[0].steps[0].fields[0].grantTo).toBeNull();
    expect(r!.groups[0].steps[0].fields[0].instructions?.[1]).toBe("Add the email your account manager gives you as a Manager.");
    expect(JSON.stringify(r)).not.toContain("house.example");
  });

  it("returns null for a client with no project yet", async () => {
    clientFindFirst.mockResolvedValue({ id: "c1", project: null });
    await expect(getPortalOnboarding("B", "c1")).resolves.toBeNull();
  });
});

describe("savePortalOnboarding", () => {
  it("refuses another agency's client and writes nothing", async () => {
    clientFindFirst.mockResolvedValue(null);
    await expect(savePortalOnboarding("B", "clientOfA", { name: "x" })).rejects.toBeInstanceOf(PortalNotFoundError);
    expect(setProjectFormAnswers).not.toHaveBeenCalled();
  });

  it("writes through setProjectFormAnswers for the agency's own client", async () => {
    clientFindFirst.mockResolvedValue({ id: "c1", project: { id: "p1" } });
    setProjectFormAnswers.mockResolvedValue({ completion: { pct: 50 } });
    await savePortalOnboarding("B", "c1", { name: "Acme" });
    expect(setProjectFormAnswers).toHaveBeenCalledWith("p1", { name: "Acme" });
  });
});
