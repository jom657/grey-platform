// Client-safe video editor preset constants (no Prisma): workflows, the kit skill
// each one starts from, and the formats a preset can pick.

export const WORKFLOWS = [
  "full_edit",
  "cut_silences",
  "cut_mistakes",
  "short_form_edit",
  "short_form_video",
  "make_a_video",
  "motion_graphics",
  "showreel_match",
  "website_to_video",
  "captions_only",
  "custom",
] as const;
export type Workflow = (typeof WORKFLOWS)[number];

export const WORKFLOW_LABEL: Record<Workflow, string> = {
  full_edit: "Full edit (cuts, story, motion graphics)",
  cut_silences: "Cut silences",
  cut_mistakes: "Cut mistakes",
  short_form_edit: "Long video → shorts",
  short_form_video: "Short-form video",
  make_a_video: "Make a video from photos / clips",
  motion_graphics: "Motion graphics over footage",
  showreel_match: "Match a reference video",
  website_to_video: "Website → video",
  captions_only: "Captions only",
  custom: "Custom",
};

export const WORKFLOW_SKILL: Record<Workflow, string> = {
  full_edit: "edit-video",
  cut_silences: "cut-silences",
  cut_mistakes: "cut-mistakes",
  short_form_edit: "short-form-edit",
  short_form_video: "short-form-video",
  make_a_video: "make-a-video",
  motion_graphics: "style-library",
  showreel_match: "motion-showreel",
  website_to_video: "website-to-hyperframes",
  captions_only: "hyperframes",
  custom: "edit-video",
};

/** Plain-words help for the preset picker: what each workflow makes and what to give it. */
export const WORKFLOW_GUIDE: Record<Workflow, { makes: string; give: string }> = {
  full_edit: {
    makes: "A finished edit of recorded footage: tight cuts, a clear story, B-roll and motion graphics on key moments.",
    give: "One or more recorded videos (talking head, interview, vlog).",
  },
  cut_silences: { makes: "The same video with pauses and dead air removed.", give: "A recorded video with speech." },
  cut_mistakes: {
    makes: "The same video with flubs, restarts and repeated takes removed.",
    give: "A recorded video with speech.",
  },
  short_form_edit: {
    makes: "Vertical shorts cut from the strongest moments of a long video, each with a hook and captions.",
    give: "A long video: podcast, live stream, webinar.",
  },
  short_form_video: {
    makes: "One short vertical video built around a single idea.",
    give: "Clips or photos, and the idea in Instructions.",
  },
  make_a_video: {
    makes: "A new video made from photos and clips, with on-screen text, music and transitions.",
    give: "Photos or clips in Drive (10 to 30 good ones is ideal).",
  },
  motion_graphics: { makes: "Animated titles, callouts and graphics over your footage.", give: "A video to add graphics to." },
  showreel_match: {
    makes: "A video with the pacing and style of a reference video, using your own footage.",
    give: "Your photos or clips, and the reference video's link.",
  },
  website_to_video: {
    makes: "A video built from a web page: its headlines, facts, images and brand colors.",
    give: "A blog post or website URL. Drive links are optional.",
  },
  captions_only: {
    makes: "The same video with accurate burned-in captions. Nothing else changes.",
    give: "A video with speech.",
  },
  custom: { makes: "Whatever you describe in Instructions.", give: "Any sources, and clear instructions." },
};

type DescribablePreset = {
  workflow: string;
  aspectRatio: string;
  targetSeconds: number | null;
  music: boolean;
  captionStyle: string | null;
  instructions: string | null;
};

const guideFor = (workflow: string) => WORKFLOW_GUIDE[workflow as Workflow] ?? WORKFLOW_GUIDE.custom;

const fmtLength = (s: number | null) =>
  s == null ? "fits the content" : s < 120 ? `about ${s} s` : `about ${Math.round((s / 60) * 10) / 10} min`;

export function describePreset(p: DescribablePreset) {
  const g = guideFor(p.workflow);
  return {
    makes: g.makes,
    give: g.give,
    format: [p.aspectRatio, fmtLength(p.targetSeconds), p.music ? "music" : "no music", ...(p.captionStyle ? [p.captionStyle] : [])],
    instructions: p.instructions,
  };
}

/** How the New video dialog labels the reference URL field for a workflow. */
export function referenceFieldFor(workflow: string | undefined) {
  if (workflow === "website_to_video")
    return { label: "Blog post or website URL", placeholder: "https://client.com/blog/is-a-metal-roof-worth-it", required: true, prominent: true };
  if (workflow === "showreel_match")
    return { label: "Reference video URL", placeholder: "A YouTube, Instagram or Drive link to the video to match", required: false, prominent: true };
  return {
    label: "Reference video or website (optional)",
    placeholder: "A video to match the style of, or a website to turn into a video",
    required: false,
    prominent: false,
  };
}

export const ASPECT_RATIOS = ["9:16", "16:9", "1:1", "4:5"] as const;
export const QUALITIES = ["draft", "standard", "high"] as const;
