/**
 * @jest-environment node
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("@/actions/blog", () => ({ retryBlogDrive: jest.fn() }));

import { BlogDriveRow } from "../BlogDriveRow";

const render = (p: Partial<React.ComponentProps<typeof BlogDriveRow>>) =>
  renderToStaticMarkup(
    React.createElement(BlogDriveRow, { postId: "p1", on: true, folderId: null, deliveredAt: null, error: null, onChanged: () => {}, ...p }),
  );

describe("BlogDriveRow", () => {
  it("delivered: shows Saved to Drive and the folder link in a new tab", () => {
    const html = render({ folderId: "F123", deliveredAt: new Date("2026-12-01") });
    expect(html).toContain("Saved to Drive");
    expect(html).toContain('href="https://drive.google.com/drive/folders/F123"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain("Open folder");
    expect(html).not.toContain("Retry");
  });

  it("failed: shows the error and Retry", () => {
    const html = render({ error: "This client has no Drive folder yet." });
    expect(html).toContain("This client has no Drive folder yet.");
    expect(html).toContain("Retry");
  });

  it("untried and on: Not saved yet", () => {
    expect(render({})).toContain("Not saved yet");
  });

  it("off and nothing recorded: renders nothing", () => {
    expect(render({ on: false })).toBe("");
  });

  it("never names the house brand", () => {
    const html = render({ folderId: "F1", deliveredAt: new Date() });
    expect(html).not.toMatch(/Magnet|Reporting CEO/i);
  });
});
