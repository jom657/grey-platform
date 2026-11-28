// No imports on purpose: seed scripts in prisma/ call this before they build
// their own Prisma client, without pulling in the app's client.

const PLATFORM_DB_ERROR =
  "Refusing to start: DATABASE_URL must point at a platform_* database";

/**
 * The platform must never connect to the MagnetOS database (or any other
 * non-platform database). Throws unless the URL's database name starts with
 * `platform_`.
 */
export function assertPlatformDatabase(url: string | undefined): void {
  let database = "";
  let parsed: URL;
  try {
    parsed = new URL(url ?? "");
    database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  } catch {
    throw new Error(PLATFORM_DB_ERROR);
  }
  // pg reads these query parameters too, so they could point the connection
  // at another server or database than the path says.
  for (const key of ["host", "hostaddr", "database", "dbname"]) {
    if (parsed.searchParams.has(key)) throw new Error(PLATFORM_DB_ERROR);
  }
  if (!database.startsWith("platform_")) throw new Error(PLATFORM_DB_ERROR);
}
