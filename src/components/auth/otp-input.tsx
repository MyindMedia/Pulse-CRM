"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { cx } from "./styles";

export type OtpPhase =
  | "entering"
  | "code"
  | "verifying"
  | "rejected"
  | "expired"
  | "network"
  | "approved"
  | "success";

/** Strip non-digits. Leading zeros are preserved; nothing is truncated. */
export function normalizeOtp(raw: string): string {
  return raw.replace(/[^0-9]/g, "");
}

export interface OtpInputProps {
  value: string;
  phase: OtpPhase;
  onChange: (code: string) => void;
  message?: string;
  error?: string;
}

const SLOT_COUNT = 6;
const TOO_LONG_ERROR = "Enter the 6-digit code from your message.";
const EASE_OUT = "cubic-bezier(.16,1,.3,1)";
const EASE_IN_OUT = "cubic-bezier(.65,0,.35,1)";
const READ_PHASES: ReadonlySet<OtpPhase> = new Set([
  "verifying",
  "rejected",
  "expired",
  "approved",
  "success",
]);
const SUCCESS_PHASES: ReadonlySet<OtpPhase> = new Set(["approved", "success"]);

type Anim = globalThis.Animation;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function prefersReducedTransparency(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-transparency: reduce)").matches
  );
}

function isChromium(): boolean {
  if (typeof navigator === "undefined") return true;
  const ua = navigator.userAgent;
  return /chrome|chromium|crios|edg|edga/i.test(ua) && !/firefox|fxia/i.test(ua);
}

/**
 * Rounded-rect SDF bezel displacement map (library 08, LiquidGlass.tsx method).
 * Mirrors optical-reference.js: refraction offsets encoded in R/G channels.
 */
function lgDisplacementMap(
  w: number,
  h: number,
  radius: number,
  bezel: number
): string | null {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const hw = w / 2;
  const hh = h / 2;
  const sdf = (x: number, y: number): number => {
    const qx = Math.abs(x - hw) - hw + radius;
    const qy = Math.abs(y - hh) - hh + radius;
    return (
      Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
      Math.min(Math.max(qx, qy), 0) -
      radius
    );
  };
  const ior = 1.5;
  const eta = 1 / ior;
  const thick = bezel * 2.2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const sd = sdf(px, py);
      const i = (y * w + x) * 4;
      let dx = 0;
      let dy = 0;
      if (sd < 0 && -sd < bezel) {
        const gx = sdf(px + 1, py) - sdf(px - 1, py);
        const gy = sdf(px, py + 1) - sdf(px, py - 1);
        const gl = Math.hypot(gx, gy) || 1;
        const nx = gx / gl;
        const ny = gy / gl;
        const t = 1 - -sd / bezel; // 1 at edge, 0 at inner bezel limit
        const slope = t / Math.sqrt(Math.max(1e-4, 1 - t * t)); // circular convex bezel
        // surface normal tilts outward with slope; refract straight view ray
        let sx = nx * slope;
        let sy = ny * slope;
        let sz = 1;
        const sl = Math.hypot(sx, sy, sz);
        sx /= sl;
        sy /= sl;
        sz /= sl;
        const cosI = sz;
        const k = 1 - eta * eta * (1 - cosI * cosI);
        if (k >= 0) {
          const cosT = Math.sqrt(k);
          const f = eta * cosI - cosT;
          const rx = f * sx;
          const ry = f * sy;
          const rz = f * sz - eta;
          if (rz < 0) {
            const travel = thick / -rz;
            dx = rx * travel;
            dy = ry * travel;
          }
        }
      }
      // dome magnification: pull interior samples slightly toward centre
      if (sd < 0) {
        dx += (hw - px) * 0.06;
        dy += (hh - py) * 0.06;
      }
      d[i] = Math.max(0, Math.min(255, Math.round(128 + dx * 4)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 4)));
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

interface SlotRefs {
  slot: HTMLDivElement;
  box: HTMLDivElement;
  boxInner: HTMLDivElement;
  surface: HTMLDivElement;
  refract: HTMLDivElement;
  glow: HTMLDivElement;
  sweep: HTMLDivElement;
  lens: HTMLDivElement;
  digit: HTMLSpanElement;
  caret: HTMLSpanElement;
  dot: HTMLDivElement;
}

