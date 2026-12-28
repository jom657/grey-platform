const lookup: jest.Mock = jest.fn(async () => [{ address: "93.184.216.34", family: 4 }]);
jest.mock("node:dns/promises", () => ({ lookup: (...a: unknown[]) => lookup(...a) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { findUnique: jest.fn(), create: jest.fn() },
    photoAutomationConfig: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({
  encryptKey: (s: string) => `enc(${s})`,
  decryptKey: (s: string) => s.replace(/^enc\((.*)\)$/, "$1"),
}));

const contentBlock = jest.fn().mockResolvedValue(null);
jest.mock("@/lib/blog/content-feature", () => ({ contentFeatureBlock: (...a: unknown[]) => contentBlock(...a) }));
import prisma from "@/lib/prisma";
import { advanceDue, isDue, buildBlogConfigPatch, BlogConfigError, getBlogWpCreds, getOrCreateBlogConfig } from "@/lib/blog/config";

const db = prisma as unknown as {
  blogAutomationConfig: { findUnique: jest.Mock; create: jest.Mock };
  photoAutomationConfig: { findUnique: jest.Mock };
};

describe("advanceDue", () => {
  const d = new Date("2026-10-05T18:00:00Z");
  it("adds 7 / 14 days and one calendar month", () => {
    expect(advanceDue(d, "WEEKLY").toISOString()).toBe("2026-10-12T18:00:00.000Z");
    expect(advanceDue(d, "BIWEEKLY").toISOString()).toBe("2026-10-19T18:00:00.000Z");
    expect(advanceDue(d, "MONTHLY").toISOString()).toBe("2026-11-05T18:00:00.000Z");
  });
  it("subtracts a grace so a weekly cron never drifts a week late", () => {
    expect(advanceDue(d, "WEEKLY", { graceHours: 12 }).toISOString()).toBe("2026-10-12T06:00:00.000Z");
  });
});

it("isDue: null or past is due", () => {
  const now = new Date("2026-10-05T00:00:00Z");
  expect(isDue(null, now)).toBe(true);
  expect(isDue(new Date("2026-10-04T00:00:00Z"), now)).toBe(true);
  expect(isDue(new Date("2026-10-06T00:00:00Z"), now)).toBe(false);
});

describe("buildBlogConfigPatch", () => {
  it("validates url, channels, and encrypts the password", () => {
    const p = buildBlogConfigPatch({
      cadence: "WEEKLY",
      autoPublish: true,
      channels: ["GBP", "FACEBOOK"],
      wpSiteUrl: "https://acme.com/",
      wpUsername: " bob ",
      wpAppPassword: "abcd efgh",
      wpCategoryId: 7,
    });
    expect(p).toEqual({
      cadence: "WEEKLY",
      autoPublish: true,
      channels: ["GBP", "FACEBOOK"],
      wpSiteUrl: "https://acme.com",
      wpUsername: "bob",
      wpAppPasswordEnc: "enc(abcd efgh)",
      wpCategoryId: 7,
    });
  });
  it("rejects http and unknown channels", () => {
    expect(() => buildBlogConfigPatch({ wpSiteUrl: "http://x.com" })).toThrow(BlogConfigError);
    expect(() => buildBlogConfigPatch({ channels: ["MYSPACE" as never] })).toThrow(BlogConfigError);
  });
  it("clears the due date on makeDueNow", () => {
    expect(buildBlogConfigPatch({ makeDueNow: true })).toEqual({ nextDueAt: null });
  });
});

it("getBlogWpCreds needs all three fields", () => {
  expect(getBlogWpCreds({ wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: null })).toBeNull();
  expect(getBlogWpCreds({ wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: "enc(p)" })).toEqual({
    siteUrl: "https://a.com",
    username: "u",
    appPassword: "p",
  });
});

it("getOrCreateBlogConfig pre-fills WordPress from Photo settings once", async () => {
  db.blogAutomationConfig.findUnique.mockResolvedValue(null);
  db.photoAutomationConfig.findUnique.mockResolvedValue({ wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: "enc(p)" });
  db.blogAutomationConfig.create.mockImplementation(({ data }) => Promise.resolve({ id: "b1", ...data }));
  const c = await getOrCreateBlogConfig("cla");
  expect(db.blogAutomationConfig.create).toHaveBeenCalledWith({
    data: { clientAccountId: "cla", wpSiteUrl: "https://a.com", wpUsername: "u", wpAppPasswordEnc: "enc(p)" },
  });
  expect(c.id).toBe("b1");
});

describe("twice weekly + local areas", () => {
  it("TWICE_WEEKLY: a Monday claim is due again before Thursday's run", () => {
    const mon = new Date("2026-11-02T10:05:00Z"); // Mon 18:05 PHT
    const next = advanceDue(mon, "TWICE_WEEKLY", { graceHours: 12 });
    expect(next.getTime()).toBeLessThanOrEqual(new Date("2026-11-05T10:00:00Z").getTime());
    expect(next.getTime()).toBeGreaterThan(mon.getTime());
  });
  it("TWICE_WEEKLY: a Thursday claim is due again before Monday's run", () => {
    const thu = new Date("2026-11-05T10:05:00Z");
    expect(advanceDue(thu, "TWICE_WEEKLY", { graceHours: 12 }).getTime()).toBeLessThanOrEqual(
      new Date("2026-11-09T10:00:00Z").getTime()
    );
  });
  it("accepts TWICE_WEEKLY and cleans localAreas", () => {
    expect(
      buildBlogConfigPatch({ cadence: "TWICE_WEEKLY", localAreas: [" Hyde Park ", "", "hyde park", "Seminole Heights"] })
    ).toMatchObject({ cadence: "TWICE_WEEKLY", localAreas: ["Hyde Park", "Seminole Heights"] });
  });
  it("rejects more than 40 local areas", () => {
    expect(() => buildBlogConfigPatch({ localAreas: Array.from({ length: 41 }, (_, i) => `A${i}`) })).toThrow(BlogConfigError);
  });
});

describe("updateBlogConfigWith", () => {
  const { updateBlogConfigWith, BLOG_AGENCY_FIELDS, BLOG_TEAM_FIELDS } = jest.requireActual("@/lib/blog/config") as typeof import("@/lib/blog/config");
  function makeDb() {
    return {
      clientAccount: { findFirst: jest.fn().mockResolvedValue({ id: "c1" }) },
      blogAutomationConfig: {
        findFirst: jest.fn().mockResolvedValue({ id: "cfg" }),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
  }
  beforeEach(() => contentBlock.mockClear());
  const updateData = (d: ReturnType<typeof makeDb>) => d.blogAutomationConfig.updateMany.mock.calls[0][0].data;

  it("never stores a whitespace-only password: blank means keep", async () => {
    const d = makeDb();
    expect(await updateBlogConfigWith(d as never, "c1", { autoPublish: true, wpAppPassword: "   " }, BLOG_AGENCY_FIELDS)).toEqual({ ok: true });
    expect(updateData(d)).toEqual({ autoPublish: true });
    const d2 = makeDb();
    await updateBlogConfigWith(d2 as never, "c1", { wpAppPassword: "" }, BLOG_AGENCY_FIELDS);
    expect(updateData(d2)).not.toHaveProperty("wpAppPasswordEnc");
  });
  it("null still clears the password", async () => {
    const d = makeDb();
    await updateBlogConfigWith(d as never, "c1", { wpAppPassword: null }, BLOG_AGENCY_FIELDS);
    expect(updateData(d)).toEqual({ wpAppPasswordEnc: null });
  });
  it("writes only if the site is still the one it read", async () => {
    const d = makeDb();
    d.blogAutomationConfig.findFirst.mockResolvedValue({ id: "cfg", wpSiteUrl: "https://client.com", wpUsername: "a", wpAppPasswordEnc: "enc(p)" });
    await updateBlogConfigWith(d as never, "c1", { autoPublish: true }, BLOG_AGENCY_FIELDS);
    expect(d.blogAutomationConfig.updateMany.mock.calls[0][0].where).toEqual({ clientAccountId: "c1", wpSiteUrl: "https://client.com" });
    expect(d.blogAutomationConfig.update).not.toHaveBeenCalled();
  });
  it("loses cleanly when the site changed between the read and the write", async () => {
    const d = makeDb();
    d.blogAutomationConfig.findFirst.mockResolvedValue({ id: "cfg", wpSiteUrl: "https://client.com", wpUsername: "a", wpAppPasswordEnc: "enc(p)" });
    d.blogAutomationConfig.updateMany.mockResolvedValue({ count: 0 });
    expect(await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "https://client.com/", wpAppPassword: "x" }, BLOG_AGENCY_FIELDS)).toEqual({ ok: false, error: "Already handled" });
  });
  it("a new row is written on the condition that it still has no site", async () => {
    const d = makeDb();
    d.blogAutomationConfig.findFirst.mockResolvedValue(null);
    await updateBlogConfigWith(d as never, "c1", { autoPublish: true }, BLOG_AGENCY_FIELDS);
    expect(d.blogAutomationConfig.updateMany.mock.calls[0][0].where).toEqual({ clientAccountId: "c1", wpSiteUrl: null });
  });
  it("a row created by someone else meanwhile is not an error", async () => {
    const d = makeDb();
    d.blogAutomationConfig.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "cfg", wpSiteUrl: null });
    d.blogAutomationConfig.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    expect(await updateBlogConfigWith(d as never, "c1", { autoPublish: true }, BLOG_AGENCY_FIELDS)).toEqual({ ok: true });
  });

  it("drops cadence from an agency patch and never returns the WordPress password", async () => {
    const d = makeDb();
    const r = await updateBlogConfigWith(d as never, "c1", { cadence: "WEEKLY", autoPublish: true, wpAppPassword: "s3cret" }, BLOG_AGENCY_FIELDS);
    expect(r).toEqual({ ok: true });
    expect(updateData(d)).toEqual({ autoPublish: true, wpAppPasswordEnc: expect.any(String) });
    expect(JSON.stringify(r)).not.toContain("s3cret");
  });
  it("lets the team change cadence and make a post due now", async () => {
    const d = makeDb();
    await updateBlogConfigWith(d as never, "c1", { cadence: "WEEKLY", makeDueNow: true }, BLOG_TEAM_FIELDS);
    expect(updateData(d)).toEqual({ cadence: "WEEKLY", nextDueAt: null });
  });
  it("saves location and seoSheetId", async () => {
    const d = makeDb();
    await updateBlogConfigWith(d as never, "c1", { location: " Tampa,Florida,United States ", seoSheetId: " sheet1 " }, BLOG_AGENCY_FIELDS);
    expect(updateData(d)).toEqual({ location: "Tampa,Florida,United States", seoSheetId: "sheet1" });
    const d2 = makeDb();
    await updateBlogConfigWith(d2 as never, "c1", { location: "", seoSheetId: null }, BLOG_AGENCY_FIELDS);
    expect(updateData(d2)).toEqual({ location: null, seoSheetId: null });
  });
  it("is Not found for a client the db cannot see, before any feature lookup", async () => {
    const d = makeDb();
    d.clientAccount.findFirst.mockResolvedValue(null);
    expect(await updateBlogConfigWith(d as never, "x", { autoPublish: true }, BLOG_AGENCY_FIELDS)).toEqual({ ok: false, error: "Not found" });
    expect(contentBlock).not.toHaveBeenCalled();
    expect(d.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
  });
  it("creates the row first when missing and turns a config error into a message", async () => {
    const d = makeDb();
    d.blogAutomationConfig.findFirst.mockResolvedValue(null);
    await updateBlogConfigWith(d as never, "c1", { autoPublish: true }, BLOG_AGENCY_FIELDS);
    expect(d.blogAutomationConfig.create).toHaveBeenCalledWith({ data: { clientAccountId: "c1" } });
    const r = await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "http://x.com" }, BLOG_AGENCY_FIELDS);
    expect(r).toEqual({ ok: false, error: "WordPress URL must start with https://" });
  });
  describe("a new WordPress site drops the saved login (team fields too)", () => {
    const stored = { id: "cfg", wpSiteUrl: "https://client.com", wpUsername: "admin", wpAppPasswordEnc: "enc(old)" };
    const withStored = () => {
      const d = makeDb();
      d.blogAutomationConfig.findFirst.mockResolvedValue(stored);
      return d;
    };
    it("another site with no password clears the password and the username", async () => {
      const d = withStored();
      await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "https://attacker.example" }, BLOG_TEAM_FIELDS);
      expect(updateData(d)).toEqual({ wpSiteUrl: "https://attacker.example", wpUsername: null, wpAppPasswordEnc: null });
    });
    it("another site keeps a username given with it, still clearing the password", async () => {
      const d = withStored();
      await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "https://new.example", wpUsername: "ed" }, BLOG_AGENCY_FIELDS);
      expect(updateData(d)).toEqual({ wpSiteUrl: "https://new.example", wpUsername: "ed", wpAppPasswordEnc: null });
    });
    it("another site with a typed password stores the new one", async () => {
      const d = withStored();
      await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "https://new.example", wpUsername: "ed", wpAppPassword: "newpass" }, BLOG_TEAM_FIELDS);
      expect(updateData(d)).toEqual({ wpSiteUrl: "https://new.example", wpUsername: "ed", wpAppPasswordEnc: "enc(newpass)" });
    });
    it("the same site in another form keeps both", async () => {
      const d = withStored();
      await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "https://CLIENT.com/" }, BLOG_TEAM_FIELDS);
      expect(updateData(d)).toEqual({ wpSiteUrl: "https://CLIENT.com" });
    });
    it("an empty site clears the password", async () => {
      const d = withStored();
      await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "" }, BLOG_TEAM_FIELDS);
      expect(updateData(d)).toEqual({ wpSiteUrl: null, wpUsername: null, wpAppPasswordEnc: null });
    });
  });
  it("refuses when Content is off", async () => {
    contentBlock.mockResolvedValueOnce("Content is off");
    const d = makeDb();
    expect(await updateBlogConfigWith(d as never, "c1", { autoPublish: true }, BLOG_AGENCY_FIELDS)).toEqual({ ok: false, error: "Content is off" });
  });
});

