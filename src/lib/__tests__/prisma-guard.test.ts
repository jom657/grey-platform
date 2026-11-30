import { assertPlatformDatabase } from "@/lib/prisma";

const MESSAGE = "Refusing to start: DATABASE_URL must point at a platform_* database";

describe("assertPlatformDatabase", () => {
  it("accepts a platform_* database", () => {
    expect(() =>
      assertPlatformDatabase("postgresql://u:p@145.79.0.25:5432/platform_staging"),
    ).not.toThrow();
  });

  it("accepts a platform_* database with a query string", () => {
    expect(() =>
      assertPlatformDatabase("postgresql://u:p@145.79.0.25:5432/platform_staging?schema=public"),
    ).not.toThrow();
  });

  it("refuses the MagnetOS database", () => {
    expect(() =>
      assertPlatformDatabase("postgresql://u:p@145.79.0.25:5432/magnet_tracker"),
    ).toThrow(MESSAGE);
  });

  it("refuses an unset DATABASE_URL", () => {
    expect(() => assertPlatformDatabase(undefined)).toThrow(MESSAGE);
  });

  it("refuses a name that only contains platform_ later on", () => {
    expect(() =>
      assertPlatformDatabase("postgresql://u:p@host:5432/magnet_platform_copy"),
    ).toThrow(MESSAGE);
  });

  it("refuses a string that is not a URL", () => {
    expect(() => assertPlatformDatabase("platform_staging")).toThrow(MESSAGE);
  });
});
