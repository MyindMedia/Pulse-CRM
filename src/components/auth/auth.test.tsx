// @vitest-environment node
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "fs";
import path from "path";

vi.mock("@/components/shell/sign-in-brand", async () => {
  const { PulseLogo } = await import("@/components/brand/pulse-logo");
  return { SignInBrand: () => <PulseLogo asLink={false} /> };
});

vi.mock("@clerk/nextjs", () => ({
  useSignIn: () => {
    throw new Error("Clerk should not be used");
  },
}));
vi.mock("@clerk/react", () => ({
  HandleSSOCallback: () => {
    throw new Error("Clerk should not be used");
  },
}));

import { AuthShell } from "./auth-shell";
import { OtpInput, normalizeOtp, type OtpPhase } from "./otp-input";
import {
  safeRedirect,
  normalizePhone,
  isSmsEnabled,
  classifyAuthError,
  authErrorCopy,
} from "./auth-utils";
import { SignInView, type SignInViewProps } from "./sign-in-flow";
import SignInPage from "@/app/sign-in/[[...sign-in]]/page";
import SsoCallbackPage from "@/app/sign-in/sso-callback/page";
import {
  OUTLINE_LOOPS,
  LOGO_GOLD,
} from "@/components/brand/pulse-logo-data";

afterEach(() => {
  vi.unstubAllEnvs();
});

const ALL_PHASES: OtpPhase[] = [
  "entering",
  "code",
  "verifying",
  "rejected",
  "expired",
  "network",
  "approved",
  "success",
];
const READONLY_PHASES: OtpPhase[] = [
  "verifying",
  "rejected",
  "expired",
  "approved",
  "success",
];

describe("normalizeOtp", () => {
  it("strips non-digits", () => {
    expect(normalizeOtp("1a-2 b 3")).toBe("123");
  });
  it("preserves leading zeros", () => {
    expect(normalizeOtp("007")).toBe("007");
  });
  it("does not truncate", () => {
    expect(normalizeOtp("1234567890123456")).toBe("1234567890123456");
  });
});

describe("safeRedirect", () => {
  const BAD = [
    null,
    undefined,
    "",
    "   ",
    "https://evil.example/x",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "data:text/html,x",
    "/sign-in",
    "/sign-up/x",
    "/a/../sign-in",
    "https://studiopulse.tech.evil.example/",
    "https://user:pass@studiopulse.tech/",
    "/%5cevil",
    "/foo\nbar",
    "relative/path",
  ];

  it.each(BAD.map((v, i) => [i, v]))("falls back to /dashboard for #%s", (_i, raw) => {
    expect(safeRedirect(raw as string | null | undefined, "https://studiopulse.tech")).toBe(
      "/dashboard"
    );
  });

  it("keeps same-origin paths with query and hash", () => {
    expect(safeRedirect("/bookings?week=1#today", "https://studiopulse.tech")).toBe(
      "/bookings?week=1#today"
    );
  });
  it("converts same-origin absolute URLs to paths", () => {
    expect(safeRedirect("https://studiopulse.tech/sessions", "https://studiopulse.tech")).toBe(
      "/sessions"
    );
    expect(safeRedirect("http://localhost:3000/a", "http://localhost:3000")).toBe("/a");
  });
  it("keeps cross-origin absolute URLs", () => {
    expect(
      safeRedirect("https://pulse.myindsound.com/sessions?a=1", "https://studiopulse.tech")
    ).toBe("https://pulse.myindsound.com/sessions?a=1");
    expect(
      safeRedirect("https://www.pulse.myindsound.com/a", "https://studiopulse.tech")
    ).toBe("https://www.pulse.myindsound.com/a");
  });
});

describe("normalizePhone", () => {
  it("formats US numbers with country code", () => {
    expect(normalizePhone("(213) 555-0123", "+1")).toBe("+12135550123");
  });
  it("keeps international numbers", () => {
    expect(normalizePhone("+44 20 7946 0958", "+1")).toBe("+442079460958");
  });
  it.each([["", "empty"], ["123", "too short"]])("returns null for %s input", (raw) => {
    expect(normalizePhone(raw, "+1")).toBeNull();
  });
});

describe("isSmsEnabled", () => {
  it("is false when unset", () => {
    expect(isSmsEnabled()).toBe(false);
  });
  it("is true only for the string true", () => {
    vi.stubEnv("NEXT_PUBLIC_PULSE_SMS_AUTH_ENABLED", "true");
    expect(isSmsEnabled()).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_PULSE_SMS_AUTH_ENABLED", "1");
    expect(isSmsEnabled()).toBe(false);
  });
});

