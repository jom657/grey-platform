import { pickFiles } from "@/lib/agency-agents/run-shared";
import { clientsFound, notSavedLines, savedOn } from "../labels";

it("writes a file's date in the given time zone, or the reader's own", () => {
  const iso = "2026-12-29T23:30:00.000Z";
  expect(savedOn(iso, "UTC")).toBe("Dec 29, 2026");
  expect(savedOn(iso, "Asia/Tokyo")).toBe("Dec 30, 2026");
  expect(savedOn(iso)).toBe(savedOn(iso, Intl.DateTimeFormat().resolvedOptions().timeZone));
});

it("finds the lines a run writes about files that weren't saved", () => {
  const { notSaved } = pickFiles({ files: [{ name: "../bad.md", size: 1, base64: "eA==" }], skipped: [{ name: "video.mp4", reason: "too large" }] }, []);
  expect(notSaved).toHaveLength(2);
  expect(notSavedLines(["Writing a file…", ...notSaved])).toEqual(notSaved);
});

it("counts the clients found", () => {
  expect([0, 1, 20].map(clientsFound)).toEqual(["No active clients found", "1 client found", "20 clients found"]);
});
