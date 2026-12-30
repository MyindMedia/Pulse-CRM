"use client";

import * as React from "react";
import { SignInBrand } from "@/components/shell/sign-in-brand";
import { LOGO_BOUNDS, LOGO_GOLD, OUTLINE_LOOPS } from "@/components/brand/pulse-logo-data";
import { useTheme } from "@/lib/use-theme";
import { cx } from "@/components/auth/styles";
import { useAuthTilt, type GlyphParallaxTarget } from "@/components/auth/auth-tilt";
import { PulseGlyphSlot } from "@/components/auth/pulse-glyph-slot";

const LOGO_VIEWBOX = `${LOGO_BOUNDS.x} ${LOGO_BOUNDS.y} ${LOGO_BOUNDS.width} ${LOGO_BOUNDS.height}`;
const BOOT_GLYPH_VIEWBOX = `${LOGO_BOUNDS.x - 16} ${LOGO_BOUNDS.y - 16} ${LOGO_BOUNDS.width + 32} ${LOGO_BOUNDS.height + 32}`;

/** The gold Pulse glyph, drawn from the canonical outline data. Never redrawn
    or substituted; the viewBox comes straight from LOGO_BOUNDS. */
function PulseGlyph() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={LOGO_VIEWBOX}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
      data-logo-source="src/components/brand/pulse-logo-data.ts"
    >
      {OUTLINE_LOOPS.map((d, i) => (
        <path key={i} d={d} fill={LOGO_GOLD} fillRule="nonzero" />
      ))}
    </svg>
  );
}

