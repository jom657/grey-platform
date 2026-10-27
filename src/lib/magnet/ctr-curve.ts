/** CTR-outlier benchmark, shared by the GSC tab (detailed-queries) and SEO
 *  Autopilot. A keyword is an outlier when it ranks ≤ 10 and earns ≤ RATIO of
 *  the expected CTR for its position. Curve is approximate organic CTR by
 *  position (index 0 = pos 1). */
export const CTR_OUTLIER_RATIO = 0.5;
const CTR_BY_POSITION = [0.30, 0.15, 0.10, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.015];

/** Expected CTR for an average position via the benchmark curve (clamped 1–10). */
export function expectedCtrForPosition(pos: number): number {
  const idx = Math.min(10, Math.max(1, Math.round(pos))) - 1;
  return CTR_BY_POSITION[idx];
}
