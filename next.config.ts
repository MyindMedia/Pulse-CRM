import type { NextConfig } from "next";
import { R2_PUBLIC_URL } from "./src/lib/media";

/* Security headers on every response. Kept to the ones that cannot break the
   Clerk, Stripe, Plaid, Convex and Google flows: no CSP script/connect
   allow-list (a wrong one blocks sign-in or checkout) and no
   Cross-Origin-Opener-Policy (breaks OAuth and Stripe popups). camera and
   microphone are left alone on purpose: the gear scanner and the kiosk use
   them. Clickjacking: pages may only be framed by themselves, except the
   public booking pages (/book) and the kiosk, which studios may embed. */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Permissions-Policy", value: "geolocation=(), browsing-topics=()" },
];
const FRAME_HEADERS = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
];

const nextConfig: NextConfig = {
  // Pin the Turbopack workspace root to this project. A package-lock.json in a
  // parent dir was making Next infer the wrong root, which broke the (app)
  // route group in dev.
  turbopack: { root: __dirname },
  // Gear and room photos moved to Cloudflare R2. Database rows still store
  // /gear/... and /rooms/... paths, so those redirect to the bucket instead of
  // being rewritten in the data. 307 (not 301) keeps the host swappable.
  // Security headers, then public images and static media (baseline QA-08).
  // The media rules mirror netlify.toml so the header is set whichever layer
  // serves the file. Only files at the root or one folder deep in public/ match;
  // /_next/static/* (hashed, immutable via #218) is not touched.
  async headers() {
    const cache = [
      { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
    ];
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Everything except /book(/...) and /kiosk(/...).
      { source: "/((?!book(?:/|$)|kiosk(?:/|$)).*)", headers: FRAME_HEADERS },
      { source: "/:file([^/]+\\.(?:png|jpg|jpeg|webp|avif|svg|gif|mp4|webm))", headers: cache },
      { source: "/:dir((?!_next/)[^/]+)/:file([^/]+\\.(?:png|jpg|jpeg|webp|avif|svg|gif|mp4|webm))", headers: cache },
    ];
  },
  async redirects() {
    return [
      { source: "/gear/:path*", destination: `${R2_PUBLIC_URL}/gear/:path*`, permanent: false },
      // The resized demo room photos (QA-05) are shipped in public/rooms as
      // <name>-800/-1600 .avif/.webp and must be served locally, not sent to R2.
      // Everything else under /rooms/ (originals, uploads) still redirects.
      {
        source: "/rooms/:path((?!.*-(?:800|1600)\\.(?:avif|webp)$).*)",
        destination: `${R2_PUBLIC_URL}/rooms/:path*`,
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
