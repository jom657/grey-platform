jest.mock("@prisma/client", () => ({ PrismaClient: jest.fn() }));
jest.mock("@prisma/adapter-pg", () => ({ PrismaPg: jest.fn() }));
jest.mock("pg", () => ({ Pool: jest.fn() }));

import { shouldGuardDatabase } from "@/lib/prisma";

describe("shouldGuardDatabase", () => {
  it("guards the running app", () => {
    expect(shouldGuardDatabase({ NODE_ENV: "production" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("guards the running app even with no DATABASE_URL", () => {
    expect(shouldGuardDatabase({ NODE_ENV: "production", DATABASE_URL: "" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("skips only during next build with no DATABASE_URL", () => {
    expect(
      shouldGuardDatabase({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" } as NodeJS.ProcessEnv),
    ).toBe(false);
  });

  it("still guards next build when a DATABASE_URL is set", () => {
    expect(
      shouldGuardDatabase({
        NODE_ENV: "production",
        NEXT_PHASE: "phase-production-build",
        DATABASE_URL: "postgresql://u:p@h:5432/magnet",
      } as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  it("skips in tests", () => {
    expect(shouldGuardDatabase({ NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe(false);
  });
});
