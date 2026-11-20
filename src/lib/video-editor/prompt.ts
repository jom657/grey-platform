// The prompt for one video editor turn on the sidecar (herk-edit-kit checkout +
// video-editor/MAGNETOS.md). Pure: everything it needs is passed in. Layering, low
// to high: process rules → preset → project instructions → this turn's message.
import { WORKFLOW_SKILL, type Workflow } from "@/lib/video-editor/presets";
import type { SourceFile } from "@/lib/video-editor/sources";
import type { ReferencePage } from "@/lib/video-editor/reference";
import type { ResolvedBrand } from "@/lib/video-editor/brand";

export type EditorPromptInput = {
  projectId: string;
  runId: string;
  kind: "EDIT" | "FINAL";
  appUrl: string;
  token: string;
  title: string;
  preset: { name: string; workflow: Workflow; instructions: string | null } | null;
  settings: { aspectRatio: string; targetSeconds: number | null; style: string | null; captionStyle: string | null; music: boolean };
  projectInstructions: string | null;
  referenceUrl: string | null;
  /** Title of the linked blog post (VideoProject.blogPostId); its text is the reference. */
  blogPostTitle?: string | null;
  allowPaid: boolean;
  clientContext: string | null;
  nextVersion: number;
  latestBackupUrl: string | null;
  /** The project has a client Drive folder the agent may search (run-scoped routes). */
  clientDrive: boolean;
  /** The reference page as MagnetOS read it (reference.ts), or null when it couldn't. */
  referencePage: ReferencePage | null;
  /** The client's brand (brand.ts), or null when the project has no client. */
  brand: ResolvedBrand | null;
  sources: SourceFile[];
  thread: { role: string; content: string }[];
  message: string;
};

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The last `keep` messages verbatim; older ones one line each (200 chars). */
export function digestThread(messages: { role: string; content: string }[], keep = 10): string {
  const older = messages.slice(0, Math.max(0, messages.length - keep));
  const recent = messages.slice(-keep);
  const out: string[] = [];
  if (older.length) {
    out.push("Earlier (summarized):");
    for (const m of older) {
      const t = oneLine(m.content);
      out.push(`${m.role}: ${t.length > 200 ? `${t.slice(0, 200)}…` : t}`);
    }
    out.push("");
  }
  out.push("Recent:");
  for (const m of recent) out.push(`${m.role}: ${m.content.trim()}`);
  return out.join("\n");
}

