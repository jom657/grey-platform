// SEO Fixes page: scans an agent's approved fix adds (kind AGENT) are not weekly scans. Regression
// guard (W3 Task 12): the filter on `kind: "SCAN"` already exists, so this passes from the start.
import { fakeToolDb } from "./fake-content-db";

/* eslint-disable @typescript-eslint/no-explicit-any */
let fake: ReturnType<typeof fakeToolDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return fake.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => fake.scoped(id) }));

import { loadSeoFixesPage } from "../seo-fixes";

const GSC = { id: "ds1", clientAccountId: "cA", service: "GOOGLE_GSC" };
const GSC_ID = { id: "dsi1", dataSourceId: "ds1", active: true, releasedAt: null };

it("AGENT scans don't count as the last scan", async () => {
  const t: Record<string, any[]> = {
    agency: [{ id: "agA", features: ["tool:seo-fixes"] }],
    clientAccount: [{ id: "cA", agencyId: "agA", businessName: "Alpha", status: "ACTIVE" }],
    seoFixConfig: [],
    clientDataSource: [GSC],
    clientDataSourceId: [GSC_ID],
    automation: [],
    seoFix: [],
    // The newest scan is an agent's approved fix; the real last scan failed earlier.
    seoScan: [
      { id: "s1", clientAccountId: "cA", kind: "SCAN", status: "FAILED", message: "boom", startedAt: new Date("2026-12-01") },
      { id: "s2", clientAccountId: "cA", kind: "AGENT", status: "DONE", message: "Added by an agent", startedAt: new Date("2026-12-09") },
    ],
  };
  fake = fakeToolDb(t);
  const data = await loadSeoFixesPage("agA", "clients", 1, { rawErrors: true, automationOn: false });
  const row = data.clients!.items[0];
  expect(row.status).toBe("problem");
  expect(row.problem).toBe("The last scan failed: boom");

  // With only an AGENT scan there is no scan at all, so no problem shows.
  t.seoScan = [t.seoScan[1]];
  fake = fakeToolDb(t);
  const only = await loadSeoFixesPage("agA", "clients", 1, { rawErrors: true, automationOn: false });
  expect(only.clients!.items[0].status).toBe("on");
});
