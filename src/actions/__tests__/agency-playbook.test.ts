/**
 * @jest-environment node
 */
const requireAdminOrManager = jest.fn();
jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: (...a: unknown[]) => requireAdminOrManager(...a) }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const saveAgencyPlaybook = jest.fn();
jest.mock("@/lib/agencies/settings-writes", () => ({ saveAgencyPlaybook: (...a: unknown[]) => saveAgencyPlaybook(...a) }));

import { updateAgencyPlaybook } from "../agency-playbook";
import { PlaybookChangedError, PLAYBOOK_CHANGED } from "@/lib/agencies/playbook";

beforeEach(() => {
  jest.clearAllMocks();
  requireAdminOrManager.mockResolvedValue(undefined);
});

describe("updateAgencyPlaybook", () => {
  it("passes the loaded updatedAt on to the write", async () => {
    saveAgencyPlaybook.mockResolvedValue({ about: "x", updatedAt: "new" });
    const r = await updateAgencyPlaybook("a1", { about: "x" }, "old");
    expect(r).toEqual({ ok: true, playbook: { about: "x", updatedAt: "new" } });
    expect(saveAgencyPlaybook).toHaveBeenCalledWith("a1", { about: "x" }, "u1", "old");
  });
  it("a changed playbook returns the changed-while-open text", async () => {
    saveAgencyPlaybook.mockRejectedValue(new PlaybookChangedError());
    expect(await updateAgencyPlaybook("a1", {}, "old")).toEqual({ error: PLAYBOOK_CHANGED });
  });
  it("authorization is checked first and a refusal writes nothing", async () => {
    requireAdminOrManager.mockRejectedValue(new Error("no"));
    await expect(updateAgencyPlaybook("a1", {}, null)).rejects.toThrow("no");
    expect(saveAgencyPlaybook).not.toHaveBeenCalled();
  });
});
