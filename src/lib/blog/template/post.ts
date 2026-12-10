// A stored template post → its designed body, for the three places it shows:
// the MagnetOS preview (images through the auth'd media route), WordPress (uploaded
// media URLs, wrapped in one Custom HTML block by the caller) and the HTML download.
import type { BlogAutomationConfig } from "@prisma/client";
import prisma from "@/lib/prisma";
import { parseDoc, type ResolvedDoc } from "@/lib/blog/doc";
import { blogMediaUrl, parseMedia, type MediaItem } from "@/lib/blog/media";
import { buildPalette, DEFAULT_DESIGN, normalize, parseDesign, PaletteError, toE164, type BlogDesign, type Palette } from "@/lib/blog/template/brand";
import { renderTemplate, type MediaRender, type TemplateSettings } from "@/lib/blog/template/render";
import { siteDomain } from "@/lib/blog/context";
import { localMapFor, localFooterHtml } from "@/lib/blog/template/map";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "+12086904948" → "(208) 690-4948"; anything else as typed. */
export function displayPhone(phone: string): string {
  const d = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : phone.trim();
}

/** The project Overview's brand colours → accent (most saturated mid tone) + dark (darkest). */
export function designFromBrandColors(raw: string | null | undefined): BlogDesign | null {
  let list: string[] = [];
  try {
    const v = JSON.parse(raw ?? "[]");
    if (Array.isArray(v)) list = v.map((x) => normalize(String(x))).filter((x): x is string => !!x);
  } catch {
    return null;
  }
  if (list.length === 0) return null;
  const hsl = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
    return { s, l };
  };
  const darkest = [...list].sort((a, b) => hsl(a).l - hsl(b).l)[0];
  // No genuinely dark brand colour: keep the default dark panel, use the most saturated as accent.
  const dark = hsl(darkest).l <= 0.35 ? darkest : DEFAULT_DESIGN.dark;
  const accent = [...list].filter((c) => c !== dark).sort((a, b) => hsl(b).s - hsl(a).s)[0] ?? DEFAULT_DESIGN.accent;
  return { accent, dark, source: "overview" };
}

/** Saved design → Overview colours → defaults. Never throws: an unreadable palette falls back to the defaults. */
export function paletteFor(design: BlogDesign): { palette: Palette; warning: string | null } {
  try {
    return { palette: buildPalette(design), warning: null };
  } catch (e) {
    const msg = e instanceof PaletteError ? e.message : String(e);
    return { palette: buildPalette(DEFAULT_DESIGN), warning: `${msg}. Default colours used instead (Blog settings → Design).` };
  }
}

export async function templateSettingsFor(
  clientAccountId: string,
  doc: ResolvedDoc,
  config?: Pick<BlogAutomationConfig, "design"> | null
): Promise<{ settings: TemplateSettings; warning: string | null; businessName: string }> {
  const [cfg, client] = await Promise.all([
    config ? Promise.resolve(config) : prisma.blogAutomationConfig.findUnique({ where: { clientAccountId }, select: { design: true } }),
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: {
        businessName: true,
        website: true,
        phone: true,
        serviceArea: true,
        project: { select: { overview: { select: { brandColors: true } } } },
      },
    }),
  ]);
  const design =
    parseDesign(cfg?.design) ?? designFromBrandColors(client?.project?.overview?.brandColors) ?? DEFAULT_DESIGN;
  const { palette, warning } = paletteFor(design);
  const phone = client?.phone?.trim() || null;
  const areas = (client?.serviceArea ?? "").split(/[\n;|,]+/).map((s) => s.trim()).filter(Boolean);
  return {
    warning,
    businessName: client?.businessName ?? "",
    settings: {
      palette,
      wrapperClass: design.wrapperClass || "mm-post",
      measurePx: design.measurePx ?? 700,
      domain: siteDomain(client?.website) ?? "",
      cta: {
        tel: toE164(phone),
        phoneDisplay: phone ? displayPhone(phone) : null,
        quoteUrl: design.quoteUrl || doc.resolved.contactUrl || null,
        micro1: design.micro1 ?? (areas.length ? `Serving ${areas.slice(0, 2).join(" and ")}` : undefined),
        micro2: design.micro2 ?? "No obligation, no pressure",
        secondaryLabel: design.secondaryLabel,
        secondaryLabelFooter: design.secondaryLabelFooter,
        trust: design.trust ?? [],
      },
    },
  };
}

export type DesignMode = "preview" | "wordpress";

/** A media block → the template image frame (photo / graphic) or embed HTML (YouTube). */
function mediaRenderer(postId: string, items: MediaItem[], mode: DesignMode, imageUrl: (n: number) => string = blogMediaUrl(postId)) {
  const byN = new Map(items.map((m) => [m.n, m]));
  return (n: number): MediaRender => {
    const m = byN.get(n);
    if (!m) return null;
    if (m.kind === "video") {
      const url = `https://www.youtube.com/watch?v=${m.youtubeId}`;
      const html =
        mode === "wordpress"
          ? `<!-- wp:embed {"url":"${url}","type":"video","providerNameSlug":"youtube","responsive":true} -->\n<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube" style="margin:32px 0;"><div class="wp-block-embed__wrapper">\n${url}\n</div></figure>\n<!-- /wp:embed -->`
          : `<figure style="margin:32px 0;"><div style="position:relative;padding-top:56.25%;border-radius:6px;overflow:hidden;"><iframe src="https://www.youtube-nocookie.com/embed/${m.youtubeId}" title="${esc(m.title)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div></figure>`;
      return { kind: "html", html };
    }
    if (mode === "wordpress") return m.wpUrl ? { kind: "image", src: m.wpUrl, alt: m.alt, caption: m.caption } : null;
    if (m.kind === "graphic" && !m.driveFileId) return null;
    return { kind: "image", src: imageUrl(n), alt: m.alt, caption: m.caption };
  };
}

/**
 * The designed body of a template post, or null for a legacy (raw HTML) post.
 * `media` must already carry wpUrl for WordPress (publish uploads first).
 */
export async function renderDesignedPost(
  post: { id: string; clientAccountId: string; doc: unknown; media: unknown; kind?: string | null; localArea?: string | null },
  mode: DesignMode,
  extra: {
    media?: MediaItem[];
    afterFirstSection?: string | null;
    config?: Pick<BlogAutomationConfig, "design"> | null;
    /** Preview image URLs (default: the team media route). */
    imageUrl?: (n: number) => string;
  } = {}
): Promise<{ html: string; warning: string | null } | null> {
  const doc = parseDoc(post.doc);
  if (!doc) return null;
  const { settings, warning, businessName } = await templateSettingsFor(post.clientAccountId, doc, extra.config);
  const warnings = warning ? [warning] : [];
  // LOCAL posts: map + "Find us on Google" before the CTA, from the client's GBP location.
  let beforeCta: string | null = null;
  if (post.kind === "LOCAL") {
    const map = await localMapFor(post.clientAccountId, post.localArea ?? null);
    if (map) beforeCta = localFooterHtml(map, settings.palette, businessName);
    else warnings.push("No Google Business Profile linked: no map");
  }
  const html = renderTemplate(doc, settings, {
    media: mediaRenderer(post.id, extra.media ?? parseMedia(post.media), mode, extra.imageUrl),
    afterFirstSection: extra.afterFirstSection ?? null,
    beforeCta,
  });
  return { html, warning: warnings.length ? warnings.join("; ") : null };
}
