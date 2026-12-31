import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";
import { IS_STAGING } from "@/lib/deploy-env";
import {
  PRIMARY_ORIGIN,
  SATELLITE_PROXY_URL,
  isSatelliteHost,
} from "@/lib/clerk-domains";

/*
 * Clerk middleware - only enforced when Clerk is configured.
 * In demo mode (no publishable key) requests pass straight through so the
 * app is fully explorable against seeded data.
 */

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

/*
 * Multi-domain. Which host is primary and which is the satellite lives in one
 * place - see src/lib/clerk-domains.ts, and read the note there before moving
 * either, because the publishable key has to move with it. Sign-in itself can
 * only happen on the primary; satellite visitors bounce there and return
 * signed in.
 */

const isPublicRoute = createRouteMatcher([
  "/",
  "/opengraph-image(.*)", // social share card - must be scrapeable
  "/twitter-image(.*)", // social share card - must be scrapeable
  // Crawler files. A 307 to /sign-in here hid the whole site from search and
  // from AI assistants: robots.txt, the sitemap and llms.txt all redirected.
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
  "/llms-full.txt",
  "/welcome/activate(.*)", // pay-first signup: reached before the account exists
  "/start/(.*)", // trial reminder "finish setting up" link - token-authed, before any account
  "/unsubscribe/(.*)", // trial reminder unsubscribe link - token-authed, no login
  "/api/geo", // country for the trial form's consent box - read-only, stores nothing
  // Legal pages must stay anonymous-reachable: A2P 10DLC / TCR campaign review
  // fetches them signed-out, and a 307 to /sign-in reads to the reviewer as
  // "no privacy policy" - which is exactly why a campaign was rejected before.
  "/privacy",
  "/terms",
  "/support", // the App Store listing's support URL - App Review opens it signed out
  "/mobile", // the App Store download page - must be reachable signed out and scrapeable
  "/mobile/(.*)", // its social card (opengraph-image, twitter-image) — a bare "/mobile" does not cover these
  // The kiosk renders its own signed-out prompt (src/app/kiosk). Letting the
  // page load instead of redirecting to /sign-in keeps an embedded kiosk
  // frameable; session data stays behind the Convex auth checks.
  "/kiosk",
  "/.well-known/apple-app-site-association", // iOS Universal Link verification
  "/plaid/oauth", // native bank OAuth returns without requiring a web login
  "/google/callback", // Google OAuth return: forwards to Convex, which redirects into the app
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/ui-lab", // staging-only component gallery; 404s in production (src/app/ui-lab)
  "/api/webhooks(.*)",
  // GHL's Social Planner fetches this PNG server to server, signed out, to
  // composite it into a post - a 307 to /sign-in here would hand it an HTML
  // redirect instead of an image and silently break every brand-card post.
  // The post id is unguessable and the data query exposes display fields
  // only, so anonymous access carries no secret.
  //
  // The route is /api/brand-card/[postId]/[kind]/[version] (kind and the
  // post's updatedAt live in the path, not a query string, so Netlify's
  // path-only CDN cache key actually varies with them - see
  // convex/lib/brandCardUrl.ts). `(.*)` matches every segment after
  // /api/brand-card/ including the slashes between them, so this one
  // matcher still covers the full three-segment path.
  "/api/brand-card/(.*)",
  // NOTE: these matchers need the explicit "/" before "(.*)" - a bare
  // "/book(.*)" also matches sibling APP routes (/bookings, /payments,
  // /visitors), silently exempting them from the sign-in redirect.
  "/book", // public studio booking (demo front) - no login
  "/book/(.*)", // public studio booking by slug - no login
  "/pay/(.*)", // public invoice payment link - no login
  "/invite(.*)", // beta invite account-creation screen - no auth required
  "/files/(.*)", // expiring media-library guest link - token-authed, no login
  "/portal(.*)", // client concierge magic-link portal - token-authed, no login
  "/sign(.*)", // split-sheet e-signature magic-link - token-authed, no login
  "/royalty/(.*)", // contributor royalty statement link - token-authed, no login (the slash keeps /royalties private)
  "/visit/(.*)", // visitor QR self check-in - org derived from the slug, no login
  // Public marketing + directory surfaces. These exist FOR people who have no
  // account, so protecting them 404s exactly the audience they were built for
  // (auth.protect() 404s rather than redirecting on the satellite host).
  "/studios", // Find a Studio directory - artists searching, not customers
  "/studios/(.*)",
  "/vs", // comparison page - reachable by direct link only, noindex (names a rival)
  "/pricing", // public price page - linked from the nav, must be anonymous-reachable
  "/pricing/(.*)", // its social card (opengraph-image, twitter-image)
  "/booked", // post-booking page linked from the Zuops demo confirmation text
  // Beta preview: recipients are gated by their own access code and the signed
  // agreement, checked server-side. They have no Pulse login yet by design.
  "/preview",
  "/preview/(.*)",
  // Sales enablement. Gated by its own shared password (src/app/mypulse/auth.ts),
  // not by Clerk - the people who read it are reps and partners with no Pulse
  // login, and auth.protect() 404s them on the satellite host.
  "/mypulse",
  "/mypulse/(.*)",
  "/__clerk(.*)", // satellite Frontend API proxy - handled by frontendApiProxy
]);


