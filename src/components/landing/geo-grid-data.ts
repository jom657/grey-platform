// Sample data for the landing hero's map rank grid, generated deterministically
// so server and client render the same markup. Kept out of the client
// component so the server page can read the averages too.

const SIZE = 9;
const CENTER = (SIZE - 1) / 2;
const COLORS = ["var(--lp-g1)", "var(--lp-g2)", "var(--lp-g3)", "var(--lp-g4)", "var(--lp-g5)"];

export function colorFor(rank: number): string {
  if (rank <= 3) return COLORS[0];
  if (rank <= 6) return COLORS[1];
  if (rank <= 10) return COLORS[2];
  if (rank <= 15) return COLORS[3];
  return COLORS[4];
}

export const DOTS = Array.from({ length: SIZE * SIZE }, (_, i) => {
  const x = i % SIZE;
  const y = Math.floor(i / SIZE);
  const distance = Math.hypot(x - CENTER, y - CENTER);
  const jitter = (x * 7 + y * 13) % 5;
  const before = Math.round(Math.min(20, 8 + distance * 2 + jitter));
  const after = Math.max(
    1,
    distance < 1.5 ? 1 + (jitter % 2) : distance < 3 ? 2 + (jitter % 2) : distance < 4.5 ? 3 + (jitter % 3) : 5 + jitter
  );
  return { before, after, distance };
});

export const AVERAGE_AFTER = DOTS.reduce((sum, d) => sum + d.after, 0) / DOTS.length;
export const AVERAGE_BEFORE = DOTS.reduce((sum, d) => sum + d.before, 0) / DOTS.length;
