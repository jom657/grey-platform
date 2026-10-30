// The agency blog template (wp-blog-template / build.py), ported. Turns a resolved
// post config + the client's palette into the paste-ready, 100% inline-styled post
// body: intro panel + CTA, "On this page", centred uppercase H2s, step cards,
// callouts, review cards, FAQ accordion, disclaimer, closing CTA panel, related
// services and the related-posts strip. Keep it in step with build.py: same markup,
// same type scale, same guards (each one caught a real defect on a live site).
import type { ResolvedDoc, DocBlock } from "@/lib/blog/doc";
import type { Palette } from "@/lib/blog/template/brand";

// Type scale measured off backlinko.com/link-building (build.py, 2026-09-12).
const BODY_FS = "18px";
const BODY_LH = "1.8";
const H2_FS = "clamp(24px,7vw,32px)"; // NOT a flat 32px: uppercase H2s overflow a 320px phone column
const H2_LH = "1.4";
const H3_FS = "28px";
const H3_LH = "1.4";

export type TemplateCta = {
  tel: string | null; // E.164
  phoneDisplay: string | null;
  quoteUrl: string | null;
  micro1?: string;
  micro2?: string;
  secondaryLabel?: string;
  secondaryLabelFooter?: string;
  trust?: string[];
};

export type TemplateSettings = {
  palette: Palette;
  wrapperClass?: string;
  measurePx?: number;
  domain: string;
  cta: TemplateCta;
};

/** What a `media` block becomes: an image in the 3:2 frame, ready HTML (a video), or nothing. */
export type MediaRender = { kind: "image"; src: string; alt: string; caption?: string | null } | { kind: "html"; html: string } | null;

