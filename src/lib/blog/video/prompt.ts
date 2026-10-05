// The prompt for one "MagnetOS blog video job" on the sidecar (client-video-pack
// skill + its MAGNETOS.md). Pure: everything it needs is passed in.

export const VIDEO_TEMPLATES = ["list", "mistake", "montage", "before_after"] as const;
export type VideoTemplate = (typeof VIDEO_TEMPLATES)[number];
export const VIDEO_TEMPLATE_LABEL: Record<VideoTemplate, string> = {
  list: "3 Signs / tips list",
  mistake: "Don't make this mistake",
  montage: "Job montage",
  before_after: "Before / after",
};

/** Blog angle → the client-video-pack template that fits it best. */
export function suggestTemplate(angle: string | null | undefined): VideoTemplate {
  switch ((angle ?? "").toLowerCase()) {
    case "problem-solution":
      return "mistake";
    case "local service":
      return "montage";
    default:
      return "list"; // cost guide, how-to, comparison, unknown
  }
}

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The post's short answer + H2/H3 outline, so the video matches what the post says. */
export function outlineOf(html: string): { shortAnswer: string; headings: string[] } {
  const first = html.match(/^\s*<p>([\s\S]*?)<\/p>/i);
  const shortAnswer = first ? textOf(first[1]).replace(/^short answer:?\s*/i, "") : "";
  const headings = [...html.matchAll(/<h([23])>([\s\S]*?)<\/h\1>/gi)].map((m) => `${m[1] === "3" ? "  - " : "- "}${textOf(m[2])}`);
  return { shortAnswer: shortAnswer.slice(0, 600), headings: headings.slice(0, 30) };
}

export type VideoPromptInput = {
  jobId: string;
  appUrl: string;
  token: string;
  template: VideoTemplate;
  client: {
    name: string;
    website: string | null;
    phone: string | null;
    services: string[];
    areas: string[];
    brandColors: string[];
  };
  post: { title: string; keyword: string; angle: string | null; html: string };
  photos: { driveFileId: string; name: string; source: "optimized" | "client"; folder: string }[];
};

export function buildVideoPrompt(i: VideoPromptInput): string {
  const W = `/tmp/video-jobs/${i.jobId}`;
  const base = `${i.appUrl.replace(/\/$/, "")}/api/blog/video-jobs/${i.jobId}`;
  const { shortAnswer, headings } = outlineOf(i.post.html);
  const photoLines = i.photos.map(
    (p, n) =>
      `${String(n + 1).padStart(2, "0")}. [${p.source}${p.folder ? ` · ${p.folder}` : ""}] ${p.name}\n    ${base}/photos/${encodeURIComponent(p.driveFileId)}?t=${i.token}`
  );
  return [
    `MagnetOS blog video job ${i.jobId}. Use the client-video-pack skill (read SKILL.md, VIDEO-RULES.md and MAGNETOS.md first) and the shorts-titles-captions skill.`,
    "You are headless: nobody can answer questions. Make exactly ONE 9:16 video that makes a viewer want to read the blog post below. Never post or message anything.",
    `Workdir W=${W}`,
    "",
    "CLIENT",
    `- Business: ${i.client.name}`,
    `- Website: ${i.client.website ?? "(none)"}`,
    `- Phone: ${i.client.phone ?? "(none: use no phone number at all)"}`,
    `- Services: ${i.client.services.join(", ") || "(none listed)"}`,
    `- Service areas: ${i.client.areas.join(", ") || "(none listed)"}`,
    `- Brand colors: ${i.client.brandColors.join(", ") || "(none: take them from the website)"}`,
    "- Voice, facts and Do/Don't rules: the client context at the top of this prompt, when present. Real claims only (log each in SOURCES.md).",
    "",
    "BLOG POST (the video's topic)",
    `- Title: ${i.post.title}`,
    `- Keyword: ${i.post.keyword}`,
    `- Angle: ${i.post.angle ?? "(none)"}`,
    `- Short answer: ${shortAnswer || "(none)"}`,
    "- Outline:",
    ...headings,
    "",
    `TEMPLATE: ${i.template} (${VIDEO_TEMPLATE_LABEL[i.template]}). Use another of ${VIDEO_TEMPLATES.join(", ")} only if the photos clearly can't support this one; say why in notes.`,
    "",
    `PHOTOS (${i.photos.length}): download with curl -fsSL "<url>" -o $W/photos/NN.jpg, then LOOK at each one. "optimized" photos were already vetted; "client" photos were NOT: skip faces, house numbers, plates, street signs, competitor branding, AI-made or blurry photos, and anything that is not the client's work. Before/after only from the same job and angle.`,
    ...photoLines,
    "",
    "MUSIC: one upbeat track from /music (MAGNETOS.md step 5).",
    "",
    "DELIVER (MAGNETOS.md step 8). Write $W/meta.json:",
    '  {"title": "<client-facing topic, Title Case, <= 60 chars>", "caption": "<caption: hook, problem, solution, CTA>", "hashtags": ["#A", "#B", "#C"], "template": "<template used>", "contentType": "FAQ|How-To|Tip|Before/After|Testimonial|Promo", "notes": "<photos used, music track, anything to check>", "sources": "<claim | page lines from SOURCES.md>"}',
    "then upload once both linters pass:",
    `  curl -fsS -X POST "${base}/upload?t=${i.token}" -F "video=@$W/out/<slug>.mp4;type=video/mp4" -F "thumbnail=@$W/out/<slug>.jpg;type=image/jpeg" -F "meta=<$W/meta.json"`,
    "The upload answers JSON. On an error it lists what to fix; fix it and upload again.",
    "",
    "Return ONLY one line: OK <video title>  or  ERROR: <reason>.",
  ].join("\n");
}
