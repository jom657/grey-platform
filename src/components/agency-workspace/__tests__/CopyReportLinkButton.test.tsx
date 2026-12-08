/**
 * @jest-environment node
 */
// No jsdom or @testing-library here, so the click logic is tested as a pure helper and the markup
// with renderToStaticMarkup.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("sonner", () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));
jest.mock("@/actions/agency-workspace", () => ({ getReportLinkUrl: jest.fn() }));

import { CopyReportLinkButton, copyReportLink } from "../CopyReportLinkButton";

const URL_ = "https://app.example.com/r/abc";
const item = (blob: Promise<Blob>) => ({ blob });

describe("copyReportLink", () => {
  it("copies the url (ClipboardItem path) and reports copied", async () => {
    let written: unknown[] = [];
    const outcome = await copyReportLink({
      fetchLink: async () => ({ url: URL_, created: false }),
      clipboard: { write: async (i) => void (written = i) },
      makeItem: item,
    });
    expect(outcome).toEqual({ status: "copied" });
    const blob = await (written[0] as { blob: Promise<Blob> }).blob;
    expect(await blob.text()).toBe(URL_);
  });

  it("copies with writeText when ClipboardItem is missing", async () => {
    const writeText = jest.fn(async () => {});
    const outcome = await copyReportLink({ fetchLink: async () => ({ url: URL_, created: true }), clipboard: { writeText } });
    expect(outcome).toEqual({ status: "copied" });
    expect(writeText).toHaveBeenCalledWith(URL_);
  });

  it("returns the url for the dialog when the clipboard write rejects", async () => {
    const outcome = await copyReportLink({
      fetchLink: async () => ({ url: URL_, created: false }),
      clipboard: { write: async () => { throw new Error("denied"); } },
      makeItem: item,
    });
    expect(outcome).toEqual({ status: "manual", url: URL_ });
    const o2 = await copyReportLink({
      fetchLink: async () => ({ url: URL_, created: false }),
      clipboard: { writeText: async () => { throw new Error("denied"); } },
    });
    expect(o2).toEqual({ status: "manual", url: URL_ });
  });

  it("read-only with no link reports read-only, with no dialog url", async () => {
    const fetchLink = async () => ({ url: null, reason: "read-only" as const });
    expect(await copyReportLink({ fetchLink, clipboard: { writeText: jest.fn() } })).toEqual({ status: "read-only" });
    expect(
      await copyReportLink({ fetchLink, clipboard: { write: async (i) => { await (i[0] as { blob: Promise<Blob> }).blob; } }, makeItem: item }),
    ).toEqual({ status: "read-only" });
  });
});

describe("CopyReportLinkButton markup", () => {
  it("is a 44px icon button labelled with the business name", () => {
    const html = renderToStaticMarkup(<CopyReportLinkButton clientAccountId="c1" scope="team" businessName="Acme Plumbing" />);
    expect(html).toContain('aria-label="Copy report link for Acme Plumbing"');
    expect(html).toContain("h-[44px]");
    expect(html).toContain("w-[44px]");
  });
});
