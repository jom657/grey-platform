/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BlogDriveSwitch } from "../BlogDriveSwitch";

const render = (p: { checked: boolean; hasWordPress: boolean }) =>
  renderToStaticMarkup(React.createElement(BlogDriveSwitch, { ...p, onChange: () => {} }));

describe("BlogDriveSwitch", () => {
  it("no WordPress: on, disabled, with the hint", () => {
    const html = render({ checked: false, hasWordPress: false });
    expect(html).toContain("Also save each post to the client&#x27;s Drive");
    expect(html).toContain("On automatically: this client has no WordPress site connected.");
    expect(html).toContain('aria-checked="true"');
    expect(html).toMatch(/disabled/);
  });

  it("with WordPress: follows the saved value and is enabled", () => {
    const off = render({ checked: false, hasWordPress: true });
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toContain("On automatically");
    expect(off).not.toMatch(/disabled=""/);
    expect(render({ checked: true, hasWordPress: true })).toContain('aria-checked="true"');
  });

  it("never names the house brand", () => {
    expect(render({ checked: true, hasWordPress: false })).not.toMatch(/Magnet|Reporting CEO/i);
  });
});
