// wp-blog-template's one-time per-site CSS (site-setup.css), for Blog settings → Design.
// The post body is 100% inline-styled; this is only what inline styles can't do: load
// the font, beat theme rules. The @import MUST be the first rule of the whole
// Additional CSS, or it is silently dropped. Blocks 5 and 6 of the original are
// conditional (drop cap, Elementor archive cards) and stay with the content agent.

export function siteSetupCss(wrapperClass = "mm-post"): string {
  const w = `.${wrapperClass.replace(/[^a-zA-Z0-9_-]/g, "") || "mm-post"}`;
  return `@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700;800&display=swap');

/* Agency blog template: one-time site setup. The @import above must be line 1 of Additional CSS. */
${w},
${w} p, ${w} li, ${w} h2, ${w} h3, ${w} h4,
${w} summary, ${w} strong, ${w} b, ${w} a,
${w} div, ${w} span, ${w} td, ${w} th {
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif !important;
  word-spacing: 0;
}
${w} h2, ${w} h3, ${w} h4, ${w} p, ${w} li { letter-spacing: normal !important; }
${w} li { line-height: 1.78 !important; }
`;
}
