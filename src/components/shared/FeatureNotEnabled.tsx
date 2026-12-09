import { Ban } from "lucide-react";

/** Shown instead of a tool or automation the selected agency doesn't have. */
export function FeatureNotEnabled({ hint }: { hint?: string } = {}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-12 text-center">
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground ring-1 ring-inset ring-border">
        <Ban className="h-5 w-5" />
      </span>
      <p className="text-base font-semibold">Not turned on for this agency</p>
      <p className="text-sm text-muted-foreground">
        {hint ?? "You can change that under Settings → Agencies, or switch agency in the sidebar."}
      </p>
    </div>
  );
}
