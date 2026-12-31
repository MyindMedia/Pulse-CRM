"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useAuth, useSignIn } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { cx } from "./styles";
import { OtpInput, normalizeOtp, type OtpPhase } from "./otp-input";
import {
  authErrorCopy,
  classifyAuthError,
  isSmsEnabled,
  normalizePhone,
  safeRedirect,
} from "./auth-utils";

/* ------------------------------------------------------------------ */
/* Plain types shared by the presentational view and the Clerk wiring  */
/* ------------------------------------------------------------------ */

export type SignInChannel = "email" | "phone";

export type SignInStage =
  | "identifier"
  | "code"
  | "second-factor"
  | "incomplete"
  | "approved"
  | "success"
  | "error";

export type SecondFactorStrategy = "email_code" | "phone_code" | "totp" | "backup_code";

export interface SecondFactorOption {
  strategy: SecondFactorStrategy;
  label: string;
  safeIdentifier?: string;
  /** emailAddressId or phoneNumberId for code-based factors. */
  factorId?: string;
}

export interface SignInViewState {
  stage: SignInStage;
  channel: SignInChannel;
  emailDraft: string;
  phoneDraft: string;
  countryCode: string;
  identifier: string;
  otpValue: string;
  otpPhase: OtpPhase;
  otpMessage?: string;
  otpError?: string;
  alert?: string;
  busy: boolean;
  resendSecondsLeft: number;
  secondFactors: SecondFactorOption[];
  selectedFactor: SecondFactorOption | null;
  secondValue: string;
  secondPhase: OtpPhase;
  secondError?: string;
  incompleteMessage?: string;
  oauthBusy: boolean;
  destination: string;
  studio: string | null;
  smsEnabled: boolean;
  passwordMode: boolean;
  passwordDraft: string;
}

export interface SignInViewActions {
  onChannelChange: (channel: SignInChannel) => void;
  onEmailChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onCountryChange: (value: string) => void;
  onSubmitIdentifier: () => void;
  onOtpChange: (code: string) => void;
  onVerifyOtp: () => void;
  onResend: () => void;
  onChangeIdentifier: () => void;
  onSelectFactor: (strategy: SecondFactorStrategy) => void;
  onSecondChange: (value: string) => void;
  onVerifySecond: () => void;
  onResendSecond: () => void;
  onTogglePassword: () => void;
  onPasswordChange: (value: string) => void;
  onSubmitPassword: () => void;
  onOAuth: (provider: "oauth_google" | "oauth_apple") => void;
  onStartOver: () => void;
}

export type SignInViewProps = SignInViewState & SignInViewActions;

const COUNTRY_OPTIONS: Array<{ code: string; label: string }> = [
  { code: "+1", label: "US +1" },
  { code: "+44", label: "UK +44" },
  { code: "+33", label: "FR +33" },
  { code: "+49", label: "DE +49" },
  { code: "+34", label: "ES +34" },
  { code: "+39", label: "IT +39" },
  { code: "+353", label: "IE +353" },
  { code: "+61", label: "AU +61" },
];

const RESEND_COOLDOWN_SECONDS = 30;

/* Direction tracking for the step-change reveals (spec 6). Presentation only:
   no logic, handlers, state, timers, or Clerk calls are touched. SignInView is
   called directly as a plain function in the tests, so no hooks may be used
   here; a module-level rank comparison drives the data-dir attribute instead
   (the repo renders without StrictMode, so the render-phase mutation is not
   double-invoked). */
const STAGE_RANK: Record<SignInStage, number> = {
  identifier: 0,
  code: 1,
  "second-factor": 2,
  incomplete: 3,
  error: 3,
  approved: 3,
  success: 3,
};

let lastStage: SignInStage | null = null;

function stepDirection(stage: SignInStage): "forward" | "back" {
  const direction =
    lastStage === null || STAGE_RANK[stage] >= STAGE_RANK[lastStage]
      ? "forward"
      : "back";
  lastStage = stage;
  return direction;
}

/* ------------------------------------------------------------------ */
/* Presentational view (no Clerk imports, testable in isolation)       */
/* ------------------------------------------------------------------ */

