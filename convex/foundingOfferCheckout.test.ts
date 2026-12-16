import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { clearFoundingDiscountCache, foundingDiscounts } from "./lib/trialCheckout";
import { PLATFORM_TRIAL_DAYS } from "./lib/pricing";

/* Phase 0 (owner, 2026-12-16): the founding offer stacks with the trial.
   Public checkout opens a 14-day card-required trial and attaches the
   founding coupon (50% off for 3 months) read from STRIPE_FOUNDING_COUPON_ID.
   Stripe is mocked; nothing here talks to Stripe. */

const calls: {
  checkout: Record<string, unknown>[];
  couponsCreated: number;
  couponLookups: string[];
  promoLookups: Record<string, unknown>[];
} = {
  checkout: [],
  couponsCreated: 0,
  couponLookups: [],
  promoLookups: [],
};

// Coupons that exist in the mocked Stripe account, and active promotion codes by code.
const coupons = new Set(["founding_50_3mo", "AbC123xy"]);
const promoCodes: Record<string, string> = { FOUNDING50: "promo_founding50" };

vi.mock("./lib/stripe", async (orig) => {
  const real = await orig<typeof import("./lib/stripe")>();
  return {
    ...real,
    stripeClient: () => ({
      coupons: {
        create: async () => {
          calls.couponsCreated += 1;
          return { id: "co_created" };
        },
        retrieve: async (id: string) => {
          calls.couponLookups.push(id);
          if (!coupons.has(id)) {
            throw Object.assign(new Error(`No such coupon: '${id}'`), {
              code: "resource_missing",
              statusCode: 404,
            });
          }
          return { id, valid: true };
        },
      },
      promotionCodes: {
        list: async (params: { code: string; active: boolean; limit: number }) => {
          calls.promoLookups.push(params);
          const id = params.active ? promoCodes[params.code] : undefined;
          return { data: id ? [{ id }] : [] };
        },
      },
      checkout: {
        sessions: {
          create: async (params: Record<string, unknown>) => {
            calls.checkout.push(params);
            return { id: `cs_${calls.checkout.length}`, url: `https://checkout.stripe.test/${calls.checkout.length}` };
          },
        },
      },
    }),
  };
});

type Params = {
  mode: string;
  payment_method_collection: string;
  discounts?: ({ coupon: string } | { promotion_code: string })[];
  subscription_data: { trial_period_days?: number };
  allow_promotion_codes?: boolean;
};

beforeEach(() => {
  calls.checkout.length = 0;
  calls.couponsCreated = 0;
  calls.couponLookups.length = 0;
  calls.promoLookups.length = 0;
  clearFoundingDiscountCache();
  for (const tier of ["CORE", "GROWTH", "MAX"])
    for (const i of ["MONTHLY", "ANNUAL"]) vi.stubEnv(`STRIPE_PRICE_${tier}_${i}`, `price_${tier}_${i}`);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://studiopulse.tech");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("founding offer discount id", () => {
  it("reads a coupon id, a promotion code id, and treats blank as unset", () => {
    expect(foundingDiscounts("founding_50_3mo")).toEqual([{ coupon: "founding_50_3mo" }]);
    expect(foundingDiscounts(" promo_123 ")).toEqual([{ promotion_code: "promo_123" }]);
    expect(foundingDiscounts(undefined)).toBeUndefined();
    expect(foundingDiscounts("")).toBeUndefined();
    expect(foundingDiscounts("   ")).toBeUndefined();
  });
});

describe("public self-serve checkout", () => {
  it("monthly: 14-day trial plus the founding coupon from the env var", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "founding_50_3mo");
    const t = convexTest(schema);
    const r = await t.action(api.billing.beginPublicCheckout, { tier: "growth", interval: "month" });
    expect(r.checkoutUrl).toContain("checkout.stripe.test");
    expect(r.earlyAdopter).toBe(true);
    const p = calls.checkout[0] as Params;
    expect(p.mode).toBe("subscription");
    expect(p.payment_method_collection).toBe("always");
    expect(PLATFORM_TRIAL_DAYS).toBe(14);
    expect(p.subscription_data.trial_period_days).toBe(14);
    expect(p.discounts).toEqual([{ coupon: "founding_50_3mo" }]);
    expect(p.allow_promotion_codes).toBeUndefined();
    // Checkout never creates a coupon in Stripe.
    expect(calls.couponsCreated).toBe(0);
  });

  it("accepts a promotion code id in the same env var", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "promo_founding");
    const t = convexTest(schema);
    await t.action(api.billing.beginPublicCheckout, { tier: "core", interval: "month" });
    expect((calls.checkout[0] as Params).discounts).toEqual([{ promotion_code: "promo_founding" }]);
  });

  it("yearly: 14-day trial and no founding discount (monthly only)", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "founding_50_3mo");
    const t = convexTest(schema);
    const r = await t.action(api.billing.beginPublicCheckout, { tier: "max", interval: "year" });
    expect(r.earlyAdopter).toBe(false);
    const p = calls.checkout[0] as Params;
    expect(p.subscription_data.trial_period_days).toBe(14);
    expect(p.discounts).toBeUndefined();
  });

  it("degrades gracefully when the env var is unset: checkout opens with the trial, no discount", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = convexTest(schema);
    const r = await t.action(api.billing.beginPublicCheckout, { tier: "growth", interval: "month" });
    expect(r.checkoutUrl).toContain("checkout.stripe.test");
    expect(r.earlyAdopter).toBe(false);
    const p = calls.checkout[0] as Params;
    expect(p.subscription_data.trial_period_days).toBe(14);
    expect(p.payment_method_collection).toBe("always");
    expect(p.discounts).toBeUndefined();
    expect(calls.couponsCreated).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("STRIPE_FOUNDING_COUPON_ID"));
  });
});

