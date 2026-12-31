/* The three seeded demo room photos are ~3 MB files (JPEG data under a .png
   name, 2752x1536) stored in R2 and reached through /rooms/*.png, which
   next.config.ts redirects to the bucket (baseline QA-05). Database rows still
   hold those paths, so the swap happens where the URL is rendered: the known
   seeded paths map to resized AVIF/WebP copies shipped in public/rooms/.
   Nothing on R2 is changed or deleted. Any other URL (uploaded photos, other
   studios) passes through untouched. */

const SEEDED = ["studio-a-live-room", "studio-b-mix-suite", "the-loft-writing-room"] as const;

export type RoomPhotoSources = {
  /** Fallback src for the <img>. */
  src: string;
  avifSrcSet?: string;
  webpSrcSet?: string;
  /** Intrinsic size of the fallback, for width/height. */
  width?: number;
  height?: number;
};

function seededName(url: string): string | null {
  // Accept "/rooms/x.png", and absolute URLs on our own redirect target.
  const m = /(?:^|\/)rooms\/([a-z0-9-]+)\.png(?:[?#].*)?$/i.exec(url);
  if (!m) return null;
  if (/^https?:\/\//i.test(url) && !/pulse-media\.|studiopulse\.tech\//i.test(url)) return null;
  return (SEEDED as readonly string[]).includes(m[1]) ? m[1] : null;
}

export function roomPhotoSources(url: string): RoomPhotoSources {
  const name = seededName(url);
  if (!name) return { src: url };
  return {
    src: `/rooms/${name}-1600.webp`,
    avifSrcSet: `/rooms/${name}-800.avif 800w, /rooms/${name}-1600.avif 1600w`,
    webpSrcSet: `/rooms/${name}-800.webp 800w, /rooms/${name}-1600.webp 1600w`,
    width: 1600,
    height: 893,
  };
}
