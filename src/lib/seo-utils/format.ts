// Client-safe display helpers for the Map rankings card.

export type GridChange = { avgRank: number; top3: number };
export type GridChangeLabel = { rank: string; top3: string; tone: "good" | "bad" | "flat" };

/** avgRank: older − latest (positive = moved up); top3: latest − older points. */
export function formatGridChange(d: GridChange): GridChangeLabel {
  const up = d.avgRank >= 0.05;
  const down = d.avgRank <= -0.05;
  const rank = up ? `▲ ${d.avgRank.toFixed(1)}` : down ? `▼ ${Math.abs(d.avgRank).toFixed(1)}` : "same";
  const top3 = `${d.top3 > 0 ? "+" : d.top3 === 0 ? "±" : ""}${d.top3} in top 3`;
  const tone = up ? "good" : down ? "bad" : d.top3 > 0 ? "good" : d.top3 < 0 ? "bad" : "flat";
  return { rank, top3, tone };
}
