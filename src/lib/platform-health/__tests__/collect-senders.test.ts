/**
 * @jest-environment node
 */
// CLIENT_EMAIL_OFF (final review I6): raised whenever the send gate would
// refuse automatic client email, from the same rule (clientEmailStatus).
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { agency: { findMany: jest.fn() } } }));
const senderMock = jest.fn();
jest.mock("@/lib/platform/sender", () => ({ senderStatesForAgencies: (...a: unknown[]) => senderMock(...a) }));

import prisma from "@/lib/prisma";
import { collectSenders } from "../collect";

const p = prisma as unknown as { agency: { findMany: jest.Mock } };
const NOW = new Date("2026-12-03T12:00:00Z");
const PAST = new Date("2026-11-01T00:00:00Z");
const FUTURE = new Date("2026-12-08T00:00:00Z");

it("raises CLIENT_EMAIL_OFF for no sender, own Gmail without reply-to, and notice not started; not for notice or on", async () => {
  p.agency.findMany.mockResolvedValue([
    { id: "none", replyToEmail: "r@x.test", clientEmailStartsAt: PAST },
    { id: "noReply", replyToEmail: null, clientEmailStartsAt: PAST },
    { id: "notStarted", replyToEmail: "r@x.test", clientEmailStartsAt: null },
    { id: "notice", replyToEmail: "r@x.test", clientEmailStartsAt: FUTURE },
    { id: "on", replyToEmail: "r@x.test", clientEmailStartsAt: PAST },
  ]);
  senderMock.mockResolvedValue(
    new Map([
      ["none", { kind: "NONE", reason: "Agency Gmail is broken: reconnect it" }],
      ["noReply", { kind: "AGENCY_GMAIL" }],
      ["notStarted", { kind: "GREY_AS_AGENCY" }],
      ["notice", { kind: "AGENCY_GMAIL" }],
      ["on", { kind: "GREY_AS_AGENCY" }],
    ]),
  );
  const drafts = await collectSenders(NOW);
  expect(Object.fromEntries(drafts.map((d) => [d.agencyId, d.message]))).toEqual({
    none: "Client email is off: Agency Gmail is broken: reconnect it",
    noReply: "Client email is off: Agency has no reply-to address for client email",
    notStarted: "Client email is off: notice not started",
  });
  expect(drafts.every((d) => d.kind === "CLIENT_EMAIL_OFF" && d.subjectKey === `sender:${d.agencyId}`)).toBe(true);
});
