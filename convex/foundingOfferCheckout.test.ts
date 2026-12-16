import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { foundingDiscounts } from "./lib/trialCheckout";
import { PLATFORM_TRIAL_DAYS } from "./lib/pricing";

/* Phase 0 (owner, 2026-12-16): the founding offer stacks with the trial.
   Public checkout opens a 14-day card-required trial and attaches the
   founding coupon (50% off for 3 months) read from STRIPE_FOUNDING_COUPON_ID.
   Stripe is mocked; nothing here talks to Stripe. */

const calls: { checkout: Record<string, unknown>[]; couponsCreated: number } = {
  checkout: [],
  couponsCreated: 0,
};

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
