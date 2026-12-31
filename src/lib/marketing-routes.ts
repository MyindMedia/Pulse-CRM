/* Public marketing routes: the pages that exist for people who are not signed
   in. ConvexClientProvider does not mount Clerk (clerk-js, the Clerk UI bundle
   and the /v1/environment + /v1/client calls) on these, which was the heaviest
   thing competing with the hero image on a signed-out phone. Everything not
   listed here, including every auth, booking, portal and app route, keeps
   ClerkProvider exactly as before.

   Match is exact or by path segment, never by prefix: "/studios" and
   "/studios/foo" count, "/studiosx" does not. */
const EXACT = ["/", "/pricing", "/mobile", "/support", "/privacy", "/terms", "/vs"];
const TREES = ["/studios"];

export function isMarketingPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (EXACT.includes(p)) return true;
  return TREES.some((t) => p === t || p.startsWith(`${t}/`));
}

/* Is anyone signed in on this browser? Clerk keeps a readable `__client_uat`
   cookie (Unix seconds of the last sign-in, 0 once signed out; newer versions
   suffix it per instance). Reading it needs no Clerk JS, so the marketing nav
   can still say "Go to dashboard" to a signed-in visitor. A hint for the link
   only: every protected route is still guarded by middleware. */
export function hasClerkSessionHint(cookie: string): boolean {
  const re = /(?:^|;\s*)__client_uat(?:_[^=;]+)?=(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cookie))) if (Number(m[1]) > 0) return true;
  return false;
}