/** Whether a signed-out request should skip auth.protect(). Used by tests;
 *  scrapers hit these paths on Clerk-keyed builds and a 307 to /sign-in
 *  hands them the login page instead of the image. */
export function isPublicPath(pathname: string): boolean {
  const url = new URL(pathname, "https://studiopulse.tech");
  return isPublicRoute(new NextRequest(url));
}


const handler = CLERK_ENABLED
  ? clerkMiddleware(
      async (auth, req) => {
        if (isSatelliteHost(req.nextUrl.hostname)) {
          // Satellites cannot host Clerk auth flows - forward /sign-in and
          // /sign-up to the primary, keeping the way back to this host.
          const path = req.nextUrl.pathname;
          if (path.startsWith("/sign-in") || path.startsWith("/sign-up")) {
            const target = new URL(
              path.startsWith("/sign-up") ? "/sign-up" : "/sign-in",
              PRIMARY_ORIGIN,
            );
            const back =
              req.nextUrl.searchParams.get("redirect_url") ??
              new URL("/dashboard", req.nextUrl.origin).toString();
            target.searchParams.set("redirect_url", back);
            return NextResponse.redirect(target);
          }
          if (!isPublicRoute(req)) {
            // Default protect(): with the satellite options below, Clerk
            // runs its cross-domain handshake against the primary's signInUrl
            // and returns the visitor here signed in.
            await auth.protect();
          }
          return;
        }
        if (!isPublicRoute(req)) {
          // Send unauthenticated traffic to OUR /sign-in (same origin), not the
          // Clerk-hosted accounts.dev page. Client-side RSC/prefetch fetches that
          // hit an expired session used to get 307'd cross-origin and die as
          // CORS errors in the console; a same-origin redirect resolves cleanly
          // and keeps the return path via redirect_url.
          const signIn = new URL("/sign-in", req.url);
          signIn.searchParams.set("redirect_url", req.url);
          await auth.protect({ unauthenticatedUrl: signIn.toString() });
        }
      },
      (req) =>
        isSatelliteHost(req.nextUrl.hostname)
          ? {
              isSatellite: true,
              proxyUrl: SATELLITE_PROXY_URL,
              signInUrl: `${PRIMARY_ORIGIN}/sign-in`,
              signUpUrl: `${PRIMARY_ORIGIN}/sign-up`,
              frontendApiProxy: {
                enabled: (url: URL) => isSatelliteHost(url.hostname),
              },
            }
          : {},
    )
  : () => NextResponse.next();

/*
 * A client cookie left over from the proxy era.
 *
 * From July to September studiopulse.tech was the SATELLITE, served through
 * /__clerk, and Clerk set its `__client` cookie on studiopulse.tech itself
 * with a ten-year life. Now studiopulse.tech is the PRIMARY and the live
 * client cookie belongs to clerk.studiopulse.tech. A browser that visited
 * during those months still holds the old one, and because it is scoped to
 * the parent domain it rides along on every request to clerk.studiopulse.tech
 * AHEAD of the new cookie. Clerk reads the stale token, finds no client, and
 * mints a fresh one on every call - so the sign-in attempt that started
 * Google lives on a client the OAuth callback never sees, and Google sign-in
 * ends in "authorization_invalid" for anyone who used the site before the
 * move. Reproduced 2026-09-07 in two Chrome profiles; a fresh cookie jar
 * signs in fine.
 *
 * The live cookie is never sent to this host (its Domain is the subdomain),
 * so a `__client` arriving here is stale by definition. Expire it, in both
 * scopes it could have been set with, and only on the primary: on the
 * satellite, still in proxy mode, that cookie is the real one.
 */
const STALE_CLIENT_COOKIE = "__client";

