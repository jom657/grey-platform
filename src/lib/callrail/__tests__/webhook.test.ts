/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agencyConnection: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/agencies/connections", () => ({
  verifyWebhookToken: (id: string, t: string) => t === `good-${id}`,
}));
jest.mock("@/lib/callrail/leads", () => ({ processWebhookCall: jest.fn() }));

import prisma from "@/lib/prisma";
import { POST } from "@/app/api/integrations/callrail/webhooks/[connectionId]/route";
import { processWebhookCall } from "@/lib/callrail/leads";

const find = prisma.agencyConnection.findUnique as jest.Mock;
const process_ = processWebhookCall as jest.Mock;

function call(token: string, body: unknown = { resource_id: "CAL1", customer_name: "Forged" }) {
  return POST(
    new Request(`https://x.test/api/integrations/callrail/webhooks/c1?t=${token}`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ connectionId: "c1" }) },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  find.mockResolvedValue({ agencyId: "a1", service: "CALLRAIL" });
  process_.mockResolvedValue(undefined);
});

it("the webhook returns 401 for a bad token and doesn't call CallRail", async () => {
  expect((await call("bad")).status).toBe(401);
  expect(process_).not.toHaveBeenCalled();
  expect(find).not.toHaveBeenCalled();
});

it("rejects a connection for another service", async () => {
  find.mockResolvedValue({ agencyId: "a1", service: "WHATSAPP" });
  expect((await call("good-c1")).status).toBe(404);
});

it("the webhook ignores payload content and uses only the call id", async () => {
  expect((await call("good-c1")).status).toBe(200);
  expect(process_).toHaveBeenCalledWith("a1", "CAL1");
});

it("the webhook returns 200 even when handling throws", async () => {
  process_.mockRejectedValue(new Error("boom"));
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  expect((await call("good-c1")).status).toBe(200);
  await new Promise((r) => setImmediate(r));
  spy.mockRestore();
});

it("returns 200 for a body with no call id, so CallRail doesn't disable the integration", async () => {
  expect((await call("good-c1", "not json")).status).toBe(200);
  expect(process_).not.toHaveBeenCalled();
});
