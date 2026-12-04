// Blog post downloads: Markdown (the agent's sample-file layout: SEO block, then
// the article), a standalone HTML page (paste-ready body), and Word (.docx).
// The stored HTML is already sanitized to a small allowlist (validate.ts), so
// the converters only handle those tags.
import { parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import {
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  AlignmentType,
  ImageRun,
} from "docx";

export type ExportPost = {
  title: string;
  slug: string;
  keyword: string;
  metaDescription: string;
  html: string;
  reviewNotes?: string | null;
  angle?: string | null;
  serpScore?: number | null;
  clientName?: string | null;
  /** The client's agency brand, written as the Word file's author. Never the house brand. */
  authorName?: string | null;
};

export type DocxOptions = {
  /** Images for [media:N] markers; must be JPEG (size is read from the SOF marker, type is hard-coded jpg). */
  images?: Map<number, Buffer>;
  /** Featured image, shown under the title. */
  featured?: Buffer | null;
};

type Dims = { w: number; h: number };
type ImgCtx = { images: Map<number, { data: Buffer } & Dims>; };

const MAX_IMG_W = 600;

function imageParagraph(data: Buffer, d: Dims): Paragraph {
  const w = Math.min(MAX_IMG_W, d.w);
  const h = Math.max(1, Math.round((w * d.h) / d.w));
  return new Paragraph({
    spacing: { after: 120 },
    children: [new ImageRun({ type: "jpg", data, transformation: { width: w, height: h } })],
  });
}

/** JPEG pixel size from its SOF marker (no native image library needed). */
function jpegSize(buf: Buffer): Dims | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

async function measure(data: Buffer): Promise<Dims> {
  return jpegSize(data) ?? { w: MAX_IMG_W, h: Math.round(MAX_IMG_W * 0.5625) };
}

const isEl = (n: ChildNode): n is Element => n.type === "tag";
const decode = (s: string) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'");
const nodes = (html: string) => parseDocument(html).children;

// ── Markdown ────────────────────────────────────────────────────────────────

function mdInline(list: ChildNode[]): string {
  return list
    .map((n) => {
      if (n.type === "text") return decode(n.data).replace(/\s+/g, " ");
      if (!isEl(n)) return "";
      const inner = mdInline(n.children);
      if (n.name === "strong") return inner.trim() ? `**${inner.trim()}**` : "";
      if (n.name === "em") return inner.trim() ? `*${inner.trim()}*` : "";
      if (n.name === "a") return `[${inner.trim()}](${n.attribs.href ?? ""})`;
      if (n.name === "br") return "  \n";
      return inner;
    })
    .join("");
}

function mdBlocks(list: ChildNode[]): string[] {
  const out: string[] = [];
  for (const n of list) {
    if (n.type === "text") {
      const t = decode(n.data).trim();
      if (t) out.push(t);
      continue;
    }
    if (!isEl(n)) continue;
    const text = () => mdInline(n.children).trim();
    switch (n.name) {
      case "h2":
        out.push(`## ${text()}`);
        break;
      case "h3":
        out.push(`### ${text()}`);
        break;
      case "p":
        if (text()) out.push(text());
        break;
      case "blockquote":
        out.push(
          mdBlocks(n.children)
            .join("\n\n")
            .split("\n")
            .map((l) => `> ${l}`)
            .join("\n")
        );
        break;
      case "ul":
      case "ol": {
        const items = n.children.filter(isEl).filter((c) => c.name === "li");
        out.push(items.map((li, i) => `${n.name === "ol" ? `${i + 1}.` : "-"} ${mdInline(li.children).trim()}`).join("\n"));
        break;
      }
      case "table": {
        const rows = tableRows(n).map((r) => r.map((c) => mdInline(c.children).trim().replace(/\|/g, "\\|")));
        if (rows.length === 0) break;
        const width = Math.max(...rows.map((r) => r.length));
        const pad = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
        const [head, ...body] = rows;
        out.push(
          [`| ${pad(head).join(" | ")} |`, `|${Array(width).fill("---").join("|")}|`, ...body.map((r) => `| ${pad(r).join(" | ")} |`)].join(
            "\n"
          )
        );
        break;
      }
      default:
        out.push(...mdBlocks(n.children));
    }
  }
  return out;
}

/** <tr> rows of a table (thead + tbody + bare rows), each as its th/td cells. */
function tableRows(table: Element): Element[][] {
  const trs: Element[] = [];
  const walk = (el: Element) => {
    for (const c of el.children.filter(isEl)) {
      if (c.name === "tr") trs.push(c);
      else if (c.name === "thead" || c.name === "tbody") walk(c);
    }
  };
  walk(table);
  return trs.map((tr) => tr.children.filter(isEl).filter((c) => c.name === "th" || c.name === "td"));
}

export function htmlToMarkdown(html: string): string {
  return mdBlocks(nodes(html)).join("\n\n").trim();
}

/** The agent's sample-file layout: SEO block (+ reviewer notes), a rule, then the article. */
export function postToMarkdown(p: ExportPost): string {
  const block = [
    "# SEO BLOCK",
    "",
    `- **Target keyword:** ${p.keyword}`,
    ...(p.angle ? [`- **Content angle:** ${p.angle}${p.serpScore != null ? ` (SERP score ${p.serpScore})` : ""}`] : []),
    `- **SEO title:** ${p.title} (${p.title.length} chars)`,
    `- **Meta description:** ${p.metaDescription} (${p.metaDescription.length} chars)`,
    `- **URL slug:** \`/${p.slug}/\``,
  ];
  const notes = p.reviewNotes?.trim() ? ["", "## Notes for the reviewer", "", p.reviewNotes.trim()] : [];
  return [...block, ...notes, "", "---", "", `# ${p.title}`, "", htmlToMarkdown(p.html), ""].join("\n");
}

// ── HTML ────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A standalone page: the body is exactly what goes into WordPress. */
export function postToHtmlDocument(p: ExportPost): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.metaDescription)}">
<style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;line-height:1.6}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f3f4f6}</style>
</head>
<body>
<h1>${esc(p.title)}</h1>
${p.html}
</body>
</html>
`;
}

// ── Word (.docx) ────────────────────────────────────────────────────────────

type Marks = { bold?: boolean; italics?: boolean };

function docxInline(list: ChildNode[], marks: Marks = {}): (TextRun | ExternalHyperlink)[] {
  const out: (TextRun | ExternalHyperlink)[] = [];
  for (const n of list) {
    if (n.type === "text") {
      const t = decode(n.data).replace(/\s+/g, " ");
      if (t) out.push(new TextRun({ text: t, ...marks }));
      continue;
    }
    if (!isEl(n)) continue;
    if (n.name === "strong") out.push(...docxInline(n.children, { ...marks, bold: true }));
    else if (n.name === "em") out.push(...docxInline(n.children, { ...marks, italics: true }));
    else if (n.name === "br") out.push(new TextRun({ text: "", break: 1 }));
    else if (n.name === "a")
      out.push(
        new ExternalHyperlink({
          link: n.attribs.href ?? "",
          children: [new TextRun({ text: decode(textOf(n)), style: "Hyperlink", ...marks })],
        })
      );
    else out.push(...docxInline(n.children, marks));
  }
  return out;
}

const textOf = (n: ChildNode): string =>
  n.type === "text" ? n.data : isEl(n) ? n.children.map(textOf).join("") : "";

function docxBlocks(list: ChildNode[], ctx: ImgCtx): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  for (const n of list) {
    if (n.type === "text") {
      const t = decode(n.data).trim();
      if (t) out.push(new Paragraph({ children: [new TextRun(t)] }));
      continue;
    }
    if (!isEl(n)) continue;
    switch (n.name) {
      case "h2":
        out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: docxInline(n.children) }));
        break;
      case "h3":
        out.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: docxInline(n.children) }));
        break;
      case "p": {
        const marker = /^\s*\[media:(\d+)\]\s*$/.exec(textOf(n));
        const img = marker ? ctx.images.get(Number(marker[1])) : undefined;
        if (img) out.push(imageParagraph(img.data, img));
        else out.push(new Paragraph({ children: docxInline(n.children), spacing: { after: 120 } }));
        break;
      }
      case "blockquote":
        out.push(...docxBlocks(n.children, ctx));
        break;
      case "ul":
      case "ol":
        for (const li of n.children.filter(isEl).filter((c) => c.name === "li"))
          out.push(
            new Paragraph({
              children: docxInline(li.children),
              ...(n.name === "ol" ? { numbering: { reference: "ol", level: 0 } } : { bullet: { level: 0 } }),
            })
          );
        break;
      case "table": {
        const rows = tableRows(n);
        if (rows.length === 0) break;
        out.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: rows.map(
              (cells) =>
                new TableRow({
                  tableHeader: cells.every((c) => c.name === "th"),
                  children: cells.map(
                    (c) =>
                      new TableCell({
                        children: [
                          new Paragraph({ children: docxInline(c.children, c.name === "th" ? { bold: true } : {}) }),
                        ],
                      })
                  ),
                })
            ),
          }),
          new Paragraph({ text: "" })
        );
        break;
      }
      default:
        out.push(...docxBlocks(n.children, ctx));
    }
  }
  return out;
}

/**
 * Word file: a short SEO block (keyword, SEO title, meta, slug) then the article.
 * Reviewer notes are internal, so they're left out (this file may go to the client).
 */
export async function postToDocx(p: ExportPost, opts: DocxOptions = {}): Promise<Buffer> {
  const ctx: ImgCtx = { images: new Map() };
  for (const [n, data] of opts.images ?? []) ctx.images.set(n, { data, ...(await measure(data)) });
  const featured = opts.featured ? imageParagraph(opts.featured, await measure(opts.featured)) : null;
  const label = (k: string, v: string) =>
    new Paragraph({ children: [new TextRun({ text: `${k}: `, bold: true }), new TextRun(v)], spacing: { after: 60 } });
  const doc = new Document({
    creator: p.authorName ?? "",
    title: p.title,
    description: p.metaDescription,
    numbering: {
      config: [
        {
          reference: "ol",
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START }],
        },
      ],
    },
    sections: [
      {
        children: [
          label("Target keyword", p.keyword),
          label("SEO title", p.title),
          label("Meta description", p.metaDescription),
          label("URL slug", `/${p.slug}/`),
          new Paragraph({ text: "" }),
          new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(p.title)] }),
          ...(featured ? [featured] : []),
          ...docxBlocks(nodes(p.html), ctx),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}
