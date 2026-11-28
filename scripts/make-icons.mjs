/** Render public/icons/icon-192.png + icon-512.png from a real 4K pose render.
 *
 * The manifest declares purpose "any maskable", so the artwork must sit inside
 * the maskable safe zone: a centred circle of radius 0.4 x size. The figure is
 * therefore scaled to 62% of the canvas (half-diagonal ~0.37) and centred on a
 * full-bleed #09090b canvas, so no launcher mask can clip it.
 *
 * In : public/poses-4k/<slug>-<phase>.png (2160x3840, scripts/export-poses-4k.mjs)
 *      POSE_FRAMES in lib/poseFrames.ts
 * Out: public/icons/icon-192.png, public/icons/icon-512.png
 * Run: node scripts/make-icons.mjs [slug] [phase]   (default: squats exec)
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const W = 2160, H = 3840, BG = "#09090b";
const FIGURE_FRACTION = 0.62;
const SAFE_RADIUS = 0.4;

let sharp;
try { ({ default: sharp } = await import("sharp")); }
catch { console.error("sharp missing. Run: npm i -D sharp"); process.exit(1); }

const [slug = "squats", phase = "exec"] = process.argv.slice(2);
const frames = new Map();
const src = readFileSync(join(root, "lib/poseFrames.ts"), "utf8");
for (const m of src.matchAll(/"([a-z-]+)":\s*\[\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\s*\]/g))
  frames.set(m[1], m.slice(2, 6).map(Number));
if (!frames.size) { console.error("could not parse POSE_FRAMES"); process.exit(1); }
const frame = frames.get(slug);
if (!frame) { console.error(`no POSE_FRAMES entry "${slug}"; have: ${[...frames.keys()].join(", ")}`); process.exit(1); }

const pose = join(root, `public/poses-4k/${slug}-${phase}.png`);
if (!existsSync(pose)) { console.error(`missing ${pose}; render first: node scripts/export-poses-4k.mjs`); process.exit(1); }
const meta = await sharp(pose).metadata();
if (meta.width !== W || meta.height !== H) console.warn(`warn: ${pose} is ${meta.width}x${meta.height}, expected ${W}x${H}`);

// Figure region at native 4K resolution (no upscaling anywhere below).
const left = Math.max(0, Math.round(frame[0] * W));
const top = Math.max(0, Math.round(frame[1] * H));
const width = Math.min(W - left, Math.round((frame[2] - frame[0]) * W));
const height = Math.min(H - top, Math.round((frame[3] - frame[1]) * H));
const figure = await sharp(pose).extract({ left, top, width, height }).png().toBuffer();
console.log(`figure ${width}x${height} from ${slug}-${phase}.png at ${left},${top}`);

for (const size of [192, 512]) {
  const figH = Math.round(size * FIGURE_FRACTION);
  const figW = Math.round(width * (figH / height));
  const halfDiag = (0.5 * Math.hypot(figW, figH)) / size;
  if (halfDiag > SAFE_RADIUS) {
    console.error(`FAIL: figure half-diagonal ${halfDiag.toFixed(3)} exceeds maskable safe radius ${SAFE_RADIUS}`);
    process.exit(1);
  }
  const scaled = await sharp(figure).resize(figW, figH, { fit: "inside" }).png().toBuffer();
  const out = join(root, `public/icons/icon-${size}.png`);
  await sharp({ create: { width: size, height: size, channels: 3, background: BG } })
    .composite([{ input: scaled, left: Math.round((size - figW) / 2), top: Math.round((size - figH) / 2) }])
    .png({ compressionLevel: 9, adaptiveFiltering: true, palette: false })
    .toFile(out);
  console.log(`public/icons/icon-${size}.png ${size}x${size} ${statSync(out).size} B figure ${figW}x${figH} halfDiag=${halfDiag.toFixed(3)} safe<=${SAFE_RADIUS}`);
}
