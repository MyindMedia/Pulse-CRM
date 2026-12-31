"use client";

import Link from "next/link";
import { PulseLogo } from "@/components/brand/pulse-logo";

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

/* New studio owners accept their agency invite and set a password here.
   Open Clerk sign-up is not mounted. Visitors with an emailed invitation
   still open that link. */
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
            <p className="text-sm text-steel">Pulse OS and the Pulse app are available as a 14-day trial. A card is required to start; cancel before the trial ends and you will not be charged. If you already have an emailed invitation, open the link in that email.</p>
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
