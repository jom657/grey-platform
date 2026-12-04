/**
 * @jest-environment node
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn() }, agency: { update: jest.fn() } },
}));
jest.mock("@/lib/platform-health/after-fix", () => ({ reconcileAfterFix: jest.fn(async () => {}) }));

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { parseAccentColor } from "@/lib/agencies/accent";
import { updateAgency } from "../agencies";

const db = prisma as unknown as { user: { findUnique: jest.Mock }; agency: { update: jest.Mock } };

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
  db.agency.update.mockResolvedValue({});
});

describe("parseAccentColor", () => {
  it("normalises hex colours", () => {
    expect(parseAccentColor("#0F6E6A")).toBe("#0f6e6a");
    expect(parseAccentColor("#abc")).toBe("#aabbcc");
  });
  it("treats empty as null", () => {
    expect(parseAccentColor("")).toBeNull();
    expect(parseAccentColor(null)).toBeNull();
  });
  it("rejects anything else", () => {
    expect(() => parseAccentColor("teal")).toThrow("Accent colour must be a hex colour like #0f6e6a");
    expect(() => parseAccentColor("#12345")).toThrow();
  });
});

describe("updateAgency accentColor", () => {
  it("stores the normalised colour", async () => {
    expect(await updateAgency("a1", { accentColor: "#ABC" })).toEqual({ ok: true });
    expect(db.agency.update).toHaveBeenCalledWith({ where: { id: "a1" }, data: { accentColor: "#aabbcc" } });
  });
  it("clears it on empty", async () => {
    await updateAgency("a1", { accentColor: " " });
    expect(db.agency.update).toHaveBeenCalledWith({ where: { id: "a1" }, data: { accentColor: null } });
  });
  it("returns the error for a bad colour and writes nothing", async () => {
    expect(await updateAgency("a1", { accentColor: "teal" })).toEqual({
      ok: false,
      error: "Accent colour must be a hex colour like #0f6e6a",
    });
    expect(db.agency.update).not.toHaveBeenCalled();
  });
  it("leaves it alone when not in the patch", async () => {
    await updateAgency("a1", { brandName: "X" });
    expect(db.agency.update.mock.calls[0][0].data).not.toHaveProperty("accentColor");
  });
});
