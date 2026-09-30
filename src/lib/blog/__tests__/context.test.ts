jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn() },
    blogTopic: { findFirst: jest.fn() },
    blogPost: { findMany: jest.fn() },
    photoAutomationConfig: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/config", () => ({
  ...jest.requireActual("@/lib/blog/config"),
  getOrCreateBlogConfig: jest.fn(),
}));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s, encryptKey: (s: string) => s }));
jest.mock("@/lib/wordpress/client", () => ({ wpListPosts: jest.fn() }));
jest.mock("@/lib/blog/topics", () => ({ suggestTopics: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ listImagesRecursive: jest.fn() }));

import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { wpListPosts } from "@/lib/wordpress/client";
import { suggestTopics } from "@/lib/blog/topics";
import { listImagesRecursive } from "@/lib/photos/drive";
import { buildBlogContext, siteDomain } from "@/lib/blog/context";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-10-05T18:00:00Z");
const cfg = {
  cadence: "MONTHLY",
  autoPublish: false,
  nextDueAt: null,
  channels: ["GBP", "X"],
  wpSiteUrl: "https://acme.com",
  wpUsername: "u",
  wpAppPasswordEnc: "x",
};

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Acme Air",
    website: "https://www.acme.com/",
    services: "AC Repair, Duct Cleaning",
    serviceArea: "Tampa, FL; Brandon, FL",
    magnetClientId: 7,
  });
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue(cfg);
  db.blogTopic.findFirst.mockResolvedValue(null);
  db.blogPost.findMany.mockResolvedValue([{ title: "Old", wpUrl: "https://acme.com/old/" }]);
  (wpListPosts as jest.Mock).mockResolvedValue([{ title: "Hello", url: "https://acme.com/hello/", slug: "hello", id: 1 }]);
  (suggestTopics as jest.Mock).mockResolvedValue([{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }]);
  db.photoAutomationConfig.findUnique.mockResolvedValue({ optimizedFolderId: "opt" });
  (listImagesRecursive as jest.Mock).mockResolvedValue([{ id: "f1", name: "acme_ac-repair_tampa-fl_01.jpg" }]);
});

it("siteDomain strips scheme, www and path", () => {
  expect(siteDomain("https://www.acme.com/about")).toBe("acme.com");
  expect(siteDomain("acme.com")).toBe("acme.com");
  expect(siteDomain(null)).toBeNull();
});

it("returns NOT_DUE when nextDueAt is in the future", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, nextDueAt: new Date("2026-10-20T00:00:00Z") });
  expect((await buildBlogContext("cla", now)).blocked).toBe("NOT_DUE");
});

it("works without WordPress (posts stay in MagnetOS, no WP post list)", async () => {
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, wpAppPasswordEnc: null });
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.wordpressConfigured).toBe(false);
  expect(wpListPosts).not.toHaveBeenCalled();
});

it("a fresh manual request bypasses NOT_DUE; a stale one doesn't", async () => {
  const future = new Date("2026-10-20T00:00:00Z");
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, nextDueAt: future, manualRequestedAt: new Date(now.getTime() - 60_000) });
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.manual).toBe(true);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ ...cfg, nextDueAt: future, manualRequestedAt: new Date(now.getTime() - 2 * 3_600_000) });
  expect((await buildBlogContext("cla", now)).blocked).toBe("NOT_DUE");
});

it("builds the full context with agent suggestions", async () => {
  const c = await buildBlogContext("cla", now);
  expect(c.blocked).toBeNull();
  expect(c.domain).toBe("acme.com");
  expect(c.services).toEqual(["AC Repair", "Duct Cleaning"]);
  expect(c.areas).toEqual(["Tampa, FL", "Brandon, FL"]);
  expect(c.topic).toEqual({
    source: "AGENT",
    suggestions: [{ keyword: "ac repair tampa", impressions: 0, position: 0, source: "SERVICE_CITY" }],
  });
  expect(c.recentPosts).toEqual([
    { title: "Hello", url: "https://acme.com/hello/" },
    { title: "Old", url: "https://acme.com/old/" },
  ]);
  expect(c.photos).toEqual([{ driveFileId: "f1", name: "acme_ac-repair_tampa-fl_01.jpg" }]);
  expect(c.channels).toEqual([
    { channel: "GBP", maxChars: 1500 },
    { channel: "X", maxChars: 280 },
  ]);
});

it("uses the oldest queued topic first", async () => {
  db.blogTopic.findFirst.mockResolvedValue({ id: "t1", topic: "Spring tune-ups", keyword: "ac tune up", notes: null });
  const c = await buildBlogContext("cla", now);
  expect(c.topic).toEqual({ source: "QUEUED", id: "t1", topic: "Spring tune-ups", keyword: "ac tune up", notes: null });
  expect(suggestTopics).not.toHaveBeenCalled();
});
