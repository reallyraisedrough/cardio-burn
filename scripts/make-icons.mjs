/** Render public/icons/icon-192.png + icon-512.png from a real 4K pose render.
 * In: public/poses-4k/<slug>-<phase>.png (2160x3840, scripts/export-poses-4k.mjs)
 *     POSE_FRAMES in lib/poseFrames.ts.
 * Run: node scripts/make-icons.mjs [slug] [phase]   (default: squats exec)
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const W = 2160, H = 3840, BG = "#09090b";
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

const [x0, y0, x1, y1] = [frame[0] * W, frame[1] * H, frame[2] * W, frame[3] * H];
const side = Math.round(Math.min(Math.max(x1 - x0, y1 - y0) * 1.18, Math.min(W, H)));
const left = Math.min(Math.max(0, Math.round((x0 + x1) / 2 - side / 2)), W - side);
const top = Math.min(Math.max(0, Math.round((y0 + y1) / 2 - side / 2)), H - side);

for (const size of [192, 512]) {
  const out = join(root, `public/icons/icon-${size}.png`);
  await sharp(pose).extract({ left, top, width: side, height: side })
    .resize(size, size, { fit: "cover" })
    .flatten({ background: BG })
    .png({ compressionLevel: 9, adaptiveFiltering: true, palette: false })
    .toFile(out);
  console.log(`public/icons/icon-${size}.png ${size}x${size} ${statSync(out).size} B from ${slug}-${phase}.png`);
}