function expireStaleClientCookie(req: NextRequest, res: Awaited<ReturnType<typeof handler>>): Response {
  const out: Response = (res as Response | null | undefined) ?? NextResponse.next();
  if (isSatelliteHost(req.nextUrl.hostname) || !req.cookies.has(STALE_CLIENT_COOKIE)) return out;
  const host = req.nextUrl.hostname;
  const gone = (scope: string) =>
    `${STALE_CLIENT_COOKIE}=; Path=/; ${scope}Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Lax`;
  try {
    out.headers.append("set-cookie", gone(`Domain=${host}; `));
    out.headers.append("set-cookie", gone(""));
    return out;
  } catch {
    // Immutable headers (a bare Response): rebuild it as one we can write to.
    const rebuilt = new NextResponse(out.body, { status: out.status, headers: out.headers });
    rebuilt.headers.append("set-cookie", gone(`Domain=${host}; `));
    rebuilt.headers.append("set-cookie", gone(""));
    return rebuilt;
  }
}

/** The UI lab is a staging tool; production answers it with a real 404. */
/** True for the no-hyphen alias of /sign-up. */
export function isSignupAlias(pathname: string): boolean {
  return pathname === "/signup" || pathname === "/signup/";
}

export function isProductionUiLab(pathname: string, staging: boolean): boolean {
  return !staging && (pathname === "/ui-lab" || pathname.startsWith("/ui-lab/"));
}

/* Where /demo sends people. Also set in netlify.toml, which answers first in
   production; keep the two the same. */
const DEMO_FORM_URL = "https://go.studiopulse.tech/demo";

/** /demo and /demo/ both go to the demo form. The trailing-slash form used to
 *  miss the exact-match check, fall through to Clerk, and land on /sign-in. */
export function isDemoPath(pathname: string): boolean {
  return pathname === "/demo" || pathname === "/demo/";
}

export default async function middleware(req: NextRequest, event: NextFetchEvent) {
  // The page's own notFound() runs after Next has begun streaming, so it can
  // only render "not found" under a 200. The status has to be set here.
  if (isProductionUiLab(req.nextUrl.pathname, IS_STAGING)) {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex" },
    });
  }
  // /signup (no hyphen) is a common guess for /sign-up (QA-19). Send it to
  // the real page, query string kept, before Clerk can treat it as private.
  if (isSignupAlias(req.nextUrl.pathname)) {
    const target = new URL("/sign-up", req.url);
    target.search = req.nextUrl.search;
    return expireStaleClientCookie(req, NextResponse.redirect(target, 308));
  }
  // Public product-demo redirect must run before Clerk protects app routes.
  if (isDemoPath(req.nextUrl.pathname)) {
    // The demo form shows under our own address: go.studiopulse.tech/demo is a
    // short link that frames the form, so the visitor never lands on the form
    // host's domain. The query string rides along so UTM tags reach the lead.
    return expireStaleClientCookie(req, NextResponse.redirect(
      `${DEMO_FORM_URL}${req.nextUrl.search}`, 302,
    ));
  }
  const res = await handler(req, event);
  return expireStaleClientCookie(req, res);
}


/* Static files the middleware matcher skips, so Clerk cannot 307 them to
   /sign-in. The extension group must stay in lockstep with `config.matcher`
   below (the test in middleware.static.test.ts checks both). avif is required:
   the hero desk <picture> prefers /hero/desk-*.avif, and a 307 HTML body does
   not fall back to the WebP source. */
export const MIDDLEWARE_STATIC_EXT_GROUP =
  "html?|css|js(?!on)|jpe?g|webp|avif|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp4|webm|mov|m4v|mp3|wav|ogg|vtt|vcf";

const SKIPPED_STATIC = new RegExp(`^[^?]*\\.(?:${MIDDLEWARE_STATIC_EXT_GROUP})$`);

/** True when Next will not run this middleware for the path (static asset). */
export function isSkippedStaticPath(pathname: string): boolean {
  const path = pathname.split("?")[0];
  const body = path.startsWith("/") ? path.slice(1) : path;
  return body.startsWith("_next") || SKIPPED_STATIC.test(body);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|avif|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp4|webm|mov|m4v|mp3|wav|ogg|vtt|vcf)).*)",
    "/(api|trpc)(.*)",
    // Satellite FAPI proxy: must be matched explicitly - ClerkJS loads
    // /__clerk/npm/...clerk.browser.js, and .js is excluded above.
    "/__clerk(.*)",
  ],
};
