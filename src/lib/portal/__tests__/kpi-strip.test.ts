/**
 * @jest-environment node
 */
// The portal KPI strip never renders a 0 for a missing number: each reason
// shows "—" with its own label.
import type { ReactElement } from "react";
import { PortalKpiStrip } from "@/components/portal/PortalKpiStrip";
import type { PortalKpis } from "@/lib/portal/analytics";

type TileProps = { label: string; value: string; context?: string };

it("labels every missing KPI with its reason", () => {
  const kpis: PortalKpis = {
    leads: "not_connected",
    calls: "not_available",
    spend: { current: 1234, prior: 1000, deltaPct: 23 },
    gscClicks: "not_connected",
    sessions: { current: 0, prior: 0, deltaPct: null },
    gbpActions: "no_recent_data",
  };
  const grid = PortalKpiStrip({ kpis }) as ReactElement<{ children: ReactElement<TileProps>[] }>;
  const tiles = Object.fromEntries(grid.props.children.map((t) => [t.props.label, t.props]));
  expect(tiles["Leads"]).toMatchObject({ value: "—", context: "Not connected" });
  expect(tiles["Calls"]).toMatchObject({ value: "—", context: "Not available yet" });
  expect(tiles["Profile actions"]).toMatchObject({ value: "—", context: "No recent data" });
  expect(tiles["Ad spend"].value).toBe("$1.23k");
  // A connected source with no activity is a real 0.
  expect(tiles["Website sessions"].value).toBe("0");
});
