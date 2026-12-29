// @vitest-environment node
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Effect = (() => void) | (() => () => void);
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
vi.mock("@clerk/nextjs", () => ({
  useSignIn: () => ({ signIn: h.signIn, errors: {}, fetchStatus: "idle" }),
}));
vi.mock("@clerk/react", () => ({ HandleSSOCallback: () => null }));
vi.mock("next/dynamic", () => ({ default: () => function DynamicStub() { return null; } }));
vi.mock("@/components/shell/sign-in-brand", () => ({ SignInBrand: () => null }));

import { CustomSignIn, type SignInViewProps } from "./sign-in-flow";

let assign: ReturnType<typeof vi.fn>;
let storage: Map<string, string>;
let props: SignInViewProps;
let current: (() => React.ReactNode) | null = null;

function render() {
  if (!current) throw new Error("Not mounted");
  h.resetCursor();
  const result = current();
  h.flushEffects();
  if (React.isValidElement(result)) props = result.props as SignInViewProps;
  return result;
}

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

beforeEach(() => {
  vi.useFakeTimers();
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
