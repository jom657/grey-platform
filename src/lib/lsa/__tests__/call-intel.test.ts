import {
  buildCallSummaryPrompt,
  parseCallSummary,
  processCallLeadsForCustomer,
} from "@/lib/lsa/call-intel";
import prisma from "@/lib/prisma";
import { downloadRecording } from "@/lib/lsa/ads-api";
import { transcribeFile } from "@/lib/agents/ingestion/extractors/transcribe";

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaAutomationConfig: { findUnique: jest.fn() },
    lsaMessage: { findMany: jest.fn(), update: jest.fn() },
    lsaLead: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
  },
}));
jest.mock("@/lib/lsa/ads-api", () => ({ downloadRecording: jest.fn() }));
jest.mock("@/lib/agents/ingestion/extractors/transcribe", () => ({
  transcribeFile: jest.fn(),
}));
jest.mock("fs/promises", () => ({
  writeFile: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
}));

const mockDownload = downloadRecording as jest.Mock;
const mockTranscribe = transcribeFile as jest.Mock;
const p = prisma as unknown as {
  lsaAutomationConfig: { findUnique: jest.Mock };
  lsaMessage: { findMany: jest.Mock; update: jest.Mock };
  lsaLead: { update: jest.Mock };
};

describe("buildCallSummaryPrompt", () => {
  it("includes the transcript and business info", () => {
    const p = buildCallSummaryPrompt("Hi I need my roof fixed", "We do roofing in Austin.");
    expect(p).toContain("Hi I need my roof fixed");
    expect(p).toContain("We do roofing in Austin.");
    expect(p).toContain("WON");
    expect(p).toContain("SPAM");
  });
});

describe("parseCallSummary", () => {
  it("parses a valid summary + category", () => {
    const r = parseCallSummary(
      '{"category":"WON","summary":"Customer booked a roof repair for Tuesday."}'
    );
    expect(r).toEqual({
      category: "WON",
      summary: "Customer booked a roof repair for Tuesday.",
    });
  });
  it("tolerates surrounding prose", () => {
    const r = parseCallSummary('Here: {"category":"SPAM","summary":"Robocall."}');
    expect(r?.category).toBe("SPAM");
  });
  it("returns null for an unknown category", () => {
    expect(parseCallSummary('{"category":"MAYBE","summary":"x"}')).toBeNull();
  });
  it("returns null for malformed JSON", () => {
    expect(parseCallSummary("not json")).toBeNull();
  });
});

describe("processCallLeadsForCustomer", () => {
  beforeEach(() => jest.clearAllMocks());

  it("does nothing when both transcription and analysis are off", async () => {
    p.lsaAutomationConfig.findUnique.mockResolvedValue({
      callTranscription: false,
      rateCallAnalysis: false,
    });
    const r = await processCallLeadsForCustomer("111");
    expect(r.transcribed).toBe(0);
    expect(p.lsaMessage.findMany).not.toHaveBeenCalled();
  });

  it("transcribes when call transcription is on (independent of AI analysis)", async () => {
    p.lsaAutomationConfig.findUnique.mockResolvedValue({
      callTranscription: true,
      rateCallAnalysis: false,
      businessInfo: null,
    });
    p.lsaMessage.findMany.mockResolvedValue([
      { id: "m1", leadId: "l1", callRecordingUrl: "https://rec/1", callDurationMillis: 60000 },
    ]);
    mockDownload.mockResolvedValue(Buffer.from("audio"));
    mockTranscribe.mockResolvedValue("Customer wants a roof estimate.");

    const r = await processCallLeadsForCustomer("111");
    expect(r.transcribed).toBe(1);
    expect(mockDownload).toHaveBeenCalledWith("https://rec/1");
    expect(p.lsaMessage.update).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { body: "Customer wants a roof estimate." },
    });
  });

  it("tolerates a per-call failure without throwing", async () => {
    p.lsaAutomationConfig.findUnique.mockResolvedValue({ callTranscription: true });
    p.lsaMessage.findMany.mockResolvedValue([
      { id: "m1", leadId: "l1", callRecordingUrl: "https://rec/1", callDurationMillis: 60000 },
    ]);
    mockDownload.mockRejectedValue(new Error("boom"));
    const r = await processCallLeadsForCustomer("111");
    expect(r.transcribed).toBe(0);
    expect(p.lsaMessage.update).not.toHaveBeenCalled();
  });
});
