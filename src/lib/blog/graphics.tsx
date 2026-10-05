// Branded in-body graphics for blog posts (cost range, checklist, steps,
// comparison). Drawn by MagnetOS from the writer's data with next/og (satori),
// so the text is always exactly right, unlike AI image generators. 1200x675 JPEG.
import { ImageResponse } from "next/og";
import sharp from "sharp";
import type { GraphicSpec } from "@/lib/blog/media";
import { brandColor } from "@/lib/blog/color";

export const GRAPHIC_SIZE = { width: 1200, height: 675 } as const;

function Card({ spec, color, business }: { spec: GraphicSpec; color: string; business: string }) {
  const rows = spec.rows ?? [];
  const items = spec.items ?? [];
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#ffffff", fontFamily: "Noto Sans" }}>
      <div style={{ display: "flex", background: color, color: "#ffffff", padding: "34px 56px", fontSize: 46, lineHeight: 1.15 }}>
        {spec.title}
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          flex: 1,
          padding: "24px 56px",
          gap: rows.length + items.length > 5 ? 14 : 22,
          color: "#111827",
        }}
      >
        {(spec.template === "checklist" || spec.template === "steps") &&
          items.map((it, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 20, fontSize: items.length > 5 ? 30 : 36 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 46,
                  height: 46,
                  borderRadius: spec.template === "steps" ? 23 : 10,
                  background: color,
                  color: "#ffffff",
                  fontSize: 26,
                  flexShrink: 0,
                }}
              >
                {spec.template === "steps" ? (
                  String(i + 1)
                ) : (
                  // Drawn tick: the bundled latin font has no check-mark glyph.
                  <div
                    style={{
                      display: "flex",
                      width: 12,
                      height: 22,
                      marginTop: -4,
                      borderRight: "4px solid #ffffff",
                      borderBottom: "4px solid #ffffff",
                      transform: "rotate(45deg)",
                    }}
                  />
                )}
              </div>
              <div style={{ display: "flex" }}>{it}</div>
            </div>
          ))}
        {spec.template === "cost_range" &&
          rows.map((r, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: rows.length > 4 ? 30 : 38,
                paddingBottom: 12,
                borderBottom: "2px solid #e5e7eb",
              }}
            >
              <div style={{ display: "flex" }}>{r.label}</div>
              <div style={{ display: "flex", color }}>{r.values[0]}</div>
            </div>
          ))}
        {spec.template === "comparison" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: rows.length > 4 ? 27 : 32 }}>
            <div style={{ display: "flex", color: "#6b7280", fontSize: 24 }}>
              <div style={{ display: "flex", width: "34%" }} />
              {(spec.columns ?? []).map((c, i) => (
                <div key={i} style={{ display: "flex", width: "33%", color, fontSize: 30 }}>
                  {c}
                </div>
              ))}
            </div>
            {rows.map((r, i) => (
              <div key={i} style={{ display: "flex", paddingBottom: 10, borderBottom: "2px solid #e5e7eb" }}>
                <div style={{ display: "flex", width: "34%", color: "#374151" }}>{r.label}</div>
                <div style={{ display: "flex", width: "33%" }}>{r.values[0]}</div>
                <div style={{ display: "flex", width: "33%" }}>{r.values[1]}</div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "16px 56px 26px",
          fontSize: 22,
          color: "#6b7280",
        }}
      >
        <div style={{ display: "flex" }}>{spec.note ?? ""}</div>
        <div style={{ display: "flex", color }}>{business}</div>
      </div>
    </div>
  );
}

/** Renders one graphic to a JPEG buffer. */
export async function renderGraphic(spec: GraphicSpec, opts: { brandHex?: string | null; businessName: string }): Promise<Buffer> {
  const res = new ImageResponse(<Card spec={spec} color={brandColor(opts.brandHex)} business={opts.businessName} />, GRAPHIC_SIZE);
  const png = Buffer.from(await res.arrayBuffer());
  return sharp(png).jpeg({ quality: 88 }).toBuffer();
}