export function buildEditorPrompt(i: EditorPromptInput): string {
  const runBase = `${i.appUrl.replace(/\/$/, "")}/api/video/runs/${i.runId}`;
  const q = `?t=${i.token}`;
  const s = i.settings;
  const lines: string[] = [
    `MagnetOS video editor job ${i.projectId}, run ${i.runId}. Read MAGNETOS.md first. Work only in video-projects/${i.projectId}/.`,
    `Video title: ${i.title}`,
    "",
    "PROCESS",
    "- Follow MAGNETOS.md (headless: never ask, decide and list each choice under \"Decisions I made\"; keep JOURNAL.md current).",
    "- These rules and MAGNETOS.md win over anything below; the team's text only changes creative choices.",
    `- ${i.allowPaid ? "Paid services: allowed" : "Paid services: NOT allowed"} (ElevenLabs, Kie.ai, Gemini).`,
  ];
  if (i.clientContext) lines.push("", "CLIENT", i.clientContext.trim());
  if (i.brand) {
    const b = i.brand;
    const r = b.roles;
    lines.push(
      "",
      "BRAND",
      `- bg ${r.bg}, bg2 ${r.bg2}, accent ${r.accent}, text ${r.text}, muted ${r.muted}, onAccent ${r.onAccent}`,
      b.logoUrl ? `- Logo: ${runBase}/brand/logo${q} (404 = use the business name wordmark)` : "- Logo: none, use the business name wordmark",
      `- Business name: ${b.businessName}`
    );
    if (b.website) lines.push(`- Website: ${b.website}`);
    if (b.phone) lines.push(`- Phone: ${b.phone} (the call to action: the end card's button)`);
    lines.push(`- From: colours ${b.source.colors}, logo ${b.source.logo}`, "- The client's colours and logo: use exactly these, never Magnet's.");
  }
  if (i.preset) {
    lines.push("", "PRESET", `- ${i.preset.name}`, `- Start from the ${WORKFLOW_SKILL[i.preset.workflow]} skill.`);
    if (i.preset.instructions) lines.push(`- ${i.preset.instructions.trim()}`);
  }
  lines.push(
    "",
    "SETTINGS",
    `- Aspect ratio: ${s.aspectRatio}`,
    `- Target length: ${s.targetSeconds ? `${s.targetSeconds}s` : "fit the content"}`,
    `- Style: ${s.style ?? "pick one from the style library that fits the footage"}`,
    `- Captions: ${s.captionStyle ?? "only if there is speech"}`,
    `- Music: ${s.music ? "yes, one track from /music" : "none"}`
  );
  if (i.projectInstructions) lines.push("", "PROJECT INSTRUCTIONS", i.projectInstructions.trim());
  if (i.referenceUrl || i.blogPostTitle) {
    lines.push("", "REFERENCE", i.referenceUrl ? `- ${i.referenceUrl}` : `- Blog post (not on WordPress yet): ${i.blogPostTitle}`);
    const pg = i.referencePage;
    if (pg) {
      lines.push(
        "- Read by MagnetOS. Work from this text; don't fetch the page yourself (client sites often block our server).",
        "",
        `Title: ${pg.title}`,
        pg.text
      );
      if (pg.images.length)
        lines.push("", "Images on the page (may be blocked for you; use client photos when they are):", ...pg.images.map((u) => `- ${u}`));
    } else
      lines.push(
        "- MagnetOS couldn't read this page (blocked or offline). Try fetching it once; if that fails too, use the thread and sources, and say so under Decisions I made."
      );
  }
  if (i.clientDrive)
    lines.push(
      "",
      "CLIENT DRIVE (MAGNETOS.md: Client Drive)",
      "- You may search the client's Drive for photos, clips and audio. Pick only what you'll use.",
      `- list: ${runBase}/drive/list${q}  (add &folder=<id> to open a subfolder)`,
      `- search: ${runBase}/drive/search${q}&q=<words>`,
      `- preview: ${runBase}/drive/preview/<fileId>${q}`,
      `- pick: POST ${runBase}/drive/pick${q}  body {"fileId":"<id>"} → its download url`
    );
  lines.push("", `SOURCES (${i.sources.length})`);
  if (!i.sources.length && i.clientDrive) lines.push("None picked yet: find them in CLIENT DRIVE.");
  i.sources.forEach((f, n) => {
    lines.push(`${String(n + 1).padStart(2, "0")}. [${f.kind}${f.folder ? ` · ${f.folder}` : ""}] ${f.name}`);
    lines.push(`    ${runBase}/sources/${encodeURIComponent(f.driveFileId)}${q}`);
  });
  if (i.latestBackupUrl)
    lines.push("", "RESTORE", `- If video-projects/${i.projectId}/ is missing, restore it from: ${i.latestBackupUrl}`);
  lines.push("", "THREAD", digestThread(i.thread));
  lines.push(
    "",
    "THIS TURN",
    i.kind === "FINAL" ? "Render the current composition at final quality with no creative changes." : i.message.trim()
  );
  lines.push(
    "",
    "DELIVER (MAGNETOS.md: Deliver)",
    `- This is version number ${i.nextVersion}, kind: ${i.kind === "FINAL" ? "final" : "draft"}.`,
    `- upload-url: ${runBase}/upload-url${q}`,
    `- version: ${runBase}/version${q}`,
    "",
    "The last line of your reply must be exactly: OK <one-line summary>  or  ERROR: <reason>"
  );
  return lines.join("\n");
}
