/**
 * @jest-environment node
 */
import { __testHelpers } from "../whapi";

// The token always comes from an agency's WHATSAPP connection (Task B0); there
// is no env or singleton-row token any more.


const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  global.fetch = jest.fn() as unknown as typeof fetch;
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe("WhapiClient.sendTextToGroup", () => {
  it("posts to the send-text endpoint with bearer token + JSON body", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: { id: "wa-msg-1" } }),
    });

    const client = await __testHelpers.makeClient("stored-token");
    const result = await client.sendTextToGroup({ groupJid: "12345@g.us", body: "hi" });

    expect(result).toEqual({ messageId: "wa-msg-1" });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toMatch(/messages\/text$/);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer stored-token");
    expect(JSON.parse(init.body)).toEqual({ to: "12345@g.us", body: "hi" });
  });

  it("throws when the API returns non-2xx", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => "internal error",
    });

    const client = await __testHelpers.makeClient("stored-token");
    await expect(
      client.sendTextToGroup({ groupJid: "12345@g.us", body: "hi" })
    ).rejects.toThrow(/500/);
  });

  it("throws when no token is given (never falls back to a server setting)", async () => {
    await expect(__testHelpers.makeClient("")).rejects.toThrow(/token missing/i);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
