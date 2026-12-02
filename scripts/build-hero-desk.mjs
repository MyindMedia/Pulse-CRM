// Regenerates the responsive derivatives of the homepage hero desk
// (public/hero-scene.webp, 3200x1801) into public/hero/desk-{800,1600,3200}
// as AVIF and WebP. Run after replacing the source render:
//   node scripts/build-hero-desk.mjs
import sharp from "sharp";
import { copyFileSync } from "node:fs";

const SRC = "public/hero-scene.webp";
for (const w of [800, 1600, 3200]) {
  const base = sharp(SRC).resize({ width: w, withoutEnlargement: true });
  await base.clone().avif({ quality: 60, effort: 6 }).toFile(`public/hero/desk-${w}.avif`);
  if (w === 3200) copyFileSync(SRC, `public/hero/desk-${w}.webp`);
  else await base.clone().webp({ quality: 80, effort: 6 }).toFile(`public/hero/desk-${w}.webp`);
}
