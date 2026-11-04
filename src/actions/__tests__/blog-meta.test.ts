jest.mock("@/lib/agents/auth", () => ({ requireAdminOrManager: jest.fn(async () => ({ userId: "u1", role: "MANAGER" })) }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/meta/graph", () => ({ isMetaConfigured: jest.fn(() => true) }));
jest.mock("@/lib/meta/connection", () => ({
  getMetaConnection: jest.fn(),
  pendingPages: jest.fn(async () => []),
  saveMetaPage: jest.fn(),
  deleteMetaConnection: jest.fn(),
}));
jest.mock("@/lib/meta/share", () => ({
  ...jest.requireActual("@/lib/meta/share"),
  loadShareInputs: jest.fn(),
  captionsFor: jest.fn(async () => ({ facebook: "FB caption", instagram: "IG caption" })),
  shareReel: jest.fn(async () => ({ ok: true, url: "https://www.facebook.com/reel/1", processing: false })),
  reconcileInstagramShares: jest.fn(async () => undefined),
}));

import { requireAdminOrManager } from "@/lib/agents/auth";
import { deleteMetaConnection, getMetaConnection, pendingPages, saveMetaPage } from "@/lib/meta/connection";
import { loadShareInputs, reconcileInstagramShares, shareReel } from "@/lib/meta/share";
import { disconnectMeta, getMetaConnectionView, getPostReelShares, pickMetaPage, sharePostReel } from "@/actions/blog-meta";

const conn = {
  id: "m1",
  clientAccountId: "c1",
  pageId: "p1",
  pageName: "Acme",
  pagePicture: null,
  pageTokenEnc: "SECRET-PAGE-ENC",
  igUserId: "ig1",
  igUsername: "acme",
  userTokenEnc: null,
  lastError: null,
};
const pages = [
  { id: "p1", name: "Acme", picture: null, accessToken: "SECRET-PT-1", igUserId: "ig1", igUsername: "acme" },
  { id: "p2", name: "Other", picture: "u", accessToken: "SECRET-PT-2", igUserId: null, igUsername: null },
];

beforeEach(() => {
  jest.clearAllMocks();
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u1", role: "MANAGER" });
});

test("getMetaConnectionView never includes a token", async () => {
  (getMetaConnection as jest.Mock).mockResolvedValue(conn);
  const v = await getMetaConnectionView("c1");
  expect(v).toMatchObject({ configured: true, state: "connected", pageName: "Acme", igUsername: "acme", broken: false });
  const s = JSON.stringify(v);
  expect(s).not.toMatch(/pageTokenEnc|userTokenEnc|SECRET/);
});

test("pick state lists pending pages without tokens", async () => {
  (getMetaConnection as jest.Mock).mockResolvedValue({ ...conn, pageId: null, pageTokenEnc: null, userTokenEnc: "SECRET-U" });
  (pendingPages as jest.Mock).mockResolvedValue(pages);
  const v = await getMetaConnectionView("c1");
  expect(v.state).toBe("pick");
  if (v.state !== "pick") return;
  expect(v.pages).toHaveLength(2);
  expect(JSON.stringify(v)).not.toMatch(/SECRET|accessToken/);
});

test("pickMetaPage refuses a page not in the pending list", async () => {
  (pendingPages as jest.Mock).mockResolvedValue(pages);
  await expect(pickMetaPage("c1", "p9")).resolves.toMatchObject({ ok: false });
  expect(saveMetaPage).not.toHaveBeenCalled();
  await expect(pickMetaPage("c1", "p2")).resolves.toEqual({ ok: true });
  expect(saveMetaPage).toHaveBeenCalledWith("c1", "u1", pages[1]);
});

test("disconnectMeta lets a MEMBER disconnect", async () => {
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u2", role: "MEMBER" });
  await expect(disconnectMeta("c1")).resolves.toEqual({ ok: true });
  expect(deleteMetaConnection).toHaveBeenCalledWith("c1");
});

test("pickMetaPage lets a MEMBER pick the page", async () => {
  (requireAdminOrManager as jest.Mock).mockResolvedValue({ userId: "u2", role: "MEMBER" });
  (pendingPages as jest.Mock).mockResolvedValue(pages);
  await expect(pickMetaPage("c1", "p2")).resolves.toEqual({ ok: true });
  expect(saveMetaPage).toHaveBeenCalledWith("c1", "u2", pages[1]);
});

test("getPostReelShares returns FACEBOOK and INSTAGRAM rows and runs reconcile first", async () => {
  const order: string[] = [];
  (reconcileInstagramShares as jest.Mock).mockImplementation(async () => void order.push("reconcile"));
  (loadShareInputs as jest.Mock).mockImplementation(async () => {
    order.push("load");
    return {
      post: { id: "post1", wpUrl: "https://acme.com/p" },
      video: { id: "v1", status: "READY", driveFileId: "d1" },
      connection: conn,
      wpConfigured: true,
      shares: { FACEBOOK: null, INSTAGRAM: null },
    };
  });
  const rows = await getPostReelShares("post1");
  expect(order).toEqual(["reconcile", "load"]);
  expect(rows?.map((r) => r.channel)).toEqual(["FACEBOOK", "INSTAGRAM"]);
  expect(rows?.[0]).toMatchObject({ accountName: "Acme", preview: "FB caption", gate: { ok: true } });
  expect(rows?.[1]).toMatchObject({ accountName: "@acme", preview: "IG caption" });
});

test("a reconcile failure doesn't break the card", async () => {
  (reconcileInstagramShares as jest.Mock).mockRejectedValue(new Error("boom"));
  (loadShareInputs as jest.Mock).mockResolvedValue(null);
  const spy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  await expect(getPostReelShares("post1")).resolves.toBeNull();
  spy.mockRestore();
});

test("sharePostReel refuses a CLIENT", async () => {
  (requireAdminOrManager as jest.Mock).mockRejectedValue(new Error("Forbidden: internal team role required"));
  await expect(sharePostReel("post1", "FACEBOOK")).rejects.toThrow(/Forbidden/);
  expect(shareReel).not.toHaveBeenCalled();
});

test("sharePostReel passes the team member as approver", async () => {
  await sharePostReel("post1", "INSTAGRAM");
  expect(shareReel).toHaveBeenCalledWith("post1", "INSTAGRAM", "u1");
});
