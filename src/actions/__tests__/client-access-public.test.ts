// The client's access page actions (token only, no login). The real resolveAccessLink runs on a
// mocked database; the row logic (items / verify) is mocked with an in-memory store per client.
import { createHash } from "crypto";
import type { AccessItemView } from "@/lib/client-access/items";

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

type Link = { id: string; clientAccountId: string; agencyId: string; revokedAt: Date | null; clientAccount: { agencyId: string; status: string } };
const links: Record<string, Link> = {
  [hash("tokA")]: { id: "lA", clientAccountId: "cA", agencyId: "A", revokedAt: null, clientAccount: { agencyId: "A", status: "ACTIVE" } },
  [hash("tokB")]: { id: "lB", clientAccountId: "cB", agencyId: "B", revokedAt: null, clientAccount: { agencyId: "B", status: "ACTIVE" } },
  [hash("tokRevoked")]: { id: "lR", clientAccountId: "cA", agencyId: "A", revokedAt: new Date("2026-12-01"), clientAccount: { agencyId: "A", status: "ACTIVE" } },
  [hash("tokArchived")]: { id: "lX", clientAccountId: "cX", agencyId: "A", revokedAt: null, clientAccount: { agencyId: "A", status: "CANCELLED" } },
};
const clients: Record<string, { businessName: string; agency: { brandName: string; logoUrl: string | null; accentColor: string | null } }> = {
  cA: { businessName: "Joe's Plumbing", agency: { brandName: "Acme Marketing", logoUrl: null, accentColor: "#0F6E6A" } },
  cB: { businessName: "Bob's Roofing", agency: { brandName: "Bright Agency", logoUrl: "https://b.example/logo.png", accentColor: null } },
};

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccessLink: {
      findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => links[where.tokenHash] ?? null),
      update: jest.fn(async () => ({})),
    },
    clientAccount: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => clients[where.id] ?? null) },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({ encryptKey: (s: string) => s, decryptKey: (s: string) => s }));

let ip = "1.1.1.1";
jest.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": `9.9.9.9, ${ip}` }) }));

const view = (item: AccessItemView["item"], state: AccessItemView["state"], extra: Partial<AccessItemView> = {}): AccessItemView => ({
  item,
  state,
  detail: null,
  target: item === "WORDPRESS" ? { item, kind: "email", email: "hello@acme.com" } : { item, kind: "email", email: "reports@acme.com", agencyLoginId: "L1" },
  doneAt: null,
  skippedByClient: false,
  adsCustomerId: null,
  ...extra,
} as AccessItemView);

let store: Record<string, AccessItemView[]> = {};
const touched: string[] = [];
function rows(agencyId: string | null, clientAccountId: string): AccessItemView[] {
  touched.push(`${agencyId ?? "-"}:${clientAccountId}`);
  return store[clientAccountId] ?? [];
}
const loadAccessItems = jest.fn(async (agencyId: string, clientAccountId: string) => rows(agencyId, clientAccountId));
const setItemSkipped = jest.fn(async (agencyId: string, clientAccountId: string, item: string, skipped: boolean) => {
  const r = rows(agencyId, clientAccountId).find((v) => v.item === item);
  if (r) r.state = skipped ? "SKIPPED" : "WAITING";
});
jest.mock("@/lib/client-access/items", () => ({ loadAccessItems, setItemSkipped }));
const checkAccess = jest.fn<Promise<AccessItemView[]>, [string, unknown?]>(async (clientAccountId) => rows(null, clientAccountId));
const submitAdsCustomerId = jest.fn(async (clientAccountId: string) => {
  rows(null, clientAccountId);
  return { ok: true, state: "WAITING" };
});
const submitWordPress = jest.fn(async (clientAccountId: string) => {
  rows(null, clientAccountId);
  return { ok: false, error: "That password didn't work" };
});
jest.mock("@/lib/client-access/verify", () => ({ checkAccess, submitAdsCustomerId, submitWordPress }));

import { checkAccessNow, getAccessPage, refreshAccessItems, skipAccessItem, submitAdsId, submitWordPressAccess } from "../client-access-public";
import { ACCESS_LIMITS, resetIntakeRateLimitForTests } from "@/lib/intake/rate-limit";

