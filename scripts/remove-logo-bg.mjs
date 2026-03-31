import sharp from "sharp";
import { writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const input  = resolve(__dirname, "../public/logo_3.png");
const output = resolve(__dirname, "../public/logo_transparent.png");

const { data, info } = await sharp(input)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });

const { width, height, channels } = info;
const idx = (x, y) => (y * width + x) * channels;

// ── Step 1: Flood-fill from edges to remove outer background ──────────────
const bgR = data[idx(0, 0)];
const bgG = data[idx(0, 0) + 1];
const bgB = data[idx(0, 0) + 2];
console.log(`Background: rgb(${bgR},${bgG},${bgB})`);

const FLOOD_TOL = 35;
function isBg(x, y) {
  const i = idx(x, y);
  return (
    Math.abs(data[i]     - bgR) <= FLOOD_TOL &&
    Math.abs(data[i + 1] - bgG) <= FLOOD_TOL &&
    Math.abs(data[i + 2] - bgB) <= FLOOD_TOL
  );
}

const visited = new Uint8Array(width * height);
const queue = [];

function enqueue(x, y) {
  if (x < 0 || x >= width || y < 0 || y >= height) return;
  const pos = y * width + x;
  if (visited[pos]) return;
  if (!isBg(x, y)) return;
  visited[pos] = 1;
  queue.push(x, y);
}

for (let x = 0; x < width; x++) { enqueue(x, 0); enqueue(x, height - 1); }
for (let y = 0; y < height; y++) { enqueue(0, y); enqueue(width - 1, y); }

let head = 0;
while (head < queue.length) {
  const x = queue[head++];
  const y = queue[head++];
  enqueue(x + 1, y); enqueue(x - 1, y);
  enqueue(x, y + 1); enqueue(x, y - 1);
}

// Apply flood fill removals
for (let y = 0; y < height; y++)
  for (let x = 0; x < width; x++)
    if (visited[y * width + x]) data[idx(x, y) + 3] = 0;

console.log(`Flood fill removed: ${queue.length / 2} px`);

// ── Step 2: Remove enclosed neutral-white pockets ─────────────────────────
// The logo's light panels are steel-blue tinted (B > R, B > G noticeably).
// True white gaps are neutral: R ≈ G ≈ B all >= 230.
// Only remove pixels where chroma (color deviation) is very low — i.e. neutral.
let enclosed = 0;
for (let i = 0; i < data.length; i += channels) {
  if (data[i + 3] === 0) continue; // already removed
  const r = data[i], g = data[i + 1], b = data[i + 2];
  const brightness = Math.min(r, g, b); // use min so all 3 must be bright
  const chroma = Math.max(r, g, b) - Math.min(r, g, b); // color deviation
  // Neutral white: all channels >= 230 AND very low chroma (< 18)
  if (brightness >= 230 && chroma < 18) {
    data[i + 3] = 0;
    enclosed++;
  }
}

console.log(`Enclosed white pockets removed: ${enclosed} px`);

const result = await sharp(Buffer.from(data), {
  raw: { width, height, channels },
}).png().toBuffer();

writeFileSync(output, result);
console.log(`✓ Saved → public/logo_transparent.png`);
