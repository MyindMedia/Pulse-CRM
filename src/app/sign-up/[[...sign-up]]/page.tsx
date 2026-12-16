"use client";

import Link from "next/link";
import { PulseLogo } from "@/components/brand/pulse-logo";

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

/* Self-serve signup (owner decision, 2026-12-16: self-serve checkout stays
   live). New studios start the 14-day trial from /pricing, pay through
   Stripe Checkout, and create their login afterwards on /welcome/activate.
   Studios with an emailed invitation still open that link (/invite/...).
   Clerk's open <SignUp /> is not mounted here: accounts for buyers are
   created after checkout. /signup (no hyphen) redirects here. */
export default function SignUpPage() {
  return (
    <div className="relative grid min-h-dvh place-items-center bg-ink p-6">
      {/* Aurora backdrop - matches /sign-in so the invite explainer sits on
          the same luminous surface. */}
      <div aria-hidden className="app-bloom" />
      <div className="relative flex w-full max-w-md flex-col items-center gap-6">
        <PulseLogo size="lg" asLink={false} />
        {CLERK_ENABLED ? (
          <div className="space-y-3 text-center">
            <p className="overline">Pulse OS</p>
            <h1 className="font-grotesk text-2xl font-bold text-bone">Start with Pulse OS</h1>
            <p className="text-sm text-steel">Start a 14-day free trial of Pulse OS. Pick a plan, add a card at checkout, and create your login right after. Founding offer on monthly plans: 14-day free trial, then 50% off your first 3 months. If you already have an emailed invitation, open the link in that email.</p>
            <Link href="/pricing" className="inline-block rounded-chrome bg-gold px-6 py-2.5 text-sm font-semibold text-gold-ink hover:bg-gold-bright">Start 14-day free trial</Link>
            <br />
            <Link href="/sign-in" className="inline-block text-sm font-medium text-gold hover:underline">Already have an account? Sign in</Link>
          </div>
        ) : (
          <div className="space-y-3 text-center">
            <p className="overline">Pulse · demo mode</p>
            <h1 className="font-grotesk text-2xl font-bold text-bone">No sign-up required</h1>
            <p className="text-sm text-steel">
              Clerk is not configured. Add your Clerk keys to enable studio accounts - see
              CLERK-SETUP.md.
            </p>
            <Link
              href="/dashboard"
              className="inline-block text-sm font-medium text-gold hover:underline"
            >
              Continue to the dashboard
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
