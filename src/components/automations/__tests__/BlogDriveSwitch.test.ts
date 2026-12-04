/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BlogDriveSwitch, driveToStore } from "../BlogDriveSwitch";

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

  it("links the hint to the switch", () => {
    const html = render({ checked: true, hasWordPress: false });
    expect(html).toContain('id="blog-drive-hint"');
    expect(html).toContain('aria-describedby="blog-drive-hint"');
  });

  it("save payload: no WordPress always stores Drive on, WordPress keeps the choice", () => {
    expect(driveToStore(false, false)).toBe(true);
    expect(driveToStore(true, false)).toBe(false);
    expect(driveToStore(true, true)).toBe(true);
  });

  it("never names the house brand", () => {
    expect(render({ checked: true, hasWordPress: false })).not.toMatch(/Magnet|Reporting CEO/i);
  });
});
