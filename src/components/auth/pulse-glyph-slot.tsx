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

function isLowPowerOrMobile(): boolean {
  if (typeof window === "undefined") return true;
  if (window.innerWidth <= 860) return true;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return true;
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  if (nav.connection?.saveData) return true;
  if (typeof nav.deviceMemory === "number" && nav.deviceMemory <= 4) return true;
  if (typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency <= 4) return true;
  return false;
}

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
    <div className={cx("glyph-poster")} aria-hidden="true">
      <svg
        className={cx("glyph-poster-svg")}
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
  const [heroOpened, setHeroOpened] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    if (root.getAttribute("data-boot") !== "play") {
      const raf = requestAnimationFrame(() => setHeroOpened(true));
      return () => cancelAnimationFrame(raf);
    }
    const delay = window.innerWidth <= 860 ? 2050 : 2400;
    const timer = window.setTimeout(() => setHeroOpened(true), delay);
    const obs = new MutationObserver(() => {
      if (root.getAttribute("data-boot") !== "play") setHeroOpened(true);
    });
    obs.observe(root, { attributes: true, attributeFilter: ["data-boot"] });
    return () => { window.clearTimeout(timer); obs.disconnect(); };
  }, []);

  const shouldUseStatic = disable3D || reducedMotion || isLowPowerOrMobile();

  useEffect(() => {
    if (shouldUseStatic) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (!hasWebGL()) return;

    // Defer 3D chunk import until after the form panel is interactive (1180ms desktop) inside requestIdleCallback
    // so it downloads during the pause without blocking LCP or TBT; on repeat visits, import only after idle.
    let cancelled = false;
    const schedule = () => { if (!cancelled) setMount3D(true); };
    let idleId: number | null = null;
    let timerId: number | null = null;
    const queueIdle = (timeout: number) => {
      if ("requestIdleCallback" in window) {
        idleId = (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
          .requestIdleCallback(schedule, { timeout });
      } else {
        timerId = globalThis.setTimeout(schedule, Math.min(timeout, 250)) as unknown as number;
      }
    };
    const isBootPlay = document.documentElement.getAttribute("data-boot") === "play";
    if (isBootPlay) {
      timerId = globalThis.setTimeout(() => queueIdle(600), 1180) as unknown as number;
    } else {
      queueIdle(1500);
    }
    return () => {
      cancelled = true;
      if (idleId !== null && "cancelIdleCallback" in window) {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
      }
      if (timerId !== null) globalThis.clearTimeout(timerId);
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