export function AuthShell({
  children,
  invitation,
  onInvitation,
  show3DGlyph = false,
}: {
  children: React.ReactNode;
  invitation?: boolean;
  onInvitation?: (value: boolean) => void;
  /** Mount the WebGL glyph scene; without it the slot stays on the static poster. */
  show3DGlyph?: boolean;
}): React.JSX.Element {
  const { theme, toggle } = useTheme();
  React.useEffect(() => {
    const d = document.documentElement;
    const syncBg = () => {
      if (d.getAttribute("data-theme") === "light" || theme === "light") {
        d.style.removeProperty("--studio-bg-url");
      } else {
        const bg = window.innerWidth >= 861 ? "/assets/studio-bg-desktop.webp" : "/assets/studio-bg-mobile.webp";
        d.style.setProperty("--studio-bg-url", `url("${bg}")`);
      }
    };
    syncBg();
    window.addEventListener("resize", syncBg);
    return () => window.removeEventListener("resize", syncBg);
  }, [theme]);
  const [inviteOpen, setInviteOpen] = React.useState(Boolean(invitation));

  /* Pass 3b: live local-time clock in the hero. Empty string on the server so
     SSR markup matches; the interval fills it in client-side only. */
  const [clockText, setClockText] = React.useState("--:--");
  React.useEffect(() => {
    const format = () => {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, "0");
      const mm = String(now.getMinutes()).padStart(2, "0");
      return `${hh}:${mm}`;
    };
    setClockText(format());
    const timer = window.setInterval(() => setClockText(format()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  /* Pass 3b: shared parallax target and resting state for the 3D glyph. The
     tilt hook writes the target and announces resting transitions; the glyph
     slot consumes them. */
  const parallaxRef = React.useRef<GlyphParallaxTarget>({ nx: 0, ny: 0, active: false });
  const [glyphResting, setGlyphResting] = React.useState(true);

  /* HUD boot load sequence orchestration (Monolith v3):
     - Pointer parallax stays gated until boot settles (2300ms desktop / 1900ms mobile).
     - Any early keydown, pointerdown, or focusin on the form jumps to end state in 200ms. */
  const [bootSettled, setBootSettled] = React.useState(true);
  React.useEffect(() => {
    const root = document.documentElement;
    const mode = root.getAttribute("data-boot");
    if (mode !== "play") {
      setBootSettled(true);
      return;
    }
    setBootSettled(false);
    const isMobile = window.innerWidth <= 860;
    const settleMs = isMobile ? 1900 : 2300;
    let done = false;
    const finish = (nextMode: "done" | "skip") => {
      if (done) return;
      done = true;
      root.setAttribute("data-boot", nextMode);
      setBootSettled(true);
    };
    const timer = window.setTimeout(() => finish("done"), settleMs);
    const onEarlyKey = () => finish("skip");
    const onEarlyPointer = () => finish("skip");
    const onEarlyFocus = () => finish("skip");
    const cardEl = tiltCardRef.current;
    window.addEventListener("keydown", onEarlyKey, { once: true });
    cardEl?.addEventListener("pointerdown", onEarlyPointer, { once: true });
    cardEl?.addEventListener("focusin", onEarlyFocus, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onEarlyKey);
      cardEl?.removeEventListener("pointerdown", onEarlyPointer);
      cardEl?.removeEventListener("focusin", onEarlyFocus);
    };
  }, []);

  /* Pass 5: optional pointer tilt and parallax (spec 4.6). The hook writes
     transforms only, is gated to fine pointers above 739px, and stays off
     under reduced motion or forced colors. Presentation only; no Clerk,
     sign-in-flow, or layout logic is touched. */
  const tiltStageRef = React.useRef<HTMLDivElement | null>(null);
  const tiltCardRef = React.useRef<HTMLElement | null>(null);
  const tiltHeroRef = React.useRef<HTMLDivElement | null>(null);
  const tiltShadowRef = React.useRef<HTMLDivElement | null>(null);
  useAuthTilt(
    {
      stage: tiltStageRef,
      card: tiltCardRef,
      hero: tiltHeroRef,
      shadow: tiltShadowRef,
    },
    {
      parallaxRef,
      onRestingChange: setGlyphResting,
    },
  );

  // The prop wins when the parent drives it; otherwise the rail buttons own it.
  React.useEffect(() => {
    if (invitation !== undefined) setInviteOpen(invitation);
  }, [invitation]);

  const showInvitation = invitation ?? inviteOpen;

  /* Pass 6: when the parent drives the pane (the /sign-up and /invite/[token]
     pages pass `invitation`), the page's own children render in the invitation
     pane instead of the built-in trial panel. The rail buttons still own the
     pane when no prop is passed, so the sign-in flow is unchanged. */
  const parentDriven = invitation !== undefined;

  /* Presentation-only direction tracking for the rail invitation panel reveal
     (spec 6): the panel enters from +8px when it opens, the sign-in form enters
     from -8px when the user goes back. State is adjusted during render (the
     documented "adjusting state when a prop changes" pattern) so the committed
     markup carries the reveal class in the same commit that toggles `hidden`;
     `entered` stays false on the first paint so the load sequence stays in
     charge. No logic, handlers, or Clerk wiring are touched. */
  const [inviteReveal, setInviteReveal] = React.useState<{
    prev: boolean;
    entered: boolean;
    dir: "forward" | "back";
  }>({ prev: showInvitation, entered: false, dir: "forward" });
  if (inviteReveal.prev !== showInvitation) {
    setInviteReveal({
      prev: showInvitation,
      entered: true,
      dir: showInvitation ? "forward" : "back",
    });
  }
  const inviteEntered = inviteReveal.entered;
  const inviteDir = inviteReveal.dir;

  const setInvitation = (value: boolean) => {
    setInviteOpen(value);
    onInvitation?.(value);
  };

  return (
    <div className={cx("pulse-auth")} id="app" data-theme={theme}>
      <div className={cx("studio-backdrop")} data-studio-backdrop="" aria-hidden="true" />
      <div className={cx("boot-glyph-overlay")} data-boot-glyph="" aria-hidden="true">
        <div className={cx("boot-glyph-mark")}>
          <svg
            className={cx("boot-glyph-svg")}
            viewBox={BOOT_GLYPH_VIEWBOX}
            preserveAspectRatio="xMidYMid meet"
            data-logo-source="src/components/brand/pulse-logo-data.ts"
          >
            <defs>
              <linearGradient id="pulseBootGoldBevel" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFF0A6" />
                <stop offset="28%" stopColor={LOGO_GOLD} />
                <stop offset="75%" stopColor="#DDA800" />
                <stop offset="100%" stopColor="#9C7300" />
              </linearGradient>
              <linearGradient id="pulseBootGoldExtrude" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#B88800" />
                <stop offset="100%" stopColor="#5E4400" />
              </linearGradient>
            </defs>
            <g transform="translate(10 12)">
              {OUTLINE_LOOPS.map((d, i) => (
                <path key={"bex-" + i} d={d} fill="url(#pulseBootGoldExtrude)" fillRule="nonzero" />
              ))}
            </g>
            <g>
              {OUTLINE_LOOPS.map((d, i) => (
                <path key={"bfg-" + i} d={d} fill="url(#pulseBootGoldBevel)" fillRule="nonzero" />
              ))}
            </g>
          </svg>
        </div>
      </div>

      <header className={cx("topbar")} data-boot-panel="">
        <div className={cx("brand")}>
          <span className={cx(theme === "light" && "brand-logo-light")}>
            <SignInBrand />
          </span>
          <span className={cx("brand-sep")} />
          <span className={cx("mono", "top-label")}>The studio operating system</span>
        </div>
        <button
          className={cx("icon-btn")}
          type="button"
          onClick={toggle}
          aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="8" />
            <path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" />
          </svg>
          <span>{theme === "light" ? "Dark mode" : "Light mode"}</span>
        </button>
      </header>

      <main>
        <div className={cx("stage")} ref={tiltStageRef}>
          <section className={cx("card")} aria-label="Pulse OS sign-in" ref={tiltCardRef}>
            <div className={cx("card-shadow")} data-boot-panel="" aria-hidden="true" ref={tiltShadowRef} />
            <div className={cx("card-bg")} data-boot-panel="" aria-hidden="true" />
            <div className={cx("card-line", "card-line-l")} data-boot-panel="" aria-hidden="true" />
            <div className={cx("card-line", "card-line-r")} data-boot-panel="" aria-hidden="true" />

            <nav className={cx("rail")} data-boot-panel="" aria-label="Account access">
              <div className={cx("rail-mark")} aria-hidden="true">
                <PulseGlyph />
              </div>
              <div className={cx("rail-tabs")}>
                <span
                  className={cx("rail-indicator", showInvitation && "second")}
                  aria-hidden="true"
                />
                <button
                  className={cx("rail-tab")}
                  type="button"
                  aria-current={showInvitation ? undefined : "page"}
                  onClick={() => setInvitation(false)}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    aria-hidden="true"
                  >
                    <path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5M10 17l5-5-5-5M15 12H3" />
                  </svg>
                  Sign in
                </button>
                <button
                  className={cx("rail-tab")}
                  type="button"
                  aria-current={showInvitation ? "page" : undefined}
                  onClick={() => setInvitation(true)}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    aria-hidden="true"
                  >
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="m3 7 9 6 9-6" />
                  </svg>
                  Invitation
                </button>
              </div>
              <span className={cx("rail-bottom", "mono")} aria-hidden="true">
                PULSE OS
              </span>
            </nav>

            <div className={cx("hero")} ref={tiltHeroRef}>
              <div className={cx("hero-shadow")} data-boot-panel="" aria-hidden="true" />
              <div className={cx("hero-line", "hero-line-l")} data-boot-panel="" aria-hidden="true" />
              <div className={cx("hero-line", "hero-line-r")} data-boot-panel="" aria-hidden="true" />
              <div className={cx("hero-surface")} data-boot-panel="" aria-hidden="true">
                <span className={cx("hero-corner", "tl")} />
                <span className={cx("hero-corner", "tr")} />
                <span className={cx("hero-corner", "bl")} />
                <span className={cx("hero-corner", "br")} />
              </div>
              {/* Pass 4: one solid Pulse-gold hairline along the hero's inner
                  (right) edge, full height including the 18px overhang. Draws
                  in top-to-bottom once with the load sequence; hidden on
                  mobile. Decorative only; sits on the hero surface and moves
                  with its translateZ lift. */}
              <svg
                className={cx("hero-hairline")} data-boot-panel=""
                aria-hidden="true"
                focusable="false"
              >
                <line
                  className={cx("hero-hairline-path")}
                  x1="100%"
                  y1="0"
                  x2="100%"
                  y2="100%"
                  pathLength="1"
                  strokeDasharray="1 1"
                />
              </svg>
              <div className={cx("hero-top")} data-boot-panel="">
                <span className={cx("mono")}>Pulse OS / Studio access</span>
                {/* Pass 3b: live local-time pill replaces the static status dot. */}
                <span className={cx("hero-clock", "mono")} suppressHydrationWarning>
                  <span className={cx("pl-led")} aria-hidden="true" />
                  <span>{clockText}</span>
                </span>
              </div>
              <PulseGlyphSlot
                parallaxRef={parallaxRef}
                resting={glyphResting || !bootSettled}
                disable3D={!show3DGlyph}
              />
              <div className={cx("hero-copy")} data-boot-panel="">
                <h1>
                  <span className={cx("line-mask")}>
                    <span className={cx("line", "line-one")}>Sign in to</span>
                  </span>
                  <span className={cx("line-mask")}>
                    <span className={cx("line", "line-two")}> your studio.</span>
                  </span>
                </h1>
                <p>Bookings, rooms, and sessions in one workspace.</p>
              </div>
              <div className={cx("hero-bottom")} data-boot-panel="">
                <span className={cx("mono")}>Studio operating system</span>
                <nav aria-label="Legal">
                  <a href="/terms">Terms</a>
                  <a href="/privacy">Privacy</a>
                </nav>
              </div>
            </div>

            <div className={cx("form-col")} data-boot-panel="">
              <div className={cx("form-inner")}>
                <div
                  hidden={showInvitation && !parentDriven}
                  className={cx(inviteEntered && !showInvitation && "form-back")}
                  data-dir={inviteDir}
                >
                  {children}
                </div>
                <div
                  hidden={!showInvitation || parentDriven}
                  className={cx(inviteEntered && showInvitation && "invite-panel")}
                  data-dir={inviteDir}
                >
                  <p className={cx("kicker", "mono")}>Pulse OS</p>
                  <h2>Start with Pulse OS</h2>
                  <p className={cx("sub")}>
                    Start a 14-day free trial of Pulse OS from the pricing page, and create
                    your account after checkout. If you already have an invitation from your
                    studio, open the link in that email.
                  </p>
                  <button
                    className={cx("primary")}
                    type="button"
                    onClick={() => setInvitation(false)}
                  >
                    Back to sign in
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>

      <footer className={cx("footer")} data-boot-panel="">
        <span>Pulse OS, the studio operating system</span>
        <span>Same account on the web and in the Pulse app.</span>
      </footer>
    </div>
  );
}
