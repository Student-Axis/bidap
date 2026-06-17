import sharp from "sharp";
import { readFile, writeFile } from "node:fs/promises";

const CREAM = { r: 0xf7, g: 0xf8, b: 0xf4 };

async function svgToPng(svgPath, size, { flatten = false } = {}) {
  let img = sharp(await readFile(svgPath), { density: 384 }).resize(size, size);
  if (flatten) img = img.flatten({ background: CREAM });
  return img.png().toBuffer();
}

// ICO with embedded PNG frames (supported by all modern browsers)
function buildIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  const dir = Buffer.alloc(16 * frames.length);
  let offset = 6 + dir.length;
  frames.forEach((f, i) => {
    const e = i * 16;
    dir.writeUInt8(f.size >= 256 ? 0 : f.size, e);
    dir.writeUInt8(f.size >= 256 ? 0 : f.size, e + 1);
    dir.writeUInt16LE(1, e + 4); // planes
    dir.writeUInt16LE(32, e + 6); // bpp
    dir.writeUInt32LE(f.data.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += f.data.length;
  });
  return Buffer.concat([header, dir, ...frames.map((f) => f.data)]);
}

const ICON = "public/icon.svg";
const MASK = "public/icon-maskable.svg";
const APPLE = "public/apple-touch-icon.svg";

await writeFile("public/icon-512.png", await svgToPng(ICON, 512));
await writeFile("public/icon-192.png", await svgToPng(ICON, 192));
await writeFile("public/icon-maskable-512.png", await svgToPng(MASK, 512));
await writeFile("public/apple-touch-icon.png", await svgToPng(APPLE, 180, { flatten: true }));
await writeFile("app/icon.png", await svgToPng(ICON, 512));

const f32 = await svgToPng(ICON, 32);
const f16 = await svgToPng(ICON, 16);
await writeFile("app/favicon.ico", buildIco([
  { size: 16, data: f16 },
  { size: 32, data: f32 },
]));

console.log("icons generated");
