/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const refresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: jest.fn() }) }));
jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));
jest.mock("@/actions/agencies", () => ({ setAgencyScope: jest.fn(async () => {}) }));
jest.mock("@/actions/agency-preview", () => ({ startAgencyPreview: jest.fn(async () => ({ ok: false, error: "x" })) }));

import { AgencyWorkspaceBanner } from "../AgencyWorkspaceBanner";

const render = (props: Parameters<typeof AgencyWorkspaceBanner>[0]) => renderToStaticMarkup(React.createElement(AgencyWorkspaceBanner, props));

describe("AgencyWorkspaceBanner", () => {
  it("renders nothing without a scope", () => {
    expect(render({ agency: null, canPreview: true })).toBe("");
  });
  it("says which agency you are working in, with a way back", () => {
    const html = render({ agency: { id: "a1", name: "Alpha Agency" }, canPreview: false });
    expect(html).toContain("You&#x27;re working in");
    expect(html).toContain("Alpha Agency");
    expect(html).toContain("Back to all agencies");
    expect(html).not.toContain("Preview as agency");
  });
  it("offers Preview as agency to ADMIN only", () => {
    expect(render({ agency: { id: "a1", name: "Alpha" }, canPreview: true })).toContain("Preview as agency");
  });
});
