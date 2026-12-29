"use client";

/* ---------------------------------------------------------------------------
   Pass 5: optional pointer tilt and parallax (spec 4.6, refined per
   direction-clean.md: small travel, no bounce, no glow).

   The hook writes transforms only, never React state per frame. Motion values
   are driven by `useSpring` (motion ^12.38.0) and flushed to the DOM in a
   single requestAnimationFrame per frame; when every spring settles the
   rAF loop stops, so there is no loop at rest.

   Gates, all evaluated live:
   - matchMedia("(hover: hover) and (pointer: fine)") must match
   - prefers-reduced-motion must NOT be reduce
   - forced-colors must NOT be active
   - viewport must be wider than 739px (never on the stacked layout)
   - pointermove events with pointerType "touch" or anything but
     "mouse"/"pen" are ignored
   - the load sequence owns the first 900ms; tilt arms after that

   Reset to rest on pointerleave, window blur, and whenever any input inside
   the card receives focus; tilt stays paused while a text field has focus so
   typing stays steady.

   The card, hero and shadow plate carry filled load-sequence animations
   (fill-mode: both), whose end values would otherwise win over inline
   styles, so the tilt writes its transforms with !important priority and
   removes them entirely at rest. The hero keeps its static
   translateZ(var(--pulse-auth-hero-z)) inside the written transform.
   --------------------------------------------------------------------------- */

import * as React from "react";
import { useMotionValue, useSpring } from "motion/react";

/** Spec 4.6 limits. Pointer at the card edge reaches the max; center is 0. */
export const TILT_LIMITS = {
  /** Max rotateX, degrees. */
  rotateX: 2.5,
  /** Max rotateY, degrees. */
  rotateY: 3.5,
  /** Max hero parallax opposite the pointer, px. */
  heroX: 6,
  heroY: 4,
  /** Max shadow-plate shift opposite the tilt, px. */
  shadowX: 10,
  shadowY: 8,
  /** Card lift toward the viewer while hovered, px. */
  lift: 6,
} as const;

/** Spring configs from the spec. Damping is high enough that the settle does
    not overshoot past the clamped limits. */
export const TILT_SPRING = { stiffness: 150, damping: 20, mass: 0.6 } as const;
export const PARALLAX_SPRING = { stiffness: 120, damping: 22, mass: 0.8 } as const;

/** Tilt stays off until the load sequence has finished. */
export const TILT_ENABLE_DELAY_MS = 900;

/** Never tilt at or below the stacked-layout breakpoint. */
export const TILT_MIN_VIEWPORT_PX = 740;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Normalize negative zero so a centered pointer yields exactly 0. */
function signed(value: number): number {
  return value === 0 ? 0 : value;
}

/** Pointer position mapped to tilt targets, every value clamped to the spec
    limits. Pointer at the card edge reaches the max; the center is 0. The
    hero and shadow plate move opposite the pointer. Pure: no DOM access. */
export function tiltTargets(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): {
  rotateX: number;
  rotateY: number;
  heroX: number;
  heroY: number;
  shadowX: number;
  shadowY: number;
} {
  const nx = clamp(
    rect.width > 0 ? ((clientX - rect.left) / rect.width) * 2 - 1 : 0,
    -1,
    1,
  );
  const ny = clamp(
    rect.height > 0 ? ((clientY - rect.top) / rect.height) * 2 - 1 : 0,
    -1,
    1,
  );
  return {
    // Pointer near the top tips the top edge toward the viewer; near the
    // right, the right edge tips toward the viewer.
    rotateX: signed(clamp(-ny * TILT_LIMITS.rotateX, -TILT_LIMITS.rotateX, TILT_LIMITS.rotateX)),
    rotateY: signed(clamp(nx * TILT_LIMITS.rotateY, -TILT_LIMITS.rotateY, TILT_LIMITS.rotateY)),
    heroX: signed(clamp(-nx * TILT_LIMITS.heroX, -TILT_LIMITS.heroX, TILT_LIMITS.heroX)),
    heroY: signed(clamp(-ny * TILT_LIMITS.heroY, -TILT_LIMITS.heroY, TILT_LIMITS.heroY)),
    shadowX: signed(clamp(-nx * TILT_LIMITS.shadowX, -TILT_LIMITS.shadowX, TILT_LIMITS.shadowX)),
    shadowY: signed(clamp(-ny * TILT_LIMITS.shadowY, -TILT_LIMITS.shadowY, TILT_LIMITS.shadowY)),
  };
}

/** True only for the pointer kinds the spec allows. */
export function isTiltPointer(pointerType: string | undefined | null): boolean {
  return pointerType === "mouse" || pointerType === "pen";
}

