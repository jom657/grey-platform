// The blog video in the WordPress body: a Gutenberg video block (self-hosted MP4 in
// the client's media library, poster = the thumbnail, loads only on play), placed
// after the post's first section.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function videoBlockHtml(v: { url: string; posterUrl: string | null; title: string }): string {
  const poster = v.posterUrl ? ` poster="${esc(v.posterUrl)}"` : "";
  return (
    `<!-- wp:video -->\n<figure class="wp-block-video"><video controls preload="none" playsinline${poster} src="${esc(v.url)}" ` +
    `style="display:block;width:100%;max-width:360px;margin:0 auto"></video><figcaption>${esc(v.title)}</figcaption></figure>\n<!-- /wp:video -->`
  );
}

/** Before the second <h2> (after the first section); appended when the post has fewer. */
export function insertVideoBlock(html: string, block: string): string {
  const h2s = [...html.matchAll(/<h2[\s>]/gi)];
  if (h2s.length >= 2) {
    const at = h2s[1].index!;
    return `${html.slice(0, at)}${block}\n${html.slice(at)}`;
  }
  return `${html}\n${block}`;
}
