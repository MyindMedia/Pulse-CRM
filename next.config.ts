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
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Everything except /book(/...) and /kiosk(/...).
      { source: "/((?!book(?:/|$)|kiosk(?:/|$)).*)", headers: FRAME_HEADERS },
    ];
  },
  async redirects() {
    return [
      { source: "/gear/:path*", destination: `${R2_PUBLIC_URL}/gear/:path*`, permanent: false },
      { source: "/rooms/:path*", destination: `${R2_PUBLIC_URL}/rooms/:path*`, permanent: false },
    ];
  },
};

export default nextConfig;
