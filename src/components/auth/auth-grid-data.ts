// Sample map rank grid for the sign-in stage: one client's map rankings
// before and after the work, generated deterministically so server and client
// render the same markup. Decorative only (the stage is aria-hidden).

export const AUTH_GRID_SIZE = 11;
const CENTER = (AUTH_GRID_SIZE - 1) / 2;

/** Map rank colour band, same scale as the landing grid and the report. */
export function rankBand(rank: number): 1 | 2 | 3 | 4 | 5 {
  if (rank <= 3) return 1;
  if (rank <= 6) return 2;
  if (rank <= 10) return 3;
  if (rank <= 15) return 4;
  return 5;
}

export const AUTH_GRID = Array.from({ length: AUTH_GRID_SIZE * AUTH_GRID_SIZE }, (_, i) => {
  const x = i % AUTH_GRID_SIZE;
  const y = Math.floor(i / AUTH_GRID_SIZE);
  const distance = Math.hypot(x - CENTER, y - CENTER);
  const jitter = (x * 7 + y * 13) % 5;
  const before = Math.round(Math.min(20, 11 + distance * 1.6 + jitter));
  const after = Math.max(
    1,
    distance < 1.5
      ? 1 + (jitter % 2)
      : distance < 3
        ? 2 + (jitter % 2)
        : distance < 4.5
          ? 3 + (jitter % 3)
          : distance < 6
            ? 5 + jitter
            : 8 + jitter,
  );
  return { before, after, distance, isCenter: distance === 0 };
});
