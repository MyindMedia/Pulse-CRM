import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/* Phase 0 (owner, 2026-12-16): the founding offer stacks with the trial.
   Pricing copy says "14-day free trial, then 50% off your first 3 months",
   the hero starts the trial at /pricing, and Growth copy says hours only. */

const ROOT = join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const PHRASE = "14-day free trial, then 50% off your first 3 months";

describe("founding offer copy stacks with the trial", () => {
  it("the shared offer phrase is exact", async () => {
    const { OFFER_PHRASE } = await import("./model");
    expect(OFFER_PHRASE).toBe(PHRASE);
  });

  it("plan cards and the FAQ say the founding offer includes the trial", async () => {
    const { planCards, faqs } = await import("./model");
    for (const c of planCards()) {
      expect(c.launchOffer, c.tier).toContain(`Founding offer: ${PHRASE}`);
      expect(c.launchOffer).not.toMatch(/launch offer/i);
    }
    const offer = faqs().find((f) => f.q === "Is there a founding offer?");
    expect(offer?.a).toContain(PHRASE);
    expect(faqs().some((f) => /launch offer/i.test(f.q))).toBe(false);
    const trial = faqs().find((f) => f.q === "Is there a free trial?");
    expect(trial?.a).toMatch(/^Yes, 14 days on every plan\./);
    expect(trial?.a).toContain("founding offer");
  });

  it("the homepage teaser, the /pricing banner and the checkout dialog carry the phrase", async () => {
    const { Pricing } = await import("@/components/marketing/pricing");
    const home = renderToStaticMarkup(createElement(Pricing));
    expect(home).toContain(PHRASE);
    expect(read("src/app/pricing/page.tsx")).toContain("OFFER_PHRASE");
    expect(read("src/app/pricing/page.tsx")).toContain("data-founding-offer");
    expect(read("src/components/marketing/subscribe-button.tsx")).toContain(
      "-day free trial, then ${EARLY_ADOPTER_DISCOUNT_PCT}% off your first ${EARLY_ADOPTER_MONTHS} months",
    );
  });

  it("no pricing copy says the offer replaces the trial", async () => {
    const { faqs, planCards } = await import("./model");
    const all = JSON.stringify([faqs(), planCards()]);
    expect(all).not.toMatch(/instead of (a |the )?(free )?trial|replaces the trial|in place of (a |the )?trial/i);
    expect(all).not.toMatch(/\u2014/);
    expect(all).not.toMatch(/\bCRM\b/);
  });
});

describe("hero primary button", () => {
  it("says Start 14-day free trial and links to /pricing", () => {
    const hero = read("src/components/marketing/hero.tsx");
    const i = hero.lastIndexOf("Start 14-day free trial");
    expect(i).toBeGreaterThan(0);
    expect(hero.slice(Math.max(0, i - 400), i)).toContain('href="/pricing"');
    expect(hero).not.toMatch(/>\s*Get started\s*</);
  });
});

describe("payroll copy is hours only", () => {
  it("the Growth tagline says staff hours for payroll", async () => {
    const { PRICING } = await import("@convex/lib/pricing");
    expect(PRICING.growth.tagline).toBe("Staff hours for payroll and the whole floor.");
  });

  it("public pricing copy does not imply Pulse OS pays staff", async () => {
    const { comparisonGroups, appTiers } = await import("./model");
    const text = JSON.stringify([comparisonGroups(), appTiers()]);
    expect(text).not.toMatch(/engineer payouts|pay people|posting payroll/i);
    for (const f of [
      "src/components/marketing/pricing-tiers.ts",
      "src/components/marketing/faq.tsx",
      "src/components/marketing/structured-data.ts",
      "src/lib/llms.ts",
    ]) {
      // #223 keeps a lookup table whose KEYS are the old pricing strings and
      // whose values are the hours-only wording it prints. A key is never
      // shown, so only the text outside those keys is checked.
      const text = read(f).replace(/"[^"\n]*":\s*"/g, '"_: "');
      expect(text, f).not.toMatch(/engineer payouts/i);
    }
  });
});

describe("self-serve signup", () => {
  it("/sign-up no longer says invite-only and links to the trial on /pricing", () => {
    const page = read("src/app/sign-up/[[...sign-up]]/page.tsx");
    expect(page).not.toMatch(/Invitation required|private beta/);
    expect(page).toContain('href="/pricing"');
    expect(page).toContain("Start 14-day free trial");
    expect(page).not.toMatch(/from "@clerk\/nextjs"/);
  });

  it("/signup redirects to /sign-up", async () => {
    const { isSignupAlias } = await import("@/middleware");
    expect(isSignupAlias("/signup")).toBe(true);
    expect(isSignupAlias("/signup/")).toBe(true);
    expect(isSignupAlias("/sign-up")).toBe(false);
    expect(isSignupAlias("/signups")).toBe(false);
  });
});

describe("hero primary button stays visible through the hero animation", () => {
  const hero = () => read("src/components/marketing/hero.tsx");
  const ctaGroup = () => {
    const src = hero();
    const at = src.indexOf("data-hero-cta");
    expect(at).toBeGreaterThan(-1);
    return src.slice(src.lastIndexOf("<div", at), src.indexOf(">", src.indexOf("className", at)));
  };

  it("the CTA group is not part of the scroll exit fade", () => {
    expect(ctaGroup()).not.toContain("data-hero-exit");
    // The headline and the supporting copy still exit.
    expect(hero().match(/data-hero-exit/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("on md+ screens the CTA group is anchored inside the first viewport of the pinned hero", () => {
    const group = ctaGroup();
    expect(group).toContain("md:absolute");
    expect(group).toContain("md:top-[calc(100dvh-5.5rem)]");
    // Anchored to the section, not the content wrapper.
    expect(hero()).toContain("text-center md:static");
  });
});