export function OtpInput(props: OtpInputProps): React.JSX.Element {
  const { value, phase, onChange, message, error } = props;
  const uid = useId();
  const feedbackId = `otp-feedback-${uid}`;
  const alertId = `otp-alert-${uid}`;
  const mapId = `lgOtpMap-${uid}`;
  const filterId = "lgOtpLens"; // CSS keys off this exact id

  const stageRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const successRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<SlotRefs[]>([]);
  const animsRef = useRef<Anim[]>([]);
  const timersRef = useRef<number[]>([]);
  const lgLastRef = useRef("");
  const lgMapCacheRef = useRef(new Map<string, string>());
  const prevLenRef = useRef(0);
  const prevPhaseRef = useRef<OtpPhase>(phase);
  const successStartedRef = useRef(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [overflow, setOverflow] = useState<string | null>(null);
  const [reduced, setReduced] = useState(false);

  const digits = useMemo(() => value.split(""), [value]);
  const isVerifying = phase === "verifying";
  const isSuccess = SUCCESS_PHASES.has(phase);
  const isError = phase === "rejected";
  const shownValue = overflow ?? value;

  const track = useCallback((a: Anim | null) => {
    if (a) animsRef.current.push(a);
    return a;
  }, []);

  const clearAnims = useCallback(() => {
    for (const a of animsRef.current) a.cancel();
    animsRef.current = [];
  }, []);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    timersRef.current.push(window.setTimeout(fn, ms));
  }, []);

  // Track the reduced-motion preference and settle when it changes.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    const onChange = () => {
      update();
      // If reduced motion turns on mid-animation, cancel the pending
      // timers and show the static checkmark immediately.
      if (mq.matches && SUCCESS_PHASES.has(prevPhaseRef.current)) {
        clearAnims();
        clearTimers();
        successStartedRef.current = true;
        for (const s of slotRefs.current) {
          s.box.style.opacity = "0";
          s.box.style.transform = "";
          s.dot.style.opacity = "0";
          s.dot.style.transform = "";
          s.digit.style.opacity = "0";
          if (successRef.current) successRef.current.style.opacity = "1";
        }
      }
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [clearAnims, clearTimers]);

  // Displacement map: regenerate on mount and whenever the stage resizes.
  const refreshLens = useCallback(() => {
    const first = slotRefs.current[0];
    if (!first) return;
    const r = first.surface.getBoundingClientRect();
    let w = Math.round(r.width);
    let h = Math.round(r.height);
    if (!w || !h) {
      w = 73;
      h = 76;
    }
    const key = `${w}x${h}`;
    if (key === lgLastRef.current) return;
    lgLastRef.current = key;
    const radius = Math.min(14.4, w / 2, h / 2);
    const bezel = Math.max(7, Math.round(Math.min(w, h) * 0.26));
    const cacheKey = `${w * 2}x${h * 2}x${radius * 2}x${bezel * 2}`;
    let url = lgMapCacheRef.current.get(cacheKey);
    if (!url) {
      const generated = lgDisplacementMap(
        w * 2,
        h * 2,
        radius * 2,
        bezel * 2
      );
      if (!generated) return;
      url = generated;
      lgMapCacheRef.current.set(cacheKey, url);
    }
    const img = document.getElementById(mapId) as
      | (SVGFEImageElement & { x?: unknown })
      | null;
    const filter = document.getElementById(filterId);
    if (img) {
      img.setAttribute("href", url);
      img.setAttributeNS("http://www.w3.org/1999/xlink", "href", url);
      img.setAttribute("width", String(w));
      img.setAttribute("height", String(h));
    }
    if (filter) {
      filter.setAttribute("width", String(w));
      filter.setAttribute("height", String(h));
    }
    document.documentElement.style.setProperty("--lg-ready", "1");
  }, [mapId]);

  useEffect(() => {
    refreshLens();
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => refreshLens());
    ro.observe(stage);
    return () => ro.disconnect();
  }, [refreshLens]);

  // Non-Chromium fallback: plain backdrop blur instead of SVG displacement.
  useEffect(() => {
    if (isChromium() || prefersReducedTransparency()) return;
    for (const s of slotRefs.current) {
      // Animate the mounted glass elements directly, without rerendering.
      // eslint-disable-next-line react-hooks/immutability
      s.refract.style.backdropFilter =
        "blur(1.2px) saturate(190%) brightness(1.08)";
      s.refract.style.setProperty(
        "-webkit-backdrop-filter",
        "blur(1.2px) saturate(190%) brightness(1.08)",
      );
    }
  }, []);

  // Beat 1: entrance stagger, runs on mount regardless of phase.
  useEffect(() => {
    if (prefersReducedMotion() || typeof Element === "undefined" || !Element.prototype.animate) {
      return;
    }
    slotRefs.current.forEach((s, i) => {
      track(
        s.box.animate(
          [
            { opacity: 0, transform: "translateY(16px) scale(.92)" },
            { opacity: 1, transform: "translateY(0) scale(1)" },
          ],
          {
            duration: 420,
            delay: i * 55,
            fill: "backwards",
            easing: EASE_OUT,
          }
        )
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  // Beat 2: per-digit pop + sweep when a new digit appears.
  useEffect(() => {
    const prev = prevLenRef.current;
    prevLenRef.current = digits.length;
    if (digits.length <= prev) return; // backspace or no change: no replay
    if (prefersReducedMotion() || typeof Element === "undefined" || !Element.prototype.animate) {
      return;
    }
    const start = prev;
    for (let i = start; i < digits.length; i++) {
      const s = slotRefs.current[i];
      if (!s) continue;
      const order = i - start;
      track(
        s.boxInner.animate(
          [{ transform: "scale(1.04)" }, { transform: "scale(1)" }],
          { duration: 320, easing: EASE_OUT, fill: "both", delay: order * 25 }
        )
      );
      track(
        s.sweep.animate(
          [
            { opacity: 0, transform: "translateX(-100%) skewX(-12deg)" },
            { opacity: 1, offset: 0.4 },
            { opacity: 0, transform: "translateX(100%) skewX(-12deg)" },
          ],
          { duration: 420, easing: "linear", fill: "both", delay: order * 25 }
        )
      );
      track(
        s.glow.animate(
          [{ opacity: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }],
          { duration: 420, easing: "linear", fill: "both", delay: order * 25 }
        )
      );
      track(
        s.lens.animate(
          [{ opacity: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }],
          { duration: 420, easing: "linear", fill: "both", delay: order * 25 }
        )
      );
    }
  }, [digits, reduced, track]);

  // Wrong code: shake the row only.
  useEffect(() => {
    if (phase !== "rejected") return;
    if (prefersReducedMotion() || typeof Element === "undefined" || !Element.prototype.animate) {
      inputRef.current?.focus();
      return;
    }
    const row = rowRef.current;
    if (row) {
      track(
        row.animate(
          [
            { transform: "translateX(0)" },
            { transform: "translateX(-6px)" },
            { transform: "translateX(6px)" },
            { transform: "translateX(-6px)" },
            { transform: "translateX(6px)" },
            { transform: "translateX(0)" },
          ],
          { duration: 320, easing: "linear" }
        )
      );
    }
    inputRef.current?.focus();
  }, [phase, reduced, track]);

  // Reset animation styles when returning to an input phase after success.
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = phase;
    if (SUCCESS_PHASES.has(prev) && !SUCCESS_PHASES.has(phase)) {
      clearAnims();
      successStartedRef.current = false;
      for (const s of slotRefs.current) {
          // eslint-disable-next-line react-hooks/immutability
        s.box.style.opacity = "";
        s.box.style.transform = "";
        s.dot.style.opacity = "";
        s.dot.style.transform = "";
        s.digit.style.opacity = "";
        if (successRef.current) successRef.current.style.opacity = "";
      }
    }
  }, [phase, clearAnims]);

  // Beat 3: approval collapse. Never starts before the parent says approved.
  useEffect(() => {
    if (!SUCCESS_PHASES.has(phase)) return;
    if (successStartedRef.current) return; // approved -> success must not restart
    successStartedRef.current = true;
    // Read the preference directly: the tracked state may still be false
    // from the first render.
    if (prefersReducedMotion() || typeof Element === "undefined" || !Element.prototype.animate) {
      // Settle immediately: hide boxes, show the gold checkmark.
      for (const s of slotRefs.current) {
          // eslint-disable-next-line react-hooks/immutability
        s.box.style.opacity = "0";
        s.dot.style.opacity = "0";
      }
      if (successRef.current) successRef.current.style.opacity = "1";
      return;
    }
    const stage = stageRef.current;
    const stageRect = stage?.getBoundingClientRect() ?? null;
    slotRefs.current.forEach((s, i) => {
      const delay = i * 40;
      track(
        s.digit.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 100,
          fill: "both",
        })
      );
      track(
        s.box.animate(
          [
            { opacity: 1, transform: "scale(1,1)" },
            { opacity: 1, transform: "scale(.55,.46)", offset: 0.55 },
            { opacity: 0, transform: "scale(.30,.27)" },
          ],
          { duration: 280, delay, fill: "both", easing: EASE_IN_OUT }
        )
      );
      track(
        s.dot.animate(
          [
            { opacity: 0, transform: "scale(.45)" },
            { opacity: 1, transform: "scale(1)", offset: 0.65 },
            { opacity: 1, transform: "scale(1)" },
          ],
          { duration: 280, delay, fill: "both", easing: EASE_IN_OUT }
        )
      );
      // At 480ms dots travel to the measured stage centre, overshoot, fade.
      later(() => {
        const dotRect = s.dot.getBoundingClientRect();
        let tx = 0;
        let ty = 0;
        if (stageRect) {
          tx = stageRect.left + stageRect.width / 2 - (dotRect.left + dotRect.width / 2);
          ty = stageRect.top + stageRect.height / 2 - (dotRect.top + dotRect.height / 2);
        }
        track(
          s.dot.animate(
            [
              { transform: `translate(0,0) scale(1)`, opacity: 1 },
              {
                transform: `translate(${tx * 0.82}px, ${ty * 0.82}px) scale(1.15)`,
                opacity: 1,
                offset: 0.82,
              },
              { transform: `translate(${tx}px, ${ty}px) scale(.8)`, opacity: 0 },
            ],
            { duration: 340, fill: "both", easing: EASE_IN_OUT }
          )
        );
      }, 480);
    });
    // At 740ms the success medallion pops in.
    later(() => {
      if (successRef.current) {
        track(
          successRef.current.animate(
            [
              { opacity: 0, transform: "scale(.3)" },
              { opacity: 1, transform: "scale(1.04)", offset: 0.7 },
              { opacity: 1, transform: "scale(1)" },
            ],
            { duration: 300, fill: "both", easing: EASE_OUT }
          )
        );
      }
    }, 740);
  }, [phase, track, later]);

  // Cleanup animations, timers on unmount.
  useEffect(() => {
    return () => {
      clearAnims();
      clearTimers();
    };
  }, [clearAnims, clearTimers]);

  const emit = useCallback(
    (raw: string) => {
      const normalized = normalizeOtp(raw);
      if (normalized.length > SLOT_COUNT) {
        // Never submit a truncated code; keep what was typed so it can be fixed.
        setOverflow(normalized);
        setLocalError(TOO_LONG_ERROR);
        return;
      }
      setOverflow(null);
      setLocalError(null);
      onChange(normalized);
    },
    [onChange]
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      emit(e.target.value);
    },
    [emit]
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLInputElement>) => {
      e.preventDefault();
      if (READ_PHASES.has(phase)) return;
      emit(e.clipboardData.getData("text"));
    },
    [emit, phase]
  );

  const handleFocus = useCallback(() => {
    stageRef.current?.classList.add("keyboard-focus");
  }, []);

  const handleBlur = useCallback(() => {
    stageRef.current?.classList.remove("keyboard-focus");
  }, []);

  const activeError = localError ?? error ?? null;
  const feedbackText =
    phase === "success" ? null : activeError ?? message ?? null;

  const slots = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const digit = digits[i] ?? "";
    const filled = digit !== "";
    const active = !isSuccess && i === digits.length;
    const hasCaret = active && !isVerifying && !isError;
    slots.push(
      <div
        key={i}
        ref={(el) => {
          if (!el) return;
          const q = <T extends HTMLElement>(name: string): T => {
            const found = el.querySelector<HTMLElement>(`[data-otp="${name}"]`);
            if (!found) throw new Error(`missing otp layer ${name}`);
            return found as T;
          };
          slotRefs.current[i] = {
            slot: el,
            box: q("box"),
            boxInner: q("box-inner"),
            surface: q("box-surface"),
            refract: q("lg-refract"),
            glow: q("glow"),
            sweep: q("sweep"),
            lens: q("lens"),
            digit: q("digit") as HTMLSpanElement,
            caret: q("caret") as HTMLSpanElement,
            dot: q("dot"),
          };
        }}
        className={cx(
          "slot",
          filled && "filled",
          active && "active",
          hasCaret && "has-caret",
          isError && "error"
        )}
      >
        <div className={cx("box")} data-otp="box">
          <div className={cx("box-inner")} data-otp="box-inner">
            <div className={cx("box-surface")} data-otp="box-surface">
              <div className={cx("lg-refract")} data-otp="lg-refract" />
              <div className={cx("lg-tint")} data-otp="lg-tint" />
              <div className={cx("lg-bevel")} data-otp="lg-bevel" />
              <div className={cx("lg-glint")} data-otp="lg-glint" />
              <div className={cx("lg-rim")} data-otp="lg-rim" />
              <div className={cx("active-rim")} data-otp="active-rim" />
              <div className={cx("glow")} data-otp="glow" />
              <div className={cx("sweep-clip")} data-otp="sweep-clip">
                <div className={cx("sweep")} data-otp="sweep" />
              </div>
              <div className={cx("lens")} data-otp="lens" />
              <div className={cx("error-rim")} data-otp="error-rim" />
            </div>
            <span className={cx("digit")} data-otp="digit">
              {digit}
            </span>
            <span className={cx("caret")} data-otp="caret" />
          </div>
        </div>
        <div className={cx("dot")} data-otp="dot">
          <i className={cx("dot-glint")} />
        </div>
      </div>
    );
  }

  return (
    <div data-phase={phase}>
      <label htmlFor="pulse-otp">6-digit verification code</label>
      <div
        className={cx(
          "otp-stage",
          (isSuccess || isVerifying) && "locked"
        )}
        ref={stageRef}
      >
        <svg
          className={cx("lg-defs")}
          width="0"
          height="0"
          aria-hidden="true"
          focusable="false"
          style={{ position: "absolute" }}
        >
          <defs>
            <filter
              id={filterId}
              filterUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="73"
              height="76"
              colorInterpolationFilters="sRGB"
            >
              <feImage
                id={mapId}
                href=""
                x="0"
                y="0"
                width="73"
                height="76"
                preserveAspectRatio="none"
                result="lgmap"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="lgmap"
                scale="16"
                xChannelSelector="R"
                yChannelSelector="G"
                result="lgR"
              />
            </filter>
          </defs>
        </svg>
        <div className={cx("otp-caustic")} aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className={cx("otp-row")} ref={rowRef} aria-hidden="true">
          {slots}
        </div>
        <div
          className={cx("success")}
          ref={successRef}
          aria-hidden="true"
        >
          <svg viewBox="0 0 52 52">
            <path d="M13 27l9 9 18-20" />
          </svg>
        </div>
        <input
          className={cx("otp-input")}
          id="pulse-otp"
          name="code"
          type="text"
          ref={inputRef}
          value={shownValue}
          onChange={handleChange}
          onPaste={handlePaste}
          onFocus={handleFocus}
          onBlur={handleBlur}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={32}
          aria-describedby={`${feedbackId} ${alertId}`}
          aria-busy={isVerifying || undefined}
          aria-invalid={activeError ? true : undefined}
          spellCheck={false}
          autoCapitalize="off"
          readOnly={READ_PHASES.has(phase)}
        />
      </div>
      <div
        className={cx("feedback", activeError && phase !== "success" && "error")}
        id={feedbackId}
        role="status"
        aria-live="polite"
      >
        {phase === "success" ? (
          <span className={cx("verified-badge")}>Verified</span>
        ) : (
          feedbackText
        )}
      </div>
      <div className={cx("sr-only")} id={alertId} role="alert" aria-atomic="true">
        {activeError ?? ""}
      </div>
    </div>
  );
}