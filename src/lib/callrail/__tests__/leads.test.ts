/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: jest.fn(), findMany: jest.fn() },
    callrailLead: { upsert: jest.fn(), updateMany: jest.fn(), update: jest.fn(), findMany: jest.fn() },
  },
}));
jest.mock("@/lib/whatsapp/agent-send", () => ({ sendAgencyLeadMessage: jest.fn() }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("../client", () => ({
  ...jest.requireActual("../client"),
  getCall: jest.fn(),
}));
jest.mock("@/lib/agencies/connections", () => ({
  getConnectionSecrets: jest.fn(async () => ({ apiKey: "k" })),
  markConnectionBroken: jest.fn(),
}));

import prisma from "@/lib/prisma";
import { getConnectionSecrets, markConnectionBroken } from "@/lib/agencies/connections";
import { notifyDiscord } from "@/lib/notifications/discord";
import { sendAgencyLeadMessage } from "@/lib/whatsapp/agent-send";
import { getCall } from "../client";
import { handleCall, processWebhookCall, RECORDING_WAIT_MS } from "../leads";
import type { CallrailCall } from "../parse";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const send = sendAgencyLeadMessage as jest.Mock;

const STARTED = new Date("2026-11-10T19:05:00.000Z");
const call: CallrailCall = {
  id: "CAL1",
  companyId: "COM1",
  direction: "inbound",
  answered: true,
  voicemail: false,
  customerName: "Pat Smith",
  customerPhone: "+15551234567",
  source: "Google Ads",
  startTime: "2026-11-10T14:05:00.000-05:00",
  recordingPlayer: "https://rec.example/1",
};
const noRecording = { ...call, recordingPlayer: null };
const at = (minutes: number) => new Date(STARTED.getTime() + minutes * 60_000);

function client(over: Record<string, unknown> = {}) {
  db.clientAccount.findUnique.mockResolvedValue({
    id: "c1",
    businessName: "Example Plumbing",
    agencyId: "a1",
    status: "ACTIVE",
    callrailLeadsEnabledAt: new Date("2026-11-01T00:00:00Z"),
    project: { id: "p1", whatsappGroup: { id: "g1" } },
    ...over,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  client();
  db.callrailLead.upsert.mockResolvedValue({ status: "PENDING" });
  db.callrailLead.updateMany.mockResolvedValue({ count: 1 });
  send.mockResolvedValue({ ok: true, messageId: "m1", groupName: "G" });
});

describe("skips", () => {
  it("skips a call that started before the toggle was turned on", async () => {
    client({ callrailLeadsEnabledAt: at(1) });
    expect(await handleCall("a1", call, at(5))).toBe("skipped");
    expect(db.callrailLead.upsert).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("skips outbound calls", async () => {
    expect(await handleCall("a1", { ...call, direction: "outbound" }, at(5))).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });

  it("skips a company linked to another agency", async () => {
    client({ agencyId: "other" });
    expect(await handleCall("a1", call, at(5))).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
  });

  it("skips an unlinked company", async () => {
    db.clientAccount.findUnique.mockResolvedValue(null);
    expect(await handleCall("a1", call, at(5))).toBe("skipped");
  });

  it("skips when leads are off", async () => {
    client({ callrailLeadsEnabledAt: null });
    expect(await handleCall("a1", call, at(5))).toBe("skipped");
  });

  it("skips an archived client", async () => {
    client({ status: "ARCHIVED" });
    expect(await handleCall("a1", call, at(5))).toBe("skipped");
  });
});

describe("recording wait", () => {
  it("waits when there is no recording and the call is under 30 minutes old", async () => {
    expect(await handleCall("a1", noRecording, at(10))).toBe("waiting");
    expect(send).not.toHaveBeenCalled();
    expect(db.callrailLead.upsert).toHaveBeenCalled();
  });

  it("sends with no recording once 30 minutes have passed", async () => {
    expect(await handleCall("a1", noRecording, at(RECORDING_WAIT_MS / 60_000))).toBe("sent");
    expect(send).toHaveBeenCalled();
  });

  it("sends immediately once the recording exists", async () => {
    expect(await handleCall("a1", call, at(2))).toBe("sent");
    expect(send.mock.calls[0][0].projectId).toBe("p1");
    expect(send.mock.calls[0][0].body).toContain("Recording: https://rec.example/1");
  });
});

describe("at most once", () => {
  it("sends once when the webhook and tick race", async () => {
    db.callrailLead.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await Promise.all([handleCall("a1", call, at(5)), handleCall("a1", call, at(5))]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a call already handled", async () => {
    db.callrailLead.upsert.mockResolvedValue({ status: "SENT" });
    await handleCall("a1", call, at(5));
    expect(send).not.toHaveBeenCalled();
    expect(db.callrailLead.updateMany).not.toHaveBeenCalled();
  });
});

describe("failures", () => {
  it("records SKIPPED and alerts when no WhatsApp group is linked", async () => {
    client({ project: { id: "p1", whatsappGroup: null } });
    expect(await handleCall("a1", call, at(5))).toBe("skipped");
    expect(send).not.toHaveBeenCalled();
    expect(db.callrailLead.updateMany.mock.calls[0][0].data.status).toBe("SKIPPED");
    expect(notifyDiscord).toHaveBeenCalled();
  });

  it("records FAILED and alerts on a send failure, and doesn't resend", async () => {
    send.mockResolvedValue({ ok: false, error: "no connection", code: "SEND_FAILED" });
    expect(await handleCall("a1", call, at(5))).toBe("failed");
    expect(db.callrailLead.update.mock.calls[0][0].data.status).toBe("FAILED");
    expect(notifyDiscord).toHaveBeenCalled();
  });

  it("alerts with the client's name but never the caller's details", async () => {
    send.mockResolvedValue({ ok: false, error: "x", code: "SEND_FAILED" });
    await handleCall("a1", call, at(5));
    const alert = JSON.stringify((notifyDiscord as jest.Mock).mock.calls[0]);
    expect(alert).toContain("Example Plumbing");
    expect(alert).not.toContain("Pat Smith");
    expect(alert).not.toContain("5551234567");
  });

  it("puts the lead back to retry when WhatsApp rejects the send (nothing went out)", async () => {
    send.mockResolvedValue({ ok: false, error: "Whapi /messages/text → 409: phone offline", code: "SEND_FAILED" });
    expect(await handleCall("a1", call, at(5))).toBe("waiting");
    const back = db.callrailLead.updateMany.mock.calls[1][0];
    expect(back.where).toEqual({ callId: "CAL1", status: "SENDING" });
    expect(back.data.status).toBe("PENDING");
    expect(db.callrailLead.update).not.toHaveBeenCalled();
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
  });

  it("alerts once for a rejected send, not on every retry", async () => {
    db.callrailLead.upsert.mockResolvedValue({ status: "PENDING", error: "Will retry: earlier" });
    send.mockResolvedValue({ ok: false, error: "Whapi /messages/text → 503: busy", code: "SEND_FAILED" });
    await handleCall("a1", call, at(5));
    expect(notifyDiscord).not.toHaveBeenCalled();
  });

  it("marks the agency's WhatsApp broken when Whapi refuses the token", async () => {
    send.mockResolvedValue({ ok: false, error: "Whapi /messages/text → 401: unauthorized", code: "SEND_FAILED" });
    expect(await handleCall("a1", call, at(5))).toBe("waiting");
    expect(markConnectionBroken).toHaveBeenCalledWith("a1", "WHATSAPP", expect.any(String));
  });

  it("still fails (never resends) when the outcome is unknown", async () => {
    send.mockResolvedValue({ ok: false, error: "fetch failed", code: "SEND_FAILED" });
    expect(await handleCall("a1", call, at(5))).toBe("failed");
    expect(db.callrailLead.update.mock.calls[0][0].data.status).toBe("FAILED");
  });

  it("records FAILED when the send throws", async () => {
    send.mockRejectedValue(new Error("boom"));
    expect(await handleCall("a1", call, at(5))).toBe("failed");
    expect(db.callrailLead.update.mock.calls[0][0].data.status).toBe("FAILED");
  });
});

describe("agency WhatsApp connection down", () => {
  beforeEach(() => {
    (getConnectionSecrets as jest.Mock).mockRejectedValueOnce(new Error("no connection"));
  });

  it("leaves the lead pending and sends nothing, so it goes out after reconnecting", async () => {
    expect(await handleCall("a1", call, at(5))).toBe("waiting");
    expect(send).not.toHaveBeenCalled();
    expect(db.callrailLead.update).not.toHaveBeenCalled();
    expect(db.callrailLead.updateMany.mock.calls[0][0].data.status).toBeUndefined();
  });

  it("alerts once per lead, not every tick", async () => {
    db.callrailLead.updateMany.mockResolvedValueOnce({ count: 1 });
    await handleCall("a1", call, at(5));
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
    expect(db.callrailLead.updateMany.mock.calls[0][0].where).toMatchObject({ error: null });

    (getConnectionSecrets as jest.Mock).mockRejectedValueOnce(new Error("no connection"));
    db.callrailLead.updateMany.mockResolvedValueOnce({ count: 0 });
    await handleCall("a1", call, at(10));
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
  });

  it("logs a failure even when no Discord webhook is set", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    db.callrailLead.updateMany.mockResolvedValueOnce({ count: 1 });
    await handleCall("a1", call, at(5));
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).toContain("Example Plumbing");
    expect(logged).not.toContain("Pat Smith");
    spy.mockRestore();
  });
});

describe("processWebhookCall", () => {
  it("finds the call in the agency's accounts and handles what CallRail returns", async () => {
    db.clientAccount.findMany.mockResolvedValue([{ callrailAccountId: "ACC" }]);
    (getCall as jest.Mock).mockResolvedValue(call);
    await processWebhookCall("a1", "CAL1");
    expect(getCall).toHaveBeenCalledWith("k", "ACC", "CAL1");
    expect(send.mock.calls[0][0].body).toContain("Pat Smith");
  });

  it("tries the next account when one doesn't have the call", async () => {
    const { CallrailApiError } = jest.requireActual("../client");
    db.clientAccount.findMany.mockResolvedValue([{ callrailAccountId: "A" }, { callrailAccountId: "B" }]);
    (getCall as jest.Mock).mockRejectedValueOnce(new CallrailApiError(404, "x")).mockResolvedValueOnce(call);
    await processWebhookCall("a1", "CAL1");
    expect(getCall).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalled();
  });
});
