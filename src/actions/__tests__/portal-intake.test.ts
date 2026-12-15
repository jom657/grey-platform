const requirePortalWrite = jest.fn();
jest.mock("@/lib/portal/write-guard", () => ({ requirePortalWrite }));
const setIntakeFormConfig = jest.fn();
jest.mock("@/lib/agencies/settings-writes", () => ({ setIntakeFormConfig }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { setPortalIntakeForm } from "../portal-intake";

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
