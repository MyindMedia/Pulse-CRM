import type { NextConfig } from "next";
import { R2_PUBLIC_URL } from "./src/lib/media";

const nextConfig: NextConfig = {
  // Pin the Turbopack workspace root to this project. A package-lock.json in a
  // parent dir was making Next infer the wrong root, which broke the (app)
  // route group in dev.
  turbopack: { root: __dirname },
  // Gear and room photos moved to Cloudflare R2. Database rows still store
  // /gear/... and /rooms/... paths, so those redirect to the bucket instead of
  // being rewritten in the data. 307 (not 301) keeps the host swappable.
  // Public images and static media (baseline QA-08). Mirrors the netlify.toml
  // rules so the header is set whichever layer serves the file. Only files at
  // the root or one folder deep in public/ match; /_next/static/* (hashed,
  // immutable via #218) is deeper or excluded and is not touched.
  async headers() {
    const cache = [
      { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
    ];
    return [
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