describe("customer-facing promotion code in STRIPE_FOUNDING_COUPON_ID", () => {
  it("looks up a code such as FOUNDING50 and sends its promotion code id", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "FOUNDING50");
    const t = convexTest(schema);
    const r = await t.action(api.billing.beginPublicCheckout, { tier: "growth", interval: "month" });
    expect(r.earlyAdopter).toBe(true);
    const p = calls.checkout[0] as Params;
    expect(p.subscription_data.trial_period_days).toBe(14);
    expect(p.discounts).toEqual([{ promotion_code: "promo_founding50" }]);
    expect(calls.couponLookups).toEqual(["FOUNDING50"]);
    expect(calls.promoLookups).toEqual([{ code: "FOUNDING50", active: true, limit: 1 }]);
    expect(calls.couponsCreated).toBe(0);
  });

  it("caches the lookup, so a second checkout does not call Stripe again", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "FOUNDING50");
    const t = convexTest(schema);
    await t.action(api.billing.beginPublicCheckout, { tier: "growth", interval: "month" });
    await t.action(api.billing.beginPublicCheckout, { tier: "core", interval: "month" });
    expect(calls.checkout).toHaveLength(2);
    expect((calls.checkout[1] as Params).discounts).toEqual([{ promotion_code: "promo_founding50" }]);
    expect(calls.couponLookups).toHaveLength(1);
    expect(calls.promoLookups).toHaveLength(1);
  });

  it("a coupon id is used as a coupon, with no promotion code lookup", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "AbC123xy");
    const t = convexTest(schema);
    await t.action(api.billing.beginPublicCheckout, { tier: "growth", interval: "month" });
    expect((calls.checkout[0] as Params).discounts).toEqual([{ coupon: "AbC123xy" }]);
    expect(calls.promoLookups).toHaveLength(0);
  });

  it("falls back to trial only, with a warning, when the code is not found", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "NOTACODE");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = convexTest(schema);
    const r = await t.action(api.billing.beginPublicCheckout, { tier: "growth", interval: "month" });
    expect(r.checkoutUrl).toContain("checkout.stripe.test");
    expect(r.earlyAdopter).toBe(false);
    const p = calls.checkout[0] as Params;
    expect(p.subscription_data.trial_period_days).toBe(14);
    expect(p.discounts).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("neither a coupon id nor an active promotion code"));
  });
});

describe("one trial and founding offer per email", () => {
  it("an email whose earlier signup checkout completed gets no trial and no coupon", async () => {
    vi.stubEnv("STRIPE_FOUNDING_COUPON_ID", "founding_50_3mo");
    const t = convexTest(schema);
    await t.action(api.billing.beginPublicCheckout, {
      tier: "growth", interval: "month", email: "Ana@Studio.com", studioName: "Blue Room",
    });
    const first = calls.checkout[0] as Params;
    expect(first.subscription_data.trial_period_days).toBe(14);
    expect(first.discounts).toEqual([{ coupon: "founding_50_3mo" }]);

    // The first checkout completed: its lead is converted.
    await t.run(async (ctx) => {
      for (const lead of await ctx.db.query("signupLeads").collect()) {
        await ctx.db.patch(lead._id, { status: "converted", convertedAt: Date.now() });
      }
    });

    await t.action(api.billing.beginPublicCheckout, {
      tier: "growth", interval: "month", email: "ana@studio.com", studioName: "Blue Room",
    });
    const again = calls.checkout[1] as Params;
    expect(again.subscription_data.trial_period_days).toBeUndefined();
    expect(again.discounts).toBeUndefined();

    // A different email still gets the trial and the founding offer.
    await t.action(api.billing.beginPublicCheckout, {
      tier: "growth", interval: "month", email: "other@studio.com", studioName: "Other Room",
    });
    const other = calls.checkout[2] as Params;
    expect(other.subscription_data.trial_period_days).toBe(14);
    expect(other.discounts).toEqual([{ coupon: "founding_50_3mo" }]);
  });
});
