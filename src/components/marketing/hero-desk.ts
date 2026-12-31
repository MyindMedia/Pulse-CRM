/* The homepage hero desk (the LCP element on "/"). One module so the server
 * preload in src/app/page.tsx and the <picture> in hero.tsx can never drift
 * apart: a preload whose srcset or sizes differ from the image's makes the
 * browser fetch the picture twice.
 *
 * Derivatives come from scripts/build-hero-desk.mjs. The intrinsic render is
 * 3200x1801; the desk is drawn at 230% of min(90vw, 880px, 115vh), i.e. about
 * 207vw on a phone and 2024px on a wide screen, so a phone at 2x needs the
 * 1600w file, not the 3200w one. The slot is rounded up on purpose: a slightly
 * large pick costs a few KB, a small one shows a soft desk. */
export const DESK_WIDTH = 3200;
export const DESK_HEIGHT = 1801;
export const DESK_SIZES = "(max-width: 767px) 207vw, 2024px";

const WIDTHS = [800, 1600, 3200] as const;

export const deskSrcSet = (ext: "avif" | "webp") =>
  WIDTHS.map((w) => `/hero/desk-${w}.${ext} ${w}w`).join(", ");

/** The src the <img> falls back to (older browsers, no srcset support). */
export const DESK_IMG_SRC = "/hero/desk-1600.webp";
