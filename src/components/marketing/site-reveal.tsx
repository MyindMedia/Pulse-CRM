"use client";

/* Site-load reveal - formerly a full-screen column wipe ("Built for studios /
 * Run on Pulse") that covered the homepage for about 2 s on every load, so the
 * hero was painted underneath but not seen (QA note on PR #216, N5).
 *
 * It is now skipped on first paint: nothing is rendered, so the hero is
 * visible as soon as it paints. Skipping beats a shorter overlay for perceived
 * load, because any opaque overlay still hides the hero until it finishes, and
 * a shorter one still delays it. prefers-reduced-motion already skipped it and
 * still does (there is nothing to animate). The component stays mounted as a
 * no-op so the landing page composition is unchanged. */
export function SiteReveal() {
  return null;
}
