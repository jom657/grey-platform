/**
 * @jest-environment node
 */
import { __testHelpers } from "../whapi";

// Mock prisma — token lookup must not hit the DB
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    whatsappConnection: {
      findUnique: jest.fn(),
    },
  },
}));

// Mock crypto — return the encoded value verbatim as decrypted
jest.mock("@/lib/agents/security/crypto", () => ({
  decryptKey: (enc: string) => `decrypted-${enc}`,
}));

import prisma from "@/lib/prisma";
const findUnique = prisma.whatsappConnection.findUnique as jest.Mock;

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  findUnique.mockReset();
  global.fetch = jest.fn() as unknown as typeof fetch;
  // Ensure env-based token does not bypass DB lookup in tests
  delete process.env.WHAPI_API_TOKEN;
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe("WhapiClient.sendTextToGroup", () => {
  it("posts to the send-text endpoint with bearer token + JSON body", async () => {
    findUnique.mockResolvedValue({ whapiTokenEnc: "stored-token" });
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: { id: "wa-msg-1" } }),
    });

    const client = await __testHelpers.makeClient();
    const result = await client.sendTextToGroup({ groupJid: "12345@g.us", body: "hi" });

    expect(result).toEqual({ messageId: "wa-msg-1" });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toMatch(/messages\/text$/);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer decrypted-stored-token");
    expect(JSON.parse(init.body)).toEqual({ to: "12345@g.us", body: "hi" });
  });

  it("throws when the API returns non-2xx", async () => {
    findUnique.mockResolvedValue({ whapiTokenEnc: "stored-token" });
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => "internal error",
    });

    const client = await __testHelpers.makeClient();
    await expect(
      client.sendTextToGroup({ groupJid: "12345@g.us", body: "hi" })
    ).rejects.toThrow(/500/);
  });

  it("throws when no token is configured", async () => {
    findUnique.mockResolvedValue({ whapiTokenEnc: null });

    await expect(__testHelpers.makeClient()).rejects.toThrow(/not configured/i);
  });
});
