/**
 * @jest-environment node
 */
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { acceptGbpInvitation, listGbpInvitations } from "@/lib/gbp/invitations";

const json = (body: unknown, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const realFetch = global.fetch;
const realMode = process.env.OUTBOUND_MODE;
afterEach(() => {
  global.fetch = realFetch;
  if (realMode === undefined) delete process.env.OUTBOUND_MODE;
  else process.env.OUTBOUND_MODE = realMode;
});

describe("GBP invitations", () => {
  it("lists invitations across two accounts", async () => {
    const fetchMock = jest.fn(async (url: string) => {
      if (url.endsWith("/v1/accounts")) return json({ accounts: [{ name: "accounts/1" }, { name: "accounts/2" }] });
      if (url.includes("/v1/accounts/1/invitations"))
        return json({ invitations: [{ name: "accounts/1/invitations/a", role: "OWNER", targetLocation: { locationName: "Acme Plumbing", address: { postalCode: "1" } } }] });
      if (url.includes("/v1/accounts/2/invitations"))
        return json({ invitations: [{ name: "accounts/2/invitations/b", role: "MANAGER", targetAccount: { accountName: "Beta Co" } }] });
      return json({}, 404);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    const r = await listGbpInvitations("tok");
    expect(r).toEqual([
      { name: "accounts/1/invitations/a", targetTitle: "Acme Plumbing", targetWebsite: null, role: "OWNER" },
      { name: "accounts/2/invitations/b", targetTitle: "Beta Co", targetWebsite: null, role: "MANAGER" },
    ]);
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]).toMatchObject({ headers: { Authorization: "Bearer tok" } });
    // Every Google call carries a timeout, so a hung request can't hold a check forever.
    for (const call of fetchMock.mock.calls as unknown as [string, RequestInit][]) expect(call[1].signal).toBeInstanceOf(AbortSignal);
  });

  it("accept is refused when OUTBOUND_MODE=off and fetch is not called", async () => {
    process.env.OUTBOUND_MODE = "off";
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(acceptGbpInvitation("tok", "accounts/1/invitations/a")).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accept posts to <name>:accept when OUTBOUND_MODE=live", async () => {
    process.env.OUTBOUND_MODE = "live";
    const fetchMock = jest.fn(async () => json({}));
    global.fetch = fetchMock as unknown as typeof fetch;
    await acceptGbpInvitation("tok", "accounts/1/invitations/a");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://mybusinessaccountmanagement.googleapis.com/v1/accounts/1/invitations/a:accept");
    expect(init.method).toBe("POST");
  });
});
