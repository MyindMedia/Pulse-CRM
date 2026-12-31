import {
  PLAN_LIMITS,
  SELLABLE_TIERS,
  EARLY_ADOPTER_MONTHS,
  EARLY_ADOPTER_DISCOUNT_PCT,
  earlyAdopterApplies,
  earlyAdopterPriceCents,
  type TierKey,
} from "@convex/lib/plans";
import { PRICING, formatUsd, PLATFORM_TRIAL_DAYS } from "@convex/lib/pricing";

/* ============================================================
   The public price tiles, DERIVED from convex/lib/pricing.ts (through
   PLAN_LIMITS in convex/lib/plans.ts).

   Name, price, tagline, checkout tier and the founding offer all come from
   the pricing config, and pricing-tiers.test.ts asserts it. The only thing
   written by hand here is the sales copy.
   ============================================================ */

/** Sales bullets per tier. Copy, not configuration: the numbers that back
 *  them (rooms, studios, storage) live in convex/lib/pricing.ts. */
const HIGHLIGHTS: Record<TierKey, string[]> = {
  core: [
    "Online booking with deposits",
    "Kept deposits and no-show fee bills",
    "Clients, bills, payments and reminders",
    "Google Calendar both ways and your own Gmail",
    "Money to your own Stripe, no cut",
  ],
  growth: [
    "Everything in Core",
    "Staff scheduling, time clock and staff hours for payroll",
    "Gear list, cable map and software subscriptions",
    "Packages, memberships and expenses",
    "The assistant",
  ],
  max: [
    "Everything in Growth",
    "Release plans and license records",
    "Unlimited staff and rooms",
    "Your brand on the whole app",
  ],
};

/* Prices are public: the full page is /pricing (src/app/pricing), and the
   homepage shows the plans at a glance. The old PRICING_LIVE switch is gone. */

/** The tile the eye should land on. Middle of a three-rung ladder. */
const FEATURED: TierKey = "growth";

function money(cents: number): string {
  return formatUsd(cents);
}

export type MarketingTier = {
  /** The TierKey checkout is started with. */
  tier: TierKey;
  name: string;
  tagline: string;
  /** Headline price - the intro price while the founding offer is open. */
  price: string;
  cadence: string;
  /** "then $149/mo from month 4" - present only on an intro price, because
   *  quoting the offer without the step-up is how people feel tricked. */
  stepUp: string | null;
  /** Badge copy for the founding offer, or null when it is closed. */
  introBadge: string | null;
  features: string[];
  featured: boolean;
  cta: string;
  /** From PRICING. False on every tier today: multi-studio is not sold. */
  unlimitedStudios: boolean;
};

/** The public price book as the landing page renders it, cheapest first. */
export function marketingTiers(): MarketingTier[] {
  return SELLABLE_TIERS.map((tier) => {
    const limits = PLAN_LIMITS[tier];
    const intro = earlyAdopterApplies(tier, "month");
    const introCents = earlyAdopterPriceCents(tier);
    return {
      tier,
      name: limits.label,
      tagline: limits.tagline,
      price: intro ? money(introCents) : money(limits.priceCents),
      cadence: "/mo",
      stepUp: intro
        ? `then ${money(limits.priceCents)}/mo after the ${EARLY_ADOPTER_MONTHS} discounted months`
        : null,
      introBadge: intro ? `Founding offer: ${OFFER_PHRASE}` : null,
      features: HIGHLIGHTS[tier],
      featured: tier === FEATURED,
      cta: "Subscribe",
      unlimitedStudios: PRICING[tier].unlimitedStudios,
    };
  });
}

/** The stacked founding offer in one sentence: "14-day free trial, then 50%
 *  off your first 3 months" (owner decision, 2026-12-16). Used by the share
 *  cards and the homepage description. Same wording as OFFER_PHRASE in
 *  src/app/pricing/model.ts. */
export const OFFER_PHRASE = `${PLATFORM_TRIAL_DAYS}-day free trial, then ${EARLY_ADOPTER_DISCOUNT_PCT}% off your first ${EARLY_ADOPTER_MONTHS} months`;

/** The entry offer for metadata and share cards, so what a search result or a
 *  shared link promises is what the page shows. While the founding offer is
 *  open: "14-day free trial, then 50% off your first 3 months". */
export function fromPriceLabel(): string {
  const entry = SELLABLE_TIERS[0];
  const full = PLAN_LIMITS[entry].priceCents;
  if (earlyAdopterApplies(entry, "month")) {
    return OFFER_PHRASE;
  }
  return `From ${money(full)}/mo`;
}
