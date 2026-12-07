/**
 * Grid geometry for Google Maps rank grids. Approach credited to the claude-seo
 * seo-maps skill (MIT). Pure functions, no I/O.
 */

const MILES_PER_DEG_LAT = 69.0;

const round7 = (n: number) => Math.round(n * 1e7) / 1e7;

/**
 * size × size points centred on the given coordinates, row-major, row 0 north,
 * west to east. Step = 2·radius/(size−1) miles.
 */
export function gridPoints(centerLat: number, centerLng: number, size: number, radiusMiles: number): [number, number][] {
  const step = size > 1 ? (2 * radiusMiles) / (size - 1) : 0;
  const half = (size - 1) / 2;
  const milesPerDegLng = MILES_PER_DEG_LAT * Math.cos((centerLat * Math.PI) / 180);
  const points: [number, number][] = [];
  for (let row = 0; row < size; row++) {
    const dy = (half - row) * step; // north positive
    for (let col = 0; col < size; col++) {
      const dx = (col - half) * step; // east positive
      points.push([round7(centerLat + dy / MILES_PER_DEG_LAT), round7(centerLng + dx / milesPerDegLng)]);
    }
  }
  return points;
}
