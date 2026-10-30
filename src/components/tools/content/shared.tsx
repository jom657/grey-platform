import type { BlogPostStatus, SocialPostStatus } from "@prisma/client";

export function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${className}`}>
      {children}
    </span>
  );
}

const AMBER = "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-amber-500/25";
const EMERALD = "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25";
const ROSE = "bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-rose-500/25";
const PRIMARY = "bg-primary/12 text-primary ring-primary/25";
const MUTED = "bg-muted text-muted-foreground ring-border/60";
const SKY = "bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-sky-500/25";
export const TONE = { AMBER, EMERALD, ROSE, PRIMARY, MUTED, SKY } as const;

/** Marks a LOCAL (neighborhood / town) post; keyword posts get no chip. */
export function LocalChip({ kind, area }: { kind?: string | null; area?: string | null }) {
  if (kind !== "LOCAL") return null;
  return <Chip className={SKY}>{area ? `Local · ${area}` : "Local"}</Chip>;
}

export const POST_STATUS: Record<BlogPostStatus, { label: string; cls: string }> = {
  PENDING_APPROVAL: { label: "Awaiting approval", cls: AMBER },
  CLIENT_REVIEW: { label: "With client", cls: SKY },
  CHANGES_REQUESTED: { label: "Changes requested", cls: ROSE },
  APPROVED: { label: "Client approved", cls: EMERALD },
  PUBLISHING: { label: "Publishing", cls: PRIMARY },
  PUBLISHED: { label: "Published", cls: EMERALD },
  PARTIAL: { label: "Partly published", cls: AMBER },
  FAILED: { label: "Failed", cls: ROSE },
  REJECTED: { label: "Rejected", cls: MUTED },
};

export const SOCIAL_STATUS: Record<SocialPostStatus, { label: string; cls: string; dot: string }> = {
  PENDING: { label: "Waiting", cls: MUTED, dot: "bg-muted-foreground/40" },
  PUBLISHED: { label: "Posted", cls: EMERALD, dot: "bg-emerald-500" },
  FAILED: { label: "Failed", cls: ROSE, dot: "bg-rose-500" },
  SKIPPED: { label: "Skipped", cls: MUTED, dot: "bg-muted-foreground/40" },
  MANUAL: { label: "Manual", cls: AMBER, dot: "bg-amber-500" },
};

export const TOPIC_SOURCE = {
  QUEUED: { label: "Queued", cls: SKY },
  AGENT: { label: "Agent", cls: PRIMARY },
  RESEARCH: { label: "Researched", cls: EMERALD },
} as const;

export const SHORT_CHANNEL = {
  GBP: "GBP",
  FACEBOOK: "FB",
  INSTAGRAM: "IG",
  LINKEDIN: "IN",
  X: "X",
  PINTEREST: "PIN",
} as const;

export const driveThumb = (id: string, w = 800) => `https://drive.google.com/thumbnail?id=${id}&sz=w${w}`;

/** A "Create post" draft reads as "Draft"; a scheduled post waiting for review as "Awaiting approval". */
export const postStatusLabel = (status: BlogPostStatus, manual: boolean) =>
  status === "PENDING_APPROVAL" && manual ? "Draft" : POST_STATUS[status].label;

// Rendered article body. The HTML was sanitized to a small tag allowlist
// (src/lib/blog/validate.ts) before it was stored, so rendering it is safe.
export const ARTICLE =
  "text-[13.5px] leading-relaxed text-foreground/90 [&>*:first-child]:mt-0 [&_h2]:mt-5 [&_h2]:text-[16px] [&_h2]:font-semibold [&_h2]:text-foreground " +
  "[&_h3]:mt-4 [&_h3]:text-[14px] [&_h3]:font-semibold [&_h3]:text-foreground [&_p]:mt-2 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5 " +
  "[&_ol]:mt-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:mt-1 [&_a]:text-primary [&_a]:underline [&_blockquote]:mt-3 " +
  "[&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground " +
  "[&_table]:mt-3 [&_table]:w-full [&_table]:border-collapse [&_table]:text-[12.5px] [&_th]:border [&_th]:border-border/60 " +
  "[&_th]:bg-muted/60 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_td]:border [&_td]:border-border/60 " +
  "[&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top " +
  "[&_figure]:mt-4 [&_figure]:overflow-hidden [&_figure]:rounded-lg [&_figure]:border [&_figure]:border-border/60 " +
  "[&_figcaption]:px-3 [&_figcaption]:py-1.5 [&_figcaption]:text-[12px] [&_figcaption]:text-muted-foreground";