/** The elements the tilt writes transforms to. All four must be mounted. */
export interface AuthTiltRefs {
  /** The perspective container; the pointermove/pointerleave target. */
  stage: React.RefObject<HTMLElement | null>;
  /** Receives rotateX/rotateY and the hover lift. */
  card: React.RefObject<HTMLElement | null>;
  /** Receives the opposite-direction parallax on top of its static translateZ. */
  hero: React.RefObject<HTMLElement | null>;
  /** The shadow plate; shifts opposite the tilt. */
  shadow: React.RefObject<HTMLElement | null>;
}

/** Normalized pointer target shared with the glyph scene: nx/ny in [-1, 1],
    active while the pointer drives the tilt. */
export interface GlyphParallaxTarget {
  nx: number;
  ny: number;
  active: boolean;
}

/** Optional Pass 3 wiring: a shared parallax target for the 3D glyph and a
    resting-state callback. Both are optional; behavior is unchanged without
    them. */
export interface AuthTiltOptions {
  parallaxRef?: React.MutableRefObject<GlyphParallaxTarget>;
  onRestingChange?: (resting: boolean) => void;
}

/**
 * Mount once from the auth shell. Returns nothing: the effect owns every
 * listener, spring and rAF, and cleans all of them up on unmount.
 */
export function useAuthTilt(refs: AuthTiltRefs, options?: AuthTiltOptions): void {
  const { stage: stageRef, card: cardRef, hero: heroRef, shadow: shadowRef } = refs;

  // Raw targets, set from pointer events; springs smooth them toward rest.
  const targetRX = useMotionValue(0);
  const targetRY = useMotionValue(0);
  const targetHeroX = useMotionValue(0);
  const targetHeroY = useMotionValue(0);
  const targetShadowX = useMotionValue(0);
  const targetShadowY = useMotionValue(0);
  const targetLift = useMotionValue(0);

  const springRX = useSpring(targetRX, TILT_SPRING);
  const springRY = useSpring(targetRY, TILT_SPRING);
  const springHeroX = useSpring(targetHeroX, PARALLAX_SPRING);
  const springHeroY = useSpring(targetHeroY, PARALLAX_SPRING);
  const springShadowX = useSpring(targetShadowX, PARALLAX_SPRING);
  const springShadowY = useSpring(targetShadowY, PARALLAX_SPRING);
  const springLift = useSpring(targetLift, PARALLAX_SPRING);

  // Latest options without re-running the mount-time effect: the shell may
  // pass an inline callback object, and the effect must wire once.
  const optionsRef = React.useRef(options);
  React.useEffect(() => {
    optionsRef.current = options;
  });

  React.useEffect(() => {
    const stage = stageRef.current;
    const card = cardRef.current;
    const hero = heroRef.current;
    const shadow = shadowRef.current;
    if (!stage || !card || !hero || !shadow) return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const forcedColors = window.matchMedia("(forced-colors: active)");
    const wide = window.matchMedia(`(min-width: ${TILT_MIN_VIEWPORT_PX}px)`);
    const media = [fine, reduceMotion, forcedColors, wide];

    let armed = false; // load sequence finished
    let hovered = false;
    let paused = false; // a text field inside the card has focus
    let writing = false; // a transform is currently applied
    let rafId = 0;
    let disposed = false;

    // Pass 3: shared parallax target + resting callback. Both optional.
    const pushParallax = (nx: number, ny: number, active: boolean) => {
      const ref = optionsRef.current?.parallaxRef;
      if (ref) ref.current = { nx, ny, active };
    };
    // Tilt starts at rest (no pointer, load sequence running), so the first
    // pointer move must announce the transition out of resting.
    let restingAnnounced = true;
    const announceResting = (resting: boolean) => {
      if (restingAnnounced === resting) return;
      restingAnnounced = resting;
      optionsRef.current?.onRestingChange?.(resting);
    };

    const gatesOpen = () =>
      fine.matches &&
      !reduceMotion.matches &&
      !forcedColors.matches &&
      wide.matches;

    const clearTransforms = () => {
      if (!writing) return;
      writing = false;
      // Remove the inline transforms so the filled load-sequence animations
      // (and the base styles) own the elements again at rest.
      card.style.removeProperty("transform");
      hero.style.removeProperty("transform");
      shadow.style.removeProperty("transform");
    };

    const flush = () => {
      rafId = 0;
      if (disposed) return;
      if (!gatesOpen() || !armed) {
        // A gate closed mid-flight (resize, reduced motion, forced colors):
        // spring back to rest and leave nothing applied.
        clearTransforms();
        pushParallax(0, 0, false);
        announceResting(true);
        return;
      }
      const rx = springRX.get();
      const ry = springRY.get();
      const hx = springHeroX.get();
      const hy = springHeroY.get();
      const sx = springShadowX.get();
      const sy = springShadowY.get();
      const lift = springLift.get();
      const atRest =
        Math.abs(rx) < 0.001 &&
        Math.abs(ry) < 0.001 &&
        Math.abs(hx) < 0.01 &&
        Math.abs(hy) < 0.01 &&
        Math.abs(sx) < 0.01 &&
        Math.abs(sy) < 0.01 &&
        Math.abs(lift) < 0.01;
      if (atRest && !hovered) {
        clearTransforms();
        return;
      }
      writing = true;
      card.style.setProperty(
        "transform",
        `rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg) translateZ(${lift.toFixed(2)}px)`,
        "important",
      );
      // The hero keeps its static translateZ on top of the parallax offset;
      // the variable resolves to 32px on the layouts where tilt is enabled.
      hero.style.setProperty(
        "transform",
        `translate3d(${hx.toFixed(2)}px, ${hy.toFixed(2)}px, var(--pulse-auth-hero-z)) translateZ(${lift.toFixed(2)}px)`,
        "important",
      );
      shadow.style.setProperty(
        "transform",
        `translate(${sx.toFixed(2)}px, ${sy.toFixed(2)}px)`,
        "important",
      );
    };

    const schedule = () => {
      if (rafId === 0 && !disposed) rafId = window.requestAnimationFrame(flush);
    };

    // Keep the rAF alive while any spring is still moving. MotionValue
    // change events fire once per engine frame while animating and stop at
    // rest, so this is not a loop at rest.
    const springs = [
      springRX,
      springRY,
      springHeroX,
      springHeroY,
      springShadowX,
      springShadowY,
      springLift,
    ];
    const unsubscribes = springs.map((spring) => spring.on("change", schedule));

    const setTargets = (values: {
      rotateX: number;
      rotateY: number;
      heroX: number;
      heroY: number;
      shadowX: number;
      shadowY: number;
    }) => {
      targetRX.set(values.rotateX);
      targetRY.set(values.rotateY);
      targetHeroX.set(values.heroX);
      targetHeroY.set(values.heroY);
      targetShadowX.set(values.shadowX);
      targetShadowY.set(values.shadowY);
    };

    const resetToRest = () => {
      hovered = false;
      pushParallax(0, 0, false);
      announceResting(true);
      targetLift.set(0);
      setTargets({
        rotateX: 0,
        rotateY: 0,
        heroX: 0,
        heroY: 0,
        shadowX: 0,
        shadowY: 0,
      });
      schedule();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!isTiltPointer(event.pointerType)) return;
      if (!gatesOpen() || !armed || paused) return;
      const rect = card.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      hovered = true;
      announceResting(false);
      pushParallax(
        clamp(((event.clientX - rect.left) / rect.width) * 2 - 1, -1, 1),
        clamp(((event.clientY - rect.top) / rect.height) * 2 - 1, -1, 1),
        true,
      );
      targetLift.set(TILT_LIMITS.lift);
      setTargets(tiltTargets(rect, event.clientX, event.clientY));
      schedule();
    };

    const onPointerLeave = () => {
      resetToRest();
    };

    const onBlur = () => {
      resetToRest();
    };

    const isTextField = (el: Element | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === "TEXTAREA" || tag === "SELECT") return true;
      if (tag !== "INPUT") return false;
      const type = (el as HTMLInputElement).type;
      return !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file"].includes(
        type,
      );
    };

    const onFocusIn = (event: FocusEvent) => {
      if (!card.contains(event.target as Node)) return;
      if (isTextField(event.target as Element | null)) {
        // Typing stays steady: pause the tilt and spring back to rest.
        paused = true;
        resetToRest();
      }
    };

    const onFocusOut = (event: FocusEvent) => {
      if (!card.contains(event.target as Node)) return;
      const next = (event.relatedTarget as Element | null) ?? null;
      if (!isTextField(next) || !card.contains(next)) paused = false;
    };

    // If the shared parallax target was left active by an unmount or a
    // gate that closed between events, park it at rest on cleanup.
    const parkParallax = () => {
      pushParallax(0, 0, false);
    };

    const onMediaChange = () => {
      if (!gatesOpen()) resetToRest();
    };
    media.forEach((m) => m.addEventListener("change", onMediaChange));

    // No tilt during the load sequence: arm after 900ms.
    const armTimer = window.setTimeout(() => {
      armed = true;
    }, TILT_ENABLE_DELAY_MS);

    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("blur", onBlur);
    card.addEventListener("focusin", onFocusIn);
    card.addEventListener("focusout", onFocusOut);

    return () => {
      disposed = true;
      window.clearTimeout(armTimer);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onBlur);
      card.removeEventListener("focusin", onFocusIn);
      card.removeEventListener("focusout", onFocusOut);
      media.forEach((m) => m.removeEventListener("change", onMediaChange));
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      clearTransforms();
      parkParallax();
    };
    // Every dependency is a stable mount-time instance (refs and motion
    // values), so this effect wires its listeners exactly once.
  }, [
    stageRef,
    cardRef,
    heroRef,
    shadowRef,
    targetRX,
    targetRY,
    targetHeroX,
    targetHeroY,
    targetShadowX,
    targetShadowY,
    targetLift,
    springRX,
    springRY,
    springHeroX,
    springHeroY,
    springShadowX,
    springShadowY,
    springLift,
  ]);
}