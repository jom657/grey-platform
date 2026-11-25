import { format } from "date-fns";
import { TRACKER_STATUS_LABEL, type TrackerRow } from "@/lib/blog/tracker";
import type { Destination, PlacementPart } from "@/lib/blog/placements";
import { downloadCsv, fileSlug, today } from "./csv";

const CSV_PLACEMENTS: { label: string; destination: Destination; kind: PlacementPart["kind"] }[] = [
  { label: "Google", destination: "GOOGLE", kind: "post" },
  { label: "YouTube", destination: "YOUTUBE", kind: "short" },
  { label: "Facebook post", destination: "FACEBOOK", kind: "post" },
  { label: "Facebook Reel", destination: "FACEBOOK", kind: "reel" },
  { label: "Instagram post", destination: "INSTAGRAM", kind: "post" },
  { label: "Instagram Reel", destination: "INSTAGRAM", kind: "reel" },
  { label: "LinkedIn", destination: "LINKEDIN", kind: "post" },
  { label: "X", destination: "X", kind: "post" },
  { label: "Pinterest", destination: "PINTEREST", kind: "post" },
  { label: "WordPress.com", destination: "WORDPRESS_COM", kind: "post" },
  { label: "Blogger", destination: "BLOGGER", kind: "post" },
  { label: "Tumblr", destination: "TUMBLR", kind: "post" },
];

const liveUrlOf = (r: TrackerRow, destination: Destination, kind: PlacementPart["kind"]) =>
  r.placements.find((p) => p.destination === destination)?.parts.find((x) => x.kind === kind && x.state === "LIVE")?.url ?? "";

/** Tracker → CSV with the Blogs-tab columns (kw-weakness-finder Step 8), plus Client and one live link per placement. */
export function downloadTrackerCsv(rows: TrackerRow[], name: string) {
  downloadCsv(`blog-tracker-${fileSlug(name)}-${today()}.csv`, [
    [
      "Client",
      "Title / Topic",
      "Target Keyword",
      "Content Angle",
      "SERP Score",
      "Current Rank",
      "Status",
      "Live URL",
      "Published Date",
      "Word Count",
      "Notes",
      ...CSV_PLACEMENTS.map((c) => c.label),
    ],
    ...rows.map((r) => [
      r.clientName,
      r.title,
      r.keyword,
      r.angle,
      r.serpScore,
      r.currentRank,
      TRACKER_STATUS_LABEL[r.status],
      r.liveUrl,
      r.publishedAt ? format(new Date(r.publishedAt), "yyyy-MM-dd") : "",
      r.wordCount,
      r.notes,
      ...CSV_PLACEMENTS.map((c) => liveUrlOf(r, c.destination, c.kind)),
    ]),
  ]);
}
