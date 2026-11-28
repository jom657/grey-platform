/** Swap the house agency's name in generated report text for the agency's own brand. */
export function sanitizeHouseName(text: string, brandName: string): string {
  return text.replace(/Magnet\s*Marketing(\s+SEO)?|MagnetOS/g, brandName);
}