const NOT_ACTIVE = { ok: false, error: "This link is no longer active." };
const wp = { siteUrl: "joes.com", username: "joe", appPassword: "abcd efgh" };

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.REDIS_URL;
  resetIntakeRateLimitForTests();
  touched.length = 0;
  ip = "1.1.1.1";
  store = {
    cA: [view("GBP", "DONE"), view("GSC", "WAITING"), view("ADS", "WAITING"), view("WORDPRESS", "WAITING")],
    cB: [view("GBP", "WAITING"), view("GSC", "WAITING"), view("ADS", "WAITING"), view("WORDPRESS", "WAITING")],
  };
});

describe("client access page actions", () => {
  it("a token only reaches its own client", async () => {
    const page = await getAccessPage("tokA");
    expect(page).toMatchObject({ ok: true, agency: { name: "Acme Marketing", logoUrl: null, accent: "#0f6e6a" }, businessName: "Joe's Plumbing" });
    await refreshAccessItems("tokA");
    await checkAccessNow("tokA", "GSC");
    await skipAccessItem("tokA", "GSC", true);
    await skipAccessItem("tokA", "GSC", false);
    await submitAdsId("tokA", "123-456-7890");
    await submitWordPressAccess("tokA", wp);

    // Every row read or write was for client A (agency A), never client B.
    expect(touched.length).toBeGreaterThan(0);
    expect(touched.every((t) => t === "A:cA" || t === "-:cA")).toBe(true);
    for (const fn of [checkAccess, submitAdsCustomerId, submitWordPress]) {
      for (const call of fn.mock.calls) expect(call[0]).toBe("cA");
    }
    for (const call of setItemSkipped.mock.calls) expect(call.slice(0, 2)).toEqual(["A", "cA"]);
    expect(setItemSkipped).toHaveBeenCalledWith("A", "cA", "GSC", true, "client");
    expect(store.cB.every((v) => v.state === "WAITING")).toBe(true);
    expect(checkAccess).toHaveBeenCalledWith("cA", expect.objectContaining({ items: ["GSC"], force: true }));
  });

  it("an item the agency doesn't offer, or turned off, can't be skipped", async () => {
    store.cA = [view("GBP", "WAITING"), view("GSC", "OFF")];
    expect(await skipAccessItem("tokA", "WORDPRESS", true)).toMatchObject({ ok: false });
    expect(await skipAccessItem("tokA", "GSC", true)).toMatchObject({ ok: false });
    expect(await skipAccessItem("tokA", "NOPE" as never, true)).toMatchObject({ ok: false });
    expect(setItemSkipped).not.toHaveBeenCalled();
  });

  it.each(["tokRevoked", "tokArchived", "random-token-123", ""])(
    "revoked token, archived client and random token (%s) → \"This link is no longer active.\"",
    async (token) => {
      expect(await getAccessPage(token)).toEqual(NOT_ACTIVE);
      expect(await checkAccessNow(token, "GSC")).toEqual(NOT_ACTIVE);
      expect(await refreshAccessItems(token)).toEqual(NOT_ACTIVE);
      expect(await skipAccessItem(token, "GSC", true)).toEqual(NOT_ACTIVE);
      expect(await submitAdsId(token, "1234567890")).toEqual(NOT_ACTIVE);
      expect(await submitWordPressAccess(token, wp)).toEqual(NOT_ACTIVE);
      // No agency or client name, and no row touched.
      expect(touched).toEqual([]);
      for (const fn of [checkAccess, submitAdsCustomerId, submitWordPress, setItemSkipped, loadAccessItems]) expect(fn).not.toHaveBeenCalled();
    },
  );

  it("the page render reads stored rows only (no check, so no Google call)", async () => {
    const page = await getAccessPage("tokA");
    expect(page.ok).toBe(true);
    expect(checkAccess).not.toHaveBeenCalled();
    expect(loadAccessItems).toHaveBeenCalledWith("A", "cA");
  });

  it("refreshAccessItems runs the throttled check and returns the updated public items", async () => {
    checkAccess.mockImplementationOnce(async (clientAccountId: string) => {
      const r = rows(null, clientAccountId);
      r.find((v) => v.item === "GSC")!.state = "DONE";
      return r;
    });
    const res = await refreshAccessItems("tokA");
    expect(checkAccess).toHaveBeenCalledWith("cA");
    if (!res.ok) throw new Error("expected ok");
    expect(res.items.find((i) => i.item === "GSC")?.state).toBe("DONE");
    expect(JSON.stringify(res)).not.toContain("detail");
  });

  it("a check that fails or runs over its budget answers with the stored rows", async () => {
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    checkAccess.mockRejectedValueOnce(new Error("Google 500"));
    expect(await refreshAccessItems("tokA")).toMatchObject({ ok: true, items: expect.any(Array) });
    jest.useFakeTimers();
    try {
      checkAccess.mockImplementationOnce(() => new Promise(() => {}));
      const pending = refreshAccessItems("tokA");
      await jest.advanceTimersByTimeAsync(20_000);
      const res = await pending;
      if (!res.ok) throw new Error("expected ok");
      expect(res.items.map((i) => i.item)).toEqual(["GBP", "GSC", "ADS", "WORDPRESS"]);
    } finally {
      jest.useRealTimers();
      err.mockRestore();
    }
  });

  it("public items carry no detail or agency-only reason", async () => {
    store.cA = [
      view("GBP", "INVITE_PENDING", { detail: "Invite received: accept it in Business Profile" }),
      view("GSC", "PROBLEM", { detail: "Search Console login needs reconnecting" }),
      view("GA", "NEEDS_PICK", { detail: "More than one property matches: pick one on Data sources" }),
      view("ADS", "WAITING", { target: { item: "ADS", kind: "waiting", agencyReason: "Connect your Google Ads manager" } }),
      view("WORDPRESS", "OFF", { detail: "Turned off by the agency" }),
    ];
    const page = await getAccessPage("tokA");
    const json = JSON.stringify(page);
    for (const secret of ["Invite received", "needs reconnecting", "pick one on Data sources", "Connect your Google Ads manager", "Turned off", "agencyReason", "detail", "L1"]) {
      expect(json).not.toContain(secret);
    }
    if (!page.ok) throw new Error("expected ok");
    // OFF rows are not shown; PROBLEM reads as checking; invite / pick read as received.
    expect(page.items.map((i) => [i.item, i.state])).toEqual([["GBP", "RECEIVED"], ["GSC", "CHECKING"], ["GA", "RECEIVED"], ["ADS", "WAITING"]]);
    expect(page.items.find((i) => i.item === "GSC")?.note).toBe("We're checking this");
    expect(page.items.find((i) => i.item === "GBP")?.note).toBe("Received, your agency will confirm it");
    expect(page.items.find((i) => i.item === "ADS")).toMatchObject({ adsMode: null, ready: false, copyValue: null });
  });

  it("the \"owned by another client\" agency detail never reaches the page or the check answer", async () => {
    store.cA = [view("GSC", "WAITING", { detail: "Matches a property already on another client" })];
    const page = await getAccessPage("tokA");
    const check = await refreshAccessItems("tokA");
    for (const res of [page, check]) {
      expect(JSON.stringify(res)).not.toContain("another client");
      expect(res).toMatchObject({ ok: true, items: [expect.objectContaining({ item: "GSC", state: "WAITING", note: null })] });
    }
  });

  it("rate limit refuses after the limit", async () => {
    let last: Awaited<ReturnType<typeof getAccessPage>> | null = null;
    for (let i = 0; i < ACCESS_LIMITS.tokenIp.cap; i++) {
      last = await getAccessPage("tokA");
      expect(last.ok).toBe(true);
    }
    const before = touched.length;
    expect(await getAccessPage("tokA")).toEqual({ ok: false, error: "Too many tries. Wait a few minutes and try again." });
    expect(await checkAccessNow("tokA", "GSC")).toMatchObject({ ok: false, error: "Too many tries. Wait a few minutes and try again." });
    expect(touched.length).toBe(before);
    // Another visitor on the same link isn't locked out by this one.
    ip = "2.2.2.2";
    expect((await getAccessPage("tokA")).ok).toBe(true);
  });
});
