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

export const ASPECT_RATIOS = ["9:16", "16:9", "1:1", "4:5"] as const;
export const QUALITIES = ["draft", "standard", "high"] as const;
