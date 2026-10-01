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

export const POST_STATUS: Record<BlogPostStatus, { label: string; cls: string }> = {
  PENDING_APPROVAL: { label: "Awaiting approval", cls: AMBER },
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