export type RenderOptions = {
  media?: (n: number) => MediaRender;
  /** Inserted before the second section (the post's video goes after the first section). */
  afterFirstSection?: string | null;
  /** Inserted right before the closing CTA panel (LOCAL posts: the map + Google link). */
  beforeCta?: string | null;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export class TemplateGuardError extends Error {}

export function renderTemplate(doc: ResolvedDoc, s: TemplateSettings, opts: RenderOptions = {}): string {
  const P = s.palette;
  const out: string[] = [];
  const TXT = P.accentText;
  const GOLD = P.accent;

  // Inline links inside the copy: build.py link() styling; outbound ones open in a new tab.
  const links = (html: string) =>
    html.replace(/<a href="([^"]+)">/g, (_, href: string) => {
      const ext = /^https?:\/\//i.test(href) && !new RegExp(`^https?://(www\\.)?${s.domain.replace(/\./g, "\\.")}(/|$)`, "i").test(href);
      return `<a style="color:${TXT};font-weight:bold;" href="${href}"${ext ? ' target="_blank" rel="noopener"' : ""}>`;
    });

  const h2 = (txt: string) =>
    out.push(
      `<h2 style="text-align:center;color:${TXT};text-transform:uppercase;font-weight:800;letter-spacing:normal;` +
        `margin:48px 0 28px 0;line-height:${H2_LH};font-size:${H2_FS};overflow-wrap:break-word;">${esc(txt)}</h2>`
    );
  const h3 = (txt: string) =>
    out.push(
      `<h3 style="color:${P.dark};font-weight:800;letter-spacing:normal;margin:32px 0 20px 0;font-size:${H3_FS};line-height:${H3_LH};">${esc(txt)}</h3>`
    );
  const p = (html: string) => out.push(`<p style="font-size:${BODY_FS};line-height:${BODY_LH};color:${P.ink};">${links(html)}</p>`);

  const img = (src: string, alt: string, caption?: string | null) => {
    const cap = caption
      ? `<div style="font-size:14px;line-height:1.5;color:${P.soft};text-align:center;margin:10px 0 0;">${esc(caption)}</div>`
      : "";
    out.push(
      `<figure style="margin:32px 0;"><div style="width:100%;max-width:100%;aspect-ratio:3/2;overflow:hidden;border-radius:6px;background:${P.tint};">` +
        `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" style="width:100%;height:100%;object-fit:cover;object-position:center;display:block;"></div>${cap}</figure>`
    );
  };

  const buttons = (small: boolean) => {
    const c = s.cta;
    const fs = small ? "16px" : "18px";
    const pad = small ? "14px 26px" : "16px 32px";
    const primary = c.tel
      ? `<a style="display:inline-block;background-color:${GOLD};color:${P.onAccent};text-decoration:none;padding:${pad};border-radius:6px;` +
        `font-weight:bold;font-size:${fs};text-transform:uppercase;letter-spacing:0.5px;" href="tel:${c.tel}">Call ${esc(c.phoneDisplay ?? "")}</a>`
      : "";
    const second = c.quoteUrl
      ? `<a style="display:inline-block;background-color:#FFFFFF;color:${TXT};text-decoration:none;padding:12px 24px;border-radius:6px;` +
        `font-weight:bold;font-size:${fs};text-transform:uppercase;letter-spacing:0.5px;border:2px solid ${GOLD};" href="${esc(c.quoteUrl)}">` +
        `${esc(c.secondaryLabel || "Get a Free Estimate")}</a>`
      : "";
    const mk = (t?: string) => (t ? `<div style="font-size:13px;color:${P.soft};margin-top:6px;">${esc(t)}</div>` : "");
    // inline-block, NOT table cells: table cells squeeze a phone number onto four lines at 390px.
    return (
      `<div>` +
      (primary ? `<div style="display:inline-block;vertical-align:top;margin:0 18px 12px 0;">${primary}${mk(c.micro1)}</div>` : "") +
      (second ? `<div style="display:inline-block;vertical-align:top;margin:0 0 12px 0;">${second}${mk(c.micro2)}</div>` : "") +
      `</div>`
    );
  };

  // 2. Intro panel: the promise, the dek, the first CTA.
  out.push(
    `<div style="background-color:${P.tint};border-left:6px solid ${GOLD};padding:28px 32px;margin:0 0 36px 0;border-radius:4px;">` +
      `<h2 style="color:${TXT};text-transform:uppercase;font-weight:800;margin:0 0 18px 0;line-height:1.35;font-size:28px;">${esc(doc.promise)}</h2>` +
      `<p style="font-size:${BODY_FS};line-height:${BODY_LH};color:${P.ink};margin:0 0 24px 0;">${links(doc.dek)}</p>` +
      buttons(true) +
      `</div>`
  );

  // 3. On this page: only with 3+ sections.
  const sections = doc.blocks.filter((b): b is Extract<DocBlock, { type: "section" }> => b.type === "section");
  if (sections.length >= 3) {
    const li = sections
      .map(
        (sec, i) =>
          `<li style="margin:0 0 6px 0;"><a style="color:${TXT};text-decoration:none;font-weight:600;" href="#s${i + 1}">` +
          `${String(i + 1).padStart(2, "0")} ${esc(sec.heading)}</a></li>`
      )
      .join("");
    out.push(
      `<div style="background-color:${P.tint};border:1px solid ${P.line};border-radius:4px;padding:20px 24px;margin:0 0 36px 0;">` +
        `<div style="font-size:11px;color:${TXT};font-weight:bold;letter-spacing:1.5px;margin:0 0 10px 0;text-transform:uppercase;">On This Page</div>` +
        // The "01" numbers are in the text, so the list's own markers are hidden (no "1. 01").
        `<ol style="margin:0;padding-left:0;list-style:none;font-size:${BODY_FS};line-height:1.78;color:${P.ink};">${li}</ol></div>`
    );
  }

  // 4-7. The body.
  let sectionNo = 0;
  for (const b of doc.blocks) {
    switch (b.type) {
      case "section":
        sectionNo++;
        if (sectionNo === 2 && opts.afterFirstSection) out.push(opts.afterFirstSection);
        out.push(`<div id="s${sectionNo}"></div>`);
        h2(b.heading);
        for (const x of b.paragraphs ?? []) p(x);
        break;
      case "prose":
        for (const x of b.paragraphs) p(x);
        break;
      case "h3":
        h3(b.heading);
        break;
      case "list": {
        const tag = b.ordered ? "ol" : "ul";
        const li = b.items.map((i) => `<li style="margin:0 0 8px 0;">${links(i)}</li>`).join("");
        out.push(`<${tag} style="font-size:${BODY_FS};line-height:1.78;color:${P.ink};margin:0 0 24px 0;padding-left:24px;">${li}</${tag}>`);
        break;
      }
      case "table": {
        const th = b.head
          .map((h) => `<th style="text-align:left;padding:12px 14px;background:${P.dark};color:#FFFFFF;font-size:16px;font-weight:700;">${h}</th>`)
          .join("");
        const rows = b.rows
          .map(
            (r, i) =>
              "<tr>" +
              r
                .map(
                  (c) =>
                    `<td style="padding:12px 14px;border-top:1px solid ${P.line};font-size:16px;line-height:1.6;color:${P.ink};vertical-align:top;` +
                    `${i % 2 ? `background:${P.tint};` : ""}">${links(c)}</td>`
                )
                .join("") +
              "</tr>"
          )
          .join("");
        out.push(
          `<div style="overflow-x:auto;margin:28px 0;border:1px solid ${P.line};border-radius:6px;">` +
            `<table style="width:100%;border-collapse:collapse;min-width:420px;"><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div>`
        );
        if (b.note) out.push(`<p style="font-size:14px;line-height:1.6;color:${P.soft};margin:-16px 0 28px 0;">${links(b.note)}</p>`);
        break;
      }
      case "callout":
        if (b.kind === "key")
          out.push(
            `<div style="background-color:${P.dark};border-radius:4px;padding:24px 28px;margin:32px 0;">` +
              `<div style="font-size:11px;color:${GOLD};font-weight:bold;letter-spacing:1.5px;margin:0 0 8px 0;text-transform:uppercase;">${esc(b.label)}</div>` +
              `<div style="color:#FFFFFF;font-size:${BODY_FS};line-height:${BODY_LH};">${b.html}</div></div>`
          );
        else
          out.push(
            `<div style="background-color:${P.tint};border:1px solid ${P.line};border-left:4px solid ${GOLD};border-radius:4px;padding:18px 22px;` +
              `margin:28px 0;font-size:17px;color:${P.ink};line-height:${BODY_LH};"><strong style="color:${P.dark};display:block;margin-bottom:6px;` +
              `font-size:13px;text-transform:uppercase;letter-spacing:0.5px;">${esc(b.label)}</strong>${links(b.html)}</div>`
          );
        break;
      case "steps": {
        h2(b.heading);
        const total = b.items.length;
        b.items.forEach((it, i) => {
          const n = i + 1;
          out.push(
            `<div style="background-color:#FFFFFF;border:1px solid ${P.line};border-left:4px solid ${GOLD};border-radius:4px;padding:20px 24px;` +
              `margin:${n === total ? "0 0 32px 0" : "0 0 12px 0"};"><div style="font-size:11px;color:${TXT};font-weight:bold;letter-spacing:1.5px;` +
              `margin:0 0 10px 0;text-transform:uppercase;">Step ${n} of ${total}</div>` +
              `<table style="width:100%;border-collapse:collapse;" cellspacing="0" cellpadding="0"><tbody><tr>` +
              `<td style="width:64px;vertical-align:top;padding-right:18px;"><div style="width:44px;height:44px;line-height:44px;background-color:${GOLD};` +
              `color:${P.onAccent};border-radius:50%;text-align:center;font-size:20px;font-weight:bold;">${n}</div></td><td style="vertical-align:top;">` +
              `<h4 style="color:${TXT};font-weight:800;margin:0 0 10px 0;font-size:22px;line-height:1.4;">${esc(it.title)}</h4>` +
              `<p style="margin:0;font-size:${BODY_FS};line-height:${BODY_LH};color:${P.ink};">${links(it.body)}</p></td></tr></tbody></table></div>`
          );
        });
        break;
      }
      case "faq": {
        h2(b.heading ?? "Frequently Asked Questions");
        const items = b.items
          .map(
            (q) =>
              `<details style="background-color:#FFFFFF;border:1px solid ${P.line};border-left:4px solid ${GOLD};padding:16px 20px;margin:0 0 10px 0;border-radius:4px;">` +
              `<summary style="font-weight:700;color:${TXT};cursor:pointer;font-size:18px;line-height:1.5;">${esc(q.q)}</summary>` +
              `<div style="margin:12px 0 0 0;font-size:${BODY_FS};line-height:${BODY_LH};color:${P.ink};">${links(q.a)}</div></details>`
          )
          .join("");
        out.push(`<div style="margin:0 0 32px 0;">${items}</div>`);
        break;
      }
      case "review": {
        const r = doc.resolved.reviews[b.reviewId];
        if (!r) break;
        const initial = r.name.trim().slice(0, 1).toUpperCase();
        out.push(
          `<figure style="margin:30px 0;background-color:#FFFFFF;border:1px solid ${P.line};border-left:4px solid ${GOLD};border-radius:6px;padding:22px 26px;">` +
            `<div style="color:${TXT};font-size:18px;letter-spacing:2px;margin:0 0 10px 0;" aria-label="5 out of 5 stars">&#9733;&#9733;&#9733;&#9733;&#9733;</div>` +
            `<blockquote style="margin:0;padding:0;border:0;font-style:italic;font-size:17px;line-height:1.75;color:${P.ink};">&#8220;${esc(r.quote)}&#8221;</blockquote>` +
            `<figcaption style="margin:16px 0 0 0;display:flex;align-items:center;gap:12px;flex-wrap:wrap;">` +
            `<span aria-hidden="true" style="display:block;width:48px;height:48px;line-height:48px;border-radius:50%;background-color:${P.dark};color:#FFFFFF;` +
            `text-align:center;font-size:20px;font-weight:700;">${esc(initial)}</span><span style="font-size:15px;font-weight:700;color:${P.dark};line-height:1.3;">` +
            `${esc(r.name)}<span style="display:block;font-weight:400;font-size:13px;color:${P.soft};">${esc(r.source)}</span></span></figcaption></figure>`
        );
        break;
      }
      case "media": {
        const m = opts.media?.(b.n) ?? null;
        if (m?.kind === "image") img(m.src, m.alt, m.caption);
        else if (m?.kind === "html") out.push(m.html);
        break;
      }
      case "also_read": {
        const post = doc.resolved.posts[b.url];
        if (post) p(`<strong>Also Read:</strong> <a href="${esc(b.url)}">${esc(post.title)}</a>`);
        break;
      }
    }
  }
  if (sectionNo < 2 && opts.afterFirstSection) out.push(opts.afterFirstSection);

  // 8. Disclaimer.
  if (doc.disclaimer)
    out.push(
      `<div style="background-color:${P.tint};border:1px solid ${P.line};border-radius:4px;padding:18px 22px;margin:32px 0 24px 0;font-size:13px;` +
        `color:${P.soft};line-height:1.6;"><strong style="color:${P.dark};display:block;margin-bottom:6px;font-size:14px;text-transform:uppercase;` +
        `letter-spacing:0.5px;">Disclaimer</strong>${links(doc.disclaimer)}</div>`
    );

  if (opts.beforeCta) out.push(opts.beforeCta);

  // 9. Closing CTA panel.
  const c = s.cta;
  const pills = (c.trust ?? [])
    .map(
      (t) =>
        `<span style="display:inline-block;background-color:rgba(255,255,255,0.14);color:${P.pale};padding:8px 16px;margin:4px;border-radius:20px;` +
        `font-size:13px;font-weight:600;">&#10003; ${esc(t)}</span>`
    )
    .join("");
  out.push(
    `<div style="background-color:${P.dark};padding:40px 32px;margin:40px 0 24px 0;border-radius:6px;text-align:center;">` +
      `<h2 style="color:#FFFFFF;text-transform:uppercase;font-weight:800;margin:0 0 18px 0;line-height:1.35;font-size:28px;">${esc(doc.cta.headline)}</h2>` +
      `<p style="color:${P.pale};font-size:${BODY_FS};line-height:${BODY_LH};margin:0 auto 28px auto;max-width:680px;">${doc.cta.body}</p><div>` +
      (c.tel
        ? `<a style="display:inline-block;background-color:${GOLD};color:${P.onAccent};text-decoration:none;padding:16px 32px;margin:0 6px 12px 6px;` +
          `border-radius:6px;font-weight:bold;font-size:18px;text-transform:uppercase;letter-spacing:0.5px;" href="tel:${c.tel}">Call ${esc(c.phoneDisplay ?? "")}</a>`
        : "") +
      (c.quoteUrl
        ? `<a style="display:inline-block;background-color:transparent;color:#FFFFFF;text-decoration:none;padding:16px 32px;margin:0 6px 12px 6px;` +
          `border-radius:6px;font-weight:bold;font-size:18px;text-transform:uppercase;letter-spacing:0.5px;border:2px solid ${GOLD};" href="${esc(c.quoteUrl)}">` +
          `${esc(c.secondaryLabelFooter || "Request a Free Quote")}</a>`
        : "") +
      `</div>` +
      (pills ? `<div style="margin-top:32px;">${pills}</div>` : "") +
      `</div>`
  );

  // 10. Related services.
  if (doc.resolved.services.length) {
    const li = doc.resolved.services
      .map((x) => `<li><a style="color:${TXT};font-weight:bold;" href="${esc(x.url)}">${esc(x.text)}</a></li>`)
      .join("");
    out.push(
      `<h3 style="color:${TXT};text-transform:uppercase;font-weight:bold;margin:36px 0 12px 0;font-size:16px;letter-spacing:0.5px;">Related Services</h3>` +
        `<ul style="font-size:${BODY_FS};line-height:1.78;color:${P.ink};margin:0 0 24px 0;padding-left:22px;">${li}</ul>`
    );
  }

  // 11. Related posts strip (no JS: a flex row in an overflow-x box with scroll snapping).
  const related = (doc.relatedPosts ?? []).map((u) => ({ url: u, ...doc.resolved.posts[u] })).filter((x) => x.title);
  if (related.length) {
    const cards = related
      .map((it) => {
        const thumb = it.img
          ? `<div style="width:100%;aspect-ratio:16/9;max-width:100%;overflow:hidden;border-radius:6px 6px 0 0;background:${P.tint};">` +
            `<img src="${esc(it.img)}" alt="${esc(it.title)}" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block;"></div>`
          : "";
        return (
          `<a href="${esc(it.url)}" style="flex:0 0 260px;max-width:260px;scroll-snap-align:start;text-decoration:none;border:1px solid ${P.line};` +
          `border-radius:8px;overflow:hidden;background:#FFFFFF;display:block;">${thumb}<div style="padding:14px 16px 18px;">` +
          `<div style="color:${TXT};font-size:11px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;margin:0 0 8px;">Read next</div>` +
          `<div style="color:${P.dark};font-size:17px;line-height:1.4;font-weight:700;">${esc(it.title)}</div></div></a>`
        );
      })
      .join("");
    out.push(
      `<h3 style="color:${TXT};text-transform:uppercase;font-weight:bold;letter-spacing:0.5px;margin:36px 0 14px 0;font-size:16px;">Related Reading</h3>` +
        `<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;scroll-snap-type:x mandatory;padding:0 0 10px;margin:0 0 28px;">` +
        `<div style="display:flex;gap:16px;min-width:min-content;">${cards}</div></div>`
    );
  }

  const measure = s.measurePx ?? 700;
  const style = measure ? `max-width:${measure}px;margin-left:auto;margin-right:auto;` : "";
  const html = `<div class="${esc(s.wrapperClass || "mm-post")}" style="${style}">\n${out.join("\n\n")}\n</div>`;
  templateGuards(html);
  return html;
}

/** build.py guards that apply to generated output. Each caught a real defect on a live post. */
export function templateGuards(html: string): void {
  if (/[—–]/.test(html)) throw new TemplateGuardError("em/en dash in the post body (agency rule: none, ever)");
  if (/<h1[\s>]/i.test(html)) throw new TemplateGuardError("the body contains an H1: the theme already prints one");
  const empty = html.match(/<h[2-4][^>]*>\s*<\/h[2-4]>/g);
  if (empty) throw new TemplateGuardError(`${empty.length} empty heading(s) in the body`);
}

/** WordPress: one Custom HTML block, so wpautop never shreds the cards and buttons. */
export const asWordPressHtmlBlock = (html: string) => `<!-- wp:html -->\n${html}\n<!-- /wp:html -->`;
