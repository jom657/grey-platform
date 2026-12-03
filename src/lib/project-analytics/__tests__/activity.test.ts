jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/analytics-store/db", () => ({ withReader: jest.fn(), withTenantRead: jest.fn() }));

import { lsaDetail } from "@/lib/analytics-store/read";
import { costPerLead } from "@/components/project/project-analytics/summary-format";

describe("lead helpers", () => {
  it("labels LSA leads", () => {
    expect(lsaDetail("PHONE_CALL", "BOOKED")).toBe("Phone call, Booked");
    expect(lsaDetail(null, null)).toBeNull();
  });

  it("computes cost per lead", () => {
    expect(costPerLead(500, 10)).toBe(50);
    expect(costPerLead(500, 0)).toBeNull();
  });
});
