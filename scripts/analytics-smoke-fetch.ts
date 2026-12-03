/**
 * Analytics smoke fetch (final review I-2): run before ANALYTICS_FETCH=on.
 *
 * For one client per source kind (GSC, GA4, Ads, LSA, GBP) it calls the real
 * fetcher, on the client's real login, for one recent day, exactly as the
 * analytics-fetch worker would (fetchWindow for that one day). It LOADS
 * NOTHING: no analytics rows, no fetch_run, no watermark. It prints, per
 * source, the response shape check, row counts and totals, to compare against
 * the source's own UI (Search Console, GA4, Ads, LSA, Business Profile).
 *
 * Side effects outside analytics: the same as any fetch. A Google access token
 * may be refreshed and cached, and a 401 on a client's own login marks that
 * login BROKEN (like the worker does).
 *
 * Usage:
 *   npm run analytics:smoke                      # first active client with each source kind
 *   npm run analytics:smoke -- --client <ClientAccount id>
 *   npm run analytics:smoke -- --day 2026-11-30  # a specific day instead of the recent one
 *
 * Refuses unless DATABASE_URL is a platform_* database. Never prints tokens or
 * secrets (error text is redacted).
 * Exit: 0 all fetched checks passed (kinds with no source are listed), 1 any
 * unexpected response shape, 2 a check couldn't fetch (login refused, HTTP or
 * quota error) or no source of any kind was connected.
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { redactSecrets } from "../src/lib/platform/redact-secrets";

async function main(): Promise<number> {
  assertPlatformDatabase(process.env.DATABASE_URL);

  const { SMOKE_CHECKS, classifySmokeError, formatSmokeReport, parseSmokeArgs, smokeDay, smokeExitCode, summarizeResult } = await import(
    "../src/lib/analytics-store/smoke"
  );
  const args = parseSmokeArgs(process.argv.slice(2));
  if (args.help) {
    console.log("Usage: npm run analytics:smoke [-- --client <ClientAccount id>] [--day YYYY-MM-DD]");
    return 0;
  }

  const { default: prisma } = await import("../src/lib/prisma");
  const { fetchSourceWindow, loadSourceRow } = await import("../src/lib/analytics-store/fetch");
  type SmokeOutcome = import("../src/lib/analytics-store/smoke").SmokeOutcome;

  const now = new Date();
  const outcomes: SmokeOutcome[] = [];

  try {
    if (args.clientId) {
      const exists = await prisma.clientAccount.findUnique({ where: { id: args.clientId }, select: { id: true } });
      if (!exists) {
        console.error(`No ClientAccount with id ${args.clientId}`);
        return 2;
      }
    }

    for (const check of SMOKE_CHECKS) {
      const candidates = await prisma.clientDataSourceId.findMany({
        where: {
          service: check.kind,
          active: true,
          releasedAt: null,
          dataSource: {
            clientAccount: args.clientId ? { id: args.clientId } : { status: "ACTIVE", agency: { features: { has: "tool:analytics" } } },
          },
        },
        select: {
          analyticsKey: true,
          externalId: true,
          dataSource: { select: { clientAccount: { select: { id: true, businessName: true, lsaCustomerId: true } } } },
        },
        orderBy: { analyticsKey: "asc" },
        take: 200,
      });
      // LSA runs on a GOOGLE_ADS source; prefer one the client lists as its LSA account.
      const digits = (s: string) => s.replace(/\D/g, "");
      const pick =
        check.fetcher === "lsa"
          ? candidates.find((c) =>
              (c.dataSource.clientAccount.lsaCustomerId ?? "")
                .split(",")
                .map(digits)
                .filter(Boolean)
                .includes(digits(c.externalId)),
            ) ?? candidates[0]
          : candidates[0];
      if (!pick) {
        outcomes.push({ label: check.label, status: "no_source", note: args.clientId ? "this client has none" : "no active client has one" });
        continue;
      }
      const source = await loadSourceRow(pick.analyticsKey);
      if (!source) {
        outcomes.push({ label: check.label, status: "no_source", note: `source ${pick.analyticsKey} not loadable` });
        continue;
      }
      const client = `${pick.dataSource.clientAccount.businessName} (${pick.dataSource.clientAccount.id})`;
      const day = smokeDay(now, source, check.fetcher, args.day);
      const base = { label: check.label, client, sourceId: source.sourceId, externalId: source.externalId, day };
      try {
        const result = await fetchSourceWindow(source, day, day, check.fetcher);
        outcomes.push({ ...base, status: "ok", tables: summarizeResult(result) });
      } catch (err) {
        const { status, message } = classifySmokeError(err);
        outcomes.push({ ...base, status, message });
      }
    }
  } finally {
    await prisma.$disconnect().catch(() => {});
  }

  console.log(formatSmokeReport(outcomes));
  const code = smokeExitCode(outcomes);
  console.log(
    code === 0
      ? "\nSmoke fetch passed. Compare the totals with each source's UI, then set ANALYTICS_FETCH=on."
      : code === 1
        ? "\nSmoke fetch FAILED: an API answered in a shape the fetcher doesn't expect. Do not turn ANALYTICS_FETCH on."
        : outcomes.every((o) => o.status === "no_source")
          ? "\nSmoke fetch checked nothing: connect at least one client's Google sources first."
          : "\nSmoke fetch incomplete: a check couldn't fetch (see above). Fix the login or retry before turning ANALYTICS_FETCH on.",
  );
  return code;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error("analytics smoke fetch failed:", redactSecrets(err instanceof Error ? err.message : String(err)));
    process.exit(2);
  },
);
