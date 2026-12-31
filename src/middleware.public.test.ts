import { describe, expect, it } from "vitest";
import { isPublicPath } from "./middleware";

/* These checks are the unit stand-in for a Clerk-keyed build: when
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is set, anything not matched here
   307s to /sign-in. Demo-mode builds hide that, which is how /mobile's
   share card shipped protected. */

describe("public share-card and marketing routes", () => {
  it("lets scrapers fetch the OG and Twitter images added on marketing pages", () => {
    for (const p of [
      "/mobile",
      "/mobile/opengraph-image",
      "/mobile/twitter-image",
      "/mobile/opengraph-image?abc",
      "/studios/opengraph-image",
      "/studios/twitter-image",
      "/pricing/opengraph-image",
      "/pricing/twitter-image",
      "/opengraph-image",
      "/twitter-image",
      "/mypulse/opengraph-image",
      "/mypulse/twitter-image",
    ]) {
      expect(isPublicPath(p), p).toBe(true);
    }
  });

  it("still protects the app shell", () => {
    for (const p of ["/dashboard", "/settings", "/bookings", "/mobile-app"]) {
      expect(isPublicPath(p), p).toBe(false);
    }
  });
});
