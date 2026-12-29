"use client";

import Link from "next/link";
import { HandleSSOCallback } from "@clerk/react";
import { AuthShell } from "@/components/auth/auth-shell";
import { safeRedirect } from "@/components/auth/auth-utils";
import { cx } from "@/components/auth/styles";

const CLERK_ENABLED = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

function readDestination(): string {
  if (typeof window === "undefined") return "/dashboard";
  const params = new URLSearchParams(window.location.search);
  return safeRedirect(params.get("redirect_url"), window.location.origin);
}

function readStudio(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("studio");
}

/* Clerk finishes the OAuth handshake here, then hands control back. With no
   Clerk key the app runs in demo mode and there is nothing to complete. */
export default function SsoCallbackPage() {
  if (!CLERK_ENABLED) {
    return (
      <AuthShell>
        <div>
          <p className={cx("kicker", "mono")}>Pulse · demo mode</p>
          <h2>No sign-in required</h2>
          <p className={cx("sub")}>
            Clerk is not configured, so Pulse is running in demo mode. There is no external
            sign-in to complete.
          </p>
          <Link href="/dashboard" className={cx("primary")}>
            Continue to the dashboard
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <ClerkSsoCallback />
    </AuthShell>
  );
}

function ClerkSsoCallback() {
  return (
    <div>
      <p className={cx("kicker", "mono")}>Pulse OS</p>
      <h2>Completing sign-in...</h2>
      <p className={cx("sub")}>Finishing your sign-in with the provider. One moment.</p>
      <HandleSSOCallback
        navigateToApp={({ session, decorateUrl }) => {
          void session;
          window.location.assign(
            decorateUrl(safeRedirect(readDestination(), window.location.origin)),
          );
        }}
        navigateToSignIn={() => {
          const params = new URLSearchParams();
          params.set("step", "verify");
          const destination = readDestination();
          if (destination !== "/dashboard") params.set("redirect_url", destination);
          const studio = readStudio();
          if (studio) params.set("studio", studio);
          window.location.assign(`/sign-in?${params.toString()}`);
        }}
        navigateToSignUp={() => {
          // Pulse is invite-only; there is no public sign-up.
          window.location.assign("/sign-up");
        }}
      />
    </div>
  );
}