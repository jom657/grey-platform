import {
  CLIENTS_COLUMNS,
  CLIENTS_COL_SPAN,
  CLIENTS_STAT_TILES,
  CLIENTS_STATUS_OPTIONS,
} from "../clients-page-config";
import { readFileSync } from "fs";
import { join } from "path";

const dir = join(__dirname, "..");
const src = (f: string) => readFileSync(join(dir, f), "utf8");

describe("Clients page content", () => {
  it("has no Billing or Project column (Project is an action, not a column)", () => {
    const labels = CLIENTS_COLUMNS.map((c) => c.label.toLowerCase());
    expect(labels).not.toContain("billing");
    expect(labels).not.toContain("project");
    expect(CLIENTS_COL_SPAN).toBe(CLIENTS_COLUMNS.length);
  });

  it("has no Paying or Linked tiles", () => {
    const labels = CLIENTS_STAT_TILES.map((t) => t.label.toLowerCase()).join("|");
    expect(labels).not.toMatch(/paying|linked|project/);
  });

  it("has no Linked / Unlinked filter", () => {
    const labels = CLIENTS_STATUS_OPTIONS.map((o) => o.label.toLowerCase());
    expect(labels).not.toContain("linked");
    expect(labels).not.toContain("unlinked");
  });

  it("the components do not use billing or project pickers", () => {
    const all = src("ClientsTable.tsx") + src("ClientsAdminView.tsx");
    expect(all).not.toMatch(
      /ProjectInlinePicker|CreateProjectModal|StripeCustomerPicker|isPayingCoarse|Linked to project|label="Paying"|label="Link"/
    );
  });
});
