"use client";

import { useEffect } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AuthShell } from "@/components/auth/auth-shell";
import { cx } from "@/components/auth/styles";
import { wipeBootSnapshots } from "@/lib/boot-snapshot";

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

// Loaded only when Clerk is configured, so demo mode never pulls in Clerk.
const CustomSignIn = dynamic(
  () => import("@/components/auth/sign-in-flow").then((mod) => mod.CustomSignIn),
  {
    ssr: false,
    loading: () => (
      <div aria-hidden>
        <p className={cx("kicker", "mono")}>Pulse OS</p>
        <h2>Sign in</h2>
        <p className={cx("sub")}>Loading sign-in...</p>
      </div>
    ),
  },
);

/* Studio owners sign in here once Clerk is configured. With no Clerk key
   the app runs in demo mode and no sign-in is required. */
export default function SignInPage() {
  // Reaching sign-in means no one is signed in on this browser (or the
  // session ended elsewhere): drop any cached dashboard and theme.
  useEffect(() => {
    if (CLERK_ENABLED) wipeBootSnapshots();
  }, []);

  if (CLERK_ENABLED) {
    return (
      <AuthShell>
        <CustomSignIn />
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div>
        <p className={cx("kicker", "mono")}>Pulse · demo mode</p>
        <h2>No sign-in required</h2>
        <p className={cx("sub")}>
          Clerk is not configured, so Pulse is running in demo mode. Add your Clerk keys to
          enable real studio logins - see CLERK-SETUP.md.
        </p>
        <Link href="/dashboard" className={cx("primary")}>
          Continue to the dashboard
        </Link>
      </div>
    </AuthShell>
  );
}