/**
 * @jest-environment node
 */
import { createHmac } from "crypto";
import { POST } from "../route";

jest.mock("@/lib/whatsapp/whapi-webhook-handler", () => ({
  handleWhapiEvent: jest.fn(async () => {}),
}));

import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";
const handleMock = handleWhapiEvent as jest.Mock;

function makeRequest(body: object, signature: string | null): Request {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (signature !== null) headers["X-Whapi-Signature"] = signature;
  return new Request("http://localhost/api/whatsapp/webhook", {
    method: "POST",
    headers,
    body: raw,
  });
}

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

describe("POST /api/whatsapp/webhook", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    handleMock.mockReset();
    process.env.WHATSAPP_PROVIDER = "whapi";
    process.env.WHAPI_WEBHOOK_SECRET = "test-secret";
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it("accepts unsigned webhook when WHAPI_WEBHOOK_SECRET is missing (no HMAC enforceable)", async () => {
    delete process.env.WHAPI_WEBHOOK_SECRET;
    const body = { event: "messages", messages: [{ id: "m1" }] };
    const req = makeRequest(body, null);
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleMock).toHaveBeenCalledWith(body);
  });

  it("returns 410 when WHATSAPP_PROVIDER != whapi", async () => {
    process.env.WHATSAPP_PROVIDER = "baileys";
    const body = { event: "messages" };
    const raw = JSON.stringify(body);
    const req = makeRequest(body, sign(raw, "test-secret"));
    const res = await POST(req);
    expect(res.status).toBe(410);
    expect(handleMock).not.toHaveBeenCalled();
  });

  it("accepts webhook with no signature header (Whapi tier without HMAC)", async () => {
    const body = { event: "messages", messages: [{ id: "m1" }] };
    const req = makeRequest(body, null);
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleMock).toHaveBeenCalledWith(body);
  });

  it("returns 401 when signature is wrong and secret is configured", async () => {
    const req = makeRequest({ event: "messages" }, "deadbeef");
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(handleMock).not.toHaveBeenCalled();
  });

  it("returns 200 and dispatches when signature is valid", async () => {
    const body = { event: "messages", messages: [{ id: "m1" }] };
    const raw = JSON.stringify(body);
    const req = makeRequest(body, sign(raw, "test-secret"));
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(handleMock).toHaveBeenCalledWith(body);
  });

  it("returns 200 even when handler throws (so Whapi does not retry on app errors)", async () => {
    handleMock.mockRejectedValueOnce(new Error("downstream"));
    const body = { event: "messages" };
    const raw = JSON.stringify(body);
    const req = makeRequest(body, sign(raw, "test-secret"));
    const res = await POST(req);
    // Whapi retries on 5xx — we don't want infinite retries on a poison
    // payload. Log + 200. Genuine outages (DB down) are picked up by
    // separate monitoring.
    expect(res.status).toBe(200);
  });
});
