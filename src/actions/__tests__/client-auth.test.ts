// Pure input-validation tests for client-auth. We mock prisma + email so the
// tests run without a database. Integration coverage (real DB rows, rate
// limit math, hash compare) is exercised manually per the plan.

jest.mock("@/lib/prisma", () => {
  const findUnique = jest.fn();
  const findFirst = jest.fn();
  const count = jest.fn();
  const create = jest.fn();
  const update = jest.fn();
  return {
    __esModule: true,
    default: {
      user: { findUnique },
      emailVerificationCode: { count, findFirst, create, update },
    },
    __mocks: { findUnique, findFirst, count, create, update },
  };
});

jest.mock("@/lib/email", () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
}));

import { requestClientCode, verifyClientCode } from "../client-auth";

// Pull the prisma mocks back out for test setup
type Mocks = {
  findUnique: jest.Mock;
  findFirst: jest.Mock;
  count: jest.Mock;
  create: jest.Mock;
  update: jest.Mock;
};

const prismaMocks = (jest.requireMock("@/lib/prisma") as { __mocks: Mocks }).__mocks;

beforeEach(() => {
  jest.clearAllMocks();
  prismaMocks.count.mockResolvedValue(0);
  prismaMocks.findUnique.mockResolvedValue(null);
  prismaMocks.findFirst.mockResolvedValue(null);
  prismaMocks.create.mockResolvedValue({});
  prismaMocks.update.mockResolvedValue({});
});

describe("requestClientCode — input validation", () => {
  it("rejects malformed email", async () => {
    const result = await requestClientCode("not-an-email");
    expect("error" in result).toBe(true);
  });

  it("rejects empty string", async () => {
    const result = await requestClientCode("");
    expect("error" in result).toBe(true);
  });

  it("returns generic success when user does not exist (no enumeration)", async () => {
    const result = await requestClientCode("nonexistent@example.com");
    expect(result).toEqual({ success: true, expiresInSeconds: 600 });
    // No code row created for non-existent user
    expect(prismaMocks.create).not.toHaveBeenCalled();
  });

  it("returns generic success when user exists but role !== CLIENT", async () => {
    prismaMocks.findUnique.mockResolvedValue({
      id: "u1",
      role: "MEMBER",
      isActive: true,
    });
    const result = await requestClientCode("member@example.com");
    expect(result).toEqual({ success: true, expiresInSeconds: 600 });
    expect(prismaMocks.create).not.toHaveBeenCalled();
  });

  it("returns generic success when CLIENT is deactivated", async () => {
    prismaMocks.findUnique.mockResolvedValue({
      id: "u1",
      role: "CLIENT",
      isActive: false,
    });
    const result = await requestClientCode("inactive@example.com");
    expect(result).toEqual({ success: true, expiresInSeconds: 600 });
    expect(prismaMocks.create).not.toHaveBeenCalled();
  });

  it("creates a code row when CLIENT exists and is active", async () => {
    prismaMocks.findUnique.mockResolvedValue({
      id: "u1",
      role: "CLIENT",
      isActive: true,
    });
    const result = await requestClientCode("client@example.com");
    expect(result).toEqual({ success: true, expiresInSeconds: 600 });
    expect(prismaMocks.create).toHaveBeenCalledTimes(1);
    const arg = prismaMocks.create.mock.calls[0][0];
    expect(arg.data.email).toBe("client@example.com");
    expect(typeof arg.data.codeHash).toBe("string");
    expect(arg.data.codeHash.startsWith("$2")).toBe(true); // bcrypt prefix
  });

  it("returns rate-limit error when 3 codes already issued in window", async () => {
    prismaMocks.count.mockResolvedValue(3);
    const result = await requestClientCode("client@example.com");
    expect("error" in result).toBe(true);
    expect((result as { error: string }).error).toMatch(/too many/i);
  });

  it("normalizes email to lowercase", async () => {
    prismaMocks.findUnique.mockResolvedValue({
      id: "u1",
      role: "CLIENT",
      isActive: true,
    });
    await requestClientCode("Mixed.Case@Example.COM");
    expect(prismaMocks.findUnique).toHaveBeenCalledWith({
      where: { email: "mixed.case@example.com" },
      select: expect.any(Object),
    });
  });
});

describe("verifyClientCode — input validation", () => {
  it("rejects malformed email", async () => {
    const result = await verifyClientCode("bad", "123456");
    expect("error" in result).toBe(true);
  });

  it("rejects non-6-digit code", async () => {
    expect("error" in (await verifyClientCode("a@b.co", "12345"))).toBe(true);
    expect("error" in (await verifyClientCode("a@b.co", "1234567"))).toBe(true);
    expect("error" in (await verifyClientCode("a@b.co", "abcdef"))).toBe(true);
  });

  it("returns generic error when no row exists", async () => {
    const result = await verifyClientCode("a@b.co", "000000");
    expect("error" in result).toBe(true);
  });

  it("returns generic error when row's attempts exceed max", async () => {
    prismaMocks.findFirst.mockResolvedValue({
      id: "r1",
      attempts: 5,
      codeHash: "$2b$10$abcdef",
    });
    const result = await verifyClientCode("a@b.co", "000000");
    expect("error" in result).toBe(true);
  });
});
