"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { PulseLogo } from "@/components/brand/pulse-logo";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { cn } from "@/lib/utils";
import { hasClerkSessionHint } from "@/lib/marketing-routes";

/* Section links point at the homepage. On "/" they stay bare hashes so the
   smooth-scroll handler keeps them; on any other marketing page (/pricing)
   they become "/#section" so they navigate home first. */
const SECTION_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#workflow", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "#contact", label: "Contact" },
];

function useLinks() {
  const onHome = usePathname() === "/";
  return SECTION_LINKS.map((l) =>
    l.href.startsWith("#") && !onHome ? { ...l, href: `/${l.href}` } : l,
  );
}

// Clerk is not mounted on marketing pages, so the nav cannot call useUser. It
// reads Clerk's __client_uat cookie instead, and only when Clerk is configured.
const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

const ghostCls =
  "chrome-ghost inline-flex items-center rounded-chrome px-3.5 py-1.5 font-meta text-xs uppercase tracking-[0.04em] text-mist transition-colors hover:text-bone";
const goldCls =
  "chrome-ghost chrome-ghost-gold inline-flex items-center rounded-chrome px-3.5 py-1.5 font-meta text-xs uppercase tracking-[0.04em] text-gold transition-colors hover:text-gold-bright";

function LoggedOutCtas() {
  const onHome = usePathname() === "/";
  return (
    <>
      <Link href="/sign-in" className={ghostCls}>Log in</Link>
      <Link href={onHome ? "#contact" : "/#contact"} className={goldCls}>Get started</Link>
    </>
  );
}

/* No-flash signed-in nav. The server render cannot know the visitor's session
   (marketing HTML is shared), and React only reads the cookie after
   hydration, so a signed-in visitor briefly saw "Log in" on first paint.
   Both CTA sets are rendered instead, and this script runs as the nav is
   parsed, before the browser paints it: it sets data-clerk-session="in" on
   <html> when Clerk's __client_uat hint says signed in, and CSS shows the
   matching set. Clerk itself is still not loaded on marketing pages.
   Keep the cookie test in step with hasClerkSessionHint(). */
const SESSION_HINT_SCRIPT =
  "(function(){try{var c=document.cookie,re=/(?:^|;\\s*)__client_uat(?:_[^=;]+)?=(\\d+)/g,m,s=false;while((m=re.exec(c))){if(Number(m[1])>0)s=true;}if(s)document.documentElement.setAttribute('data-clerk-session','in');else document.documentElement.removeAttribute('data-clerk-session');}catch(e){}})();";

function SessionCtas() {
  const onHome = usePathname() === "/";
  // Keep the hint current after client-side navigation (e.g. sign-out then
  // back to the homepage), since the inline script only runs on a full load.
  React.useEffect(() => {
    const root = document.documentElement;
    if (hasClerkSessionHint(document.cookie)) root.setAttribute("data-clerk-session", "in");
    else root.removeAttribute("data-clerk-session");
  }, []);
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SESSION_HINT_SCRIPT }} />
      <span className="nav-cta-out contents">
        <Link href="/sign-in" className={ghostCls}>Log in</Link>
        <Link href={onHome ? "#contact" : "/#contact"} className={goldCls}>Get started</Link>
      </span>
      <span className="nav-cta-in contents">
        <Link href="/dashboard" className={goldCls}>Go to dashboard</Link>
      </span>
    </>
  );
}

function Ctas() {
  return CLERK_ENABLED ? <SessionCtas /> : <LoggedOutCtas />;
}

export function LandingNav() {
  const links = useLinks();
  const [scrolled, setScrolled] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);

  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Lock body scroll while the mobile menu is open.
  React.useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  return (
    <>
    <header
      className={cn(
        "theme-dark-island fixed inset-x-0 top-0 z-50 transition-colors duration-300",
        scrolled || menuOpen
          ? "border-b border-graphite/50 bg-obsidian/92 backdrop-blur-xl"
          : "border-b border-transparent",
      )}
    >
      <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 lg:px-8">
        <PulseLogo size="sm" href="/" />

        <div className="hidden items-center gap-8 md:flex">
          {links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className="link-underline font-meta text-xs uppercase tracking-[0.04em] text-steel transition-colors hover:text-gold"
            >
              {l.label}
            </a>
          ))}
        </div>

        {/* Desktop CTAs */}
        <div className="hidden items-center gap-2 md:flex">
          <ThemeToggle />
          <Ctas />
        </div>

        {/* Mobile hamburger */}
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          className="grid size-10 place-items-center rounded-chrome text-bone transition-colors hover:bg-graphite/40 md:hidden"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          aria-expanded={menuOpen}
        >
          {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </nav>
    </header>

    {/* Mobile full-screen menu, rendered in a PORTAL on document.body.
        Why a portal: the marketing site runs Lenis smooth-scroll and pins the
        hero with GSAP, and the header carries a `backdrop-filter`. Any of those
        can establish a containing block / transformed ancestor, which made an
        in-tree `position: fixed` overlay (a) collapse with no background and
        (b) scroll away with the page. Portaling to <body> escapes every
        ancestor stacking + containing-block context, so the overlay is always
        a true viewport-fixed sheet. The background is an inline solid colour
        (not a theme token) so it can never resolve to transparent or a light
        value, and `theme-dark-island` keeps the link/CTA tokens light on the
        dark sheet in both light and dark mode. It owns its own close button
        since it sits above the header. `overscroll-contain` stops scroll
        chaining to the page underneath. */}
    {menuOpen &&
      typeof document !== "undefined" &&
      createPortal(
        <div
          data-lenis-prevent
          className="theme-dark-island fixed inset-0 z-[100] flex flex-col overflow-y-auto overscroll-contain px-6 pb-12 pt-4 backdrop-blur-2xl md:hidden"
          style={{ backgroundColor: "rgba(9,9,11,0.985)" }}
        >
          <div className="flex h-12 shrink-0 items-center justify-between">
            <PulseLogo size="sm" href="/" />
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="grid size-10 place-items-center rounded-chrome text-bone transition-colors hover:bg-graphite/40"
              aria-label="Close menu"
            >
              <X className="size-5" />
            </button>
          </div>
          <div className="mt-6 flex flex-col gap-1">
            {links.map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={() => setMenuOpen(false)}
                className="chrome-display border-b border-graphite/50 py-4 text-3xl text-bone transition-colors hover:text-gold"
              >
                {l.label}
              </a>
            ))}
          </div>
          <div className="mt-8 flex items-center gap-3">
            <ThemeToggle />
            <Ctas />
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
