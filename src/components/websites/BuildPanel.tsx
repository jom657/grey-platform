"use client";

// Beside a build's chat: how far the site is, its staging address and every file so far. A column from lg
// up; on a smaller screen it sits above the chat, folded, with the current stage in its header.
import { useState, type Ref } from "react";
import { Check, ChevronDown, Circle, CircleDot, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { WebsiteFileView } from "@/lib/websites/read";
import { safeStagingUrl, stageLabel, stageSteps, type StageStep } from "@/lib/websites/stages";
import { FileList } from "./BuildFiles";

const FILES_SHOWN = 20;

/** Icon, look and words per state: never told apart by colour alone. */
const STEP: Record<StageStep["state"], { icon: typeof Check; iconClass: string; textClass: string; words: string }> = {
  done: { icon: Check, iconClass: "text-good", textClass: "text-foreground", words: "(done)" },
  current: { icon: CircleDot, iconClass: "text-primary", textClass: "font-semibold text-foreground", words: "(current stage)" },
  next: { icon: Circle, iconClass: "text-muted-foreground", textClass: "text-muted-foreground", words: "(still to come)" },
};

export function BuildPanel({
  ref,
  stage,
  stagingUrl,
  files,
}: {
  ref?: Ref<HTMLElement>;
  stage: string | null;
  stagingUrl: string | null;
  files: WebsiteFileView[];
}) {
  const [open, setOpen] = useState(false);
  const [allFiles, setAllFiles] = useState(false);
  const staging = safeStagingUrl(stagingUrl);
  const shownFiles = allFiles ? files : files.slice(0, FILES_SHOWN);

  return (
    <aside
      ref={ref}
      aria-label="Build details"
      className="self-start rounded-2xl border border-border bg-card lg:sticky lg:top-6 lg:order-last lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="build-details"
        className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-4 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
      >
        <span className="font-semibold text-foreground">Stage</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{stageLabel(stage)}</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      <div id="build-details" className={cn("space-y-5 border-t border-border p-4 lg:block lg:border-t-0 lg:p-5", !open && "hidden")}>
        <section>
          <h2 className="hidden text-sm font-semibold tracking-tight text-foreground lg:block">Stage</h2>
          <p className="hidden text-xs text-muted-foreground lg:block">{stageLabel(stage)}</p>
          <ol className="space-y-2 lg:mt-3">
            {stageSteps(stage).map((step) => {
              const { icon: Icon, iconClass, textClass, words } = STEP[step.state];
              return (
                <li key={step.key} aria-current={step.state === "current" ? "step" : undefined} className="flex items-center gap-2 text-sm">
                  <Icon className={cn("h-4 w-4 shrink-0", iconClass)} aria-hidden />
                  <span className={textClass}>{step.label}</span>
                  <span className="sr-only">{words}</span>
                </li>
              );
            })}
          </ol>
        </section>

        <section>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Staging site</h2>
          {staging ? (
            <a
              href={staging}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-md text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="truncate">{new URL(staging).host}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">Staging isn&apos;t connected yet</p>
          )}
        </section>

        <section>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Files</h2>
          {files.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">No files yet</p>
          ) : (
            <div className="mt-1">
              <FileList files={shownFiles} withDate />
              {shownFiles.length < files.length && (
                <Button type="button" variant="ghost" size="sm" className="mt-1 h-10 lg:h-8" onClick={() => setAllFiles(true)}>
                  Show all {files.length}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
