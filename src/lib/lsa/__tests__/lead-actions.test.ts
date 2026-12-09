/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaLead: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    lsaMessage: { create: jest.fn() },
  },
}));
jest.mock("../ads-api", () => ({
  appendLeadConversation: jest.fn(),
  leadResourceName: (c: string, l: string) => `customers/${c}/leads/${l}`,
}));
jest.mock("../submit-rating", () => ({ submitRatingOnce: jest.fn() }));

import prisma from "@/lib/prisma";
import { appendLeadConversation } from "../ads-api";
import { submitRatingOnce } from "../submit-rating";
import {
  setLsaLeadStatusWith,
  sendLsaReplyWith,
  dismissLsaProposalWith,
  submitLsaProposalWith,
  submitLsaFeedbackWith,
} from "../lead-actions";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const LEAD = { id: "l1", lsaCustomerId: "123-456-7890", googleLeadId: "g1", ratingProposal: "GOOD", ratingRationale: "ok" };

beforeEach(() => {
  jest.clearAllMocks();
  db.lsaLead.findUnique.mockResolvedValue(LEAD);
});

describe("ownership of the lead", () => {
  it("a lead of another customer id is Not found", async () => {
    expect(await setLsaLeadStatusWith("999", "l1", "BOOKED")).toEqual({ error: "Not found" });
    expect(await sendLsaReplyWith("999", "l1", "hi", "u")).toEqual({ error: "Not found" });
    expect(await dismissLsaProposalWith("999", "l1")).toEqual({ error: "Not found" });
    expect(await submitLsaProposalWith("999", "l1")).toEqual({ error: "Not found" });
    expect(db.lsaLead.update).not.toHaveBeenCalled();
    expect(appendLeadConversation).not.toHaveBeenCalled();
  });
  it("an id with no digits never matches, even a lead stored without digits", async () => {
    db.lsaLead.findUnique.mockResolvedValue({ ...LEAD, lsaCustomerId: "n/a" });
    expect(await setLsaLeadStatusWith("", "l1", "BOOKED")).toEqual({ error: "Not found" });
    expect(await sendLsaReplyWith("abc", "l1", "hi", "u")).toEqual({ error: "Not found" });
    expect(await submitLsaFeedbackWith("-", "l1", "GOOD")).toEqual({ error: "Not found" });
    expect(db.lsaLead.update).not.toHaveBeenCalled();
    expect(appendLeadConversation).not.toHaveBeenCalled();
  });
  it("a missing lead is Not found", async () => {
    db.lsaLead.findUnique.mockResolvedValue(null);
    expect(await setLsaLeadStatusWith("1234567890", "x", "NEW")).toEqual({ error: "Not found" });
  });
});

describe("setLsaLeadStatusWith", () => {
  it("booking stops the follow-ups", async () => {
    expect(await setLsaLeadStatusWith("1234567890", "l1", "BOOKED")).toEqual({ ok: true });
    expect(db.lsaLead.update).toHaveBeenCalledWith({
      where: { id: "l1" },
      data: { status: "BOOKED", nextFollowupAt: null, sequenceComplete: true },
    });
  });
  it("reopening leaves the follow-ups alone", async () => {
    await setLsaLeadStatusWith("1234567890", "l1", "NEW");
    expect(db.lsaLead.update.mock.calls[0][0].data).toEqual({ status: "NEW" });
  });
});

describe("sendLsaReplyWith", () => {
  it("sends, records and stops the sequence", async () => {
    expect(await sendLsaReplyWith("1234567890", "l1", " hello ", "u1")).toEqual({ ok: true });
    expect(appendLeadConversation).toHaveBeenCalledWith("123-456-7890", "customers/123-456-7890/leads/g1", "hello");
    expect(db.lsaMessage.create.mock.calls[0][0].data).toMatchObject({ leadId: "l1", body: "hello" });
    expect(db.lsaLead.update.mock.calls[0][0].data).toMatchObject({ nextFollowupAt: null, sequenceComplete: true });
  });
  it("refuses an empty message", async () => {
    expect(await sendLsaReplyWith("1234567890", "l1", "  ", "u1")).toEqual({ error: "Message is empty" });
    expect(appendLeadConversation).not.toHaveBeenCalled();
  });
  it("a refused send (safe mode) records nothing", async () => {
    (appendLeadConversation as jest.Mock).mockRejectedValue(new Error("Outbound is off"));
    expect(await sendLsaReplyWith("1234567890", "l1", "hi", "u1")).toEqual({ error: "Outbound is off" });
    expect(db.lsaMessage.create).not.toHaveBeenCalled();
  });
});

describe("dismissLsaProposalWith", () => {
  it("dismissing twice: the second is Already handled", async () => {
    db.lsaLead.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await dismissLsaProposalWith("1234567890", "l1")).toEqual({ ok: true });
    expect(await dismissLsaProposalWith("1234567890", "l1")).toEqual({ error: "Already handled" });
    expect(db.lsaLead.updateMany.mock.calls[0][0].where).toEqual({
      id: "l1",
      ratingDismissedAt: null,
      feedbackSubmitted: false,
    });
  });
});

describe("submitLsaProposalWith", () => {
  it("submits the stored proposal", async () => {
    (submitRatingOnce as jest.Mock).mockResolvedValue({ ok: true, alreadySubmitted: false });
    expect(await submitLsaProposalWith("1234567890", "l1")).toEqual({ ok: true });
    expect(submitRatingOnce).toHaveBeenCalledWith(LEAD, "GOOD", "ok");
  });
  it("already submitted is Already handled", async () => {
    (submitRatingOnce as jest.Mock).mockResolvedValue({ ok: true, alreadySubmitted: true });
    expect(await submitLsaProposalWith("1234567890", "l1")).toEqual({ error: "Already handled" });
  });
  it("no proposal", async () => {
    db.lsaLead.findUnique.mockResolvedValue({ ...LEAD, ratingProposal: null });
    expect(await submitLsaProposalWith("1234567890", "l1")).toEqual({ error: "No proposal to submit for this lead" });
  });
  it("passes Google's refusal through", async () => {
    (submitRatingOnce as jest.Mock).mockResolvedValue({ error: "nope" });
    expect(await submitLsaProposalWith("1234567890", "l1")).toEqual({ error: "nope" });
  });
});

describe("submitLsaFeedbackWith", () => {
  it("sends the rating once", async () => {
    (submitRatingOnce as jest.Mock).mockResolvedValue({ ok: true, alreadySubmitted: false });
    expect(await submitLsaFeedbackWith("1234567890", "l1", "BAD", "Spam")).toEqual({ ok: true });
    expect(submitRatingOnce).toHaveBeenCalledWith(LEAD, "BAD", "Spam");
  });
  it("already submitted is Already handled", async () => {
    (submitRatingOnce as jest.Mock).mockResolvedValue({ ok: true, alreadySubmitted: true });
    expect(await submitLsaFeedbackWith("1234567890", "l1", "GOOD")).toEqual({ error: "Already handled" });
  });
  it("another customer's lead is Not found", async () => {
    expect(await submitLsaFeedbackWith("999", "l1", "GOOD")).toEqual({ error: "Not found" });
    expect(submitRatingOnce).not.toHaveBeenCalled();
  });
});
