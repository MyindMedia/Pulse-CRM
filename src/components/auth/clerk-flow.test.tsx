// @vitest-environment node
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any -- Minimal test doubles for React hooks and partial Clerk objects. */
const h = vi.hoisted(() => {
  const slots: any[] = [];
  let cursor = 0;
  let pending: Array<() => void> = [];
  const changed = (a?: unknown[], b?: unknown[]) =>
    !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  return {
    slots,
    signIn: {} as any,
    useState(init: any) {
      const i = cursor++;
      if (!slots[i]) {
        slots[i] = { value: typeof init === "function" ? init() : init };
        slots[i].set = (next: any) => {
          slots[i].value = typeof next === "function" ? next(slots[i].value) : next;
        };
      }
      return [slots[i].value, slots[i].set];
    },
    useRef(init: any) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { current: init };
      return slots[i];
    },
    useCallback(fn: any, deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { fn, deps };
      return slots[i].fn;
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const i = cursor++;
      if (!slots[i] || changed(slots[i].deps, deps)) {
        const old = slots[i];
        const slot: any = { deps };
        slots[i] = slot;
        pending.push(() => {
          old?.cleanup?.();
          const cleanup = fn();
          if (typeof cleanup === "function") slot.cleanup = cleanup;
        });
      }
    },
    resetCursor() { cursor = 0; },
    flushEffects() {
      const run = pending;
      pending = [];
      run.forEach((fn) => fn());
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
      slots.length = 0;
      pending = [];
      cursor = 0;
    },
  };
});

/* eslint-enable @typescript-eslint/no-explicit-any */

vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    default: actual,
    useState: h.useState,
    useRef: h.useRef,
    useCallback: h.useCallback,
    useEffect: h.useEffect,
  };
});
const auth = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: false,
  errors: {} as Record<string, unknown>,
  router: { replace: vi.fn() },
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn }),
  useSignIn: () => ({ signIn: h.signIn, errors: auth.errors, fetchStatus: "idle" }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => auth.router }));
vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  flushSync: (fn: () => void) => fn(),
}));
vi.mock("@clerk/react", () => ({ HandleSSOCallback: () => null }));
vi.mock("next/dynamic", () => ({ default: () => function DynamicStub() { return null; } }));
vi.mock("@/components/shell/sign-in-brand", () => ({ SignInBrand: () => null }));

import { CustomSignIn, SignInView, type SignInViewProps } from "./sign-in-flow";

let assign: ReturnType<typeof vi.fn>;
let storage: Map<string, string>;
let props: SignInViewProps;
let current: (() => React.ReactNode) | null = null;

function render() {
  if (!current) throw new Error("Not mounted");
  h.resetCursor();
  const result = current();
  const findView = (node: React.ReactNode): React.ReactNode => {
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findView(child);
        if (found) return found;
      }
      return null;
    }
    if (!React.isValidElement<{ children?: React.ReactNode }>(node)) return null;
    if (node.type === SignInView) return node;
    if (typeof node.type === "function" && (node.type.name === "SignInController" || node.type.name === "SignInClient")) {
      const controller = node.type as (p: { children?: React.ReactNode }) => React.ReactNode;
      return findView(controller(node.props));
    }
    return findView((node as React.ReactElement<{ children?: React.ReactNode }>).props.children);
  };
  const view = findView(result);
  h.flushEffects();
  if (view && React.isValidElement<SignInViewProps>(view)) props = view.props;
  else if (React.isValidElement(result) && current !== CustomSignIn) props = result.props as SignInViewProps;
  mountedView = Boolean(view);
  return result;
}
let mountedView = false;

async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
  render();
}

function setUrl(search = "") {
  vi.stubGlobal("window", {
    location: { origin: "https://studiopulse.tech", search, assign },
    matchMedia: () => ({ matches: false }),
    localStorage: {
      get length() { return storage.size; },
      key: (i: number) => [...storage.keys()][i] ?? null,
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
      removeItem: (k: string) => { storage.delete(k); },
    },
  });
}

async function mount(search = "") {
  setUrl(search);
  current = CustomSignIn;
  render();
  await settle();
}

