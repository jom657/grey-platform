/**
 * @jest-environment node
 */
// The Websites screens as markup: what each row, message and file shows.
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ children, ...p }: { href: string; children: ReactNode }) => createElement("a", p, children),
}));
jest.mock("@/actions/websites", () => ({}));
jest.mock("@/components/agency-agents/Markdown", () => ({ Markdown: ({ children }: { children: string }) => children }));

import type { BuildSummary, BuildView, WebsiteMessageView } from "@/lib/websites/read";
import { BuildChat } from "../BuildChat";
import { NewBuildForm } from "../NewBuildDialog";
import { WebsitesList } from "../WebsitesList";

const BRANDS = /magnet|sonic/i;

const summary = (over: Partial<BuildSummary> = {}): BuildSummary => ({
  id: "b1", title: "Site with 3 pages", clientName: "Ace Plumbing", agencyName: "North Star", stage: "homepage", running: false,
  updatedAt: new Date(Date.now() - 2 * 60_000).toISOString(), ...over,
});
const message = (over: Partial<WebsiteMessageView>): WebsiteMessageView => ({
  id: "m1", role: "ASSISTANT", content: "", status: "DONE", statusLines: [], error: null, files: [], usage: null, by: null, ...over,
});
const user = (over: Partial<WebsiteMessageView> = {}) => message({ id: "u1", role: "USER", status: null, content: "Build a site", by: "Ana", ...over });
const file = (id: string, name: string) => ({ id, name, size: 2048, createdAt: "2026-12-29T12:00:00.000Z" });

const list = (builds: BuildSummary[], agencyId: string | null = null) =>
  renderToStaticMarkup(createElement(WebsitesList, { builds, agencyId, linkedClient: null }));
const chat = (messages: WebsiteMessageView[], over: Partial<BuildView> = {}) =>
  renderToStaticMarkup(
    createElement(BuildChat, { initial: { ...summary(), clientAccountId: "c1", stagingUrl: null, files: [], messages, ...over } }),
  );

describe("the list", () => {
  it("shows a build in one link", () => {
    const html = list([summary()]);
    const row = html.match(/<a[^>]*href="\/websites\/b1"[^>]*>.*?<\/a>/)?.[0] ?? "";
    for (const text of ["Ace Plumbing", "North Star", "Site with 3 pages", "Homepage (4 of 10)", "2 minutes ago"]) expect(row).toContain(text);
    expect(row).not.toContain("working…");
  });

  it("says a build is working", () => {
    expect(list([summary({ running: true })])).toContain("working…");
  });

  it("leaves the agency out while one is picked", () => {
    const html = list([summary()], "a1");
    expect(html).not.toContain("North Star");
    expect(html).not.toContain(">Agency<");
  });

  it("says when there are none, with the New build button", () => {
    const html = list([]);
    expect(html).toContain("No websites yet");
    expect(html.split("New build</button>")).toHaveLength(2);
  });
});

describe("the new build form", () => {
  it("starts with the client from the address", () => {
    const html = renderToStaticMarkup(
      createElement(NewBuildForm, { agencyId: null, client: { id: "c1", name: "Ace Plumbing", agencyName: "North Star" }, fromAddress: true, rereadList: () => {} }),
    );
    expect(html).toContain("Ace Plumbing");
    expect(html).toContain("North Star");
    expect(html).toContain("Start build");
    expect(html).not.toContain("<input");
  });

  it("starts with the search when there is none", () => {
    const html = renderToStaticMarkup(createElement(NewBuildForm, { agencyId: null, client: null, fromAddress: false, rereadList: () => {} }));
    expect(html).toContain("<input");
    // Only the count is read out, not the whole list of clients.
    expect(html.match(/<[^>]*aria-live[^>]*>[^<]*<\/[a-z]+>/g)).toEqual([expect.stringMatching(/^<p[^>]*class="sr-only"[^>]*><\/p>$/)]);
    expect(html).not.toContain("No active clients found");
    expect(html).toMatch(/<button[^>]* disabled=""[^>]*>[^<]*Start build/);
  });
});

describe("the chat", () => {
  it("tells you what to do when it is empty", () => {
    const html = chat([]);
    expect(html).toContain("Tell the website agent what to build");
    expect(html).toContain("It reads this client&#x27;s Brain first, asks what is missing and shows you designs before it builds.");
  });

  it("shows who wrote each message", () => {
    const html = chat([user(), message({ content: "Here it is" })]);
    expect(html).toContain("Ana");
    expect(html).toContain("Website agent");
    expect(html).toContain("Here it is");
  });

  it("shows pictures in the chat and every other file as a download", () => {
    const html = chat([message({ files: [file("f1", "home.PNG"), file("f2", "tokens.css"), file("f3", "logo.svg")] })]);
    expect(html).toMatch(/<a[^>]*href="\/api\/websites\/files\/f1\?inline=1"[^>]*target="_blank"/);
    const img = html.match(/<img[^>]*>/g) ?? [];
    expect(img).toHaveLength(1);
    expect(img[0]).toContain('src="/api/websites/files/f1?inline=1"');
    expect(img[0]).toContain('alt="home.PNG"');
    expect(img[0]).toContain('loading="lazy"');
    for (const id of ["f2", "f3"]) expect(html).toMatch(new RegExp(`<a[^>]*href="/api/websites/files/${id}"[^>]*download`));
  });

  it("shows the last status line and Stop while a reply runs, and no sending", () => {
    const html = chat([user(), message({ status: "RUNNING", statusLines: ["Reading…", "Drawing the homepage…"] })], { running: true });
    expect(html).toContain("Drawing the homepage…");
    expect(html).toContain("Stop</button>");
    expect(html).toMatch(/<textarea[^>]* disabled=""/);
  });

  it("shows under a finished reply which files weren't saved, and no other status line", () => {
    const statusLines = ["Writing a file…", "File not saved: video.mp4", "File not saved: ../bad.md (name not allowed)"];
    const html = chat([message({ content: "Here it is", statusLines })]);
    expect(html).toContain("File not saved: video.mp4");
    expect(html).toContain("File not saved: ../bad.md (name not allowed)");
    expect(html).not.toContain("Writing a file…");
  });

  it("has no spinner and no Stop for a reply whose build was lost", () => {
    const html = chat([user(), message({ status: null, content: "Half a reply" })]);
    expect(html).toContain("Half a reply");
    expect(html).not.toContain("animate-spin");
    expect(html).not.toContain("Stop</button>");
  });

  it("shows why a reply failed, and what it used", () => {
    const usage = { tokens: 1200, cacheReads: 0, inputTokens: 1000, outputTokens: 200, cacheWrites: 0, steps: 3, seconds: 60, costUsd: 0.5 };
    const html = chat([message({ status: "FAILED", error: "The agent took too long and was stopped.", usage })]);
    expect(html).toContain("The agent took too long and was stopped.");
    expect(html).toContain("1.2k tokens · 3 steps · 1m 0s · ≈ $0.50");
  });
});

it("names no brand of ours on any screen", () => {
  expect(list([summary()]) + list([]) + chat([]) + chat([user(), message({ content: "Hi" })])).not.toMatch(BRANDS);
});
