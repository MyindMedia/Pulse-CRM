"use client";

import * as React from "react";
import { SignInBrand } from "@/components/shell/sign-in-brand";
import { LOGO_BOUNDS, LOGO_GOLD, OUTLINE_LOOPS } from "@/components/brand/pulse-logo-data";
import { useTheme } from "@/lib/use-theme";
import { cx } from "@/components/auth/styles";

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

  // The prop wins when the parent drives it; otherwise the rail buttons own it.
  React.useEffect(() => {
    if (invitation !== undefined) setInviteOpen(invitation);
  }, [invitation]);

  const showInvitation = invitation ?? inviteOpen;

  const setInvitation = (value: boolean) => {
    setInviteOpen(value);
    onInvitation?.(value);
  };

  return (
    <div className={cx("pulse-auth")} id="app" data-theme={theme}>
      <div className={cx("backdrop")} aria-hidden="true">
        <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none">
          <g stroke="var(--pulse-brand)" opacity=".13">
            <ellipse cx="120" cy="760" rx="420" ry="420" />
            <ellipse cx="120" cy="760" rx="480" ry="480" />
            <ellipse cx="120" cy="760" rx="540" ry="540" />
            <ellipse cx="1390" cy="100" rx="300" ry="300" />
            <ellipse cx="1390" cy="100" rx="360" ry="360" />
            <ellipse cx="1390" cy="100" rx="420" ry="420" />
          </g>
        </svg>
      </div>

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
        <section className={cx("card")} aria-label="Pulse OS sign-in">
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

          <aside className={cx("hero")} aria-label="About Pulse OS">
            <svg
              className={cx("hero-art")}
              viewBox="0 0 456 656"
              preserveAspectRatio="xMidYMid slice"
              aria-hidden="true"
            >
              <defs>
                <radialGradient id="hg" cx="75%" cy="18%" r="80%">
                  <stop offset="0" stopColor="#fdb913" stopOpacity=".30" />
                  <stop offset=".45" stopColor="#6b5410" stopOpacity=".22" />
                  <stop offset="1" stopColor="#141417" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="glassA" x1="0" y1="0" x2="1" y2="1">
                  <stop stopColor="#ffd24a" stopOpacity=".34" />
                  <stop offset=".45" stopColor="#fdb913" stopOpacity=".06" />
                  <stop offset="1" stopColor="#fdb913" stopOpacity=".22" />
                </linearGradient>
                <linearGradient id="glassB" x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="#fff" stopOpacity=".17" />
                  <stop offset="1" stopColor="#fff" stopOpacity=".015" />
                </linearGradient>
                <linearGradient id="fadeH" x1="0" y1="0" x2="0" y2="1">
                  <stop offset=".35" stopColor="#141417" stopOpacity="0" />
                  <stop offset=".72" stopColor="#141417" stopOpacity=".94" />
                  <stop offset="1" stopColor="#0d0d10" />
                </linearGradient>
                <pattern
                  id="lines"
                  width="38"
                  height="38"
                  patternUnits="userSpaceOnUse"
                >
                  <path d="M38 0H0V38" fill="none" stroke="#fff" strokeOpacity=".055" />
                </pattern>
              </defs>
              <rect width="456" height="656" fill="url(#hg)" />
              <rect width="456" height="656" fill="url(#lines)" />
              <g transform="translate(228 190) rotate(-18)">
                <circle r="166" fill="none" stroke="#fdb913" strokeOpacity=".16" />
                <circle r="132" fill="none" stroke="#fdb913" strokeOpacity=".23" />
                <rect
                  x="-112"
                  y="-112"
                  width="224"
                  height="224"
                  rx="48"
                  fill="url(#glassB)"
                  stroke="#fff"
                  strokeOpacity=".18"
                  transform="rotate(30)"
                />
                <circle r="99" fill="url(#glassA)" stroke="#ffd24a" strokeOpacity=".65" strokeWidth="1.5" />
                <circle r="88" fill="none" stroke="#fff" strokeOpacity=".16" />
                <path
                  d="M-73-52A90 90 0 0 1 28-86"
                  fill="none"
                  stroke="#fff"
                  strokeOpacity=".65"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <g transform="rotate(18)">
                  <svg
                    x="-72"
                    y="-53.14"
                    width="144"
                    height="106.28"
                    viewBox={LOGO_VIEWBOX}
                    preserveAspectRatio="xMidYMid meet"
                    data-logo-source="src/components/brand/pulse-logo-data.ts"
                  >
                    {OUTLINE_LOOPS.map((d, i) => (
                      <path key={i} d={d} fill={LOGO_GOLD} fillRule="nonzero" />
                    ))}
                  </svg>
                </g>
              </g>
              <rect width="456" height="656" fill="url(#fadeH)" />
            </svg>
            <div className={cx("hero-top")}>
              <span className={cx("mono")}>Pulse OS / Studio access</span>
              <span className={cx("status-dot")} aria-hidden="true" />
            </div>
            <div className={cx("hero-copy")}>
              <h1>
                Sign in to
                <br /> your studio.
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
              <div hidden={showInvitation}>{children}</div>
              <div hidden={!showInvitation}>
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
      </main>

      <footer className={cx("footer")}>
        <span>Pulse OS, the studio operating system</span>
        <span>Same account on the web and in the Pulse app.</span>
      </footer>
    </div>
  );
}