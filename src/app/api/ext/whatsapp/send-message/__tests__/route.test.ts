/**
 * @jest-environment node
 */
jest.mock("@/lib/api-auth", () => ({
  validateApiKeyDetails: jest.fn(),
  unauthorizedResponse: () => new Response(null, { status: 401 }),
}));

jest.mock("@/lib/whatsapp/agent-send", () => ({
  sendViaAgentKey: jest.fn(),
}));

import { POST } from "../route";
import { validateApiKeyDetails } from "@/lib/api-auth";
import { sendViaAgentKey } from "@/lib/whatsapp/agent-send";

const authMock = validateApiKeyDetails as jest.Mock;
const sendMock = sendViaAgentKey as jest.Mock;

const API_KEY = {
  id: "k1",
  createdBy: { id: "u1", name: "Alice", email: "alice@x.com" },
};

function req(body: object, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/ext/whatsapp/send-message", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  authMock.mockReset();
  sendMock.mockReset();
});

describe("POST /api/ext/whatsapp/send-message", () => {
  it("returns 401 without valid bearer", async () => {
    authMock.mockResolvedValue(null);
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(401);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 400 with invalid JSON body", async () => {
    authMock.mockResolvedValue(API_KEY);
    const bad = new Request(
      "http://localhost/api/ext/whatsapp/send-message",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not json",
      }
    );
    const res = await POST(bad);
    expect(res.status).toBe(400);
  });

  it("returns 200 with ok payload on happy path", async () => {
    authMock.mockResolvedValue(API_KEY);
    sendMock.mockResolvedValue({
      ok: true,
      messageId: "m1",
      groupName: "Acme",
    });
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ok: true, messageId: "m1", groupName: "Acme" });
  });

  it("maps RATE_LIMIT → 429 and preserves retryAfterSec", async () => {
    authMock.mockResolvedValue(API_KEY);
    sendMock.mockResolvedValue({
      ok: false,
      error: "Rate limit: 3/min exceeded. Retry after 42s.",
      code: "RATE_LIMIT",
      retryAfterSec: 42,
    });
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.retryAfterSec).toBe(42);
  });

  it("maps NOT_FOUND / NO_GROUP / AMBIGUOUS / MISSING_TARGET / BAD_BODY / WRONG_PROVIDER → 400", async () => {
    authMock.mockResolvedValue(API_KEY);
    for (const code of [
      "NOT_FOUND",
      "NO_GROUP",
      "AMBIGUOUS",
      "MISSING_TARGET",
      "BAD_BODY",
      "WRONG_PROVIDER",
    ]) {
      sendMock.mockResolvedValue({ ok: false, error: "x", code });
      const res = await POST(req({ clientId: "cln1", body: "hi" }));
      expect(res.status).toBe(400);
    }
  });

  it("maps SEND_FAILED → 502", async () => {
    authMock.mockResolvedValue(API_KEY);
    sendMock.mockResolvedValue({
      ok: false,
      error: "Whapi 500",
      code: "SEND_FAILED",
    });
    const res = await POST(req({ clientId: "cln1", body: "hi" }));
    expect(res.status).toBe(502);
  });
});
