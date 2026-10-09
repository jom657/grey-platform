/**
 * A template post (agency wp-blog-template) as the client's site renders it. The
 * body is 100% inline-styled for a white page, so it sits on a white "page" in both
 * themes instead of inheriting our panel colors. Scrolls sideways only if a table is
 * wider than the panel, like on a phone.
 */
export function DesignedPreview({ html }: { html: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border/60 bg-white px-4 py-6 text-[#2D2D2D] shadow-xs [color-scheme:light] sm:px-6">
      <div className="[&_a]:underline-offset-2" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
