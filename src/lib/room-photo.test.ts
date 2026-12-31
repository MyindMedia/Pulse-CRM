import { describe, expect, it } from "vitest";
import { roomPhotoSources } from "./room-photo";

describe("roomPhotoSources", () => {
  it("maps the seeded demo room PNGs to local resized AVIF/WebP copies", () => {
    for (const n of ["studio-a-live-room", "studio-b-mix-suite", "the-loft-writing-room"]) {
      const p = roomPhotoSources(`/rooms/${n}.png`);
      expect(p.src).toBe(`/rooms/${n}-1600.webp`);
      expect(p.avifSrcSet).toContain(`/rooms/${n}-800.avif 800w`);
      expect(roomPhotoSources(`https://pulse-media.myindmedia.workers.dev/rooms/${n}.png`).src).toBe(`/rooms/${n}-1600.webp`);
    }
  });
  it("leaves every other URL alone", () => {
    for (const u of ["/rooms/other-room.png", "https://example.com/rooms/studio-a-live-room.png", "https://x.convex.cloud/api/storage/abc", "/gear/mic.png"]) {
      expect(roomPhotoSources(u)).toEqual({ src: u });
    }
  });
});
