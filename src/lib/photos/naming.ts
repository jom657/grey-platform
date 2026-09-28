// Filename convention carried over from the SEO agent's photo-optimization
// skill: [client-slug]_[service]_[city-st]_[NN].jpg — all lowercase, hyphens
// inside segments, underscores between, NN continuing per service+location.

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function locationSlug(city: string, state: string): string {
  return `${slugify(city)}-${slugify(state)}`;
}

function pad(n: number): string {
  return n < 100 ? String(n).padStart(2, "0") : String(n);
}

export function allocateFilenames(
  picks: { key: string; service: string; city: string; state: string }[],
  clientSlug: string,
  existingNames: string[]
): Map<string, string> {
  const highest = new Map<string, number>();
  for (const name of existingNames) {
    const m = /^(.*)_(\d+)\.jpe?g$/i.exec(name);
    if (!m) continue;
    const prefix = m[1].toLowerCase();
    highest.set(prefix, Math.max(highest.get(prefix) ?? 0, Number(m[2])));
  }
  const out = new Map<string, string>();
  for (const p of picks) {
    const prefix = `${clientSlug}_${slugify(p.service)}_${locationSlug(p.city, p.state)}`;
    const next = (highest.get(prefix) ?? 0) + 1;
    highest.set(prefix, next);
    out.set(p.key, `${prefix}_${pad(next)}.jpg`);
  }
  return out;
}
