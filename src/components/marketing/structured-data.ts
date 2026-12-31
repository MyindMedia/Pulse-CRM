import { PRICING, TIERS } from "@convex/lib/pricing";
import { PULSE_IOS_APP_URL } from "./app-store";

/* ============================================================
   Search metadata shared by the homepage and /pricing.

   Offers are generated from convex/lib/pricing.ts, so a price change there
   reaches the JSON-LD the next build, with nothing typed twice. Pulse OS is a
   studio operating system: the three-letter customer-relationship acronym is
   never used in keywords, categories or descriptions.
   ============================================================ */

export const SITE_URL = "https://studiopulse.tech";

/** Site keywords, from the pricing build brief. */
export const SITE_KEYWORDS = [
  "Pulse OS studio operating system",
  "music studio booking software",
  "studio operating system",
  "studio scheduling",
  "session booking",
  "studio staff scheduling and time clock",
  "studio gear and patchbay management",
  "split sheets",
  "white-label studio software",
  "iOS studio app",
];

export const SOFTWARE_DESCRIPTION =
  "Pulse OS is the studio operating system for recording and music studios, with the Pulse app for iPhone: online booking with deposits to your own Stripe account, staff scheduling with hours tracked for payroll, gear and cable maps, song splits, and release plans.";

/** Stable node ids, so every JSON-LD block on the site points at the same
 *  Organization, WebSite and product instead of describing them again. */
export const ORGANIZATION_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;
export const SOFTWARE_ID = `${SITE_URL}/#software`;
export const MOBILE_APP_ID = `${SITE_URL}/#mobile-app`;

/** The company that operates Pulse, as named on /terms (LEGAL_ENTITY in
 *  legal-shell.tsx; a test keeps the two equal). */
export const LEGAL_NAME = "Myind Media LLC";

/** What Pulse OS does, one item per line, each taken from copy already on the
 *  site (the homepage, /pricing and the feature list). Staff hours are
 *  tracked for payroll; Pulse OS does not pay anyone. */
export const FEATURE_LIST = [
  "Online booking page where clients pick a room and a time and pay a deposit to hold it",
  "Deposits and card payments go to the studio's own Stripe account, with no booking commission",
  "No double bookings: each room's calendar is checked before a booking is accepted",
  "Bills with a pay button and payment reminders",
  "Waiting list that offers canceled hours to other clients",
  "Staff schedule, time off requests and clocking in on a phone",
  "Staff hours tracked for payroll",
  "Gear list, gear rentals, repairs and the cable map",
  "Split sheets everyone signs by link",
  "Numbered mix versions that clients approve and download from their own page",
  "Release plans and song licenses",
  "An AI studio manager that suggests the next step and does it when you approve",
  "The studio's own brand on booking and payment pages, and inside the app on Growth and Max",
  "The free Pulse app for iPhone",
];

/** schema.org Organization: who makes Pulse OS. No sameAs: the repo lists no
 *  social profile URLs to point at. */
export function organizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: "Pulse OS",
    alternateName: "Pulse",
    legalName: LEGAL_NAME,
    url: SITE_URL,
    logo: { "@type": "ImageObject", url: `${SITE_URL}/pulse-logo-main.png` },
    description: "Pulse OS, the studio operating system for recording and music studios.",
  };
}

/** schema.org WebSite for studiopulse.tech, published by the Organization. */
export function webSiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    name: "Pulse OS",
    url: SITE_URL,
    description: SOFTWARE_DESCRIPTION,
    publisher: { "@id": ORGANIZATION_ID },
    inLanguage: "en-US",
  };
}

/** schema.org SoftwareApplication for the web product, one Offer per tier,
 *  monthly, in USD. */
export function softwareApplicationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": SOFTWARE_ID,
    name: "Pulse OS",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: SITE_URL,
    description: SOFTWARE_DESCRIPTION,
    featureList: FEATURE_LIST,
    publisher: { "@id": ORGANIZATION_ID },
    offers: TIERS.map((t) => ({
      "@type": "Offer",
      name: PRICING[t].name,
      description: PRICING[t].tagline,
      price: PRICING[t].monthlyUsd.toFixed(2),
      priceCurrency: "USD",
      url: `${SITE_URL}/pricing`,
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: PRICING[t].monthlyUsd.toFixed(2),
        priceCurrency: "USD",
        billingDuration: "P1M",
        unitText: "month",
      },
    })),
  };
}

/** schema.org MobileApplication for the Pulse iPhone app. Free to download;
 *  no plan names, matching the app itself. */
export function mobileApplicationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "MobileApplication",
    "@id": MOBILE_APP_ID,
    name: "My Studio Pulse",
    alternateName: "the Pulse app",
    applicationCategory: "BusinessApplication",
    operatingSystem: "iOS",
    installUrl: PULSE_IOS_APP_URL,
    url: `${SITE_URL}/mobile`,
    description:
      "The Pulse app, the iPhone companion to Pulse OS. Run your studio from your phone: today's sessions, the calendar, room status, payments in the room and phone alerts.",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    publisher: { "@id": ORGANIZATION_ID },
  };
}

/** schema.org FAQPage. Only for a page that shows the same questions and
 *  answers, word for word. */
export function faqPageJsonLd(items: ReadonlyArray<{ q: string; a: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

/** Serialized for a <script type="application/ld+json">, with "<" escaped so
 *  no string in the data can close the script tag. */
export function jsonLdHtml(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
