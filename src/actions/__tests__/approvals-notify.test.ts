// Mock the side-effecting deps so importing notify.ts doesn't pull in the
// real email action chain (react-email templates, prisma client). Only the
// pure resolveDecisionRecipients rule is exercised here.
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/notifications/email-queue", () => ({ queueEmailWithRoleCheck: jest.fn() }));

import { resolveDecisionRecipients } from "@/lib/approvals/notify";

test("creator + assignees all notified, deduped", () => {
  const r = resolveDecisionRecipients({ createdById: "c1", assigneeIds: ["a1", "a2"] });
  expect(new Set(r)).toEqual(new Set(["c1", "a1", "a2"]));
});

test("no assignees → creator only", () => {
  const r = resolveDecisionRecipients({ createdById: "c1", assigneeIds: [] });
  expect(r).toEqual(["c1"]);
});

test("assignee equals creator → single recipient", () => {
  const r = resolveDecisionRecipients({ createdById: "c1", assigneeIds: ["c1"] });
  expect(r).toEqual(["c1"]);
});

test("duplicate assignees are deduped", () => {
  const r = resolveDecisionRecipients({ createdById: "c1", assigneeIds: ["a1", "a1"] });
  expect(new Set(r)).toEqual(new Set(["c1", "a1"]));
});
