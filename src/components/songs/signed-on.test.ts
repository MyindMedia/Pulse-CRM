import { describe, expect, it } from "vitest";
import { signedOn } from "./signed-on";

describe("signedOn", () => {
  // 2:47 AM UTC on 2 Dec 2026 is still 6:47 PM on 1 Dec in Los Angeles.
  const signedAt = Date.parse("2026-12-02T02:47:00Z");

  it("uses the studio timezone when one is given", () => {
    const inLa = signedOn(signedAt, "America/Los_Angeles");
    const inUtc = signedOn(signedAt, "UTC");
    expect(inLa).toBe(
      new Date(signedAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "America/Los_Angeles",
      }),
    );
    expect(inUtc).toBe(
      new Date(signedAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }),
    );
    expect(inLa).not.toBe(inUtc);
  });

  it("ignores an invalid timezone and still returns a date", () => {
    expect(signedOn(signedAt, "Not/A_Zone")).toMatch(/2026/);
  });
});
