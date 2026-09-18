import {
  parseNotifyWhatsapp,
  shouldNotify,
  notifyLeadEvent,
  DEFAULT_NOTIFY_WHATSAPP,
} from "@/lib/lsa/notify";
import { resolveProjectForLsaCustomer } from "@/lib/lsa/notify-resolve";
import { sendSystemMessageToProject } from "@/lib/whatsapp/agent-send";

jest.mock("@/lib/lsa/notify-resolve", () => ({
  resolveProjectForLsaCustomer: jest.fn(),
}));
jest.mock("@/lib/whatsapp/agent-send", () => ({
  sendSystemMessageToProject: jest.fn(),
}));

const mockResolve = resolveProjectForLsaCustomer as jest.Mock;
const mockSend = sendSystemMessageToProject as jest.Mock;

beforeEach(() => jest.clearAllMocks());

const cfg = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    lsaCustomerId: "111",
    notifyWhatsapp: {
      enabled: true,
      onNewLead: true,
      onConsumerReply: true,
      onAutoReply: true,
      onSequenceComplete: true,
    },
    ...over,
  }) as never;

const lead = { lsaCustomerId: "111", serviceId: "job_type_id_hvac" } as never;

describe("parseNotifyWhatsapp", () => {
  it("returns all-false defaults for null/garbage", () => {
    expect(parseNotifyWhatsapp(null)).toEqual(DEFAULT_NOTIFY_WHATSAPP);
    expect(parseNotifyWhatsapp("nope")).toEqual(DEFAULT_NOTIFY_WHATSAPP);
  });
  it("coerces partial objects", () => {
    expect(parseNotifyWhatsapp({ enabled: true, onNewLead: true })).toEqual({
      ...DEFAULT_NOTIFY_WHATSAPP,
      enabled: true,
      onNewLead: true,
    });
  });
});

describe("shouldNotify", () => {
  it("false when master off", () => {
    expect(
      shouldNotify({ ...DEFAULT_NOTIFY_WHATSAPP, onNewLead: true }, "newLead")
    ).toBe(false);
  });
  it("true when master + event on", () => {
    expect(
      shouldNotify(
        { ...DEFAULT_NOTIFY_WHATSAPP, enabled: true, onNewLead: true },
        "newLead"
      )
    ).toBe(true);
  });
});

describe("notifyLeadEvent", () => {
  it("does nothing when config is null", async () => {
    await notifyLeadEvent({ config: null, lead, event: "newLead" });
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("does nothing when the event toggle is off", async () => {
    await notifyLeadEvent({
      config: cfg({ notifyWhatsapp: { enabled: true, onNewLead: false } }),
      lead,
      event: "newLead",
    });
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("does nothing when resolution returns null", async () => {
    mockResolve.mockResolvedValue(null);
    await notifyLeadEvent({ config: cfg(), lead, event: "newLead" });
    expect(mockSend).not.toHaveBeenCalled();
  });
  it("sends the formatted body when all gates pass", async () => {
    mockResolve.mockResolvedValue("proj_1");
    mockSend.mockResolvedValue({ ok: true, messageId: "m", groupName: "g" });
    await notifyLeadEvent({
      config: cfg(),
      lead,
      event: "newLead",
      preview: "door stuck",
    });
    expect(mockSend).toHaveBeenCalledTimes(1);
    const arg = mockSend.mock.calls[0][0];
    expect(arg.projectId).toBe("proj_1");
    expect(arg.body).toContain("New LSA lead");
    expect(arg.body).toContain("door stuck");
  });
  it("never throws when the send rejects", async () => {
    mockResolve.mockResolvedValue("proj_1");
    mockSend.mockRejectedValue(new Error("boom"));
    await expect(
      notifyLeadEvent({ config: cfg(), lead, event: "autoReply", preview: "hi" })
    ).resolves.toBeUndefined();
  });
});
