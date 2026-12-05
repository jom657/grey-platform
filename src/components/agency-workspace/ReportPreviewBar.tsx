import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/** Slim bar above the live client report shown inside the app. */
export function ReportPreviewBar({ clientName, backHref }: { clientName: string; backHref: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-card px-4 py-1 sm:px-6">
      <Link href={backHref} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-foreground hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to {clientName}
      </Link>
      <p className="text-sm text-muted-foreground">This is the live report your client sees.</p>
    </div>
  );
}
