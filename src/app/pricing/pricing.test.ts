import { describe, it, expect, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  EXISTING_GROUPS,
  FEATURE_GROUPS,
  NOT_BUILT_YET,
  PRICING,
  PULSE_APP_CAPABILITIES,
  TIERS,
  formatUsd,
} from "@convex/lib/pricing";

/* /pricing renders from the pricing config, shows nothing that is not built,
   never says CRM, never names a rival, and its JSON-LD offers are the
   config's prices. */

// The page's client parts need Convex and Clerk at runtime. In a render test
// no price id is configured, so every card shows the "Book a demo" fallback.
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useAction: () => async () => ({ checkoutUrl: null }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/pricing" }));
vi.mock("@/components/shell/theme-toggle", () => ({ ThemeToggle: () => null }));

const ROOT = join(__dirname, "..", "..", "..");

async function renderPage(): Promise<string> {
  const { default: PricingPage } = await import("./page");
  return renderToStaticMarkup(createElement(PricingPage));
}

/** Visible text: tags and attributes stripped, JSON-LD kept separately. */
function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function jsonLdBlocks(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (m) => JSON.parse(m[1]) as Record<string, unknown>,
  );
}

const RIVALS = [/studio\s*hero/i, /sonido/i, /audiodope/i, /engineears/i, /jammed/i, /studiodock/i, /peerspace/i, /mindbody/i, /square appointments/i, /acuity/i, /vagaro/i, /gusto/i, /homebase/i, /songtrust/i];

describe("/pricing model", () => {
  it("cards carry the config's prices", async () => {
    const { planCards } = await import("./model");
    const cards = planCards();
    expect(cards.map((c) => c.tier)).toEqual([...TIERS]);
    for (const c of cards) {
      expect(c.name).toBe(PRICING[c.tier].name);
      expect(c.monthly.cents).toBe(PRICING[c.tier].monthlyCents);
      expect(c.annual.cents).toBe(PRICING[c.tier].annualCents);
      expect(c.monthly.price).toBe(formatUsd(PRICING[c.tier].monthlyCents));
      expect(c.annual.price).toBe(formatUsd(PRICING[c.tier].annualCents));
    }
    // No card sells unlimited studios: multi-studio is not open to customers.
    for (const c of cards) expect(c.unlimitedStudios, c.tier).toBe(false);
  });

  it("the comparison table has the 14 groups and only built features", async () => {
    const { comparisonGroups } = await import("./model");
    const groups = comparisonGroups();
    // Every group with a built row is shown; a group with none (the multi-studio
    // group, since nothing in it is open to customers) is dropped.
    for (const g of EXISTING_GROUPS) {
      if (g.items.some((x) => x.built)) expect(groups.map((x) => x.id)).toContain(g.id);
      else expect(groups.map((x) => x.id)).not.toContain(g.id);
    }
    expect(groups.map((x) => x.id)).not.toContain("agency");
    const builtCount = FEATURE_GROUPS.flatMap((g) => g.items).filter((x) => x.built).length;
    expect(groups.reduce((n, g) => n + g.rows.length, 0)).toBe(builtCount);
    const unbuilt = FEATURE_GROUPS.flatMap((g) => g.items).filter((x) => !x.built);
    const production = FEATURE_GROUPS.find((g) => g.isNew);
    if (production && production.items.every((x) => !x.built)) {
      expect(groups.map((g) => g.id)).not.toContain(production.id);
    }
    const shown = groups.flatMap((g) => g.rows.map((r) => r.name));
    for (const x of unbuilt) expect(shown).not.toContain(x.name);
  });

  it("a feature is ticked from its tier upward and never below", async () => {
    const { comparisonGroups } = await import("./model");
    for (const g of comparisonGroups()) {
      for (const r of g.rows) {
        const from = TIERS.indexOf(r.tier);
        TIERS.forEach((t, i) => expect(r.included[t], `${r.name} on ${t}`).toBe(i >= from));
      }
    }
  });

  it("the R2 line is in the FAQ now that per-studio buckets are live in prod", async () => {
    const { R2_PER_ORG_LIVE, R2_LINE, faqs } = await import("./model");
    expect(R2_PER_ORG_LIVE).toBe(true);
    expect(faqs().some((f) => f.a.includes(R2_LINE))).toBe(true);
  });

  it("the FAQ covers contract, moving, payments, seats, Max studios and beta", async () => {
    const { faqs } = await import("./model");
    const text = faqs().map((f) => `${f.q} ${f.a}`).join(" ");
    expect(text).toMatch(/no\b.*contract|month to month/i);
    expect(text).toMatch(/move your data for free/i);
    expect(text).toMatch(/running within a day/i);
    expect(text).toMatch(/own Stripe account/i);
    expect(text).toMatch(/no booking commission/i);
    expect(text).toMatch(/no per-seat fees/i);
    expect(text).toMatch(/every plan, Max included, covers one studio/i);
    expect(text).not.toMatch(/unlimited studios|one flat price/i);
    expect(text).toMatch(/beta/i);
    expect(text).toContain(formatUsd(PRICING.max.monthlyCents));
  });
});

