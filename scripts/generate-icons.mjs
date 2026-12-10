#!/usr/bin/env node
/**
 * Rasterises the brand mark into every bitmap icon the app ships.
 *
 * Source of truth: `public/icons/mark.svg` (transparent, 512×512 viewBox), see
 * `docs/superpowers/specs/2026-12-10-brand-icon-design.md`. Bitmaps get an
 * opaque `#282828` square behind the mark: the cream/teal artwork scores
 * 1.37 / 2.69 against a white tab bar and would be nearly invisible on a
 * transparent background.
 *
 * Rerunning the script on the same platform with the same sharp version
 * produces identical bytes. That is the whole idempotency promise — libvips
 * ships different prebuilt binaries per OS/arch, so CI must not diff the
 * bytes; the decode-level assertions in `tests/unit/pwa-manifest.test.ts`
 * are the guard instead.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iconsDir = path.join(root, "public", "icons");

const BACKGROUND = { r: 0x28, g: 0x28, b: 0x28, alpha: 1 };

/** viewBox of the master SVG. */
const SVG_SIZE = 512;
/**
 * The master is rasterised well above the largest target (512) and every
 * bitmap is a lanczos3 downscale of it. Rendering each size directly makes
 * the 16px favicon jump rows from one libvips build to the next.
 */
const MASTER_SIZE = 2048;

/** `scale` is the fraction of the square canvas the mark may occupy. */
const ASSETS = [
  { file: "icon-192.png", size: 192, scale: 0.88 },
  { file: "icon-512.png", size: 512, scale: 0.88 },
  // Maskable icons are cropped to a circle of radius 40% of the canvas; 0.82
  // keeps the ink inside it (0.86 starts clipping).
  { file: "icon-maskable-512.png", size: 512, scale: 0.82 },
  { file: "apple-touch-icon.png", size: 180, scale: 0.88 },
];

const FAVICON_SIZES = [16, 32, 48, 256];
/** Same composition as the other "any" icons. */
const FAVICON_SCALE = 0.88;

async function renderMaster() {
  const svg = await fs.readFile(path.join(iconsDir, "mark.svg"));
  return sharp(svg, { density: (72 * MASTER_SIZE) / SVG_SIZE })
    .resize(MASTER_SIZE, MASTER_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

async function renderIcon(master, size, scale) {
  const inner = Math.round(size * scale);
  const mark = await sharp(master)
    .resize(inner, inner, { kernel: "lanczos3" })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: BACKGROUND } })
    .composite([{ input: mark, gravity: "centre" }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * ICO with PNG payloads (Vista+). Layout: a 6-byte header, one 16-byte
 * directory entry per image, then the PNG blobs. Hand-rolling it avoids
 * pulling in another dependency for ~30 lines of buffer writing.
 */
function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);

  let offset = 6 + images.length * 16;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    // 0 encodes 256 in both dimensions.
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // palette size
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });

  return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)]);
}

async function main() {
  const master = await renderMaster();

  for (const { file, size, scale } of ASSETS) {
    const png = await renderIcon(master, size, scale);
    await fs.writeFile(path.join(iconsDir, file), png);
    console.log(`${file}  ${size}×${size}  scale ${scale}  ${png.length} B`);
  }

  const faviconImages = [];
  for (const size of FAVICON_SIZES) {
    faviconImages.push({ size, png: await renderIcon(master, size, FAVICON_SCALE) });
  }
  const ico = buildIco(faviconImages);
  await fs.writeFile(path.join(root, "src", "app", "favicon.ico"), ico);
  console.log(`src/app/favicon.ico  ${FAVICON_SIZES.join("/")}  scale ${FAVICON_SCALE}  ${ico.length} B`);
}

await main();
