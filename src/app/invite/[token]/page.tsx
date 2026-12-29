"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useAction } from "convex/react";
import { useSignIn } from "@clerk/nextjs";
import { api } from "@convex/_generated/api";
import { AuthShell } from "@/components/auth/auth-shell";
import { cx } from "@/components/auth/styles";

export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();

  // useParams may return null during prerendering (Pages Router compat); guard it.
  const token = params?.token ?? "";

  // Convex: public query - no auth required
  const invite = useQuery(api.invites.lookupByToken, token ? { token } : "skip");
  const accept = useAction(api.invites.accept);

  // Clerk v7 Signals API: { signIn: SignInFutureResource, errors, fetchStatus }
  // No isLoaded / setActive - finalize() establishes the session.
  const { signIn } = useSignIn();

  // name is seeded from invite.ownerName when the invite loads, then becomes
  // freely editable. We track whether the user has edited so we never clobber
  // a typed value with a re-delivered Convex result.
  const suggestedName = invite?.state === "valid" ? (invite.ownerName ?? "") : "";
  const [nameOverride, setNameOverride] = React.useState<string | null>(null);
  const name = nameOverride ?? suggestedName;

  // Phone is seeded from any pre-filled invite value, then freely editable.
  const suggestedPhone = invite?.state === "valid" ? (invite.phone ?? "") : "";
  const [phoneOverride, setPhoneOverride] = React.useState<string | null>(null);
  const phone = phoneOverride ?? suggestedPhone;
  const phoneDigits = phone.replace(/\D/g, "").length;

  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !signIn || invite?.state !== "valid") return;
    setErr("");
    setBusy(true);
    try {
      const res = await accept({ token, name: name.trim(), password, phone: phone.trim() });
      if (!res.ok) {
        const msg: Record<string, string> = {
          exists: "You already have a Pulse account. Please sign in.",
          phone_exists:
            "That cell number is already on another Pulse account. Enter a different number and try again.",
          expired: "This invite has expired. Ask your admin to resend it.",
          invalid: "This invite link is no longer valid. Ask your admin to resend it.",
          not_configured: "Sign-up isn’t configured yet. Please contact your admin.",
        };
        // For Clerk validation failures (e.g. a weak password) surface the real,
        // actionable reason instead of a generic dead-end.
        setErr(
          msg[res.reason] ??
            (res.reason === "clerk_error" && res.detail
              ? res.detail
              : "This invitation could not be completed. Ask your admin to resend it."),
        );
        return;
      }
      // Establish a browser session using the Clerk v7 Signals password flow.
      await signIn.password({ identifier: res.email, password });
      if (signIn.status === "complete") {
        // Owners set up their studio (logo, info, first room); invited staff
        // get a lighter onboarding (photo + availability). Route accordingly.
        const dest = res.role && res.role !== "owner" ? "/welcome-team" : "/welcome";
        // finalize() sets the active session; navigate callback receives a
        // decorated URL for Safari ITP cookie refresh.
        await signIn.finalize({
          navigate: ({ decorateUrl }) => {
            router.push(decorateUrl(dest));
          },
        });
      } else {
        // Unexpected MFA / second-factor step; fall back to sign-in page.
        router.push("/sign-in");
      }
    } catch {
      setErr("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell invitation>
      {token !== "" && invite === undefined && (
        <div>
          <p className={cx("kicker", "mono")}>Pulse OS</p>
          <h2>Invitation</h2>
          <p className={cx("sub")}>Loading your invitation&hellip;</p>
        </div>
      )}

      {(token === "" || (invite && invite.state !== "valid")) && (
        <div>
          <p className={cx("kicker", "mono")}>Pulse OS</p>
          <h2>
            {invite?.state === "accepted"
              ? "Already claimed"
              : invite?.state === "expired"
                ? "Invitation expired"
                : "Invalid invitation"}
          </h2>
          <p className={cx("sub")}>
            {invite?.state === "accepted"
              ? "This invitation has already been used. Sign in to continue."
              : "This link is no longer valid. Ask your administrator to resend your invite."}
          </p>
          <Link href="/sign-in" className={cx("link")}>
            Go to sign in
          </Link>
        </div>
      )}

      {invite?.state === "valid" && (
        <form onSubmit={submit}>
          <p className={cx("kicker", "mono")}>Pulse OS</p>
          <h2>Create your account</h2>
          <p className={cx("sub")}>
            Joining <strong>{invite.studioName}</strong> as{" "}
            {(invite.role ?? "owner")
              .split("_")
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(" ")}
            . You&apos;ve been invited to Pulse OS. Set a password to finish.
          </p>

          <div className={cx("field")}>
            <label className={cx("label")} htmlFor="invite-email">
              Email
            </label>
            <div className={cx("password-wrap")}>
              <input
                id="invite-email"
                className={cx("text-input")}
                value={invite.email}
                readOnly
                disabled
              />
              <button type="button" disabled aria-hidden="true" tabIndex={-1}>
                locked
              </button>
            </div>
          </div>

          <div className={cx("field")}>
            <label className={cx("label")} htmlFor="invite-name">
              Full name
            </label>
            <input
              id="invite-name"
              className={cx("text-input")}
              value={name}
              onChange={(e) => setNameOverride(e.target.value)}
              placeholder="Jordan Rivera"
            />
          </div>

          <div className={cx("field")}>
            <label className={cx("label")} htmlFor="invite-phone">
              Cell phone
            </label>
            <input
              id="invite-phone"
              className={cx("text-input")}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhoneOverride(e.target.value)}
              placeholder="(404) 555-0134"
            />
            <p className={cx("note")}>
              Your studio keeps this on file for scheduling and text updates.
            </p>
          </div>

          <div className={cx("field")}>
            <label className={cx("label")} htmlFor="invite-password">
              Password
            </label>
            <div className={cx("password-wrap")}>
              <input
                id="invite-password"
                className={cx("text-input")}
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? "Hide password" : "Show password"}
                aria-controls="invite-password"
              >
                {show ? "hide" : "show"}
              </button>
            </div>
            <p className={cx("note")}>
              At least 8 characters. Avoid common or reused passwords - use a few words or a
              passphrase.
            </p>
          </div>

          <div className={cx("error-slot")} role="alert">
            {err && <p className={cx("alert")}>{err}</p>}
          </div>

          <button
            type="submit"
            className={cx("primary")}
            disabled={busy || password.length < 8 || name.trim().length < 2 || phoneDigits < 10}
          >
            {busy ? "Creating account..." : "Create account & enter Pulse"}
          </button>

          <p className={cx("note")}>
            By continuing you agree to the{" "}
            <Link href="/legal" className={cx("link")}>
              Terms
            </Link>{" "}
            &amp;{" "}
            <Link href="/legal" className={cx("link")}>
              Privacy Policy
            </Link>
            .
          </p>
          <p className={cx("note")}>Secured by Pulse &middot; powered by Clerk</p>
          <div id="clerk-captcha" />
        </form>
      )}
    </AuthShell>
  );
}