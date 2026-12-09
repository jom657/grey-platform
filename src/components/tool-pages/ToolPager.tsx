import Link from "next/link";
import type { Paged, ToolTab } from "@/lib/tool-pages/types";

/** Previous / Next links for one tab's server-side pages (`?tab=<tab>&page=N`). Nothing when one page. */
export function ToolPager({ tab, paged, noun }: { tab: ToolTab; paged: Pick<Paged<unknown>, "page" | "pages" | "total">; noun: string }) {
  if (paged.pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between text-sm text-muted-foreground">
      <span>Page {paged.page} of {paged.pages} ({paged.total} {noun})</span>
      <div className="flex gap-3">
        {paged.page > 1 ? (
          <Link className="text-primary hover:underline" href={`?tab=${tab}&page=${paged.page - 1}`}>Previous</Link>
        ) : null}
        {paged.page < paged.pages ? (
          <Link className="text-primary hover:underline" href={`?tab=${tab}&page=${paged.page + 1}`}>Next</Link>
        ) : null}
      </div>
    </nav>
  );
}
