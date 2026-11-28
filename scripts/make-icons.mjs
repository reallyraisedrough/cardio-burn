/**
 * Renders the whole icon set from a real 4K pose render (no upscaling anywhere).
 *
 * In : public/poses-4k/<slug>-<phase>.png  (2160x3840, scripts/export-poses-4k.mjs)
 *      POSE_FRAMES in lib/poseFrames.ts
 * Out: public/icons/icon-192.png         192  (any + maskable safe circle)
 *      public/icons/icon-512.png         512  (any + maskable safe circle)
 *      public/icons/apple-touch-icon.png 180  (opaque, iOS home screen)
 *      public/icons/favicon-32.png        32  tight crop, legible small
 *      app/favicon.ico                 16/32/48 tight crop (Next serves /favicon.ico)
 *
 * Two composition rules:
 *  - POSE_FRAMES is the union of the start and exec poses, so an exec frame can carry
 *    empty plate below the crouched figure. The extracted crop is trimmed to its actual
 *    ink before scaling, so the figure sits optically centred instead of riding high.
 *  - Maskable icons size the figure to the largest bounding circle that still fits the
 *    launcher safe circle (radius 0.4 x size), so no mask clips it and none is wasted.
 *
 * Run: node scripts/make-icons.mjs [--out <dir>] [slug] [phase]   (default: squats exec)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const W = 2160;
const H = 3840;
const BG = "#09090b";
const SAFE_RADIUS = 0.4;
const SAFE_FILL = 0.98;
const ICO_ENTRIES = [16, 32, 48];
const ICO_FILE = "app/favicon.ico";
const ICO_FIGURE = 0.92;

const PNG_JOBS = [
  { file: "public/icons/icon-192.png", size: 192, figure: 0.62, maskable: true },
  { file: "public/icons/icon-512.png", size: 512, figure: 0.62, maskable: true },
  { file: "public/icons/apple-touch-icon.png", size: 180, figure: 0.62, maskable: true },
  { file: "public/icons/favicon-32.png", size: 32, figure: 0.92, maskable: false },
];

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const outRoot = outAt >= 0 ? join(root, args.splice(outAt, 2)[1]) : root;
const [slug = "squats", phase = "exec"] = args;

let sharp;
try {
  ({ default: sharp } = await import("sharp"));
} catch {
  console.error("sharp missing. Run: npm i --no-save sharp");
  process.exit(1);
}

// ICO container with PNG-compressed entries (Vista+; every current browser reads it).
function encodeIco(entries) {
  const head = Buffer.alloc(6 + entries.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(({ size, png }, i) => {
    const at = 6 + i * 16;
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...entries.map((e) => e.png)]);
}

const frames = new Map();
const table = readFileSync(join(root, "lib/poseFrames.ts"), "utf8");
for (const m of table.matchAll(/"([a-z-]+)":\s*\[\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\]/g))
  frames.set(m[1], m.slice(2, 6).map(Number));
const frame = frames.get(slug);
if (!frame) {
  console.error(`no POSE_FRAMES entry "${slug}"; have: ${[...frames.keys()].join(", ")}`);
  process.exit(1);
}

const pose = join(root, `public/poses-4k/${slug}-${phase}.png`);
if (!existsSync(pose)) {
  console.error(`missing ${pose}; render first: node scripts/export-poses-4k.mjs`);
  process.exit(1);
}
const meta = await sharp(pose).metadata();
if (meta.width !== W || meta.height !== H) {
  console.error(`source ${pose} is ${meta.width}x${meta.height}, expected ${W}x${H}`);
  process.exit(1);
}

// Native 4K figure region: everything below only ever downscales.
const left = Math.max(0, Math.round(frame[0] * W));
const top = Math.max(0, Math.round(frame[1] * H));
const width = Math.min(W - left, Math.round((frame[2] - frame[0]) * W));
const height = Math.min(H - top, Math.round((frame[3] - frame[1]) * H));
const region = await sharp(pose).extract({ left, top, width, height }).png().toBuffer();
const { data: figure, info: ink } = await sharp(region)
  .trim({ background: BG, threshold: 4 })
  .png()
  .toBuffer({ resolveWithObject: true });
const aspect = ink.width / ink.height;
console.log(
  `figure crop ${width}x${height} -> ink ${ink.width}x${ink.height} ` +
    `(${Math.round((100 * ink.height) / height)}% of crop height) from ${slug}-${phase}.png at ${left},${top}`,
);

async function render(size, fraction, maskable, label) {
  let figH = Math.round(size * fraction);
  if (maskable) {
    // Biggest figure whose bounding circle still fits inside the safe circle.
    figH = Math.round((2 * SAFE_RADIUS * SAFE_FILL * size) / Math.hypot(1, aspect));
  }
  const figW = Math.round(figH * aspect);
  const halfDiag = (0.5 * Math.hypot(figW, figH)) / size;
  if (figW > size || figH > size) throw new Error(`${label}: figure ${figW}x${figH} overflows ${size}px`);
  if (maskable && halfDiag > SAFE_RADIUS)
    throw new Error(`${label}: maskable half-diagonal ${halfDiag.toFixed(3)} > ${SAFE_RADIUS}`);
  const scaled = await sharp(figure).resize(figW, figH, { fit: "inside" }).png().toBuffer();
  const buffer = await sharp({ create: { width: size, height: size, channels: 3, background: BG } })
    .composite([{ input: scaled, left: Math.round((size - figW) / 2), top: Math.round((size - figH) / 2) }])
    .png({ compressionLevel: 9, adaptiveFiltering: true, palette: false })
    .toBuffer();
  return { buffer, figW, figH, halfDiag };
}

for (const job of PNG_JOBS) {
  const { buffer, figW, figH, halfDiag } = await render(job.size, job.figure, job.maskable, job.file);
  const dest = join(outRoot, job.file);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, buffer);
  const wrote = await sharp(dest).metadata();
  if (wrote.width !== job.size || wrote.height !== job.size)
    throw new Error(`${job.file}: wrote ${wrote.width}x${wrote.height}`);
  console.log(
    `${job.file} ${job.size}x${job.size} ${buffer.length} B figure ${figW}x${figH} ` +
      `(${Math.round((100 * figH) / job.size)}% h) halfDiag=${halfDiag.toFixed(3)}` +
      (job.maskable ? ` safe<=${SAFE_RADIUS}` : " tight"),
  );
}

const entries = [];
for (const size of ICO_ENTRIES) {
  const { buffer, figW, figH } = await render(size, ICO_FIGURE, false, `${ICO_FILE}@${size}`);
  entries.push({ size, png: buffer });
  console.log(`${ICO_FILE} entry ${size}x${size} ${buffer.length} B figure ${figW}x${figH}`);
}
const ico = encodeIco(entries);
const icoDest = join(outRoot, ICO_FILE);
mkdirSync(dirname(icoDest), { recursive: true });
writeFileSync(icoDest, ico);
console.log(`${ICO_FILE} ${ICO_ENTRIES.join("/")} ${ico.length} B entries=${entries.length}`);