describe("/pricing page", () => {
  it("renders every plan and price from the config", async () => {
    const text = visibleText(await renderPage());
    for (const t of TIERS) {
      expect(text).toContain(PRICING[t].name);
      expect(text).toContain(formatUsd(PRICING[t].monthlyCents));
      for (const cap of PULSE_APP_CAPABILITIES[t]) expect(text).toContain(cap);
    }
    expect(text).toContain("Run your studio from your phone with the Pulse app for iPhone");
    expect(text).toContain("Book a demo");
  });

  it("falls back to Book a demo when no price id is configured", async () => {
    const html = await renderPage();
    expect(html).not.toMatch(/Start with (Core|Growth|Max)/);
    expect(html).not.toMatch(/Start \d+-day free trial/);
    expect((html.match(/href="\/demo"/g) ?? []).length).toBeGreaterThanOrEqual(TIERS.length + 2);
  });

  it("renders no not-built-yet item and no unbuilt feature", async () => {
    const text = visibleText(await renderPage());
    for (const item of NOT_BUILT_YET) expect(text).not.toContain(item);
    for (const x of FEATURE_GROUPS.flatMap((g) => g.items).filter((x) => !x.built)) {
      expect(text).not.toContain(x.name);
    }
  });

  it("never says CRM, never names a rival, never quotes a sales note", async () => {
    const html = await renderPage();
    expect(html).not.toMatch(/\bcrm\b/i);
    for (const r of RIVALS) expect(html).not.toMatch(r);
    const text = visibleText(html);
    expect(text).not.toMatch(/How to tell on a call/i);
    for (const t of TIERS) expect(text).not.toContain(PRICING[t].salesTell);
    for (const g of FEATURE_GROUPS) expect(text).not.toContain(g.salesNote);
  });

  it("uses no em dashes", async () => {
    expect(visibleText(await renderPage())).not.toMatch(/[—]/);
  });

  it("shows the R2 line while R2_PER_ORG_LIVE is true", async () => {
    const { R2_LINE } = await import("./model");
    expect(await renderPage()).toContain(R2_LINE);
  });

  it("the billing toggle is a pressed-state button group", async () => {
    const html = await renderPage();
    expect(html).toMatch(/aria-pressed="true"[^>]*>Monthly/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Annual/);
  });

  it("JSON-LD offers match the config", async () => {
    const blocks = jsonLdBlocks(await renderPage());
    const app = blocks.find((b) => b["@type"] === "SoftwareApplication") as {
      name: string;
      applicationCategory: string;
      operatingSystem: string;
      offers: { "@type": string; name: string; price: string; priceCurrency: string }[];
    };
    expect(app.name).toBe("Pulse OS");
    expect(app.applicationCategory).toBe("BusinessApplication");
    expect(app.operatingSystem).toBe("Web");
    expect(app.offers).toHaveLength(TIERS.length);
    app.offers.forEach((o, i) => {
      const t = TIERS[i];
      expect(o["@type"]).toBe("Offer");
      expect(o.name).toBe(PRICING[t].name);
      expect(Number(o.price)).toBe(PRICING[t].monthlyUsd);
      expect(o.priceCurrency).toBe("USD");
    });
    const mobile = blocks.find((b) => b["@type"] === "MobileApplication") as { operatingSystem: string; installUrl: string };
    expect(mobile.operatingSystem).toBe("iOS");
    expect(mobile.installUrl).toMatch(/^https:\/\/apps\.apple\.com\//);
    expect(JSON.stringify(blocks)).not.toMatch(/\bcrm\b/i);
  });

  it("FAQPage JSON-LD repeats the visible FAQ word for word", async () => {
    const { faqs } = await import("./model");
    const html = await renderPage();
    const faq = jsonLdBlocks(html).find((b) => b["@type"] === "FAQPage") as {
      mainEntity: { "@type": string; name: string; acceptedAnswer: { "@type": string; text: string } }[];
    };
    const shown = faqs();
    expect(faq.mainEntity.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(shown.map((f) => [f.q, f.a]));
    const text = visibleText(html);
    for (const q of faq.mainEntity) {
      expect(text).toContain(q.name);
      expect(text).toContain(q.acceptedAnswer.text);
    }
    const org = jsonLdBlocks(html).find((b) => b["@type"] === "Organization");
    expect(org?.["@id"]).toBe("https://studiopulse.tech/#organization");
  });

  it("has keywords, a canonical and a social card", async () => {
    const { metadata } = await import("./page");
    expect(metadata.keywords).toContain("Pulse OS studio operating system");
    expect(metadata.keywords).not.toContain("recording studio management software");
    expect(String(metadata.title)).toContain("Pulse OS and the Pulse app");
    expect(String(metadata.description)).toContain("Founding offer: 14-day free trial, then 50% off your first 3 months");
    expect(String(metadata.description)).toMatch(/Founding offer:/);
    expect(metadata.alternates?.canonical).toBe("/pricing");
    expect(String(metadata.description)).toContain(formatUsd(PRICING.core.monthlyCents));
    const og = readFileSync(join(__dirname, "opengraph-image.tsx"), "utf8");
    expect(og).toMatch(/export \{ default, alt, size, contentType \}/);
  });

  it("is public in middleware and linked from the nav, footer and homepage", () => {
    const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
    expect(read("src/middleware.ts")).toContain('"/pricing"');
    expect(read("src/components/marketing/landing-nav.tsx")).toContain('href: "/pricing"');
    expect(read("src/components/marketing/footer.tsx")).toContain('href: "/pricing"');
    expect(read("src/components/marketing/hero.tsx")).toContain('href="/pricing"');
    expect(read("src/components/marketing/pricing.tsx")).toContain('href="/pricing"');
    expect(read("src/app/page.tsx")).toContain("SITE_KEYWORDS");
  });
});

describe("naming, trial and founding-offer copy", () => {
  it("names Pulse OS and the Pulse app, and uses founding offer language", async () => {
    const { faqs, trialAnswer, planCards } = await import("./model");
    const questions = faqs();
    expect(questions.some((f) => f.q === "Is there a founding offer?")).toBe(true);
    expect(questions.some((f) => f.q === "Is there a launch offer?")).toBe(false);
    const offer = questions.find((f) => f.q === "Is there a founding offer?");
    expect(offer?.a).toMatch(/founding offer/i);
    expect(offer?.a).toContain("50% off");
    expect(offer?.a).toMatch(/the founding offer applies to monthly billing only/);
    expect(offer?.a).not.toMatch(/launch offer/);
    for (const c of planCards()) {
      if (c.launchOffer) {
        expect(c.launchOffer.startsWith("Founding offer:")).toBe(true);
        expect(c.launchOffer).not.toMatch(/Launch offer/);
      }
    }
    const trial = trialAnswer();
    expect(trial).toMatch(/^Yes, 14 days on every plan\./);
    expect(trial).toContain("A card is required to start a free trial.");
    expect(trial).not.toMatch(/The beta is the only exception/);
    expect(questions.some((f) => f.q === "What happens to my beta access?")).toBe(true);
  });

  it("forbids retired product names in visitor-visible marketing copy", () => {
    const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
    const files = [
      "src/app/layout.tsx",
      "src/app/manifest.ts",
      "src/app/pricing/page.tsx",
      "src/app/pricing/model.ts",
      "src/app/mobile/page.tsx",
      "src/app/sign-up/[[...sign-up]]/page.tsx",
      "src/app/preview/page.tsx",
      "src/lib/llms.ts",
      "src/components/marketing/hero.tsx",
      "src/components/marketing/features.tsx",
      "src/components/marketing/pricing.tsx",
      "src/components/marketing/pricing-tiers.ts",
      "src/components/marketing/structured-data.ts",
      "src/components/marketing/mobile-app.tsx",
      "src/components/marketing/download-block.tsx",
      "src/components/marketing/studio-mockup.tsx",
      "src/components/marketing/footer.tsx",
      "src/components/marketing/subscribe-button.tsx",
    ];
    const banned = /Recording Studio Management Software|recording studio management software/;
    const hits: string[] = [];
    for (const f of files) {
      read(f)
        .split("\n")
        .forEach((line, i) => {
          if (banned.test(line)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
          if (/\bCRM\b/.test(line)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
          // "My Studio Pulse" may remain only as the App Store listing name
          // (schema name / badge alt) until Lawrence confirms a change.
          if (/My Studio Pulse/.test(line) && !/name:\s*"My Studio Pulse"/.test(line) && !/\balt=/.test(line)) {
            hits.push(`${f}:${i + 1}: ${line.trim()}`);
          }
        });
    }
    expect(hits).toEqual([]);
  });
});

/* Old plan names in public and sales copy. The studio ENTITY stays: only
   plan labels are matched. */
const COPY_ROOTS = [
  "src/app/pricing",
  "src/app/mypulse",
  "src/components/marketing",
  "src/app/page.tsx",
  "src/app/mobile",
  "src/app/welcome",
];
const OLD_PLAN_COPY: RegExp[] = [
  /\btier:\s*["'](Studio|Pro|Label)["']/,
  /["'](Studio|Pro|Label)["']\s*[|,]\s*["'](Pro|Label)["']/,
  /\b(Studio|Pro|Label) includes everything\b/,
  /\beverything in (Studio|Pro|Label)\b/,
  /\b(Studio|Pro|Label) (plan|plans|tier)\b/,
  /\b(Studio|Pro) and (Pro|Label) plans\b/,
  /\b(Starter|Premium|Enterprise|Basic) (plan|tier)\b/i,
];

function walk(p: string, out: string[]) {
  const full = join(ROOT, p);
  if (statSync(full).isDirectory()) {
    for (const n of readdirSync(full)) walk(join(p, n), out);
  } else if (/\.(ts|tsx)$/.test(p) && !/\.test\.ts$/.test(p)) {
    out.push(p);
  }
  return out;
}

describe("no old plan names in marketing and sales copy", () => {
  const files = COPY_ROOTS.flatMap((r) => walk(r, []));

  it("scans the marketing tree", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("finds no names from the old ladder", () => {
    const hits: string[] = [];
    for (const f of files) {
      readFileSync(join(ROOT, f), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (OLD_PLAN_COPY.some((re) => re.test(line))) hits.push(`${f}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it("finds no CRM in public copy or outbound email", () => {
    const outbound = [...files, ...walk("convex/lib/emailTemplates", []), "src/app/layout.tsx"];
    const hits = outbound.filter((f) => /\bCRM\b/.test(readFileSync(join(ROOT, f), "utf8")));
    expect(hits).toEqual([]);
  });

  it("the patterns catch the old names", () => {
    // Built from parts so this file does not trip convex/noOldPlanKeys.test.ts.
    const [S, P, L] = ["Studio", "Pro", "Label"];
    const samples = [
      `tier: "${P}"`,
      `"${S}" | "${P}"`,
      `${P} includes everything in ${S}.`,
      `${S} and ${L} plans include`,
      `the ${L} ${"plan"}`,
      `Enterprise ${"plan"}`,
    ];
    for (const s of samples) {
      expect(OLD_PLAN_COPY.some((re) => re.test(s)), s).toBe(true);
    }
    for (const s of ["your studio", "Studios cannot see each other", "iPhone 17 Pro on a wooden stand"]) {
      expect(OLD_PLAN_COPY.some((re) => re.test(s)), s).toBe(false);
    }
  });
});

/* Owner decision 2026-11-12: Max is not sold on unlimited studios, one flat
   price for every studio, or its own web address, anywhere a customer reads.
   Rendered surfaces are checked as rendered; the in-app lists and pages that
   need a session are checked as source. */
describe("Max is not sold on many studios or a web address", () => {
  const MAX_CLAIMS = [
    /unlimited studios/i,
    /one flat price/i,
    /every studio you run/i,
    /switch between studios/i,
    /shared across (all your|every) studio/i,
    /web address/i,
    /custom domain/i,
  ];
  const clean = (label: string, text: string) => {
    for (const re of MAX_CLAIMS) expect(text, `${label} matches ${re}`).not.toMatch(re);
  };
  const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

  it("not on the rendered /pricing page or its meta description", async () => {
    const html = await renderPage();
    clean("/pricing", visibleText(html));
    const { metadata } = await import("./page");
    clean("meta description", String(metadata.description));
  });

  it("not in the plan cards, FAQ, access table or app list", async () => {
    const { planCards, faqs } = await import("./model");
    const { accessRows } = await import("@/components/marketing/plan-facts");
    clean("cards", JSON.stringify(planCards()));
    clean("faq", JSON.stringify(faqs()));
    const studios = accessRows().find((r) => r.label === "Studios")!;
    for (const t of TIERS) expect(studios.values[t], t).toBe("One");
    clean("access", JSON.stringify(accessRows()));
    clean("app", JSON.stringify(PULSE_APP_CAPABILITIES));
  });

  it("not in llms.txt", async () => {
    const { llmsTxt, llmsFullTxt } = await import("@/lib/llms");
    clean("llms.txt", llmsTxt());
    clean("llms-full.txt", llmsFullTxt());
  });

  it("not in the in-app upgrade lists, /mypulse, the beta-ending email or site metadata", async () => {
    const { PLAN_TIERS } = await import("@/components/settings/types");
    clean("PLAN_TIERS", JSON.stringify(PLAN_TIERS));
    expect(JSON.stringify(PLAN_TIERS)).not.toMatch(/split sheets/i);
    const panel = read("src/components/settings/pricing-panel.tsx");
    const bullets = panel.slice(panel.indexOf("function tierBullets"), panel.indexOf("function tierPrice"));
    clean("pricing-panel tierBullets", bullets);
    expect(bullets).not.toMatch(/split sheets|a\.studios/i);
    clean("/mypulse", read("src/app/mypulse/page.tsx"));
    const { betaEndingHtml } = await import("@convex/lib/emailTemplates/betaEnding");
    clean("beta ending email", betaEndingHtml({ studioName: "B", daysLeft: 3, endsOnLabel: "Oct 1", chooseUrl: "https://x" }));
    const { SOFTWARE_DESCRIPTION, SITE_KEYWORDS } = await import("@/components/marketing/structured-data");
    clean("structured data", `${SOFTWARE_DESCRIPTION} ${SITE_KEYWORDS.join(" ")}`);
    expect(SITE_KEYWORDS).not.toContain("multi-studio management");
  });

  it("the agency branding screen does not say a custom domain comes with the plan", () => {
    const page = read("src/app/agency/branding/page.tsx");
    expect(page).not.toMatch(/custom domain comes with/i);
    expect(page).not.toMatch(/Available on the Agency tier/);
    expect(page).toMatch(/not available yet/);
  });
});
