import { ClientLoginError } from "@/lib/platform/client-login";
import { FetchHttpError, SourceLoginError, UnexpectedShapeError, type FetchDayResult } from "@/lib/analytics-store/fetch/types";
import {
  SMOKE_CHECKS,
  classifySmokeError,
  formatSmokeReport,
  parseSmokeArgs,
  redactSecrets,
  smokeDay,
  smokeExitCode,
  summarizeResult,
  type SmokeOutcome,
} from "@/lib/analytics-store/smoke";

describe("parseSmokeArgs", () => {
  it("reads --client and --day", () => {
    expect(parseSmokeArgs(["--client", "ck123", "--day", "2026-11-30"])).toEqual({ clientId: "ck123", day: "2026-11-30", help: false });
    expect(parseSmokeArgs(["--client=ck9"])).toEqual({ clientId: "ck9", day: null, help: false });
    expect(parseSmokeArgs([])).toEqual({ clientId: null, day: null, help: false });
    expect(parseSmokeArgs(["--help"]).help).toBe(true);
  });

  it("rejects unknown flags, a missing value and a bad day", () => {
    expect(() => parseSmokeArgs(["--load"])).toThrow(/unknown/i);
    expect(() => parseSmokeArgs(["--client"])).toThrow(/--client/);
    expect(() => parseSmokeArgs(["--day", "30/11/2026"])).toThrow(/--day/);
  });
});

describe("SMOKE_CHECKS", () => {
  it("covers GSC, GA4, Ads, LSA and GBP with their fetchers", () => {
    expect(SMOKE_CHECKS.map((c) => [c.label, c.kind, c.fetcher])).toEqual([
      ["GSC", "GOOGLE_GSC", "gsc"],
      ["GA4", "GOOGLE_GA", "ga4"],
      ["ADS", "GOOGLE_ADS", "ads"],
      ["LSA", "GOOGLE_ADS", "lsa"],
      ["GBP", "GOOGLE_GBP", "gbp"],
    ]);
  });
});

describe("smokeDay", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  it("uses the fetcher's finality lag in the source's day (GSC in Pacific Time)", () => {
    expect(smokeDay(now, { kind: "GOOGLE_GSC", timeZone: null }, "gsc")).toBe("2026-11-30");
    expect(smokeDay(now, { kind: "GOOGLE_GA", timeZone: "America/New_York" }, "ga4")).toBe("2026-12-02");
    expect(smokeDay(now, { kind: "GOOGLE_ADS", timeZone: "UTC" }, "ads")).toBe("2026-12-02");
  });
  it("takes GBP a few days back (its daily metrics arrive late)", () => {
    expect(smokeDay(now, { kind: "GOOGLE_GBP", timeZone: "UTC" }, "gbp")).toBe("2026-11-28");
  });
  it("honours an explicit day", () => {
    expect(smokeDay(now, { kind: "GOOGLE_GBP", timeZone: "UTC" }, "gbp", "2026-10-01")).toBe("2026-10-01");
  });
});

describe("summarizeResult", () => {
  it("counts rows and sums numeric totals per table, main table first", () => {
    const result = {
      table: "gsc_query_day",
      rows: [{ day: "2026-11-30", query: "a", clicks: 1 }, { day: "2026-11-30", query: "b", clicks: 2 }],
      totals: [{ day: "2026-11-30", clicks: 10, impressions: "250", ctr: 0.04, label: "x" }],
      flags: {},
      also: [{ table: "lsa_lead_message", rows: [], totals: [] }],
    } as unknown as FetchDayResult;
    expect(summarizeResult(result)).toEqual([
      { table: "gsc_query_day", rows: 2, totalsRows: 1, totals: { clicks: 10, impressions: "250", ctr: 0.04 } },
      { table: "lsa_lead_message", rows: 0, totalsRows: 0, totals: {} },
    ]);
  });

  it("sums int64 strings exactly", () => {
    const result = {
      table: "ads_day",
      rows: [],
      totals: [{ day: "2026-11-30", cost_micros: "9007199254740993" }, { day: "2026-12-01", cost_micros: "2" }],
      flags: {},
    } as unknown as FetchDayResult;
    expect(summarizeResult(result)[0].totals).toEqual({ cost_micros: "9007199254740995" });
  });
});

