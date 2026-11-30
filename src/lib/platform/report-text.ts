/**
 * Swap the house agency's name (and its addresses) in text an agency sees for
 * the agency's own brand: report highlights and work titles. Case-sensitive
 * "Magnet" as a word, so ordinary words like "magnetic" are left alone.
 */
export function sanitizeHouseName(text: string, brandName: string): string {
  return text.replace(/[\w.+-]*@?magnetmarketingseo\.com|Magnet\s*Marketing(\s+SEO)?|MagnetOS|MagBot|\bMagnet\b/g, brandName);
}