describe("classifyAuthError / authErrorCopy", () => {
  it.each([
    [{ code: "form_code_incorrect" }, "wrong"],
    [{ code: "verification_expired" }, "expired"],
    [{ code: "too_many_requests" }, "rate"],
    [{ status: 429 }, "rate"],
    [{ code: "user_locked" }, "locked"],
    [{ message: "x" }, "network"],
    [{ code: "form_identifier_not_found" }, "generic"],
    [null, "generic"],
  ] as const)("classifies %j as %s", (err, kind) => {
    expect(classifyAuthError(err)).toBe(kind);
  });

  it("gives every kind nonempty copy", () => {
    for (const kind of ["wrong", "expired", "rate", "locked", "network", "generic"] as const) {
      const copy = authErrorCopy(kind);
      expect(typeof copy).toBe("string");
      expect(copy.length).toBeGreaterThan(0);
    }
  });
  it("has exact copy for wrong", () => {
    expect(authErrorCopy("wrong")).toBe("That code didn't match. Try again.");
  });
});

describe("OtpInput", () => {
  it.each(ALL_PHASES)("renders phase %s", (phase) => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase={phase} onChange={() => {}} />
    );
    expect(html).toContain(`data-phase="${phase}"`);
  });

  it("renders the solid opaque box/dot/digit structure with zero glass refraction", () => {
    const html = renderToStaticMarkup(<OtpInput value="4" onChange={() => {}} phase="entering" />);
    expect([...html.matchAll(/data-otp="box"/g)]).toHaveLength(6);
    expect([...html.matchAll(/data-otp="box-surface"/g)]).toHaveLength(6);
    expect([...html.matchAll(/data-otp="dot"/g)]).toHaveLength(6);
    expect([...html.matchAll(/data-otp="digit"/g)]).toHaveLength(6);
    expect(html).not.toContain('data-otp="lg-refract"');
    expect(html).not.toContain("lg-defs");
  });

  it("shows digits inside digit spans", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="42" phase="entering" onChange={() => {}} />
    );
    const digits = [...html.matchAll(/<span class="[^"]*" data-otp="digit">([^<]*)<\/span>/g)].map(
      (m) => m[1]
    );
    expect(digits.join("")).toContain("4");
    expect(digits.join("")).toContain("2");
  });

  it("configures the hidden input", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase="entering" onChange={() => {}} />
    );
    expect(html).toContain('id="pulse-otp"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('autoComplete="one-time-code"');
  });

  it.each(READONLY_PHASES)("is read-only in phase %s", (phase) => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase={phase} onChange={() => {}} />
    );
    expect(html).toContain("readOnly");
  });
  it("is editable in entering phase", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase="entering" onChange={() => {}} />
    );
    expect(html).not.toContain("readOnly");
  });

  it("marks aria-busy while verifying", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase="verifying" onChange={() => {}} />
    );
    expect(html).toContain('aria-busy="true"');
  });
  it("marks aria-invalid on error", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase="rejected" onChange={() => {}} error="Nope" />
    );
    expect(html).toContain('aria-invalid="true"');
  });

  it("renders Verified on success", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase="success" onChange={() => {}} />
    );
    expect(html).toContain(">Verified</span>");
  });
  it("prefers error over message and puts error in an alert", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase="rejected" onChange={() => {}} error="Bad code" message="Fallback" />
    );
    expect(html).toContain("Bad code");
    expect(html).not.toContain("Fallback");
    expect(html).toContain('role="alert"');
  });
  it("falls back to message when no error", () => {
    const html = renderToStaticMarkup(
      <OtpInput value="" phase="rejected" onChange={() => {}} message="Try again" />
    );
    expect(html).toContain("Try again");
  });
});

function baseProps(overrides: Partial<SignInViewProps> = {}): SignInViewProps {
  return {
    stage: "identifier",
    channel: "email",
    emailDraft: "",
    phoneDraft: "",
    countryCode: "+1",
    identifier: "alex@studio.com",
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
    smsEnabled: false,
    passwordMode: false,
    passwordDraft: "",
    ...overrides,
  } as SignInViewProps;
}