describe("the WordPress address must be a public website", () => {
  const { updateBlogConfigWith, BLOG_AGENCY_FIELDS } = jest.requireActual("@/lib/blog/config") as typeof import("@/lib/blog/config");
  const REFUSED = { ok: false, error: "That address can't be used. Enter the website's public address, like https://example.com" };

  it.each(["https://127.0.0.1", "https://localhost", "https://10.0.0.5", "https://169.254.169.254", "https://redis.railway.internal", "https://acme.com:6379"])(
    "buildBlogConfigPatch refuses %s",
    (wpSiteUrl) => {
      expect(() => buildBlogConfigPatch({ wpSiteUrl })).toThrow(new BlogConfigError(REFUSED.error));
    },
  );

  it("saving refuses a public name that points inside, and writes nothing", async () => {
    const updateMany = jest.fn();
    const d = {
      clientAccount: { findFirst: jest.fn().mockResolvedValue({ id: "c1" }) },
      blogAutomationConfig: { findFirst: jest.fn().mockResolvedValue({ id: "cfg", wpSiteUrl: null }), create: jest.fn(), updateMany },
    };
    lookup.mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }]);
    expect(await updateBlogConfigWith(d as never, "c1", { wpSiteUrl: "https://inside.example" }, BLOG_AGENCY_FIELDS)).toEqual(REFUSED);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
