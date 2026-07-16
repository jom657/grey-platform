import type {
  RankCompareCell,
  RankCompareFlatRow,
  RankCompareRow,
} from "./detailed-types";

/** A query must clear this many impressions (current + prior combined) on a
 *  device before it is worth showing — keeps one-off long-tail noise out. */
export const MIN_RANK_COMPARE_IMPRESSIONS = 10;

/** Most keywords the table will render, ranked by current-window impressions. */
export const MAX_RANK_COMPARE_ROWS = 25;

const EMPTY_CELL: RankCompareCell = {
  position: null,
  positionPrior: null,
  delta: null,
};

function toCell(row: RankCompareFlatRow): RankCompareCell {
  const { position, positionPrior } = row;
  return {
    position,
    positionPrior,
    // Inverted on purpose: GSC position counts down toward #1, so a drop in
    // the number is a rise in the rankings. Positive delta = moved up.
    delta:
      position != null && positionPrior != null ? positionPrior - position : null,
  };
}

function isEmpty(cell: RankCompareCell): boolean {
  return cell.position == null && cell.positionPrior == null;
}

/** Pivot flat (query, device) aggregates into one row per keyword carrying a
 *  desktop and a mobile cell. Applies the impressions floor, drops keywords
 *  with nothing to show, sorts by current impressions and caps the result. */
export function buildRankCompareRows(
  flat: RankCompareFlatRow[]
): RankCompareRow[] {
  const byKeyword = new Map<string, RankCompareRow>();

  for (const row of flat) {
    if (row.impressions + row.impressionsPrior < MIN_RANK_COMPARE_IMPRESSIONS) {
      continue;
    }
    const device = row.device.toLowerCase();
    if (device !== "desktop" && device !== "mobile") continue;

    const existing = byKeyword.get(row.query) ?? {
      keyword: row.query,
      impressions: 0,
      desktop: EMPTY_CELL,
      mobile: EMPTY_CELL,
    };

    byKeyword.set(row.query, {
      ...existing,
      impressions: existing.impressions + row.impressions,
      [device]: toCell(row),
    } as RankCompareRow);
  }

  return [...byKeyword.values()]
    .filter((r) => !(isEmpty(r.desktop) && isEmpty(r.mobile)))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, MAX_RANK_COMPARE_ROWS);
}