describe("SignInView", () => {
  it("shows email input and no text option when sms disabled", () => {
    const html = renderToStaticMarkup(<SignInView {...baseProps()} />);
    expect(html).toContain('type="email"');
    expect(html).not.toContain("Text message");
  });
  it("shows a text message option when sms enabled", () => {
    const html = renderToStaticMarkup(<SignInView {...baseProps({ smsEnabled: true })} />);
    expect(html).toContain("Text message");
  });

  it("renders OAuth buttons and calls onOAuth", () => {
    const onOAuth = vi.fn();
    const el = SignInView(baseProps({ onOAuth }));
    const html = renderToStaticMarkup(el);
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Continue with Apple");
    const buttons = walkButtons(el);
    const google = buttons.find((b) => textOf(b).includes("Continue with Google"));
    const apple = buttons.find((b) => textOf(b).includes("Continue with Apple"));
    expect(google).toBeDefined();
    expect(apple).toBeDefined();
    google?.props.onClick?.();
    apple?.props.onClick?.();
    expect(onOAuth).toHaveBeenCalledWith("oauth_google");
    expect(onOAuth).toHaveBeenCalledWith("oauth_apple");
  });

  it("uses a password input in password mode", () => {
    const html = renderToStaticMarkup(<SignInView {...baseProps({ passwordMode: true })} />);
    expect(html).toContain('type="password"');
  });

  it.each([
    ["email", "Check your email"],
    ["phone", "Check your phone"],
  ] as const)("stage code heading for %s channel", (channel, heading) => {
    const html = renderToStaticMarkup(
      <SignInView {...baseProps({ stage: "code", channel })} />
    );
    expect(html).toContain(heading);
  });

  it("counts down resend", () => {
    const onResend = vi.fn();
    const disabled = SignInView(baseProps({ stage: "code", resendSecondsLeft: 30, onResend }));
    const disabledHtml = renderToStaticMarkup(disabled);
    expect(disabledHtml).toContain("Resend code in 30s");
    expect(disabledHtml).toContain("disabled");
    const enabled = SignInView(baseProps({ stage: "code", resendSecondsLeft: 0, onResend }));
    const enabledHtml = renderToStaticMarkup(enabled);
    expect(enabledHtml).toContain("Resend code");
    const btn = walkButtons(enabled).find((b) => textOf(b) === "Resend code");
    expect(btn).toBeDefined();
    btn?.props.onClick?.();
    expect(onResend).toHaveBeenCalled();
  });

  it("renders second factor stage with backup code", () => {
    const html = renderToStaticMarkup(
      <SignInView
        {...baseProps({
          stage: "second-factor",
          secondFactors: [{ strategy: "backup_code", label: "Backup code" }],
          selectedFactor: { strategy: "backup_code", label: "Backup code" },
        })}
      />
    );
    expect(html).toContain("One more step");
    expect(html).toContain("Backup code");
    expect(html).toContain('id="pulse-signin-backup"');
  });
  it("renders second factor stage with totp", () => {
    const html = renderToStaticMarkup(
      <SignInView
        {...baseProps({
          stage: "second-factor",
          secondFactors: [{ strategy: "totp", label: "Authenticator" }],
          selectedFactor: { strategy: "totp", label: "Authenticator" },
        })}
      />
    );
    expect(html).toContain("One more step");
    expect(html).toContain("Authenticator");
  });

  it.each([
    ["success", "Welcome back"],
    ["approved", "You&#x27;re in"],
  ] as const)("stage %s shows %s", (stage, text) => {
    const html = renderToStaticMarkup(<SignInView {...baseProps({ stage })} />);
    expect(html).toContain(text);
  });
});

// Walk a React element tree, invoking nothing but collecting buttons.
type AnyEl = { type: unknown; props: Record<string, unknown> & { onClick?: () => void }; key: unknown };
function walkButtons(node: unknown, acc: AnyEl[] = []): AnyEl[] {
  if (node === null || node === undefined || typeof node !== "object") return acc;
  const el = node as AnyEl;
  if (typeof el.type === "function" || typeof el.type === "object") return acc;
  if (el.type === "button") acc.push(el);
  const children = (el.props as { children?: unknown })?.children;
  if (Array.isArray(children)) children.forEach((c) => walkButtons(c, acc));
  else walkButtons(children, acc);
  return acc;
}
function textOf(node: unknown): string {
  if (node === null || node === undefined) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (typeof node !== "object") return "";
  const el = node as { props?: { children?: unknown } };
  const children = el.props?.children;
  if (Array.isArray(children)) return children.map(textOf).join("");
  return textOf(children);
}

describe("demo pages without Clerk", () => {
  it("sign-in page says no sign-in required", () => {
    const html = renderToStaticMarkup(<SignInPage />);
    expect(html).toContain("No sign-in required");
    expect(html).toContain('href="/dashboard"');
  });
  it("sso callback page says no sign-in required", () => {
    const html = renderToStaticMarkup(<SsoCallbackPage />);
    expect(html).toContain("No sign-in required");
    expect(html).toContain('href="/dashboard"');
  });
});

