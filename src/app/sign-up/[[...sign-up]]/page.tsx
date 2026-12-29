"use client";

import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { cx } from "@/components/auth/styles";

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

/* New studio owners accept their agency invite and set a password here.
   Open sign-up is disabled - Pulse is invite-only. */
export default function SignUpPage() {
  return (
    <AuthShell invitation>
      {CLERK_ENABLED ? (
        <div>
          <p className={cx("kicker", "mono")}>Pulse OS</p>
          <h2>Invitation required</h2>
          <p className={cx("sub")}>
            New studios join from an emailed invitation. If you have one, open the link in that
            email.
          </p>
          <Link href="/sign-in" className={cx("link")}>
            Already have an account? Sign in
          </Link>
        </div>
      ) : (
        <div>
          <p className={cx("kicker", "mono")}>Pulse · demo mode</p>
          <h2>No sign-up required</h2>
          <p className={cx("sub")}>
            Clerk is not configured. Add your Clerk keys to enable studio accounts - see
            CLERK-SETUP.md.
          </p>
          <Link href="/dashboard" className={cx("primary")}>
            Continue to the dashboard
          </Link>
        </div>
      )}
    </AuthShell>
  );
}