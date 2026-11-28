/**
 * Asserts the committed icon set meets the bar (runs on the repo runner):
 *  - every declared path exists: manifest icons, layout metadata, /favicon.ico, sw precache
 *  - each PNG's real pixel size matches its declared size and every pixel is fully opaque
 *  - maskable entries keep the figure inside the 0.4 x size safe circle (measured on pixels)
 *  - each icon has real rendered content (not a flat plate or a stamp)
 *  - app/favicon.ico is a real 16/32/48 ICO, not the Next.js starter file
 * Run: node scripts/verify-icons.mjs
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BG = [9, 9, 11];
const EDGE = 2; // anything this far from the plate colour is figure extent
const LIT = 10; // brighter than this counts as visible detail
const fails = [];
let passed = 0;
const must = (cond, msg) => {
  if (cond) {
    passed += 1;
    console.log(`ok   ${msg}`);
  } else {
    fails.push(msg);
    console.log(`FAIL ${msg}`);
  }
};
const pub = (p) => join(root, "public", p.replace(/^\//, ""));

// Downscaled 4K crop on a flat plate: outside the figure every pixel equals BG exactly,
// so a low threshold finds the true extent even where the clothing is near-black.
async function measure(file, size) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = size, y0 = size, x1 = -1, y1 = -1, lit = 0, opaque = true;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const i = (y * info.width + x) * info.channels;
      if (info.channels > 3 && data[i + 3] !== 255) opaque = false;
      const d = Math.max(
        Math.abs(data[i] - BG[0]),
        Math.abs(data[i + 1] - BG[1]),
        Math.abs(data[i + 2] - BG[2]),
      );
      if (d <= EDGE) continue;
      if (d > LIT) lit += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const empty = x1 < 0;
  return { w: empty ? 0 : x1 - x0 + 1, h: empty ? 0 : y1 - y0 + 1, lit, opaque, pixels: size * size };
}

const manifestPath = join(root, "public/manifest.webmanifest");
must(existsSync(manifestPath), "public/manifest.webmanifest exists");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
must(Array.isArray(manifest.icons) && manifest.icons.length > 0, `manifest declares ${manifest.icons?.length ?? 0} icons`);
for (const icon of manifest.icons ?? []) {
  const file = pub(icon.src);
  const at = `manifest ${icon.src}`;
  must(existsSync(file), `${at} exists`);
  if (!existsSync(file)) continue;
  const [dw, dh] = icon.sizes.split("x").map(Number);
  const meta = await sharp(file).metadata();
  must(
    meta.format === "png" && meta.width === dw && meta.height === dh,
    `${at} is png ${meta.width}x${meta.height} (declared ${icon.sizes})`,
  );
  const m = await measure(file, dw);
  must(m.opaque, `${at} every pixel is opaque (alpha=255)`);
  must(m.w > 0 && m.h > 0, `${at} contains rendered figure pixels`);
  const share = m.lit / m.pixels;
  must(share >= 0.02, `${at} has real detail: ${(100 * share).toFixed(1)}% lit pixels`);
  if ((icon.purpose ?? "").includes("maskable")) {
    const halfDiag = (0.5 * Math.hypot(m.w, m.h)) / dw;
    must(halfDiag <= 0.4, `${at} maskable: figure ${m.w}x${m.h}, halfDiag ${halfDiag.toFixed(3)} <= 0.4`);
    must(m.h / dh >= 0.5, `${at} figure fills ${Math.round((100 * m.h) / dh)}% of the height (not a stamp)`);
    must(m.w < dw && m.h < dh, `${at} plate shows around the figure (no edge-to-edge crop)`);
  }
}

const layout = readFileSync(join(root, "app/layout.tsx"), "utf8");
const declared = [
  ...layout.matchAll(/(?:icon|apple):\s*"(\/icons\/[^"]+)"/g),
  ...layout.matchAll(/url:\s*"(\/icons\/[^"]+)"/g),
].map((m) => m[1]);
must(declared.length >= 2, `layout metadata declares ${declared.length} icon paths`);
for (const p of new Set(declared)) {
  const file = pub(p);
  must(existsSync(file), `layout ${p} exists`);
  if (!existsSync(file)) continue;
  const meta = await sharp(file).metadata();
  const m = await measure(file, meta.width);
  const named = Number((/-([0-9]+)\.png$/.exec(p) ?? [])[1]);
  if (Number.isFinite(named))
    must(meta.width === named && meta.height === named, `layout ${p} is ${meta.width}x${meta.height} (name says ${named})`);
  else must(meta.width === meta.height && meta.width >= 180, `layout ${p} is a square ${meta.width}px apple-touch icon`);
  must(m.opaque, `layout ${p} every pixel is opaque (alpha=255)`);
  must(m.lit / m.pixels >= 0.02, `layout ${p} has real detail: ${(100 * m.lit / m.pixels).toFixed(1)}% lit pixels`);
}

const icoPath = join(root, "app/favicon.ico");
must(existsSync(icoPath), "app/favicon.ico exists (served at /favicon.ico)");
if (existsSync(icoPath)) {
  const ico = readFileSync(icoPath);
  const count = ico.readUInt16LE(4);
  must(ico.readUInt16LE(0) === 0 && ico.readUInt16LE(2) === 1, "app/favicon.ico has an ICO header");
  must(count === 3, `app/favicon.ico holds ${count} sizes`);
  must(ico.length !== 25931, "app/favicon.ico is not the 25,931 B Next.js starter file");
  const sizes = [];
  for (let i = 0; i < count; i += 1) {
    const at = 6 + i * 16;
    const size = ico.readUInt8(at);
    const bytes = ico.readUInt32LE(at + 8);
    const off = ico.readUInt32LE(at + 12);
    const png = ico.subarray(off, Math.min(off + bytes, ico.length));
    const inside = off + bytes <= ico.length;
    const square =
      png.length >= 24 &&
      png.subarray(1, 4).toString() === "PNG" &&
      png.readUInt32BE(16) === size &&
      png.readUInt32BE(20) === size;
    must(inside && square, `favicon entry ${size}px is a ${size}x${size} PNG inside the file`);
    sizes.push(size);
  }
  must(sizes.join(",") === "16,32,48", `favicon covers ${sizes.join("/")} px`);
}

const sw = readFileSync(join(root, "public/sw.js"), "utf8");
const pre = /const PRECACHE = \[([^\]]*)\]/.exec(sw)?.[1] ?? "";
const prePaths = [...pre.matchAll(/"(\/[^"]*)"/g)].map((m) => m[1]);
must(prePaths.length > 0, `sw precache lists ${prePaths.length} entries`);
for (const p of prePaths) must(existsSync(pub(p)), `sw precache ${p} exists`);

const srcMeta = await sharp(join(root, "public/poses-4k/squats-exec.png")).metadata();
must(srcMeta.width === 2160 && srcMeta.height === 3840, `source art is ${srcMeta.width}x${srcMeta.height} (4K pose render)`);
must(srcMeta.width >= 512 && srcMeta.height >= 512, "source art is larger than every output (no upscaling)");

if (fails.length) {
  console.error(`\n${fails.length} check(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`\nall ${passed} checks passed`);
