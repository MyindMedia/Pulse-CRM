"use client";

/* ---------------------------------------------------------------------------
   Pass 1: fixed slot for the sign-in hero glyph.

   The static 3D-shaded SVG poster renders first in the reserved slot (CLS = 0)
   and stays permanently when WebGL is unavailable, prefers-reduced-motion is
   reduce, or the caller passes disable3D. Otherwise the R3F scene is lazy-
   loaded via next/dynamic with ssr:false after first paint / idle, so 3D is
   never SSR'd and stays in its own lazy chunk; the poster fades out only once
   the scene reports ready.
   --------------------------------------------------------------------------- */

import { Suspense, useCallback, useEffect, useState, type RefObject } from "react";
import dynamic from "next/dynamic";
import {
  LOGO_BOUNDS,
  LOGO_GOLD,
  OUTLINE_LOOPS,
} from "@/components/brand/pulse-logo-data";
import { cx } from "./styles";
import type { GlyphParallaxTarget } from "./pulse-glyph-scene";

export type { GlyphParallaxTarget };

const LOGO_VIEWBOX = `${LOGO_BOUNDS.x - 16} ${LOGO_BOUNDS.y - 16} ${LOGO_BOUNDS.width + 32} ${LOGO_BOUNDS.height + 32}`;

const PulseGlyphScene = dynamic(() => import("./pulse-glyph-scene"), { ssr: false });

function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

interface PulseGlyphSlotProps {
  parallaxRef: RefObject<GlyphParallaxTarget>;
  resting: boolean;
  disable3D?: boolean;
  reducedMotion?: boolean;
}

/** Static 3D-shaded SVG poster rendered first in the fixed slot (CLS = 0),
 *  and permanently when WebGL is unavailable or prefers-reduced-motion is set. */
function StaticGlyphPoster() {
  return (
    <div className="glyph-poster" aria-hidden="true">
      <svg
        className="glyph-poster-svg"
        viewBox={LOGO_VIEWBOX}
        preserveAspectRatio="xMidYMid meet"
        data-logo-source="src/components/brand/pulse-logo-data.ts"
      >
        <defs>
          <linearGradient id="pulseGoldBevel" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFF0A6" />
            <stop offset="28%" stopColor={LOGO_GOLD} />
            <stop offset="75%" stopColor="#DDA800" />
            <stop offset="100%" stopColor="#9C7300" />
          </linearGradient>
          <linearGradient id="pulseGoldExtrude" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#B88800" />
            <stop offset="100%" stopColor="#5E4400" />
          </linearGradient>
        </defs>
        {/* Soft cast contact shadow on the charcoal slab */}
        <g transform="translate(22 34)" opacity="0.46">
          {OUTLINE_LOOPS.map((d, i) => (
            <path key={"sh-" + i} d={d} fill="#000000" fillRule="nonzero" />
          ))}
        </g>
        {/* Extruded 3D thickness edge */}
        <g transform="translate(10 12)">
          {OUTLINE_LOOPS.map((d, i) => (
            <path key={"ex-" + i} d={d} fill="url(#pulseGoldExtrude)" fillRule="nonzero" />
          ))}
        </g>
        {/* Front beveled metallic face */}
        <g>
          {OUTLINE_LOOPS.map((d, i) => (
            <path key={"fg-" + i} d={d} fill="url(#pulseGoldBevel)" fillRule="nonzero" />
          ))}
        </g>
      </svg>
    </div>
  );
}

export function PulseGlyphSlot({
  parallaxRef,
  resting,
  disable3D = false,
  reducedMotion = false,
}: PulseGlyphSlotProps) {
  const [mount3D, setMount3D] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [heroOpened, setHeroOpened] = useState(() => {
    if (typeof document === "undefined") return true;
    return document.documentElement.getAttribute("data-boot") !== "play";
  });
  useEffect(() => {
    const root = document.documentElement;
    if (root.getAttribute("data-boot") !== "play") return;
    const delay = window.innerWidth <= 860 ? 1850 : 2150;
    const timer = window.setTimeout(() => setHeroOpened(true), delay);
    const obs = new MutationObserver(() => {
      if (root.getAttribute("data-boot") !== "play") setHeroOpened(true);
    });
    obs.observe(root, { attributes: true, attributeFilter: ["data-boot"] });
    return () => { window.clearTimeout(timer); obs.disconnect(); };
  }, []);

  const reducedSync = typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const shouldUseStatic = disable3D || reducedMotion || reducedSync;

  useEffect(() => {
    if (shouldUseStatic) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (!hasWebGL()) return;

    // Lazy-load the R3F chunk after first paint / idle so the form paints first
    let cancelled = false;
    const schedule = () => {
      if (!cancelled) setMount3D(true);
    };

    let idleId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const rafId = requestAnimationFrame(() => {
      if ("requestIdleCallback" in window) {
        idleId = (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
          .requestIdleCallback(schedule, { timeout: 120 });
      } else {
        timerId = setTimeout(schedule, 60);
      }
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (idleId !== null && "cancelIdleCallback" in window) {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
      }
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [shouldUseStatic]);

  const handleReady = useCallback(() => {
    setSceneReady(true);
    (window as unknown as { __PULSE_GLYPH_READY__?: boolean }).__PULSE_GLYPH_READY__ = true;
  }, []);

  return (
    <div
      className={cx("glyph-stage")}
      data-mode={shouldUseStatic ? "static-poster" : sceneReady ? "webgl-3d" : "poster-loading"}
      aria-hidden="true"
    >
      {/* Static poster always occupies the reserved slot first -> CLS = 0 */}
      <div className={cx("glyph-poster-layer", sceneReady && heroOpened && !shouldUseStatic && "hidden")}>
        <StaticGlyphPoster />
      </div>

      {mount3D && !shouldUseStatic && (
        <div className={cx("glyph-canvas-layer", sceneReady && heroOpened && "ready")}>
          <Suspense fallback={null}>
            <PulseGlyphScene
              parallaxRef={parallaxRef}
              resting={resting}
              onReady={handleReady}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}