'use strict';

const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const root = path.join(__dirname, '..');
const assets = path.join(root, 'assets');
const svgPath = path.join(assets, 'icon.svg');
const svg = fs.readFileSync(svgPath, 'utf8');

function sizedSvg(size) {
  if (/<svg\b[^>]*\bwidth=/.test(svg)) return svg;
  return svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
}

async function renderPng(size) {
  const image = await loadImage(Buffer.from(sizedSvg(size), 'utf8'));
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(image, 0, 0, size, size);
  return canvas.toBuffer('image/png');
}

function makeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((item) => item.png)]);
}

(async () => {
  const png = await renderPng(512);
  fs.writeFileSync(path.join(assets, 'icon.png'), png);

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = [];
  for (const size of sizes) images.push({ size, png: await renderPng(size) });
  fs.writeFileSync(path.join(assets, 'icon.ico'), makeIco(images));
  console.log('wrote assets/icon.png (512x512) and assets/icon.ico (' + sizes.join(', ') + ')');
})().catch((err) => {
  console.error(err.stack || err);
  process.exit(1);
});