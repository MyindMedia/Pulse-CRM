// @vitest-environment node
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";

vi.mock("@/components/shell/sign-in-brand", async () => {
  const { PulseLogo } = await import("@/components/brand/pulse-logo");
  return { SignInBrand: () => <PulseLogo asLink={false} /> };
});

import { AuthShell } from "./auth-shell";

const css = fs.readFileSync(path.join(__dirname, "auth.module.css"), "utf8");

function rules(selector: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((match) =>
      match[1].replace(/\/\*[\s\S]*?\*\//g, "").trim() === selector,
    )
    .map((match) => match[2]);
}

describe("sign-in typography", () => {
  it("keeps the headline source copy in sentence case", () => {
    const html = renderToStaticMarkup(
      <AuthShell>
        <div />
      </AuthShell>,
    );
    const heading = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    expect(heading).not.toBeNull();
    const text = heading![1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    expect(text).toBe("Sign in to your studio.");
    expect(html).not.toContain("SIGN IN TO");
    expect(rules(".hero :global(h1)").join(";")).toContain("text-transform:uppercase");
  });

  it("uses the existing Anton, Inter, and IBM Plex Mono fonts", () => {
    const hero = rules(".hero :global(h1)")[0];
    expect(hero).toContain("font-family:var(--font-anton)");
    expect(hero).toContain("font-weight:400");
    expect(hero).toContain("font-style:normal");
    expect(css).toContain("--pulse-font-sans: var(--font-inter,");
    expect(css).toContain("--pulse-font-mono: var(--font-ibm-plex-mono,");
    expect(css).not.toContain("--font-jetbrains-mono");
    expect(css).not.toMatch(/@import|@font-face/);
    for (const selector of [
      ".pulse-auth",
      ".pulse-auth :global(h2)",
      ".sub",
      ".pulse-auth :global(label), .label",
      ".text-input",
      ".pulse-auth .primary",
      ".secondary",
      ".pulse-auth .channel",
      ".pulse-auth .link",
    ]) {
      expect(rules(selector).join(";")).toContain("font-family:var(--pulse-font-sans)");
    }
    for (const selector of [".mono", ".digit"]) {
      expect(rules(selector).join(";")).toContain("font-family:var(--pulse-font-mono)");
    }
    expect(rules(".text-input")[0]).toContain("font-size:16px");
    expect(rules(".mono").join(";")).toContain("font-weight:500");
    expect(rules(".digit")[0]).toContain("font-weight:600");
  });

  it("sets the responsive headline sizes and keeps the mobile line break", () => {
    const rootHeadings = rules(".hero :global(h1)");
    expect(rootHeadings[0]).toContain("font-size:64px;line-height:66px");
    expect(css).toContain(
      "@media (min-width:740px) and (max-width:819px){.hero :global(h1){font-size:34px;line-height:35px}}",
    );
    expect(rootHeadings.join(";")).toContain("font-size:44px;line-height:46px");
    expect(rootHeadings.join(";")).toContain("font-size:40px;line-height:42px");
    expect(rules(".hero :global(h1) :global(br)")).toEqual(["display:revert"]);
  });
});