describe("classifySmokeError", () => {
  it("flags an unexpected response shape", () => {
    expect(classifySmokeError(new UnexpectedShapeError("Search Console", "no rows"))).toEqual({
      status: "shape_fail",
      message: "unexpected response shape from Search Console: no rows",
    });
  });
  it("calls login refusals login problems, not shape failures", () => {
    expect(classifySmokeError(new ClientLoginError("not_connected", "GOOGLE_GSC", null)).status).toBe("login");
    expect(classifySmokeError(new SourceLoginError("broken", "CALLRAIL")).status).toBe("login");
  });
  it("redacts anything that looks like a secret in other errors", () => {
    const out = classifySmokeError(new FetchHttpError(401, "GA4", "Bearer ya29.a0AfH6SMBxyzxyzxyzxyzxyzxyz invalid"));
    expect(out.status).toBe("error");
    expect(out.message).not.toMatch(/ya29/);
    expect(out.message).toMatch(/GA4 returned 401/);
  });
});

describe("redactSecrets", () => {
  it("masks bearer tokens, Google tokens, key/token params and long opaque strings", () => {
    const s = redactSecrets(
      "Authorization: Bearer abc.def.ghi ya29.A0ARrdaM-xyz 1//0gLongRefreshTokenValue1234567890 ?key=AIzaSyD-123456789012345678901234567 access_token=zzz refresh_token: \"yyy\" sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
    );
    for (const leaked of ["abc.def.ghi", "ya29.A0", "1//0g", "AIzaSy", "zzz", "yyy", "sk-ant"]) expect(s).not.toContain(leaked);
  });
  it("keeps ordinary text", () => {
    expect(redactSecrets("Search Console returned 403: User does not have sufficient permission")).toBe(
      "Search Console returned 403: User does not have sufficient permission",
    );
  });
});

describe("smokeExitCode and report", () => {
  const ok: SmokeOutcome = { label: "GSC", status: "ok", client: "Acme (c1)", sourceId: 1, externalId: "sc-domain:acme.com", day: "2026-11-30", tables: [{ table: "gsc_day", rows: 3, totalsRows: 1, totals: { clicks: 5 } }] };
  const none: SmokeOutcome = { label: "LSA", status: "no_source" };
  const shape: SmokeOutcome = { label: "GBP", status: "shape_fail", client: "Acme (c1)", sourceId: 2, externalId: "123", day: "2026-11-28", message: "unexpected response shape from Business Profile Performance: x" };
  const login: SmokeOutcome = { label: "GA4", status: "login", client: "Acme (c1)", sourceId: 3, externalId: "999", day: "2026-12-02", message: "No usable GOOGLE_GA login (not_connected)" };

  it("is 1 on any shape failure, 2 when a check could not fetch, else 0", () => {
    expect(smokeExitCode([ok, none])).toBe(0);
    expect(smokeExitCode([ok, login])).toBe(2);
    expect(smokeExitCode([ok, login, shape])).toBe(1);
  });

  it("is 2 when nothing was checked (no connected source of any kind)", () => {
    expect(smokeExitCode([none, { label: "GSC", status: "no_source" }])).toBe(2);
  });

  it("prints the shape check, row counts and totals per source, and warns on all-zero days", () => {
    const zero: SmokeOutcome = { ...ok, label: "ADS", tables: [{ table: "ads_day", rows: 0, totalsRows: 1, totals: { clicks: 0, cost_micros: "0" } }] };
    const text = formatSmokeReport([ok, zero, none, shape]);
    expect(text).toMatch(/GSC.*shape check: pass/);
    expect(text).toMatch(/gsc_day: 3 rows, 1 totals rows; totals clicks=5/);
    expect(text).toMatch(/ADS[\s\S]*all zero/i);
    expect(text).toMatch(/LSA.*no source/i);
    expect(text).toMatch(/GBP.*shape check: FAIL/);
    expect(text).toMatch(/unexpected response shape from Business Profile Performance/);
  });
});
