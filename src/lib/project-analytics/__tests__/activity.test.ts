jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/magnet/db", () => ({ magnetQuery: jest.fn() }));

import { lsaDetail, pagePath } from "@/lib/magnet/lead-queries";
import { costPerLead } from "@/components/project/project-analytics/summary-format";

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
