// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  TILT_LIMITS,
  TILT_SPRING,
  PARALLAX_SPRING,
  TILT_ENABLE_DELAY_MS,
  TILT_MIN_VIEWPORT_PX,
  clamp,
  tiltTargets,
  isTiltPointer,
} from "./auth-tilt";

const RECT = { left: 100, top: 200, width: 400, height: 600 };

describe("clamp", () => {
  it("bounds values to the range", () => {
    expect(clamp(5, -1, 1)).toBe(1);
    expect(clamp(-5, -1, 1)).toBe(-1);
    expect(clamp(0.5, -1, 1)).toBe(0.5);
  });
});

describe("TILT_LIMITS", () => {
  it("matches the spec 4.6 limits", () => {
    expect(TILT_LIMITS.rotateX).toBe(2.5);
    expect(TILT_LIMITS.rotateY).toBe(3.5);
    expect(TILT_LIMITS.heroX).toBe(6);
    expect(TILT_LIMITS.heroY).toBe(4);
    expect(TILT_LIMITS.shadowX).toBe(10);
    expect(TILT_LIMITS.shadowY).toBe(8);
    expect(TILT_LIMITS.lift).toBe(6);
  });
  it("uses the spec spring configs", () => {
    expect(TILT_SPRING).toEqual({ stiffness: 150, damping: 20, mass: 0.6 });
    expect(PARALLAX_SPRING).toEqual({ stiffness: 120, damping: 22, mass: 0.8 });
  });
  it("arms after the 900ms load sequence and never at or below 739px", () => {
    expect(TILT_ENABLE_DELAY_MS).toBe(900);
    expect(TILT_MIN_VIEWPORT_PX).toBe(740);
  });
});

describe("tiltTargets", () => {
  it("is zero at the card center", () => {
    const t = tiltTargets(RECT, RECT.left + RECT.width / 2, RECT.top + RECT.height / 2);
    expect(t).toEqual({
      rotateX: 0,
      rotateY: 0,
      heroX: 0,
      heroY: 0,
      shadowX: 0,
      shadowY: 0,
    });
  });

  it("reaches the max tilt at the card edges", () => {
    // Pointer at the right edge, vertical center.
    const right = tiltTargets(RECT, RECT.left + RECT.width, RECT.top + RECT.height / 2);
    expect(right.rotateY).toBe(TILT_LIMITS.rotateY);
    expect(right.rotateX).toBe(0);
    // Pointer at the left edge.
    const left = tiltTargets(RECT, RECT.left, RECT.top + RECT.height / 2);
    expect(left.rotateY).toBe(-TILT_LIMITS.rotateY);
    // Pointer at the top edge.
    const top = tiltTargets(RECT, RECT.left + RECT.width / 2, RECT.top);
    expect(top.rotateX).toBe(TILT_LIMITS.rotateX);
    // Pointer at the bottom edge.
    const bottom = tiltTargets(RECT, RECT.left + RECT.width / 2, RECT.top + RECT.height);
    expect(bottom.rotateX).toBe(-TILT_LIMITS.rotateX);
  });

  it("moves the hero and shadow plate opposite the pointer", () => {
    // Pointer right of center and below center.
    const t = tiltTargets(RECT, RECT.left + RECT.width * 0.75, RECT.top + RECT.height * 0.75);
    expect(t.heroX).toBeLessThan(0);
    expect(t.heroY).toBeLessThan(0);
    expect(t.shadowX).toBeLessThan(0);
    expect(t.shadowY).toBeLessThan(0);
    // And the tilt itself follows the pointer.
    expect(t.rotateY).toBeGreaterThan(0);
    expect(t.rotateX).toBeLessThan(0);
  });

  it("never exceeds the limits, even far outside the card", () => {
    const far = tiltTargets(RECT, RECT.left - 5000, RECT.top + RECT.height + 5000);
    expect(Math.abs(far.rotateX)).toBeLessThanOrEqual(TILT_LIMITS.rotateX);
    expect(Math.abs(far.rotateY)).toBeLessThanOrEqual(TILT_LIMITS.rotateY);
    expect(Math.abs(far.heroX)).toBeLessThanOrEqual(TILT_LIMITS.heroX);
    expect(Math.abs(far.heroY)).toBeLessThanOrEqual(TILT_LIMITS.heroY);
    expect(Math.abs(far.shadowX)).toBeLessThanOrEqual(TILT_LIMITS.shadowX);
    expect(Math.abs(far.shadowY)).toBeLessThanOrEqual(TILT_LIMITS.shadowY);
  });

  it("is zero for a zero-size rect (no division by zero)", () => {
    const t = tiltTargets({ left: 0, top: 0, width: 0, height: 0 }, 10, 10);
    expect(t.rotateX).toBe(0);
    expect(t.rotateY).toBe(0);
  });
});

describe("isTiltPointer", () => {
  it("accepts only mouse and pen", () => {
    expect(isTiltPointer("mouse")).toBe(true);
    expect(isTiltPointer("pen")).toBe(true);
    expect(isTiltPointer("touch")).toBe(false);
    expect(isTiltPointer(undefined)).toBe(false);
    expect(isTiltPointer(null)).toBe(false);
    expect(isTiltPointer("")).toBe(false);
  });
});