export function SignInView(props: SignInViewProps) {
  const {
    stage,
    channel,
    emailDraft,
    phoneDraft,
    countryCode,
    identifier,
    otpValue,
    otpPhase,
    otpMessage,
    otpError,
    alert,
    busy,
    resendSecondsLeft,
    secondFactors,
    selectedFactor,
    secondValue,
    secondPhase,
    secondError,
    incompleteMessage,
    oauthBusy,
    smsEnabled,
    passwordMode,
    passwordDraft,
    onChannelChange,
    onEmailChange,
    onPhoneChange,
    onCountryChange,
    onSubmitIdentifier,
    onOtpChange,
    onVerifyOtp,
    onResend,
    onChangeIdentifier,
    onSelectFactor,
    onSecondChange,
    onVerifySecond,
    onResendSecond,
    onTogglePassword,
    onPasswordChange,
    onSubmitPassword,
    onOAuth,
    onStartOver,
  } = props;

  const stepDir = stepDirection(stage);

  if (stage === "identifier") {
    return (
      <div key={stage} className={cx("step-enter")} data-dir={stepDir}>
        <div className={cx("boot-g1")}>
          <div className={cx("form-head-row")}>
            <h2>Sign in</h2>
            <span className={cx("status-pill", "mono")} data-state="ready">
              <span className={cx("pl-led")} aria-hidden="true" />
              <span>Auth ready</span>
            </span>
          </div>
          <div className={cx("pl-bar")} aria-hidden="true" />
          <p className={cx("sub")}>Sign in to Pulse OS with a one-time code.</p>
        </div>

        {smsEnabled ? (
          <div className={cx("channels", "boot-g2")} role="tablist" aria-label="Sign-in channel">
            <button
              type="button"
              role="tab"
              aria-selected={channel === "email"}
              className={cx("channel")}
              onClick={() => onChannelChange("email")}
            >
              {channel === "email" ? (
                <span className={cx("pl-led")} aria-hidden="true" />
              ) : null}
              Email
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={channel === "phone"}
              className={cx("channel")}
              onClick={() => onChannelChange("phone")}
            >
              {channel === "phone" ? (
                <span className={cx("pl-led")} aria-hidden="true" />
              ) : null}
              Text message
            </button>
          </div>
        ) : null}

        {passwordMode ? (
          <form
            key="password-form"
            className={cx("password-swap", "boot-g3")}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmitPassword();
            }}
            noValidate
          >
            {channel === "email" ? (
              <div key="email-field" className={cx("field", "channel-swap")}>
                <label htmlFor="pulse-signin-password-email">Email</label>
                <input
                  id="pulse-signin-password-email"
                  className={cx("text-input")}
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="you@studio.com"
                  value={emailDraft}
                  onChange={(event) => onEmailChange(event.target.value)}
                />
              </div>
            ) : (
              <div key="phone-field" className={cx("field", "channel-swap")}>
                <label htmlFor="pulse-signin-password-phone">Phone number</label>
                <div className={cx("phone-row")}>
                  <select
                    aria-label="Country code"
                    value={countryCode}
                    onChange={(event) => onCountryChange(event.target.value)}
                  >
                    {COUNTRY_OPTIONS.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <input
                    id="pulse-signin-password-phone"
                    className={cx("text-input")}
                    type="tel"
                    autoComplete="tel-national"
                    inputMode="tel"
                    placeholder="Phone number"
                    value={phoneDraft}
                    onChange={(event) => onPhoneChange(event.target.value)}
                  />
                </div>
              </div>
            )}
            <div className={cx("field")}>
              <label htmlFor="pulse-signin-password">Password</label>
              <input
                id="pulse-signin-password"
                className={cx("text-input")}
                type="password"
                autoComplete="current-password"
                placeholder="Password"
                value={passwordDraft}
                onChange={(event) => onPasswordChange(event.target.value)}
              />
            </div>
            {alert ? (
              <div className={cx("error-slot")}>
                <p className={cx("alert")} role="alert">
                  {alert}
                </p>
              </div>
            ) : null}
            <button type="submit" className={cx("primary")} disabled={busy}>
              {busy ? "Signing in..." : "Sign in"}
            </button>
            <div className={cx("actions", "boot-g4")}>
              <button type="button" className={cx("link")} onClick={onTogglePassword}>
                Use a one-time code instead
              </button>
            </div>
          </form>
        ) : (
        <form
          key="code-form"
          className={cx("password-swap", "boot-g3")}
          onSubmit={(event) => {
            event.preventDefault();
            onSubmitIdentifier();
          }}
          noValidate
        >
          {channel === "email" ? (
            <div key="email-field" className={cx("field", "channel-swap")}>
              <label htmlFor="pulse-signin-email">Email</label>
              <input
                id="pulse-signin-email"
                className={cx("text-input")}
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@studio.com"
                value={emailDraft}
                onChange={(event) => onEmailChange(event.target.value)}
              />
            </div>
          ) : (
            <div key="phone-field" className={cx("field", "channel-swap")}>
              <label htmlFor="pulse-signin-phone">Phone number</label>
              <div className={cx("phone-row")}>
                <select
                  aria-label="Country code"
                  value={countryCode}
                  onChange={(event) => onCountryChange(event.target.value)}
                >
                  {COUNTRY_OPTIONS.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <input
                  id="pulse-signin-phone"
                  className={cx("text-input")}
                  type="tel"
                  autoComplete="tel-national"
                  inputMode="tel"
                  placeholder="Phone number"
                  value={phoneDraft}
                  onChange={(event) => onPhoneChange(event.target.value)}
                />
              </div>
            </div>
          )}

          {alert ? (
            <div className={cx("error-slot")}>
              <p className={cx("alert")} role="alert">
                {alert}
              </p>
            </div>
          ) : null}

          <button type="submit" className={cx("primary")} disabled={busy}>
            {busy ? "Sending code..." : "Continue"}
          </button>
        </form>
        )}

        {!passwordMode ? (
          <div className={cx("actions", "boot-g4")}>
            <button type="button" className={cx("link")} onClick={onTogglePassword}>
              Use password instead
            </button>
          </div>
        ) : null}

        <div className={cx("boot-g4")}>
        <p className={cx("divider")}>or</p>
        <div className={cx("oauth-row")}>
          <button
            type="button"
            className={cx("secondary")}
            disabled={oauthBusy || busy}
            onClick={() => onOAuth("oauth_google")}
          >
            Continue with Google
          </button>
          <button
            type="button"
            className={cx("secondary")}
            disabled={oauthBusy || busy}
            onClick={() => onOAuth("oauth_apple")}
          >
            Continue with Apple
          </button>
        </div>

        <p className={cx("note")}>
          Use the same account on Pulse OS and the Pulse app. New to Pulse OS? Open the
          invitation from your studio or start a 14-day free trial.
        </p>
        </div>
      </div>
    );
  }

  if (stage === "code") {
    const isPhone = channel === "phone";
    return (
      <div key={stage} className={cx("step-enter")} data-dir={stepDir}>
        <div className={cx("form-head-row")}>
          <h2>{isPhone ? "Check your phone" : "Check your email"}</h2>
          <span
            className={cx("status-pill", "mono")}
            data-state={
              otpPhase === "success"
                ? "verified"
                : busy || otpPhase === "verifying"
                  ? "verifying"
                  : "sent"
            }
          >
            <span className={cx("pl-led")} aria-hidden="true" />
            <span>
              {otpPhase === "success"
                ? "Verified"
                : busy || otpPhase === "verifying"
                  ? "Verifying"
                  : "Code sent"}
            </span>
          </span>
        </div>
        <div className={cx("pl-bar")} aria-hidden="true" />
        <p className={cx("sub")}>
          {isPhone
            ? `Enter the 6-digit code we texted to ${identifier}.`
            : `Enter the 6-digit code we emailed to ${identifier}.`}
        </p>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            onVerifyOtp();
          }}
        >
          <OtpInput
            value={otpValue}
            phase={otpPhase}
            onChange={onOtpChange}
            message={otpMessage}
            error={otpError}
          />
          {alert ? (
            <div className={cx("error-slot")}>
              <p className={cx("alert")} role="alert">
                {alert}
              </p>
            </div>
          ) : null}
          <button
            type="submit"
            className={cx("primary")}
            disabled={otpPhase === "verifying" || otpPhase === "approved" || otpPhase === "success"}
          >
            Verify code
          </button>
        </form>

        <div className={cx("actions", "boot-g4")}>
          <button
            type="button"
            className={cx("link")}
            disabled={otpPhase === "approved" || otpPhase === "success"}
            onClick={onChangeIdentifier}
          >
            {isPhone ? "Change phone number" : "Change email"}
          </button>
          <button
            type="button"
            className={cx("link", "resend-slot")}
            disabled={
              resendSecondsLeft > 0 ||
              busy ||
              otpPhase === "approved" ||
              otpPhase === "success"
            }
            onClick={onResend}
          >
            {resendSecondsLeft > 0 ? `Resend code in ${resendSecondsLeft}s` : "Resend code"}
          </button>
        </div>
      </div>
    );
  }

  if (stage === "second-factor") {
    const isBackup = selectedFactor?.strategy === "backup_code";
    return (
      <div key={stage} className={cx("step-enter")} data-dir={stepDir}>
        <div className={cx("form-head-row")}>
          <h2>One more step</h2>
          <span
            className={cx("status-pill", "mono")}
            data-state={
              secondPhase === "success"
                ? "verified"
                : busy || secondPhase === "verifying"
                  ? "verifying"
                  : "sent"
            }
          >
            <span className={cx("pl-led")} aria-hidden="true" />
            <span>
              {secondPhase === "success"
                ? "Verified"
                : busy || secondPhase === "verifying"
                  ? "Verifying"
                  : "Code sent"}
            </span>
          </span>
        </div>
        <div className={cx("pl-bar")} aria-hidden="true" />
        <p className={cx("sub")}>
          {selectedFactor
            ? selectedFactor.safeIdentifier
              ? `Verify with ${selectedFactor.label} (${selectedFactor.safeIdentifier}).`
              : `Verify with ${selectedFactor.label}.`
            : "Choose how to verify it's you."}
        </p>

        {secondFactors.length > 1 ? (
          <div className={cx("channels")} role="tablist" aria-label="Verification method">
            {secondFactors.map((factor) => (
              <button
                key={factor.strategy}
                type="button"
                role="tab"
                aria-selected={selectedFactor?.strategy === factor.strategy}
                className={cx("channel")}
                onClick={() => onSelectFactor(factor.strategy)}
              >
                {factor.label}
              </button>
            ))}
          </div>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            onVerifySecond();
          }}
        >
          {isBackup ? (
            <div className={cx("field")}>
              <label htmlFor="pulse-signin-backup">Backup code</label>
              <input
                id="pulse-signin-backup"
                className={cx("text-input")}
                autoComplete="one-time-code"
                placeholder="Backup code"
                value={secondValue}
                onChange={(event) => onSecondChange(event.target.value)}
              />
            </div>
          ) : (
            <OtpInput
              value={secondValue}
              phase={secondPhase}
              onChange={onSecondChange}
              error={secondError}
            />
          )}
          {secondError && isBackup ? (
            <div className={cx("error-slot")}>
              <p className={cx("alert")} role="alert">
                {secondError}
              </p>
            </div>
          ) : null}
          <button
            type="submit"
            className={cx("primary")}
            disabled={
              busy ||
              !selectedFactor ||
              secondPhase === "approved" ||
              secondPhase === "success"
            }
          >
            Verify code
          </button>
        </form>

        <div className={cx("actions", "boot-g4")}>
          <button
            type="button"
            className={cx("link")}
            disabled={secondPhase === "approved" || secondPhase === "success"}
            onClick={onStartOver}
          >
            Start over
          </button>
          {selectedFactor && selectedFactor.strategy !== "backup_code" ? (
            <button
              type="button"
              className={cx("link", "resend-slot")}
              disabled={
                resendSecondsLeft > 0 ||
                busy ||
                secondPhase === "approved" ||
                secondPhase === "success"
              }
              onClick={onResendSecond}
            >
              {resendSecondsLeft > 0 ? `Resend code in ${resendSecondsLeft}s` : "Resend code"}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (stage === "incomplete" || stage === "error") {
    return (
      <div key={stage} className={cx("step-enter")} data-dir={stepDir}>
        <div className={cx("form-head-row")}>
          <h2>{stage === "error" ? "Sign-in problem" : "Almost there"}</h2>
          <span className={cx("status-pill", "mono")} data-state="ready">
            <span className={cx("pl-led")} aria-hidden="true" />
            <span>Action needed</span>
          </span>
        </div>
        <div className={cx("pl-bar")} aria-hidden="true" />
        <p className={cx("sub")}>
          {stage === "error"
            ? (incompleteMessage ?? "We couldn't finish signing you in.")
            : (incompleteMessage ??
              "This sign-in needs another step we can't complete here.")}
        </p>
        {alert ? (
          <div className={cx("error-slot")}>
            <p className={cx("alert")} role="alert">
              {alert}
            </p>
          </div>
        ) : null}
        <button type="button" className={cx("primary")} onClick={onStartOver}>
          Start over
        </button>
        <p className={cx("note")}>
          Use the same account on Pulse OS and the Pulse app. New to Pulse OS? Open the
          invitation from your studio or start a 14-day free trial.
        </p>
      </div>
    );
  }

  // approved / success (identifier stage, e.g. password completion)
  return (
    <div key={stage} className={cx("step-enter")} data-dir={stepDir}>
      <p className={cx("kicker", "mono")}>Pulse OS</p>
      <h2>{stage === "success" ? "Welcome back" : "You're in"}</h2>
      <p className={cx("sub")}>
        {stage === "success"
          ? "Taking you to your studio..."
          : "Code accepted. Finishing up..."}
      </p>
      <OtpInput value="" phase={stage} onChange={() => {}} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Clerk wiring                                                         */
/* ------------------------------------------------------------------ */

interface ClerkError {
  code?: string;
  message?: string;
  status?: number;
}

const SECOND_FACTOR_ORDER: SecondFactorStrategy[] = [
  "email_code",
  "totp",
  "phone_code",
  "backup_code",
];

const SECOND_FACTOR_LABELS: Record<SecondFactorStrategy, string> = {
  email_code: "Email code",
  phone_code: "Text message",
  totp: "Authenticator app",
  backup_code: "Backup code",
};

interface RawFactor {
  strategy?: string;
  primary?: boolean;
  default?: boolean;
  emailAddressId?: string;
  phoneNumberId?: string;
  safeIdentifier?: string;
}

function toSecondFactorOptions(raw: RawFactor[] | null | undefined): SecondFactorOption[] {
  const factors = Array.isArray(raw) ? raw : [];
  const mapped: SecondFactorOption[] = [];
  const smsEnabled = isSmsEnabled();
  for (const factor of factors) {
    const strategy = factor.strategy as SecondFactorStrategy | undefined;
    if (!strategy || !SECOND_FACTOR_ORDER.includes(strategy)) continue;
    if (strategy === "phone_code" && !smsEnabled) continue;
    mapped.push({
      strategy,
      label: SECOND_FACTOR_LABELS[strategy],
      safeIdentifier: factor.safeIdentifier,
      factorId: factor.emailAddressId ?? factor.phoneNumberId,
    });
  }
  mapped.sort(
    (a, b) => SECOND_FACTOR_ORDER.indexOf(a.strategy) - SECOND_FACTOR_ORDER.indexOf(b.strategy),
  );
  return mapped;
}

function toClerkError(value: unknown): ClerkError | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  return {
    code: typeof record.code === "string" ? record.code : undefined,
    message: typeof record.message === "string" ? record.message : undefined,
    status: typeof record.status === "number" ? record.status : undefined,
  };
}

function firstHookError(errors: unknown): ClerkError | null {
  if (!errors || typeof errors !== "object") return null;
  const { global, raw } = errors as { global?: unknown; raw?: unknown };
  const parsed = Array.isArray(global) ? toClerkError(global[0]) : null;
  const original = Array.isArray(raw) ? toClerkError(raw[0]) : null;
  if (parsed?.code) return parsed;
  if (original?.code) return original;
  return parsed ?? original;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function CustomSignIn() {
  const { isLoaded, isSignedIn } = useAuth();
  const router = useRouter();
  // Preserve the success animation when this page itself completes sign-in.
  const [completedHere, setCompletedHere] = useState(false);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || completedHere) return;
    const params = new URLSearchParams(window.location.search);
    router.replace(
      safeRedirect(params.get("redirect_url"), window.location.origin),
    );
  }, [isLoaded, isSignedIn, completedHere, router]);

  const redirecting = !isLoaded || (Boolean(isSignedIn) && !completedHere);
  return (
    <>
      {redirecting ? (
        <div role="status" className={cx("boot-g1")}>
          <p className={cx("kicker", "mono")}>Pulse OS</p>
          <h2>Sign in</h2>
          <p className={cx("sub")}>
            {isLoaded ? "Redirecting to your workspace..." : "Loading sign-in..."}
          </p>
        </div>
      ) : null}
      {isLoaded && (!isSignedIn || completedHere) ? (
        <SignInController onCompleting={setCompletedHere} />
      ) : null}
    </>
  );
}

function SignInController({
  onCompleting,
}: {
  onCompleting: (value: boolean) => void;
}) {
  const { signIn, errors } = useSignIn();

  const [state, setState] = useState<SignInViewState>(() => ({
    stage: "identifier",
    channel: "email",
    emailDraft: "",
    phoneDraft: "",
    countryCode: "+1",
    identifier: "",
    otpValue: "",
    otpPhase: "entering",
    busy: false,
    resendSecondsLeft: 0,
    secondFactors: [],
    selectedFactor: null,
    secondValue: "",
    secondPhase: "entering",
    oauthBusy: false,
    destination: "/dashboard",
    studio: null,
    smsEnabled: isSmsEnabled(),
    passwordMode: false,
    passwordDraft: "",
  }));

  // Refs so async callbacks never act on stale state and timers clean up.
  const mountedRef = useRef(true);
  const verifyLockRef = useRef(false);
  const finalizeLockRef = useRef(false);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const resendDeadlineRef = useRef<Map<string, number>>(new Map());
  // Identifier of the attempt whose code view is still mounted, so a
  // resubmit during cooldown can return to it instead of sending again.
  const activeCodeAttemptRef = useRef<string | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const generationRef = useRef(0);
  const activeFactorStrategyRef = useRef<"email_code" | "phone_code">("email_code");
  const stateRef = useRef(state);
  const updateState = useCallback(
    (update: (prev: SignInViewState) => SignInViewState) => {
      const next = update(stateRef.current);
      if (next === stateRef.current) return;
      stateRef.current = next;
      setState(next);
    },
    [],
  );

  const patch = useCallback(
    (changes: Partial<SignInViewState>) => {
      updateState((prev) => ({ ...prev, ...changes }));
    },
    [updateState],
  );

  const schedule = useCallback((fn: () => void, ms: number) => {
    const timer = setTimeout(() => {
      if (mountedRef.current) fn();
    }, ms);
    timersRef.current.push(timer);
    return timer;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timer of timersRef.current) clearTimeout(timer);
      timersRef.current = [];
      if (countdownRef.current) clearInterval(countdownRef.current);
      countdownRef.current = null;
    };
  }, []);

  // Read the query string once, on the client, and keep the destination.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const redirect = safeRedirect(params.get("redirect_url"), window.location.origin);
    const studio = params.get("studio");
    patch({ destination: redirect, studio: studio });
    if (params.get("step") === "verify") {
      // The SSO callback sent us back to finish verification; the effect
      // below picks up needs_second_factor / needs_client_trust.
      patch({ incompleteMessage: undefined });
    }
  }, [patch]);

  // Resend cooldown countdown, driven by a deadline so it survives re-renders.
  const startCountdown = useCallback(
    (identifier: string) => {
      const deadline = resendDeadlineRef.current.get(identifier);
      if (!deadline) return;
      if (countdownRef.current) clearInterval(countdownRef.current);
      const tick = () => {
        const left = Math.max(0, Math.ceil(((resendDeadlineRef.current.get(identifier) ?? 0) - Date.now()) / 1000));
        updateState((prev) =>
          prev.identifier === identifier && prev.resendSecondsLeft !== left
            ? { ...prev, resendSecondsLeft: left }
            : prev,
        );
        if (left <= 0 && countdownRef.current) {
          clearInterval(countdownRef.current);
          countdownRef.current = null;
        }
      };
      tick();
      countdownRef.current = setInterval(tick, 1000);
    },
    [updateState],
  );

  const beginCooldown = useCallback(
    (identifier: string) => {
      resendDeadlineRef.current.set(
        identifier,
        Date.now() + RESEND_COOLDOWN_SECONDS * 1000,
      );
      patch({ resendSecondsLeft: RESEND_COOLDOWN_SECONDS });
      startCountdown(identifier);
    },
    [patch, startCountdown],
  );

  // When we return to the identifier stage, restore any persisted cooldown.
  useEffect(() => {
    if (state.stage === "identifier" && state.identifier) {
      const deadline = resendDeadlineRef.current.get(state.identifier);
      if (deadline && deadline > Date.now()) {
        patch({ resendSecondsLeft: Math.ceil((deadline - Date.now()) / 1000) });
      } else {
        patch({ resendSecondsLeft: 0 });
      }
    }
  }, [state.stage, state.identifier, patch]);

  /* ---------------- identifier stage ---------------- */

  const finalizeSignIn = useCallback(async () => {
    if (!signIn || finalizeLockRef.current) return;
    // Only finalize a sign-in Clerk reports as complete.
    if (signIn.status !== "complete") {
      patch({
        stage: "incomplete",
        busy: false,
        incompleteMessage:
          "This sign-in needs a step we can't complete here. Start over, or open the invitation from your studio.",
      });
      return;
    }
    finalizeLockRef.current = true;
    flushSync(() => onCompleting(true));
    const generation = ++generationRef.current;
    // Keep the mounted OTP view so the approval animation can play inside
    // it; only the identifier (password) path swaps to a dedicated stage.
    const current = stateRef.current;
    const keepOtp = current.stage === "code" || current.stage === "second-factor";
    if (keepOtp) {
      patch({
        busy: false,
        alert: undefined,
        ...(current.stage === "code"
          ? { otpPhase: "approved" as const }
          : { secondPhase: "approved" as const }),
      });
    } else {
      patch({ stage: "approved", busy: false, alert: undefined });
    }
    let decoratedUrl: string | null = null;
    try {
      const { error } = await signIn.finalize({
        navigate: ({ session, decorateUrl }) => {
          void session;
          const destination = stateRef.current.destination || "/dashboard";
          decoratedUrl = decorateUrl(
            safeRedirect(destination, window.location.origin),
          );
        },
      });
      if (!mountedRef.current || generation !== generationRef.current) return;
      if (error || !decoratedUrl) {
        finalizeLockRef.current = false;
        // Return any approved/success OTP phase to an error-safe state.
        patch(
          keepOtp
            ? {
                stage: "error",
                alert: authErrorCopy(classifyAuthError((error ?? { code: "" }) as ClerkError)),
                incompleteMessage: "We couldn't finish signing you in. Start over to try again.",
                ...(current.stage === "code"
                  ? { otpPhase: "entering" as const, otpError: undefined }
                  : { secondPhase: "entering" as const, secondError: undefined }),
              }
            : {
                stage: "error",
                alert: authErrorCopy(classifyAuthError((error ?? { code: "" }) as ClerkError)),
                incompleteMessage: "We couldn't finish signing you in. Start over to try again.",
              },
        );
        return;
      }
      schedule(() => {
        if (!mountedRef.current || generation !== generationRef.current) return;
        if (keepOtp) {
          patch(
            current.stage === "code"
              ? { otpPhase: "success" }
              : { secondPhase: "success" },
          );
        } else {
          patch({ stage: "success" });
        }
      }, 1040);
      schedule(() => {
        if (!mountedRef.current || generation !== generationRef.current) return;
        if (decoratedUrl) window.location.assign(decoratedUrl);
      }, 1540);
    } catch {
      finalizeLockRef.current = false;
      if (!mountedRef.current || generation !== generationRef.current) return;
      patch(
        keepOtp
          ? {
              stage: "error",
              alert: authErrorCopy("network"),
              incompleteMessage: "We couldn't finish signing you in. Start over to try again.",
              ...(current.stage === "code"
                ? { otpPhase: "entering" as const, otpError: undefined }
                : { secondPhase: "entering" as const, secondError: undefined }),
            }
          : {
              stage: "error",
              alert: authErrorCopy("network"),
              incompleteMessage: "We couldn't finish signing you in. Start over to try again.",
            },
      );
    }
  }, [signIn, patch, schedule, onCompleting]);

  const sendFactorCode = useCallback(
    async (factor: RawFactor, identifier: string, channel: SignInChannel, generation: number) => {
      if (!signIn) return;
      patch({ busy: true, alert: undefined, identifier });
      activeFactorStrategyRef.current =
        factor.strategy === "phone_code" ? "phone_code" : "email_code";
      try {
        let error: ClerkError | null = null;
        if (factor.strategy === "email_code" && factor.emailAddressId) {
          ({ error } = await signIn.emailCode.sendCode({ emailAddressId: factor.emailAddressId }));
        } else if (factor.strategy === "phone_code" && factor.phoneNumberId) {
          ({ error } = await signIn.phoneCode.sendCode({
            phoneNumberId: factor.phoneNumberId,
            channel: "sms",
          }));
        } else {
          error = { code: "unsupported_factor" };
        }
        if (!mountedRef.current || generation !== generationRef.current) return;
        if (error) {
          const kind = classifyAuthError(error);
          // Any SMS send failure except rate limiting falls back to email.
          if (channel === "phone" && kind !== "rate") {
            patch({
              busy: false,
              channel: "email",
              stage: "identifier",
              alert:
                "We couldn't send a text to this number. Use your email to get a code instead.",
            });
            return;
          }
          patch({ busy: false, alert: authErrorCopy(kind) });
          return;
        }
        activeCodeAttemptRef.current = identifier;
        beginCooldown(identifier);
        patch({
          busy: false,
          stage: "code",
          otpValue: "",
          otpPhase: "entering",
          otpError: undefined,
          otpMessage: undefined,
          alert: undefined,
        });
      } catch {
        if (!mountedRef.current || generation !== generationRef.current) return;
        patch({ busy: false, alert: authErrorCopy("network") });
      }
    },
    [signIn, patch, beginCooldown],
  );

  const sendSecondFactorCode = useCallback(
    async (factor: SecondFactorOption) => {
      if (!signIn) return;
      const generation = ++generationRef.current;
      patch({ busy: true, secondError: undefined });
      try {
        let error: ClerkError | null = null;
        if (factor.strategy === "email_code") {
          ({ error } = await signIn.mfa.sendEmailCode());
        } else if (factor.strategy === "phone_code" && isSmsEnabled()) {
          ({ error } = await signIn.mfa.sendPhoneCode());
        } else {
          error = { code: "unsupported_factor" };
        }
        if (!mountedRef.current || generation !== generationRef.current) return;
        if (error) {
          patch({ busy: false, secondError: authErrorCopy(classifyAuthError(error)) });
          return;
        }
        patch({ busy: false, secondPhase: "entering" });
      } catch {
        if (!mountedRef.current || generation !== generationRef.current) return;
        patch({ busy: false, secondError: authErrorCopy("network") });
      }
    },
    [signIn, patch],
  );

  const enterSecondFactor = useCallback(() => {
    if (!signIn) return;
    const options = toSecondFactorOptions(
      signIn.supportedSecondFactors as RawFactor[] | null,
    );
    if (options.length === 0) {
      patch({
        stage: "incomplete",
        busy: false,
        incompleteMessage: (
          Array.isArray(signIn.supportedSecondFactors) &&
          signIn.supportedSecondFactors.some((factor) => factor.strategy === "phone_code") &&
          !isSmsEnabled()
        )
          ? "Text message verification is not available. Use another verification method, or contact your studio."
          : "This account needs a verification method we can't offer here. Start over, or contact your studio.",
      });
      return;
    }
    const preferred = options[0];
    patch({
      stage: "second-factor",
      busy: false,
      secondFactors: options,
      selectedFactor: preferred,
      secondValue: "",
      secondPhase: "entering",
      secondError: undefined,
      resendSecondsLeft: 0,
    });
    // Email and SMS factors need a fresh code sent before verifying.
    if (preferred.strategy === "email_code" || preferred.strategy === "phone_code") {
      void sendSecondFactorCode(preferred);
    }
  }, [signIn, patch, sendSecondFactorCode]);

  const handleVerifyResult = useCallback(
    async (error: ClerkError | null, generation: number) => {
      if (!signIn) return;
      if (error) {
        const kind = classifyAuthError(error);
        if (kind === "wrong") {
          patch({ otpPhase: "rejected", otpError: authErrorCopy("wrong") });
          const delay = prefersReducedMotion() ? 0 : 320;
          schedule(() => {
            if (generation !== generationRef.current) return;
            patch({ otpValue: "", otpPhase: "entering" });
          }, delay);
          return;
        }
        if (kind === "expired") {
          patch({ otpValue: "", otpPhase: "entering", otpError: authErrorCopy("expired") });
          return;
        }
        if (kind === "network") {
          // Preserve the digits so the user can retry the same code.
          patch({ otpPhase: "network", otpError: authErrorCopy("network") });
          return;
        }
        patch({ otpPhase: "entering", otpError: authErrorCopy(kind) });
        return;
      }

      const status = signIn.status;
      if (status === "needs_second_factor" || status === "needs_client_trust") {
        enterSecondFactor();
        return;
      }
      if (status === "complete") {
        await finalizeSignIn();
        return;
      }
      patch({
        stage: "incomplete",
        incompleteMessage:
          "This sign-in needs a step we can't complete here. Start over, or open the invitation from your studio.",
      });
    },
    [signIn, patch, schedule, enterSecondFactor, finalizeSignIn],
  );

  const advanceAfterCreate = useCallback(
    async (identifier: string, channel: SignInChannel, generation: number) => {
      if (!signIn) return;
      const status = signIn.status;
      if (status === "needs_first_factor") {
        const factor = pickFirstFactor(signIn.supportedFirstFactors as RawFactor[] | null, channel, identifier);
        if (!factor) {
          // Never fall back to a different channel here; offer the email
          // identifier view instead when the text could not start.
          if (channel === "phone") {
            patch({
              stage: "identifier",
              channel: "email",
              busy: false,
              alert:
                "We couldn't send a text to this number. Use your email to get a code instead.",
            });
            return;
          }
          patch({
            stage: "incomplete",
            busy: false,
            incompleteMessage:
              "We couldn't start a code sign-in for this account. Use an invitation link from your studio, or try password sign-in.",
          });
          return;
        }
        await sendFactorCode(factor, identifier, channel, generation);
        return;
      }
      if (status === "needs_second_factor" || status === "needs_client_trust") {
        enterSecondFactor();
        return;
      }
      if (status === "complete") {
        await finalizeSignIn();
        return;
      }
      patch({
        stage: "incomplete",
        busy: false,
        incompleteMessage:
          "This sign-in needs a step we can't complete here. Start over, or open the invitation from your studio.",
      });
    },
    [signIn, patch, sendFactorCode, enterSecondFactor, finalizeSignIn],
  );

  const verifyOtp = useCallback(
    async (code: string) => {
      if (!signIn || verifyLockRef.current) return;
      verifyLockRef.current = true;
      const generation = ++generationRef.current;
      patch({ otpPhase: "verifying", otpError: undefined, alert: undefined });
      try {
        const { error } =
          activeFactorStrategyRef.current === "phone_code"
            ? await signIn.phoneCode.verifyCode({ code })
            : await signIn.emailCode.verifyCode({ code });
        if (!mountedRef.current || generation !== generationRef.current) {
          verifyLockRef.current = false;
          return;
        }
        verifyLockRef.current = false;
        await handleVerifyResult(error as ClerkError | null, generation);
      } catch {
        verifyLockRef.current = false;
        if (!mountedRef.current || generation !== generationRef.current) return;
        patch({ otpPhase: "network", otpError: authErrorCopy("network") });
      }
    },
    [signIn, patch, handleVerifyResult],
  );

  const verifySecond = useCallback(async (code?: string) => {
    if (!signIn || verifyLockRef.current) return;
    const factor = stateRef.current.selectedFactor;
    if (!factor) return;
    // Prefer the freshly typed code; stateRef may lag behind an async patch.
    const value = (code ?? stateRef.current.secondValue).trim();
    if (value === "") return;
    verifyLockRef.current = true;
    const generation = ++generationRef.current;
    patch({ busy: true, secondError: undefined });
    try {
      let error: ClerkError | null = null;
      if (factor.strategy === "email_code") {
        ({ error } = await signIn.mfa.verifyEmailCode({ code: value }));
      } else if (factor.strategy === "phone_code" && isSmsEnabled()) {
        ({ error } = await signIn.mfa.verifyPhoneCode({ code: value }));
      } else if (factor.strategy === "totp") {
        ({ error } = await signIn.mfa.verifyTOTP({ code: value }));
      } else if (factor.strategy === "backup_code") {
        ({ error } = await signIn.mfa.verifyBackupCode({ code: value }));
      } else {
        error = { code: "unsupported_factor" };
      }
      if (!mountedRef.current || generation !== generationRef.current) {
        verifyLockRef.current = false;
        return;
      }
      verifyLockRef.current = false;
      if (error) {
        const kind = classifyAuthError(error);
        const secondErrorCopy = authErrorCopy(kind);
        if (kind === "wrong") {
          // Shake the second-factor code before clearing it.
          patch({ busy: false, secondPhase: "rejected", secondError: secondErrorCopy });
          const delay = prefersReducedMotion() ? 0 : 320;
          schedule(() => {
            if (generation !== generationRef.current) return;
            patch({ secondValue: "", secondPhase: "entering" });
          }, delay);
          return;
        }
        patch({
          busy: false,
          secondValue: "",
          secondPhase: "entering",
          secondError: secondErrorCopy,
        });
        return;
      }
      const status = signIn.status;
      if (status === "complete") {
        await finalizeSignIn();
        return;
      }
      patch({
        busy: false,
        stage: "incomplete",
        incompleteMessage:
          "This sign-in needs a step we can't complete here. Start over, or open the invitation from your studio.",
      });
    } catch {
      verifyLockRef.current = false;
      if (!mountedRef.current || generation !== generationRef.current) return;
      patch({ busy: false, secondError: authErrorCopy("network") });
    }
  }, [signIn, patch, schedule, finalizeSignIn]);

  const submitIdentifier = useCallback(async () => {
    if (!signIn) return;
    const current = stateRef.current;
    let identifier: string;
    if (current.channel === "email") {
      const email = current.emailDraft.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        patch({ alert: "Enter a valid email address." });
        return;
      }
      identifier = email;
    } else {
      const phone = normalizePhone(current.phoneDraft, current.countryCode);
      if (!phone) {
        patch({ alert: "Enter a valid phone number." });
        return;
      }
      identifier = phone;
    }

    // Preserve the resend cooldown: if a code was already sent to this
    // identifier and its deadline is still active, do not send another.
    const deadline = resendDeadlineRef.current.get(identifier);
    if (deadline && deadline > Date.now()) {
      if (activeCodeAttemptRef.current === identifier) {
        patch({ busy: false, alert: undefined, stage: "code" });
        return;
      }
      const secondsLeft = Math.ceil((deadline - Date.now()) / 1000);
      patch({
        busy: false,
        identifier,
        resendSecondsLeft: secondsLeft,
        alert: `A code was already sent. Try again in ${secondsLeft}s.`,
      });
      startCountdown(identifier);
      return;
    }

    patch({ busy: true, alert: undefined });
    const generation = ++generationRef.current;
    try {
      const { error } = await signIn.create({ identifier });
      if (!mountedRef.current || generation !== generationRef.current) return;
      if (error) {
        patch({ busy: false, alert: authErrorCopy(classifyAuthError(error as ClerkError)) });
        return;
      }
      await advanceAfterCreate(identifier, current.channel, generation);
    } catch {
      if (!mountedRef.current || generation !== generationRef.current) return;
      patch({ busy: false, alert: authErrorCopy("network") });
    }
  }, [signIn, patch, startCountdown, advanceAfterCreate]);

  /* ---------------- OAuth ---------------- */

  const startOAuth = useCallback(
    async (provider: "oauth_google" | "oauth_apple") => {
      if (!signIn) return;
      const current = stateRef.current;
      patch({ oauthBusy: true, alert: undefined });
      const generation = ++generationRef.current;
      try {
        const callback = new URLSearchParams();
        callback.set("redirect_url", current.destination || "/dashboard");
        if (current.studio) callback.set("studio", current.studio);
        const redirectCallbackUrl = `/sign-in/sso-callback?${callback.toString()}`;
        const { error } = await signIn.sso({
          strategy: provider,
          redirectUrl: current.destination || "/dashboard",
          redirectCallbackUrl,
        });
        if (!mountedRef.current || generation !== generationRef.current) return;
        if (error) {
          patch({ oauthBusy: false, alert: authErrorCopy(classifyAuthError(error as ClerkError)) });
        }
        // On success the browser leaves for the provider; no state change needed.
      } catch {
        if (!mountedRef.current || generation !== generationRef.current) return;
        patch({ oauthBusy: false, alert: authErrorCopy("network") });
      }
    },
    [signIn, patch],
  );

  /* ---------------- password fallback (invited users) ---------------- */

  const togglePasswordMode = useCallback(() => {
    patch({ passwordMode: !stateRef.current.passwordMode, alert: undefined });
  }, [patch]);

  const submitPassword = useCallback(async () => {
    if (!signIn) return;
    const current = stateRef.current;
    const password = current.passwordDraft;
    if (password === "") {
      patch({ alert: "Enter your password." });
      return;
    }
    patch({ busy: true, alert: undefined });
    const generation = ++generationRef.current;
    try {
      // The password form always carries an identifier field, so always
      // create with it before attempting the password.
      const identifier =
        current.channel === "email"
          ? current.emailDraft.trim()
          : normalizePhone(current.phoneDraft, current.countryCode);
      if (!identifier) {
        patch({ busy: false, alert: "Enter your email or phone number first." });
        return;
      }
      const { error: createError } = await signIn.create({ identifier });
      if (!mountedRef.current || generation !== generationRef.current) return;
      if (createError) {
        patch({
          busy: false,
          alert: authErrorCopy(classifyAuthError(createError as ClerkError)),
        });
        return;
      }
      const { error } = await signIn.password({ password });
      if (!mountedRef.current || generation !== generationRef.current) return;
      if (error) {
        patch({ busy: false, alert: authErrorCopy(classifyAuthError(error as ClerkError)) });
        return;
      }
      const status = signIn.status;
      if (status === "complete") {
        await finalizeSignIn();
        return;
      }
      if (status === "needs_second_factor" || status === "needs_client_trust") {
        enterSecondFactor();
        return;
      }
      patch({
        busy: false,
        stage: "incomplete",
        incompleteMessage:
          "This sign-in needs a step we can't complete here. Start over, or open the invitation from your studio.",
      });
    } catch {
      if (!mountedRef.current || generation !== generationRef.current) return;
      patch({ busy: false, alert: authErrorCopy("network") });
    }
  }, [signIn, patch, enterSecondFactor, finalizeSignIn]);

  /* ---------------- misc handlers ---------------- */

  const changeChannel = useCallback(
    (channel: SignInChannel) => {
      // Switching preserves drafts and clears errors; nothing is sent.
      patch({ channel, alert: undefined, otpError: undefined, secondError: undefined });
    },
    [patch],
  );

  const changeIdentifier = useCallback(() => {
    verifyLockRef.current = false;
    generationRef.current += 1;
    activeCodeAttemptRef.current = null;
    patch({
      stage: "identifier",
      otpValue: "",
      otpPhase: "entering",
      otpError: undefined,
      alert: undefined,
    });
  }, [patch]);

  const startOver = useCallback(async () => {
    verifyLockRef.current = false;
    finalizeLockRef.current = false;
    generationRef.current += 1;
    activeCodeAttemptRef.current = null;
    patch({
      stage: "identifier",
      otpValue: "",
      otpPhase: "entering",
      otpError: undefined,
      secondValue: "",
      secondPhase: "entering",
      secondError: undefined,
      secondFactors: [],
      selectedFactor: null,
      alert: undefined,
      incompleteMessage: undefined,
      busy: false,
    });
    try {
      await signIn?.reset();
    } catch {
      // reset is best-effort; the view is already back at the start.
    }
  }, [signIn, patch]);

  const resend = useCallback(async () => {
    if (!signIn) return;
    const current = stateRef.current;
    if (current.busy) return;
    // Check the stored deadline, not just the rendered countdown.
    const deadline = resendDeadlineRef.current.get(current.identifier);
    if (deadline && deadline > Date.now()) return;
    const factor = pickFirstFactor(
      signIn.supportedFirstFactors as RawFactor[] | null,
      current.channel,
      current.identifier,
    );
    if (!factor) return;
    await sendFactorCode(factor, current.identifier, current.channel, ++generationRef.current);
  }, [signIn, sendFactorCode]);

  const resendSecond = useCallback(() => {
    const factor = stateRef.current.selectedFactor;
    if (!factor || stateRef.current.resendSecondsLeft > 0) return;
    void sendSecondFactorCode(factor);
  }, [sendSecondFactorCode]);

  const handleOtpChange = useCallback(
    (code: string) => {
      patch({ otpValue: code, otpError: undefined });
      if (code.length === 6 && !verifyLockRef.current) {
        void verifyOtp(code);
      }
    },
    [patch, verifyOtp],
  );

  const handleSecondChange = useCallback(
    (value: string) => {
      const factor = stateRef.current.selectedFactor;
      if (factor?.strategy === "backup_code") {
        patch({ secondValue: value, secondError: undefined });
        return;
      }
      const code = normalizeOtp(value);
      patch({ secondValue: code, secondError: undefined });
      if (code.length === 6 && !verifyLockRef.current) {
        // Pass the code directly: the patch above has not flushed yet.
        void verifySecond(code);
      }
    },
    [patch, verifySecond],
  );

  // Clerk errors surfaced by the hook (for example SSO callback failures).
  useEffect(() => {
    const clerkError = firstHookError(errors);
    if (clerkError) {
      patch({ alert: authErrorCopy(classifyAuthError(clerkError)) });
    }
  }, [errors, patch]);

  // Continuation from the SSO callback: if Clerk loads into a verification
  // state, move into the custom second-factor view.
  const continuationRef = useRef(false);
  useEffect(() => {
    if (continuationRef.current) return;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("step") !== "verify") return;
    const status = signIn?.status;
    if (status === "needs_second_factor" || status === "needs_client_trust") {
      continuationRef.current = true;
      enterSecondFactor();
    }
  }, [signIn, enterSecondFactor]);

  const viewProps: SignInViewProps = {
    ...state,
    onChannelChange: changeChannel,
    onEmailChange: (value) => patch({ emailDraft: value, alert: undefined }),
    onPhoneChange: (value) => patch({ phoneDraft: value, alert: undefined }),
    onCountryChange: (value) => patch({ countryCode: value, alert: undefined }),
    onSubmitIdentifier: () => void submitIdentifier(),
    onOtpChange: handleOtpChange,
    onVerifyOtp: () => void verifyOtp(stateRef.current.otpValue),
    onResend: () => void resend(),
    onChangeIdentifier: changeIdentifier,
    onSelectFactor: (strategy) => {
      const factor = stateRef.current.secondFactors.find((f) => f.strategy === strategy);
      if (!factor || factor.strategy === stateRef.current.selectedFactor?.strategy) return;
      patch({ selectedFactor: factor, secondValue: "", secondPhase: "entering", secondError: undefined });
      if (factor.strategy === "email_code" || factor.strategy === "phone_code") {
        void sendSecondFactorCode(factor);
      }
    },
    onSecondChange: handleSecondChange,
    onVerifySecond: () => void verifySecond(),
    onResendSecond: resendSecond,
    onTogglePassword: togglePasswordMode,
    onPasswordChange: (value) => patch({ passwordDraft: value, alert: undefined }),
    onSubmitPassword: () => void submitPassword(),
    onOAuth: (provider) => void startOAuth(provider),
    onStartOver: () => void startOver(),
  };

  return <SignInView {...viewProps} />;
}

/* ------------------------------------------------------------------ */
/* Factor selection helpers                                             */
/* ------------------------------------------------------------------ */

function pickFirstFactor(
  factors: RawFactor[] | null | undefined,
  channel: SignInChannel,
  identifier: string,
): RawFactor | null {
  const list = Array.isArray(factors) ? factors : [];
  const wanted = channel === "email" ? "email_code" : "phone_code";
  const candidates = list.filter((factor) => factor.strategy === wanted);
  // Never fall back to a different channel; the caller decides what to show.
  if (candidates.length === 0) return null;
  const matching = candidates.find((factor) => factor.safeIdentifier === identifier);
  if (matching) return matching;
  return candidates.find((factor) => factor.primary) ?? candidates[0];
}