async function startEmail() {
  props.onEmailChange("alex@studio.com");
  render();
  props.onSubmitIdentifier();
  await settle();
  expect(props.stage).toBe("code");
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Minimal test doubles for React hooks and partial Clerk objects. */
beforeEach(() => {
  vi.useFakeTimers();
  auth.isLoaded = true;
  auth.isSignedIn = false;
  auth.errors = {};
  auth.router.replace.mockClear();
  vi.stubEnv("NEXT_PUBLIC_PULSE_SMS_AUTH_ENABLED", "");
  assign = vi.fn();
  storage = new Map();
  const s: any = {
    status: "needs_identifier",
    supportedFirstFactors: [],
    supportedSecondFactors: [],
    nextStatus: "complete",
  };
  const verify = vi.fn(async ({ code }: { code: string }) => {
    if (code === "111111") return { error: { code: "form_code_incorrect" } };
    if (code === "222222") return { error: { code: "verification_expired" } };
    if (code === "333333") throw new Error("offline");
    s.status = s.nextStatus;
    return { error: null };
  });
  s.create = vi.fn(async ({ identifier }: { identifier: string }) => {
    s.status = "needs_first_factor";
    s.supportedFirstFactors = [
      { strategy: "email_code", emailAddressId: "email_1", safeIdentifier: identifier },
      { strategy: "phone_code", phoneNumberId: "phone_1", safeIdentifier: identifier },
    ];
    return { error: null };
  });
  s.emailCode = { sendCode: vi.fn(async () => ({ error: null })), verifyCode: verify };
  s.phoneCode = {
    sendCode: vi.fn(async () => ({ error: null })),
    verifyCode: vi.fn(async () => { s.status = s.nextStatus; return { error: null }; }),
  };
  const finishSecond = async () => { s.status = "complete"; return { error: null }; };
  s.mfa = {
    sendEmailCode: vi.fn(async () => ({ error: null })),
    sendPhoneCode: vi.fn(async () => ({ error: null })),
    verifyEmailCode: vi.fn(finishSecond),
    verifyPhoneCode: vi.fn(finishSecond),
    verifyTOTP: vi.fn(finishSecond),
    verifyBackupCode: vi.fn(finishSecond),
  };
  s.sso = vi.fn(async () => ({ error: null }));
  s.password = vi.fn(async () => { s.status = "complete"; return { error: null }; });
  s.reset = vi.fn(async () => ({ error: null }));
  s.finalize = vi.fn(async ({ navigate }: any) => {
    navigate({ session: {}, decorateUrl: (url: string) => url });
    return { error: null };
  });
  h.signIn = s;
  setUrl();
});

/* eslint-enable @typescript-eslint/no-explicit-any */

afterEach(() => {
  h.unmount();
  current = null;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Clerk sign-in controller", () => {
  it("verifies an email code and follows a safe redirect", async () => {
    await mount("?redirect_url=%2Fbookings");
    await startEmail();
    expect(h.signIn.emailCode.sendCode).toHaveBeenCalledWith({ emailAddressId: "email_1" });
    props.onOtpChange("012345");
    await settle();
    expect(h.signIn.emailCode.verifyCode).toHaveBeenCalledWith({ code: "012345" });
    expect(h.signIn.finalize).toHaveBeenCalledTimes(1);
    expect(props.otpPhase).toBe("approved");
    expect(assign).not.toHaveBeenCalled();
    await settle(1100);
    expect(props.otpPhase).toBe("success");
    await settle(600);
    expect(assign).toHaveBeenCalledWith("/bookings");
  });

  it("ignores an external redirect destination", async () => {
    await mount("?redirect_url=https%3A%2F%2Fevil.example");
    await startEmail();
    props.onOtpChange("012345");
    await settle(2000);
    expect(assign).toHaveBeenCalledWith("/dashboard");
  });

  it("handles wrong, expired, and network errors without finalizing", async () => {
    await mount();
    await startEmail();
    props.onOtpChange("111111");
    await settle();
    expect(props.otpPhase).toBe("rejected");
    await settle(400);
    expect(props.otpValue).toBe("");
    props.onOtpChange("222222");
    await settle();
    expect(props.otpError).toBe("That code expired. Send a new one.");
    props.onOtpChange("333333");
    await settle();
    expect(props.otpPhase).toBe("network");
    expect(props.otpValue).toBe("333333");
    expect(h.signIn.finalize).not.toHaveBeenCalled();
  });

  it("enforces the resend cooldown", async () => {
    await mount();
    await startEmail();
    props.onResend();
    await settle();
    expect(h.signIn.emailCode.sendCode).toHaveBeenCalledTimes(1);
    await settle(30000);
    props.onResend();
    await settle();
    expect(h.signIn.emailCode.sendCode).toHaveBeenCalledTimes(2);
  });

  it.each(["false", "true"])("reads the SMS flag %s", async (flag) => {
    vi.stubEnv("NEXT_PUBLIC_PULSE_SMS_AUTH_ENABLED", flag);
    await mount();
    expect(props.smsEnabled).toBe(flag === "true");
  });

  it("sends and verifies SMS when enabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_PULSE_SMS_AUTH_ENABLED", "true");
    await mount();
    props.onChannelChange("phone");
    render();
    props.onPhoneChange("2135550123");
    render();
    props.onSubmitIdentifier();
    await settle();
    expect(h.signIn.phoneCode.sendCode).toHaveBeenCalledWith({ phoneNumberId: "phone_1", channel: "sms" });
    props.onOtpChange("654321");
    await settle();
    expect(h.signIn.phoneCode.verifyCode).toHaveBeenCalledWith({ code: "654321" });
    expect(h.signIn.emailCode.verifyCode).not.toHaveBeenCalled();
  });

  it.each(["needs_second_factor", "needs_client_trust"])("requires verification for %s", async (status) => {
    h.signIn.nextStatus = status;
    h.signIn.supportedSecondFactors = [{ strategy: "totp" }, { strategy: "backup_code" }];
    await mount();
    await startEmail();
    props.onOtpChange("012345");
    await settle();
    expect(props.stage).toBe("second-factor");
    expect(h.signIn.finalize).not.toHaveBeenCalled();
    props.onSecondChange("123456");
    await settle();
    expect(h.signIn.mfa.verifyTOTP).toHaveBeenCalledWith({ code: "123456" });
    await settle(2000);
    expect(h.signIn.finalize).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith("/dashboard");
  });

  it("completes a client trust email challenge", async () => {
    h.signIn.nextStatus = "needs_client_trust";
    h.signIn.supportedSecondFactors = [{ strategy: "email_code", emailAddressId: "email_1" }];
    await mount();
    await startEmail();
    props.onOtpChange("012345");
    await settle();
    expect(h.signIn.mfa.sendEmailCode).toHaveBeenCalled();
    expect(props.stage).toBe("second-factor");
    props.onSecondChange("654321");
    await settle();
    expect(h.signIn.mfa.verifyEmailCode).toHaveBeenCalledWith({ code: "654321" });
  });

  it("continues a second factor after returning from OAuth", async () => {
    h.signIn.status = "needs_second_factor";
    h.signIn.supportedSecondFactors = [{ strategy: "backup_code" }];
    await mount("?step=verify");
    expect(props.stage).toBe("second-factor");
    props.onSecondChange("backup-123");
    render();
    props.onVerifySecond();
    await settle();
    expect(h.signIn.mfa.verifyBackupCode).toHaveBeenCalledWith({ code: "backup-123" });
  });

  it.each(["oauth_google", "oauth_apple"] as const)("starts %s with the sign-in callback", async (provider) => {
    await mount("?redirect_url=%2Fbookings&studio=main");
    props.onOAuth(provider);
    await settle();
    expect(h.signIn.sso).toHaveBeenCalledWith({
      strategy: provider,
      redirectUrl: "/bookings",
      redirectCallbackUrl: "/sign-in/sso-callback?redirect_url=%2Fbookings&studio=main",
    });
  });
});

