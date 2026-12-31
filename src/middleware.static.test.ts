import { describe, expect, it } from "vitest";
import {
  isSkippedStaticPath,
  MIDDLEWARE_STATIC_EXT_GROUP,
  config as middlewareConfig,
} from "./middleware";

/* On a Clerk-keyed build, any path the matcher still runs for and that is
   not a public route 307s to /sign-in. The hero desk is an .avif; if the
   matcher does not skip it, Chrome gets HTML and will not fall back to WebP. */

describe("middleware static-file exclusion", () => {
  it("keeps the matcher and the helper on the same extension group (including avif and webp)", () => {
    const matcher = middlewareConfig.matcher[0];
    expect(matcher).toContain(`[^?]*\\.(?:${MIDDLEWARE_STATIC_EXT_GROUP})`);
    expect(MIDDLEWARE_STATIC_EXT_GROUP).toMatch(/\|avif\|/);
    expect(MIDDLEWARE_STATIC_EXT_GROUP).toMatch(/\|webp\|/);
  });

  it("skips the hero desk derivatives and other static images, including with a query string", () => {
    for (const p of [
      "/hero/desk-800.avif",
      "/hero/desk-1600.avif",
      "/hero/desk-3200.avif",
      "/hero/desk-1600.webp",
      "/hero-scene.webp",
      "/hero/desk-1600.avif?v=1",
      "/monitor-stand.webp",
      "/pulse-logo-main.png",
    ]) {
      expect(isSkippedStaticPath(p), p).toBe(true);
    }
  });

  it("still runs middleware for pages and share-card routes (those need the public-route list)", () => {
    for (const p of [
      "/",
      "/dashboard",
      "/mobile",
      "/mobile/opengraph-image",
      "/sign-in",
      "/hero/desk-1600", // no extension
    ]) {
      expect(isSkippedStaticPath(p), p).toBe(false);
    }
  });
});
