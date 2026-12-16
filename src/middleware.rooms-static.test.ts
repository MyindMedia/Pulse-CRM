import { describe, expect, it } from "vitest";
import { isSkippedStaticPath } from "./middleware";

/* QA #225 round 3 (HIGH): the resized demo room photos in public/rooms are
   served as AVIF to Chrome/Safari. On a Clerk build the matcher skipped webp
   but not avif, so /rooms/*-800.avif and *-1600.avif 307'd to /sign-in. */
describe("middleware skips the resized room photos", () => {
  it("skips every AVIF and WebP derivative in public/rooms", () => {
    for (const n of ["studio-a-live-room", "studio-b-mix-suite", "the-loft-writing-room"]) {
      for (const w of [800, 1600]) {
        for (const ext of ["avif", "webp"]) {
          const p = `/rooms/${n}-${w}.${ext}`;
          expect(isSkippedStaticPath(p), p).toBe(true);
        }
      }
    }
  });
});