describe("sign-in cache cleanup", () => {
  it.each([false, true])("clears cached data only when Clerk is enabled (%s)", async (enabled) => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", enabled ? "pk_test_example" : "");
    storage.set("pulse:boot:v1:user_1", "{}");
    storage.set("pulse-theme", "dark");
    const page = await import("@/app/sign-in/[[...sign-in]]/page");
    current = page.default;
    render();
    expect(storage.has("pulse:boot:v1:user_1")).toBe(!enabled);
    expect(storage.get("pulse-theme")).toBe("dark");
  });
});


describe("QA regressions", () => {
  it.each(["first", "second"])("keeps the wrong %s code error until the user types again", async (step) => {
    if (step === "second") {
      h.signIn.status = "needs_second_factor";
      h.signIn.supportedSecondFactors = [{ strategy: "totp" }];
      h.signIn.mfa.verifyTOTP.mockResolvedValueOnce({ error: { code: "form_code_incorrect" } });
      await mount("?step=verify");
      props.onSecondChange("111111");
    } else {
      await mount();
      await startEmail();
      props.onOtpChange("111111");
    }
    await settle(1000);
    const message = "That code didn't match. Try again.";
    expect(step === "first" ? props.otpError : props.secondError).toBe(message);
    expect(step === "first" ? props.otpPhase : props.secondPhase).toBe("entering");
    expect(step === "first" ? props.otpValue : props.secondValue).toBe("");
    // The mocked browser harness checks the visible role=alert announcement.

    if (step === "first") props.onOtpChange("2");
    else props.onSecondChange("2");
    await settle();
    expect(step === "first" ? props.otpError : props.secondError).toBeUndefined();
  });

  it.each([
    ["", "/dashboard"],
    ["?redirect_url=%2Fbookings%3Fweek%3D1", "/bookings?week=1"],
    ["?redirect_url=https%3A%2F%2Fpulse.myindsound.com%2Fsessions", "https://pulse.myindsound.com/sessions"],
    ["?redirect_url=https%3A%2F%2Fevil.example", "/dashboard"],
  ])("redirects an already signed-in visitor without showing the form (%s)", async (search, expected) => {
    auth.isSignedIn = true;
    setUrl(search);
    current = CustomSignIn;
    render();
    expect(mountedView).toBe(false);
    await settle();
    expect(auth.router.replace).toHaveBeenCalledWith(expected);
    expect(mountedView).toBe(false);
  });

  it("waits for Clerk before showing the sign-in form", async () => {
    auth.isLoaded = false;
    await mount();
    expect(mountedView).toBe(false);
    expect(auth.router.replace).not.toHaveBeenCalled();
    auth.isLoaded = true;
    await settle();
    expect(mountedView).toBe(true);
    expect(props.stage).toBe("identifier");
  });

  it("preserves the success animation when the current form signs the user in", async () => {
    await mount();
    await startEmail();
    h.signIn.finalize.mockImplementationOnce(async ({ navigate }: {
      navigate: (args: { session: object; decorateUrl: (url: string) => string }) => void;
    }) => {
      auth.isSignedIn = true;
      navigate({ session: {}, decorateUrl: (url: string) => url });
      return { error: null };
    });
    props.onOtpChange("012345");
    await settle();
    expect(mountedView).toBe(true);
    expect(props.otpPhase).toBe("approved");
    expect(auth.router.replace).not.toHaveBeenCalled();
    await settle(1100);
    expect(props.otpPhase).toBe("success");
    await settle(600);
    expect(assign).toHaveBeenCalledWith("/dashboard");
  });

  it.each([
    ["second step", [{ strategy: "phone_code", phoneNumberId: "phone_1" }, { strategy: "totp" }, { strategy: "backup_code" }], ["totp", "backup_code"]],
    ["backup only", [{ strategy: "phone_code", phoneNumberId: "phone_1" }, { strategy: "backup_code" }], ["backup_code"]],
    ["phone only", [{ strategy: "phone_code", phoneNumberId: "phone_1" }], []],
  ] as const)("suppresses disabled SMS second factors: %s", async (_name, factors, expected) => {
    h.signIn.nextStatus = "needs_second_factor";
    h.signIn.supportedSecondFactors = factors;
    await mount();
    await startEmail();
    props.onOtpChange("012345");
    await settle(1000);
    expect(h.signIn.mfa.sendPhoneCode).not.toHaveBeenCalled();
    expect(props.secondFactors.map((factor) => factor.strategy)).toEqual(expected);
    if (expected.length) {
      expect(props.stage).toBe("second-factor");
      expect(props.selectedFactor?.strategy).toBe(expected[0]);
    } else {
      expect(props.stage).toBe("incomplete");
      expect(props.incompleteMessage).toContain("Use another verification method");
    }
    expect(h.signIn.finalize).not.toHaveBeenCalled();
  });

  it("allows SMS second factors when the flag is enabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_PULSE_SMS_AUTH_ENABLED", "true");
    h.signIn.status = "needs_second_factor";
    h.signIn.supportedSecondFactors = [{ strategy: "phone_code", phoneNumberId: "phone_1" }];
    await mount("?step=verify");
    expect(props.stage).toBe("second-factor");
    expect(h.signIn.mfa.sendPhoneCode).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ global: [{ code: "too_many_requests", message: "internal detail" }], raw: [{ code: "session_exists" }], fields: {} }, "Too many attempts. Wait a moment, then try again."],
    [{ global: null, raw: [{ code: "verification_expired", message: "internal detail" }], fields: {} }, "That code expired. Send a new one."],
    [{ global: [], raw: [{ code: "external_account_not_found", message: "internal detail" }], fields: {} }, "Something went wrong. Try again."],
  ])("displays Clerk hook errors safely", async (errors, expected) => {
    auth.errors = errors;
    await mount();
    expect(props.alert).toBe(expected);
    auth.errors = { global: null, raw: null, fields: {} };
    props.onEmailChange("alex@studio.com");
    await settle();
    expect(props.alert).toBeUndefined();
  });

  it("shows no alert when Clerk reports no hook errors", async () => {
    auth.errors = { global: null, raw: null, fields: {} };
    await mount();
    expect(props.alert).toBeUndefined();
  });
});
