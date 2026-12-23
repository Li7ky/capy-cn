// Generate PNG + ICO icons from src/renderer/logo.svg
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const pngToIco = require('png-to-ico');

(async () => {
  const root = path.join(__dirname, '..');
  const svg = fs.readFileSync(path.join(root, 'src', 'renderer', 'logo.svg'));
  const outDir = path.join(root, 'src', 'assets');
  fs.mkdirSync(outDir, { recursive: true });
  const png512 = path.join(outDir, 'icon.png');
  await sharp(svg, { density: 384 }).resize(512, 512).png().toFile(png512);
  const sizes = [256, 128, 64, 48, 32, 16];
  const pngPaths = [];
  for (const s of sizes) {
    const p = path.join(outDir, `icon-${s}.png`);
    await sharp(png512).resize(s, s).png().toFile(p);
    pngPaths.push(p);
  }
  const ico = await pngToIco(pngPaths);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
  for (const p of pngPaths) fs.unlinkSync(p);
  console.log('icons written:', png512, path.join(outDir, 'icon.ico'));
})().catch(e => { console.error(e); process.exit(1); });
