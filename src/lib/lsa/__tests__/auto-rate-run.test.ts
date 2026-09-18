import { analyzeLeadsForCustomer } from "@/lib/lsa/auto-rate-run";
import { judgeLead } from "@/lib/lsa/auto-rate";
import prisma from "@/lib/prisma";

jest.mock("@/lib/lsa/auto-rate", () => ({
  ...jest.requireActual("@/lib/lsa/auto-rate"),
  judgeLead: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaAutomationConfig: { findUnique: jest.fn() },
    lsaLead: { findMany: jest.fn(), update: jest.fn() },
    lsaMessage: { findMany: jest.fn() },
  },
}));

const mockJudge = judgeLead as jest.Mock;
const p = prisma as unknown as {
  lsaAutomationConfig: { findUnique: jest.Mock };
  lsaLead: { findMany: jest.Mock; update: jest.Mock };
  lsaMessage: { findMany: jest.Mock };
};

beforeEach(() => jest.clearAllMocks());

it("returns 0 when the config disables message analysis", async () => {
  p.lsaAutomationConfig.findUnique.mockResolvedValue({
    rateMessageAnalysis: false,
    sensitivity: 50,
  });
  const r = await analyzeLeadsForCustomer("111");
  expect(r.proposed).toBe(0);
  expect(p.lsaLead.findMany).not.toHaveBeenCalled();
});

it("proposes for an eligible lead and writes the fields", async () => {
  p.lsaAutomationConfig.findUnique.mockResolvedValue({
    rateMessageAnalysis: true,
    sensitivity: 50,
    businessInfo: "bi",
    rateInstructions: "ri",
  });
  p.lsaLead.findMany.mockResolvedValue([
    {
      id: "lead1",
      leadType: "MESSAGE",
      feedbackSubmitted: false,
      ratingProposal: null,
      ratingDismissedAt: null,
      serviceId: "job_type_id_hvac",
      messages: [{ direction: "INBOUND", body: "I need help" }],
    },
  ]);
  mockJudge.mockResolvedValue({
    rating: "BAD",
    reasonCategory: "SPAM",
    rationale: "bot",
    confidence: 88,
  });
  const r = await analyzeLeadsForCustomer("111");
  expect(r.proposed).toBe(1);
  expect(p.lsaLead.update).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id: "lead1" },
      data: expect.objectContaining({
        ratingProposal: "BAD",
        ratingReasonCategory: "SPAM",
        ratingConfidence: 88,
      }),
    })
  );
});

it("skips a lead when the engine returns null (no write)", async () => {
  p.lsaAutomationConfig.findUnique.mockResolvedValue({
    rateMessageAnalysis: true,
    sensitivity: 50,
  });
  p.lsaLead.findMany.mockResolvedValue([
    {
      id: "lead1",
      leadType: "MESSAGE",
      feedbackSubmitted: false,
      ratingProposal: null,
      ratingDismissedAt: null,
      serviceId: null,
      messages: [{ direction: "INBOUND", body: "hi" }],
    },
  ]);
  mockJudge.mockResolvedValue(null);
  const r = await analyzeLeadsForCustomer("111");
  expect(r.proposed).toBe(0);
  expect(p.lsaLead.update).not.toHaveBeenCalled();
});
