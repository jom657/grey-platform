/**
 * @jest-environment node
 *
 * Task E2: the agency page and portal notice. Same rule for every agency
 * (Magnet and Bravo here): sender + reply-to → the date is set once to
 * now + 7 days; before it, SCHEDULED; after it, ON.
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findUnique: jest.fn(), updateMany: jest.fn() } },
}));
jest.mock("@/lib/platform/sender", () => ({ pickSender: jest.fn() }));

import prisma from "@/lib/prisma";
import { pickSender } from "@/lib/platform/sender";
import { clientEmailGate, clientEmailNoticeText, noticeEndsAt, readClientEmailState, refreshClientEmailState } from "../client-email-notice";

const db = prisma as unknown as { agency: Record<string, jest.Mock> };
const pick = pickSender as jest.Mock;
const NOW = new Date("2026-12-02T12:00:00Z");
let row: { replyToEmail: string | null; clientEmailStartsAt: Date | null };

beforeEach(() => {
  jest.clearAllMocks();
  row = { replyToEmail: "team@bravo.test", clientEmailStartsAt: null };
  db.agency.findUnique.mockImplementation(async () => row);
  db.agency.updateMany.mockImplementation(async ({ data }: { data: { clientEmailStartsAt: Date } }) => {
    if (row.clientEmailStartsAt) return { count: 0 };
    row.clientEmailStartsAt = data.clientEmailStartsAt;
    return { count: 1 };
  });
  pick.mockResolvedValue({ kind: "GREY_AS_AGENCY", agencyId: "E2_agency_bravo" });
});

it.each(["agency_magnet", "E2_agency_bravo"])("%s: first able to send → SCHEDULED for now + 7 days", async (agencyId) => {
  const s = await refreshClientEmailState(agencyId, NOW);
  expect(s).toEqual({ state: "SCHEDULED", startsAt: noticeEndsAt(NOW) });
  expect(noticeEndsAt(NOW).toISOString()).toBe("2026-12-09T12:00:00.000Z");
  expect(pick).toHaveBeenCalledWith({ agencyId });
});

it("the date never moves once set", async () => {
  await refreshClientEmailState("E2_agency_bravo", NOW);
  const later = new Date("2026-12-05T00:00:00Z");
  expect(await refreshClientEmailState("E2_agency_bravo", later)).toEqual({ state: "SCHEDULED", startsAt: noticeEndsAt(NOW) });
  expect(pick).toHaveBeenCalledTimes(1);
});

it("ON once the date has passed", async () => {
  row.clientEmailStartsAt = new Date("2026-12-01T00:00:00Z");
  expect(await refreshClientEmailState("E2_agency_bravo", NOW)).toMatchObject({ state: "ON" });
});

it("no reply-to → NOT_READY, no date set, no sender lookup", async () => {
  row.replyToEmail = null;
  expect(await refreshClientEmailState("E2_agency_bravo", NOW)).toMatchObject({ state: "NOT_READY" });
  expect(db.agency.updateMany).not.toHaveBeenCalled();
  expect(pick).not.toHaveBeenCalled();
});

it("no sender → NOT_READY, no date set", async () => {
  pick.mockResolvedValue({ kind: "NONE", reason: "Agency sender not connected" });
  expect(await refreshClientEmailState("E2_agency_bravo", NOW)).toEqual({ state: "NOT_READY", reason: "Agency sender not connected" });
  expect(db.agency.updateMany).not.toHaveBeenCalled();
});

it("the notice text", () => {
  expect(clientEmailNoticeText(new Date("2026-12-09T12:00:00Z"))).toBe(
    "Your clients will start receiving updates in your name on December 9, 2026",
  );
});

describe("clientEmailGate: one rule, two kinds of mail", () => {
  const picked = { kind: "GREY_AS_AGENCY", agencyId: "E2_agency_bravo", sender: {}, fromName: "Bravo Digital" } as never;

  it("automatic mail is held during the notice", async () => {
    row.clientEmailStartsAt = new Date("2026-12-09T12:00:00Z");
    expect(await clientEmailGate(picked, "automatic", NOW)).toMatchObject({ open: false });
    expect(await clientEmailGate(picked, undefined, NOW)).toMatchObject({ open: false });
  });

  it("requested mail is not, and doesn't start or move the date", async () => {
    expect(await clientEmailGate(picked, "requested", NOW)).toEqual({ open: true });
    expect(db.agency.updateMany).not.toHaveBeenCalled();
    expect(db.agency.findUnique).not.toHaveBeenCalled();
  });

  it("requested mail still needs a sender", async () => {
    expect(await clientEmailGate({ kind: "NONE", reason: "Agency sender not connected" }, "requested", NOW)).toEqual({
      open: false,
      reason: "Agency sender not connected",
    });
  });
});

describe("readClientEmailState (agency portal): read-only", () => {
  it("never writes or resolves a sender, even when the agency could start its notice", async () => {
    expect(await readClientEmailState("E2_agency_bravo", NOW)).toMatchObject({ state: "NOT_READY" });
    expect(db.agency.updateMany).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
  });

  it("shows a running notice and an ON state from the stored date", async () => {
    row.clientEmailStartsAt = new Date("2026-12-09T12:00:00Z");
    expect(await readClientEmailState("E2_agency_bravo", NOW)).toEqual({ state: "SCHEDULED", startsAt: row.clientEmailStartsAt });
    expect(await readClientEmailState("E2_agency_bravo", new Date("2026-12-10T00:00:00Z"))).toMatchObject({ state: "ON" });
  });
});

// Operator console final review I6: the Health column and CLIENT_EMAIL_OFF read
// the same rule the gate applies, from rows already read (no network).
describe("clientEmailStatus (pure, shared with the gate)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { clientEmailStatus } = require("../client-email-notice") as typeof import("../client-email-notice");
  const later = new Date(NOW.getTime() + 3 * 86_400_000);
  const earlier = new Date(NOW.getTime() - 86_400_000);

  it("no sender → OFF with the sender's reason", () => {
    expect(clientEmailStatus({ senderReason: "Agency Gmail is broken: reconnect it", replyToEmail: "a@b.test", startsAt: earlier, now: NOW })).toEqual({
      state: "OFF",
      reason: "Agency Gmail is broken: reconnect it",
    });
  });

  it("own Gmail but no reply-to → OFF with the reason", () => {
    expect(clientEmailStatus({ senderReason: null, replyToEmail: " ", startsAt: earlier, now: NOW })).toEqual({
      state: "OFF",
      reason: "Agency has no reply-to address for client email",
    });
  });

  it("sender and reply-to but no date → OFF, notice not started", () => {
    expect(clientEmailStatus({ senderReason: null, replyToEmail: "a@b.test", startsAt: null, now: NOW })).toEqual({
      state: "OFF",
      reason: "notice not started",
      notStarted: true,
    });
  });

  it("date in the future → NOTICE with its end date; past → ON", () => {
    expect(clientEmailStatus({ senderReason: null, replyToEmail: "a@b.test", startsAt: later, now: NOW })).toEqual({ state: "NOTICE", startsAt: later });
    expect(clientEmailStatus({ senderReason: null, replyToEmail: "a@b.test", startsAt: earlier, now: NOW })).toEqual({ state: "ON", startsAt: earlier });
  });
});
