import type { Metadata } from "next";
import { DESK_SIZES, deskSrcSet } from "@/components/marketing/hero-desk";
import { LandingPage } from "@/components/marketing/landing-page";
import {
  SITE_KEYWORDS,
  jsonLdHtml,
  mobileApplicationJsonLd,
  organizationJsonLd,
  softwareApplicationJsonLd,
  webSiteJsonLd,
} from "@/components/marketing/structured-data";

/* The root URL is the public Pulse marketing site, shown to everyone (signed in
   or out). Signed-in visitors get a "Go to dashboard" link in the nav rather
   than an auto-redirect. `/` is a public route in middleware, so nothing here
   is auth-gated.

   Description and the social card come from the root layout; this sets the
   title (product name first), the keywords and the structured data (offers
   read from the pricing config). */
export const metadata: Metadata = {
  title: { absolute: "Pulse OS: Recording Studio Management Software" },
  keywords: SITE_KEYWORDS,
};

export default function Home() {
  return (
    <>
      {/* The hero desk is the LCP element. The preload comes from this server
          component (a preload emitted from the client hero is late) and
          matches the <picture> in hero.tsx: AVIF first, same srcset and sizes,
          so the browser fetches the one file once, at high priority. Browsers
          without AVIF skip this hint (the type check) and the <picture> falls
          back to WebP. */}
      <link
        rel="preload"
        as="image"
        type="image/avif"
        imageSrcSet={deskSrcSet("avif")}
        imageSizes={DESK_SIZES}
        fetchPriority="high"
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(organizationJsonLd()) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(webSiteJsonLd()) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(softwareApplicationJsonLd()) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdHtml(mobileApplicationJsonLd()) }}
      />
      <LandingPage />
    </>
  );
}
