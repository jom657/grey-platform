// Video editor presets: named starting points (workflow + format + style) that
// admins/managers curate. Each workflow maps to the herk-edit-kit / HyperFrames
// skill the agent starts from on the sidecar.
import prisma from "@/lib/prisma";
import { ASPECT_RATIOS, QUALITIES, WORKFLOWS, type Workflow } from "@/lib/video-editor/presets-shared";

export { ASPECT_RATIOS, QUALITIES, WORKFLOWS, WORKFLOW_LABEL, WORKFLOW_SKILL, type Workflow } from "@/lib/video-editor/presets-shared";

export type PresetInput = {
  name: string;
  workflow: Workflow;
  aspectRatio: (typeof ASPECT_RATIOS)[number];
  targetSeconds: number | null;
  quality: (typeof QUALITIES)[number];
  style: string | null;
  captionStyle: string | null;
  music: boolean;
  instructions: string | null;
  enabled: boolean;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function validatePreset(input: unknown): { ok: true; value: PresetInput } | { ok: false; problems: string[] } {
  const i = (input ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const name = str(i.name);
  if (!name) problems.push("Name is required");
  else if (name.length > 80) problems.push("Name is too long (80 max)");
  if (!WORKFLOWS.includes(i.workflow as Workflow)) problems.push("Unknown workflow");
  if (!ASPECT_RATIOS.includes(i.aspectRatio as PresetInput["aspectRatio"])) problems.push("Unknown aspect ratio");
  const quality = (i.quality ?? "standard") as PresetInput["quality"];
  if (!QUALITIES.includes(quality)) problems.push("Unknown quality");
  let targetSeconds: number | null = null;
  if (i.targetSeconds !== undefined && i.targetSeconds !== null && i.targetSeconds !== "") {
    targetSeconds = Number(i.targetSeconds);
    if (!Number.isInteger(targetSeconds) || targetSeconds < 5 || targetSeconds > 3600)
      problems.push("Target length must be 5-3600 seconds");
  }
  const instructions = str(i.instructions);
  if (instructions && instructions.length > 4000) problems.push("Instructions are too long (4000 max)");
  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    value: {
      name: name!,
      workflow: i.workflow as Workflow,
      aspectRatio: i.aspectRatio as PresetInput["aspectRatio"],
      targetSeconds,
      quality,
      style: str(i.style),
      captionStyle: str(i.captionStyle),
      music: i.music === undefined ? true : !!i.music,
      instructions,
      enabled: i.enabled === undefined ? true : !!i.enabled,
    },
  };
}

type Seed = Omit<PresetInput, "quality" | "enabled" | "style" | "captionStyle"> & { captionStyle?: string };

export const SEED_PRESETS: Seed[] = [
  {
    name: "Promo reel 9:16",
    workflow: "make_a_video",
    aspectRatio: "9:16",
    targetSeconds: 30,
    music: true,
    instructions:
      "A punchy promo reel from the client's photos and clips: strong hook in the first 2 seconds, one idea per beat, short on-screen text, end on a clear call to action.",
  },
  {
    name: "Talking-head clean-up 16:9",
    workflow: "full_edit",
    aspectRatio: "16:9",
    targetSeconds: null,
    music: false,
    captionStyle: "clean lower captions",
    instructions: "Cut silences and mistakes, keep the speaker's natural rhythm, add burned-in captions. Light motion graphics only where they help.",
  },
  {
    name: "YouTube full edit 16:9",
    workflow: "full_edit",
    aspectRatio: "16:9",
    targetSeconds: null,
    music: true,
    instructions: "Full YouTube edit: tight cuts, a story arc with a hook and payoff, B-roll and motion graphics on key beats, chapters-friendly pacing.",
  },
  {
    name: "Long video → 3 shorts",
    workflow: "short_form_edit",
    aspectRatio: "9:16",
    targetSeconds: 45,
    music: false,
    captionStyle: "bold word-by-word captions",
    instructions: "Find the 3 strongest standalone moments and turn each into its own 9:16 short with a hook, captions and a payoff. Deliver them as one video with the 3 shorts back to back, and list their timestamps in notes.",
  },
  {
    name: "Website → promo video",
    workflow: "website_to_video",
    aspectRatio: "16:9",
    targetSeconds: 45,
    music: true,
    instructions: "Turn the reference website into a promo video: real headlines, offers and visuals from the site, brand colors, a closing call to action.",
  },
  {
    name: "Blog → Q&A short",
    workflow: "website_to_video",
    aspectRatio: "9:16",
    targetSeconds: 45,
    music: true,
    captionStyle: "bold word-by-word captions",
    instructions:
      "Turn the reference blog post into a Q&A short built with the qa-short template (MAGNETOS.md → Q&A short, templates/qa-short): fill content.json from the reference post and brand.json from the BRAND section. Use the questions a customer would really ask that the post answers (as many as the title promises when the post answers that many, else 3); each answer one or two short spoken lines taken from the post, no facts or claims it doesn't make. Use the client's own job photos from their Drive (or the source photos when given) on most scenes. Free voiceover, music low under it. Close with the business name and \"Read the full guide on\" the site.",
  },
  {
    name: "Match a reference video",
    workflow: "showreel_match",
    aspectRatio: "9:16",
    targetSeconds: 30,
    music: true,
    instructions: "Analyse the reference video's pacing, beat grid and motion style, then build ours from the sources in that style (never copy its content).",
  },
  {
    name: "Captions only",
    workflow: "captions_only",
    aspectRatio: "9:16",
    targetSeconds: null,
    music: false,
    captionStyle: "bold word-by-word captions",
    instructions: "Keep the footage as is. Only add accurate burned-in captions.",
  },
  {
    name: "Custom",
    workflow: "custom",
    aspectRatio: "16:9",
    targetSeconds: null,
    music: true,
    instructions: null,
  },
];

export async function ensureSeedPresets(): Promise<void> {
  if ((await prisma.videoPreset.count()) > 0) return;
  await prisma.videoPreset.createMany({
    data: SEED_PRESETS.map((p, position) => ({
      name: p.name,
      workflow: p.workflow,
      aspectRatio: p.aspectRatio,
      targetSeconds: p.targetSeconds,
      captionStyle: p.captionStyle ?? null,
      music: p.music,
      instructions: p.instructions,
      position,
    })),
  });
}
