// @vitest-environment node
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const css = fs.readFileSync(
  path.join(process.cwd(), "src/components/auth/auth.module.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

function rule(selector: string): string {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
    (match) => match[1].trim() === selector,
  );
  if (!found.length) throw new Error("Missing CSS rule: " + selector);
  return found.map((match) => match[2]).join(";");
}

function declaration(selector: string, property: string): string {
  const values = rule(selector)
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(property + ":"));
  const value = values[values.length - 1];
  if (!value) throw new Error("Missing " + property + " in " + selector);
  return value.slice(property.length + 1).trim();
}

type Theme = "dark" | "light";
function resolve(value: string, theme: Theme): string {
  const match = /^var\((--[\w-]+)\)$/.exec(value);
  if (!match) return value;
  const selector = theme === "dark"
    ? ".pulse-auth, .pulse-auth[data-theme=\"dark\"]"
    : ".pulse-auth[data-theme=\"light\"]";
  return resolve(declaration(selector, match[1]), theme);
}

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Expected hex color: " + hex);
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("sign-in control contrast", () => {
  it("keeps generic resets below the specificity of control styles", () => {
    expect(css).toContain(
      ".pulse-auth :where(button, input, select){font:inherit;color:inherit}",
    );
    expect(css).toContain(".pulse-auth :where(a){color:inherit}");
    expect(css).not.toContain(".pulse-auth :global(button),");
    expect(css).not.toContain(".pulse-auth :global(a){color:inherit}");
    for (const control of ["primary", "rail-tab", "channel", "link"]) {
      expect(rule(".pulse-auth ." + control)).toContain("color:");
    }
  });

  describe.each(["dark", "light"] as const)("%s theme", (theme) => {
    it.each([
      [".pulse-auth .primary", "background", null],
      [".pulse-auth .rail-tab", null, "var(--pulse-surface)"],
      ['.pulse-auth .rail-tab[aria-current="page"]', null, "var(--pulse-surface)"],
      [".pulse-auth .channel", null, "var(--pulse-field-solid)"],
      ['.pulse-auth .channel[aria-selected="true"]', "background", null],
      [".pulse-auth .link", null, "var(--pulse-surface)"],
    ] as const)("%s has readable text", (selector, backgroundProperty, background) => {
      const fg = resolve(declaration(selector, "color"), theme);
      const bg = resolve(
        backgroundProperty ? declaration(selector, backgroundProperty) : background!,
        theme,
      );
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    });
  });
});