describe("AuthShell", () => {
  it("renders brand assets and copy", () => {
    const html = renderToStaticMarkup(
      <AuthShell>
        <div>content</div>
      </AuthShell>
    );
    expect(html).toContain("/pulse-logo-main.png");
    expect(html).toContain("/pulse-logo-main.webp");
    expect(html).toContain("data-logo-source");
    for (const text of [
      "Sign in to",
      "your studio.",
      "Bookings, rooms, and sessions in one workspace.",
      "Pulse OS, the studio operating system",
    ]) {
      expect(html).toContain(text);
    }
  });
  it("draws every outline loop in logo gold", () => {
    const html = renderToStaticMarkup(
      <AuthShell>
        <div>content</div>
      </AuthShell>
    );
    for (const loop of OUTLINE_LOOPS) {
      expect(html).toContain(`d="${loop}"`);
    }
    expect(html).toContain(LOGO_GOLD);
    expect(LOGO_GOLD).toBe("#FDCE01");
  });
  it("shows invitation note when invitation is set", () => {
    const html = renderToStaticMarkup(
      <AuthShell invitation>
        <div>content</div>
      </AuthShell>
    );
    expect(html).toContain("Start with Pulse OS");
  });
});

describe("copy rules", () => {
  const ACRONYM = ["C", "R", "M"].join("").toLowerCase();
  const EM_DASH = String.fromCharCode(0x2014);
  const BACK_TO_SESSION = "Back to the " + "session.";
  const GRAMMY = ["g", "r", "a", "m", "m", "y"].join("");

  const authDir = path.join(process.cwd(), "src/components/auth");
  const extraFiles = [
    "src/app/sign-in/[[...sign-in]]/boot-script.ts",
    "src/app/sign-in/sso-callback/page.tsx",
  ].map((p) => path.join(process.cwd(), p));
  const files = [
    ...fs
      .readdirSync(authDir)
      .filter((f) => !/\.test\./.test(f))
      .map((f) => path.join(authDir, f)),
    ...extraFiles,
  ];

  it("scans a non-empty set of files", () => {
    expect(files.length).toBeGreaterThan(2);
  });

  it.each(files.map((f) => [path.relative(process.cwd(), f), f]))(
    "%s avoids forbidden copy",
    (_rel, file) => {
      const content = fs.readFileSync(file, "utf8").toLowerCase();
      expect(content).not.toContain(ACRONYM);
      expect(content).not.toContain(EM_DASH);
      expect(content).not.toContain(BACK_TO_SESSION);
      expect(content).not.toContain(GRAMMY);
    }
  );
});

describe("auth.module.css", () => {
  const css = fs.readFileSync(
    path.join(process.cwd(), "src/components/auth/auth.module.css"),
    "utf8"
  );
  it("honors reduced motion", () => {
    expect(css.replace(/\s+/g, "")).toContain("prefers-reduced-motion:reduce".replace(/\s+/g, ""));
  });
  it("has zero glass backdrop-filter or lens filters and includes HUD boot sequence", () => {
    expect(css).not.toMatch(/backdrop-filter/i);
    expect(css).not.toContain("url(#lgOtpLens)");
    expect(css).toContain('html[data-boot="play"]');
    expect(css).toContain('html[data-boot="reduced"]');
    expect(css).toContain("--ease-line:");
    expect(css).toContain("--ease-open:");
    expect(css).toContain("--ease-pop:");
  });
});
describe("Monolith v3 HUD boot & glyph invariants", () => {
  it("embeds the pre-paint opt-in boot script on /sign-in with sessionStorage key", () => {
    const pageSrc = fs.readFileSync(path.join(process.cwd(), "src/app/sign-in/[[...sign-in]]/boot-script.ts"), "utf8");
    expect(pageSrc).toContain("pulse-signin-boot");
    expect(pageSrc).toContain("studio-bg-desktop.webp");
    expect(pageSrc).toContain("studio-bg-mobile.webp");
    expect(pageSrc).toContain("fetchpriority");
    expect(pageSrc).toContain('setAttribute("data-boot","play")');
    expect(pageSrc).toContain('setAttribute("data-boot","reduced")');
    expect(pageSrc).toContain("prefers-reduced-motion: reduce");
  });

  it("keeps AuthShell hero surface separated from the glyph for HUD clip opening", () => {
    const html = renderToStaticMarkup(<AuthShell><div>child</div></AuthShell>);
    expect(html).toContain("studio-backdrop");
    expect(html).not.toContain("studio-bg-desktop.webp");
    expect(html).not.toContain("studio-bg-mobile.webp");
    expect(html).toContain("hero-surface");
    expect(html).toContain("hero-shadow");
    expect(html).toContain("hero-line-l");
    expect(html).toContain("card-line-l");
    expect(html).toContain("glyph-stage");
    expect(html).not.toContain("hero-art");
  });
});
