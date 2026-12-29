/**
 * @jest-environment node
 */
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BuildPanel } from "../BuildPanel";

const panel = (over: Partial<ComponentProps<typeof BuildPanel>> = {}) =>
  renderToStaticMarkup(createElement(BuildPanel, { stage: null, stagingUrl: null, files: [], ...over }));
const count = (html: string, text: string) => html.split(text).length - 1;
const file = (n: number, name = `page-${n}.html`) => ({ id: `f${n}`, name, size: 2048, createdAt: "2026-12-29T23:30:00.000Z" });

describe("stages", () => {
  it("homepage: three done, one current, six to come, said in words", () => {
    const html = panel({ stage: "homepage" });
    expect(count(html, "(done)")).toBe(3);
    expect(count(html, "(current stage)")).toBe(1);
    expect(count(html, "(still to come)")).toBe(6);
    expect(count(html, 'aria-current="step"')).toBe(1);
    expect(html).toContain("Homepage (4 of 10)");
  });

  it("complete: all ten done", () => {
    const html = panel({ stage: "complete" });
    expect(count(html, "(done)")).toBe(10);
    expect(html).not.toContain("(current stage)");
  });

  it("says when there is no stage yet", () => {
    expect(panel()).toContain("No stage yet");
  });
});

describe("staging site", () => {
  it("opens in a new tab, or says it isn't there yet", () => {
    const html = panel({ stagingUrl: "https://ace.example.test/" });
    expect(html).toMatch(/<a[^>]*href="https:\/\/ace\.example\.test\/"[^>]*>/);
    expect(html).toMatch(/<a[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
    expect(panel()).toContain("Staging isn&#x27;t connected yet");
  });

  it("never makes a link of an address that isn't https", () => {
    const html = panel({ stagingUrl: "javascript:alert(1)" });
    expect(html).not.toContain("javascript:");
    expect(html).toContain("Staging isn&#x27;t connected yet");
  });
});

describe("files", () => {
  it("shows name, size and date, and opens a picture in a new tab", () => {
    const html = panel({ files: [file(1), file(2, "home-desktop.png")] });
    expect(html).toContain("page-1.html");
    expect(html).toContain("2.0 KB");
    expect(html).toContain("Dec 29, 2026");
    expect(html).toMatch(/href="\/api\/websites\/files\/f1"[^>]*download/);
    expect(html).toMatch(/href="\/api\/websites\/files\/f2\?inline=1"[^>]*target="_blank"/);
  });

  it("shows the newest 20 and a button for the rest", () => {
    const many = Array.from({ length: 23 }, (_, i) => file(i + 1));
    const html = panel({ files: many });
    expect(html).toContain("page-20.html");
    expect(html).not.toContain("page-21.html");
    expect(html).toContain("Show all 23");
    expect(panel({ files: many.slice(0, 20) })).not.toContain("Show all");
  });

  it("says when there are none", () => {
    expect(panel()).toContain("No files yet");
  });
});
