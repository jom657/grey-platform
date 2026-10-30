jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));

import { doneMoves, isDoneColumnName } from "../activity";
import { lsaDetail, pagePath } from "@/lib/magnet/lead-queries";
import { costPerLead } from "@/components/project/project-analytics/summary-format";

const at = (s: string) => new Date(s);
const meta = (toColumn: string) => JSON.stringify({ taskTitle: "x", fromColumn: "To Do", toColumn });

describe("isDoneColumnName", () => {
  it("matches done-like names", () => {
    expect(isDoneColumnName("Done")).toBe(true);
    expect(isDoneColumnName("Completed ✅")).toBe(true);
    expect(isDoneColumnName("In Progress")).toBe(false);
  });
});

describe("doneMoves", () => {
  it("keeps the newest move into a done column per task", () => {
    const out = doneMoves([
      { taskId: "a", metadata: meta("Done"), createdAt: at("2026-10-30") },
      { taskId: "a", metadata: meta("Done"), createdAt: at("2026-10-29") },
      { taskId: "b", metadata: meta("In Review"), createdAt: at("2026-10-29") },
      { taskId: null, metadata: meta("Done"), createdAt: at("2026-10-28") },
      { taskId: "c", metadata: "not json", createdAt: at("2026-10-28") },
      { taskId: "d", metadata: JSON.stringify({ moveKind: "cross-project" }), createdAt: at("2026-10-28") },
    ]);
    expect(out).toEqual([{ taskId: "a", at: at("2026-10-30") }]);
  });
});

describe("lead helpers", () => {
  it("labels LSA leads", () => {
    expect(lsaDetail("PHONE_CALL", "BOOKED")).toBe("Phone call, Booked");
    expect(lsaDetail(null, null)).toBeNull();
  });

  it("reduces a page URL to its path", () => {
    expect(pagePath("https://site.com/services/drains/?utm=x")).toBe("/services/drains");
    expect(pagePath("https://site.com/")).toBeNull();
    expect(pagePath("not a url")).toBeNull();
  });

  it("computes cost per lead", () => {
    expect(costPerLead(500, 10)).toBe(50);
    expect(costPerLead(500, 0)).toBeNull();
  });
});
