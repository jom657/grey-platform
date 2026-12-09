const findUnique = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { agency: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import { agencyHasTasks } from "../feature";

describe("agencyHasTasks", () => {
  beforeEach(() => findUnique.mockReset());

  it("follows the house agency's stored list like any agency", async () => {
    findUnique.mockResolvedValue({ kind: "HOUSE", features: [] });
    expect(await agencyHasTasks("a")).toBe(false);
    findUnique.mockResolvedValue({ kind: "HOUSE", features: ["tool:tasks"] });
    expect(await agencyHasTasks("a")).toBe(true);
  });
  it("is true for a white-label agency with tool:tasks", async () => {
    findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:tasks"] });
    expect(await agencyHasTasks("a")).toBe(true);
  });
  it("is false for a white-label agency without it", async () => {
    findUnique.mockResolvedValue({ kind: "WHITE_LABEL", features: ["tool:content"] });
    expect(await agencyHasTasks("a")).toBe(false);
  });
  it("is false when the agency doesn't exist", async () => {
    findUnique.mockResolvedValue(null);
    expect(await agencyHasTasks("a")).toBe(false);
  });
});
