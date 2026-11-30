import {
  archiveCallMessage,
  archivePendingCallsForCustomer,
  buildCallSummaryPrompt,
  parseCallSummary,
  processCallLeadsForCustomer,
} from "@/lib/lsa/call-intel";
import prisma from "@/lib/prisma";
import { downloadRecording } from "@/lib/lsa/ads-api";
import {
  resolveLsaRecordingsFolder,
  uploadCallRecording,
} from "@/lib/lsa/recordings-drive";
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
jest.mock("@/lib/lsa/recordings-drive", () => ({
  resolveLsaRecordingsFolder: jest.fn().mockResolvedValue(null),
  uploadCallRecording: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/lib/agents/ingestion/extractors/transcribe", () => ({
  transcribeFile: jest.fn(),
}));
jest.mock("fs/promises", () => ({
  writeFile: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
}));

const mockDownload = downloadRecording as jest.Mock;
const mockTranscribe = transcribeFile as jest.Mock;
const mockResolveFolder = resolveLsaRecordingsFolder as jest.Mock;
const mockUpload = uploadCallRecording as jest.Mock;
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

describe("archiveCallMessage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpload.mockResolvedValue(null);
  });

  it("returns the existing file id without downloading when already archived", async () => {
    const r = await archiveCallMessage(
      { id: "m1", callRecordingUrl: "https://rec/1", callRecordingDriveFileId: "existing" },
      "folder1", "111"
    );
    expect(r).toBe("existing");
    expect(mockDownload).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("returns null when the call has no recording", async () => {
    const r = await archiveCallMessage(
      { id: "m1", callRecordingUrl: null, callRecordingDriveFileId: null },
      "folder1", "111"
    );
    expect(r).toBeNull();
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it("downloads, uploads, and stores the drive file id", async () => {
    mockDownload.mockResolvedValue(Buffer.from("audio"));
    mockUpload.mockResolvedValue("drivefile1");
    const r = await archiveCallMessage(
      { id: "m1", callRecordingUrl: "https://rec/1", callRecordingDriveFileId: null },
      "folder1", "111"
    );
    expect(r).toBe("drivefile1");
    expect(mockDownload).toHaveBeenCalledWith("https://rec/1", "111");
    expect(mockUpload).toHaveBeenCalledWith("folder1", "m1", Buffer.from("audio"), "111");
    expect(p.lsaMessage.update).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { callRecordingDriveFileId: "drivefile1" },
    });
  });
});

describe("archivePendingCallsForCustomer", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolveFolder.mockResolvedValue(null);
    mockUpload.mockResolvedValue(null);
  });

  it("returns saved:0 and skips folder resolve when nothing is pending", async () => {
    p.lsaMessage.findMany.mockResolvedValue([]);
    const r = await archivePendingCallsForCustomer("111");
    expect(r.saved).toBe(0);
    expect(mockResolveFolder).not.toHaveBeenCalled();
  });

  it("returns saved:0 when there's no Drive folder for the client", async () => {
    p.lsaMessage.findMany.mockResolvedValue([
      { id: "m1", callRecordingUrl: "https://rec/1", callRecordingDriveFileId: null },
    ]);
    mockResolveFolder.mockResolvedValue(null);
    const r = await archivePendingCallsForCustomer("111");
    expect(r.saved).toBe(0);
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it("archives each pending call to the resolved folder", async () => {
    p.lsaMessage.findMany.mockResolvedValue([
      { id: "m1", callRecordingUrl: "https://rec/1", callRecordingDriveFileId: null },
      { id: "m2", callRecordingUrl: "https://rec/2", callRecordingDriveFileId: null },
    ]);
    mockResolveFolder.mockResolvedValue("folder1");
    mockDownload.mockResolvedValue(Buffer.from("audio"));
    mockUpload.mockResolvedValueOnce("f1").mockResolvedValueOnce("f2");
    const r = await archivePendingCallsForCustomer("111");
    expect(r.saved).toBe(2);
    expect(mockUpload).toHaveBeenCalledTimes(2);
  });

  it("tolerates a per-call failure without throwing", async () => {
    p.lsaMessage.findMany.mockResolvedValue([
      { id: "m1", callRecordingUrl: "https://rec/1", callRecordingDriveFileId: null },
    ]);
    mockResolveFolder.mockResolvedValue("folder1");
    mockDownload.mockRejectedValue(new Error("boom"));
    const r = await archivePendingCallsForCustomer("111");
    expect(r.saved).toBe(0);
  });
});

describe("processCallLeadsForCustomer", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolveFolder.mockResolvedValue(null);
    mockUpload.mockResolvedValue(null);
  });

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
    expect(mockDownload).toHaveBeenCalledWith("https://rec/1", "111");
    expect(p.lsaMessage.update).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { body: "Customer wants a roof estimate." },
    });
  });

  it("archives the recording to Drive when a folder is resolved", async () => {
    p.lsaAutomationConfig.findUnique.mockResolvedValue({
      callTranscription: true,
      rateCallAnalysis: false,
      businessInfo: null,
    });
    p.lsaMessage.findMany.mockResolvedValue([
      {
        id: "m1",
        leadId: "l1",
        callRecordingUrl: "https://rec/1",
        callDurationMillis: 60000,
        callRecordingDriveFileId: null,
      },
    ]);
    mockDownload.mockResolvedValue(Buffer.from("audio"));
    mockResolveFolder.mockResolvedValue("folder1");
    mockUpload.mockResolvedValue("drivefile1");
    mockTranscribe.mockResolvedValue("Customer wants a roof estimate.");

    const r = await processCallLeadsForCustomer("111");
    expect(r.transcribed).toBe(1);
    expect(mockResolveFolder).toHaveBeenCalledWith("111");
    expect(mockUpload).toHaveBeenCalledWith("folder1", "m1", Buffer.from("audio"), "111");
    expect(p.lsaMessage.update).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { callRecordingDriveFileId: "drivefile1" },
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
