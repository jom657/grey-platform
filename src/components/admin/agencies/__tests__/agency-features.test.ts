/**
 * @jest-environment node
 */
// No jsdom here (and testMatch only picks up .ts), so the markup is checked with
// renderToStaticMarkup and the toggle through the exported pure helper.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("sonner", () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));
jest.mock("@/actions/agencies", () => ({ setAgencyFeatures: jest.fn() }));

import { AgencyFeatures, toggleFeature, visibleTools } from "../AgencyFeatures";
import { RUN_NOW_TOOLS, RUN_NOW_TOOL_FEATURE, runNowPermission } from "@/lib/agencies/constants";
import type { AgencyDetail } from "@/actions/agencies";

const LABEL = "Agency can press Run now";

function agencyWith(features: string[]): AgencyDetail {
  return {
    id: "a1",
    kind: "WHITE_LABEL",
    features,
    connections: [],
    onPlatform: [],
    automations: [],
    mapGridSpend: { usd: 0, scans: 0 },
  } as unknown as AgencyDetail;
}

const count = (html: string) => html.split(LABEL).length - 1;

describe("AgencyFeatures run now switches", () => {
  it("renders one switch per tool that is on", () => {
    const all = RUN_NOW_TOOLS.map((t) => RUN_NOW_TOOL_FEATURE[t]);
    expect(count(renderToStaticMarkup(React.createElement(AgencyFeatures, { agency: agencyWith(all) })))).toBe(
      RUN_NOW_TOOLS.length,
    );
    for (const t of RUN_NOW_TOOLS) {
      const html = renderToStaticMarkup(
        React.createElement(AgencyFeatures, { agency: agencyWith([RUN_NOW_TOOL_FEATURE[t]]) }),
      );
      expect(count(html)).toBe(1);
      expect(html).toContain(`id="run-${t}"`);
    }
  });

  it("renders none for tools that are off", () => {
    const html = renderToStaticMarkup(React.createElement(AgencyFeatures, { agency: agencyWith([]) }));
    expect(count(html)).toBe(0);
  });

  it("checks the switch when the run key is stored", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(["tool:map-grids", "run:map-grids"]) }),
    );
    expect(html).toMatch(/aria-checked="true"[^>]*id="run-map-grids"/);
  });
});

describe("AgencyFeatures on the house agency", () => {
  it("renders like any agency: every tool, the Automations column and the Run now switches", () => {
    const agency = {
      ...agencyWith(["tool:gbp", "automation:blog-social"]),
      id: "agency_magnet",
      kind: "HOUSE",
      automations: [{ key: "blog-social", name: "Blog & Social" }],
    } as unknown as AgencyDetail;
    const html = renderToStaticMarkup(React.createElement(AgencyFeatures, { agency }));
    expect(html).toContain('id="feature-tool:lsa"');
    expect(html).toContain('id="feature-tool:content"');
    expect(html).toContain('id="feature-tool:map-grids"');
    expect(html).toContain("Automations");
    expect(html).toContain('id="feature-blog-social"');
    expect(html).toContain('id="run-gbp"');
    expect(html).not.toContain("The house agency has every feature");
  });
});

describe("AgencyFeatures groups", () => {
  it("hides the Automations group when the agency has no automations", () => {
    const html = renderToStaticMarkup(React.createElement(AgencyFeatures, { agency: agencyWith(["tool:gbp"]) }));
    expect(html).not.toContain("Automations");
    expect(html).toContain('aria-label="Tools"');
    expect(html).toContain('aria-label="AI agents"');
  });

  it("shows On / Off pills instead of switches in the read-only view", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(["tool:gbp"]), host: "portal", viewer: "agency", enabledModules: [] }),
    );
    expect(html).not.toContain('role="switch"');
    expect(html).toMatch(/id="feature-tool:gbp"[^>]*>.*?On</);
    expect(html).toMatch(/id="feature-tool:lsa"[^>]*>.*?Off</);
  });

  it("an agent that is off says to contact the account manager in the read-only view", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(["tool:agents"]), host: "portal", viewer: "agency", enabledModules: [] }),
    );
    // Three agents off, plus every tool and the agents feature itself is on.
    const off = html.split("Contact your account manager to add this").length - 1;
    expect(off).toBeGreaterThanOrEqual(3);
    expect(html).toMatch(/SEO<\/span>.*?Contact your account manager to add this/);
  });
});

describe("toggleFeature", () => {
  it("adds and removes run keys, leaving the rest", () => {
    const start = new Set(["tool:map-grids"]);
    const on = toggleFeature(start, runNowPermission("map-grids"), true);
    expect([...on].sort()).toEqual(["run:map-grids", "tool:map-grids"]);
    expect(start.has("run:map-grids")).toBe(false);
    expect([...toggleFeature(on, "run:map-grids", false)]).toEqual(["tool:map-grids"]);
  });
});

describe("AgencyFeatures in portal mode", () => {
  const on = ["tool:gbp", "run:gbp", "tool:photos", "tool:video", "tool:vault"];

  it("hides the Run now row from an agency viewer; a team viewer (read-only) keeps it", () => {
    const agencyHtml = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(on), host: "portal", viewer: "agency", enabledModules: [] }),
    );
    expect(count(agencyHtml)).toBe(0);
    const teamHtml = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(on), host: "portal", viewer: "team", enabledModules: [] }),
    );
    expect(count(teamHtml)).toBe(1);
  });

  it("doesn't list tools whose module is hidden platform-wide", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(on), host: "portal", viewer: "agency", enabledModules: [] }),
    );
    for (const f of ["tool:photos", "tool:video", "tool:vault"]) expect(html).not.toContain(`"feature-${f}"`);
    expect(html).toContain('"feature-tool:gbp"');
    const withPhotos = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(on), host: "portal", viewer: "agency", enabledModules: ["photos"] }),
    );
    expect(withPhotos).toContain('"feature-tool:photos"');
    expect(withPhotos).not.toContain('"feature-tool:vault"');
  });

  it("the team editor still lists every tool", () => {
    const html = renderToStaticMarkup(React.createElement(AgencyFeatures, { agency: agencyWith(on), enabledModules: [] }));
    for (const f of ["tool:photos", "tool:video", "tool:vault"]) expect(html).toContain(`id="feature-${f}"`);
  });
});

describe("visibleTools", () => {
  it("drops tools on hidden modules only", () => {
    expect(visibleTools([])).not.toEqual(expect.arrayContaining(["tool:photos"]));
    expect(visibleTools(["photos", "video", "vault"])).toEqual(expect.arrayContaining(["tool:photos", "tool:video", "tool:vault"]));
  });
});

describe("AgencyFeatures AI agents group", () => {
  it("lists the feature and SEO, Content and Ads (not Sonic), checked from stored keys", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgencyFeatures, { agency: agencyWith(["tool:agents", "agent:seo"]) }),
    );
    expect(html).toContain("AI agents");
    expect(html).toMatch(/aria-checked="true"[^>]*id="feature-tool:agents"/);
    expect(html).toMatch(/aria-checked="true"[^>]*id="feature-agent:seo"/);
    expect(html).toMatch(/aria-checked="false"[^>]*id="feature-agent:content"/);
    expect(html).toContain('id="feature-agent:ads"');
    expect(html).not.toContain("feature-agent:sonic");
  });
});
