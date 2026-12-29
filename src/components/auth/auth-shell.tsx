"use client";

import * as React from "react";
import { SignInBrand } from "@/components/shell/sign-in-brand";
import { LOGO_BOUNDS, LOGO_GOLD, OUTLINE_LOOPS } from "@/components/brand/pulse-logo-data";
import { useTheme } from "@/lib/use-theme";
import { cx } from "@/components/auth/styles";
import { useAuthTilt } from "@/components/auth/auth-tilt";

const LOGO_VIEWBOX = `${LOGO_BOUNDS.x} ${LOGO_BOUNDS.y} ${LOGO_BOUNDS.width} ${LOGO_BOUNDS.height}`;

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
}: {
  children: React.ReactNode;
  invitation?: boolean;
  onInvitation?: (value: boolean) => void;
}): React.JSX.Element {
  const { theme, toggle } = useTheme();
  const [inviteOpen, setInviteOpen] = React.useState(Boolean(invitation));

  /* Pass 5: optional pointer tilt and parallax (spec 4.6). The hook writes
     transforms only, is gated to fine pointers above 739px, and stays off
     under reduced motion or forced colors. Presentation only; no Clerk,
     sign-in-flow, or layout logic is touched. */
  const tiltStageRef = React.useRef<HTMLDivElement | null>(null);
  const tiltCardRef = React.useRef<HTMLElement | null>(null);
  const tiltHeroRef = React.useRef<HTMLElement | null>(null);
  const tiltShadowRef = React.useRef<HTMLDivElement | null>(null);
  useAuthTilt({
    stage: tiltStageRef,
    card: tiltCardRef,
    hero: tiltHeroRef,
    shadow: tiltShadowRef,
  });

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
      <div className={cx("backdrop")} aria-hidden="true" />

      <header className={cx("topbar")}>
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
            <div className={cx("card-shadow")} aria-hidden="true" ref={tiltShadowRef} />
            <div className={cx("card-bg")} aria-hidden="true" />

            <nav className={cx("rail")} aria-label="Account access">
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

            <aside className={cx("hero")} aria-label="About Pulse OS" ref={tiltHeroRef}>
              <svg
                className={cx("hero-art")}
                viewBox="0 0 456 656"
                preserveAspectRatio="xMidYMid slice"
                aria-hidden="true"
              >
                <defs>
                  {/* One very faint flat gold tint; the slab stays plain charcoal. */}
                  <radialGradient id="hg" cx="75%" cy="18%" r="80%">
                    <stop offset="0" stopColor="#fdb913" stopOpacity=".08" />
                    <stop offset=".45" stopColor="#6b5410" stopOpacity=".05" />
                    <stop offset="1" stopColor="#141417" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <rect width="456" height="656" fill="url(#hg)" />
                {/* Quiet emblem: the glyph centered and upright inside one faint
                    circle, so the slab reads as one solid charcoal monolith. */}
                <g>
                  <circle
                    cx="228"
                    cy="190"
                    r="90"
                    fill="none"
                    stroke="#fdb913"
                    strokeOpacity=".16"
                  />
                  <svg
                    x="168"
                    y="145.73"
                    width="120"
                    height="88.55"
                    viewBox={LOGO_VIEWBOX}
                    preserveAspectRatio="xMidYMid meet"
                    data-logo-source="src/components/brand/pulse-logo-data.ts"
                  >
                    {OUTLINE_LOOPS.map((d, i) => (
                      <path key={i} d={d} fill={LOGO_GOLD} fillRule="nonzero" />
                    ))}
                  </svg>
                </g>
              </svg>
              {/* Pass 4: one solid Pulse-gold hairline along the hero's inner
                  (right) edge, full height including the 18px overhang. Draws
                  in top-to-bottom once with the load sequence; hidden on
                  mobile. Decorative only; sits on the hero surface and moves
                  with its translateZ lift. */}
              <svg
                className={cx("hero-hairline")}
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
              <div className={cx("hero-top")}>
                <span className={cx("mono")}>Pulse OS / Studio access</span>
                <span className={cx("status-dot")} aria-hidden="true" />
              </div>
              <div className={cx("hero-copy")}>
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
              <div className={cx("hero-bottom")}>
                <span className={cx("mono")}>Studio operating system</span>
                <nav aria-label="Legal">
                  <a href="/terms">Terms</a>
                  <a href="/privacy">Privacy</a>
                </nav>
              </div>
            </aside>

            <div className={cx("form-col")}>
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

      <footer className={cx("footer")}>
        <span>Pulse OS, the studio operating system</span>
        <span>Same account on the web and in the Pulse app.</span>
      </footer>
    </div>
  );
}