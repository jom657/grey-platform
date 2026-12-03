import { Eye, LogOut } from "lucide-react";
import { stopAgencyPreview } from "@/actions/agency-preview";
import { Button } from "@/components/ui/button";

// Shown across the portal while a platform ADMIN previews an agency as its
// owner. Exit clears the preview cookie, logs the stop and returns to the
// agency's page.
export function PreviewBanner({ brandName }: { brandName: string }) {
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-primary/30 bg-primary/10 px-4 py-2 sm:px-6"
    >
      <p className="flex min-w-0 items-center gap-2 text-sm text-foreground">
        <Eye className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span>
          Previewing <span className="font-semibold">{brandName}</span> as its owner. Read-only.
        </span>
      </p>
      <form action={stopAgencyPreview}>
        <Button type="submit" variant="outline" size="sm" className="bg-card">
          <LogOut className="h-4 w-4" />
          Exit preview
        </Button>
      </form>
    </div>
  );
}
