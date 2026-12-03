/**
 * @jest-environment node
 */
// The house-number webhook is retired (Task B0): every number, Magnet's included,
// posts to its agency webhook. The old URL answers 410 and reads nothing.
import { POST } from "../route";

jest.mock("@/lib/whatsapp/whapi-webhook-handler", () => ({ handleWhapiEvent: jest.fn(async () => {}) }));
import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";

describe("POST /api/whatsapp/webhook (retired)", () => {
  it("answers 410 and never handles the event", async () => {
    const res = await POST();
    expect(res.status).toBe(410);
    expect(handleWhapiEvent).not.toHaveBeenCalled();
  });
});
