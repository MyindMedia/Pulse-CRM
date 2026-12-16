import { describe, expect, it } from "vitest";
import { hasClerkSessionHint, isMarketingPath } from "./marketing-routes";

describe("isMarketingPath", () => {
  it("is true for the public marketing pages and the studio directory tree", () => {
    for (const p of ["/", "/pricing", "/mobile", "/support", "/privacy", "/terms", "/vs", "/studios", "/studios/some-studio", "/studios/in/austin", "/pricing/"]) {
      expect(isMarketingPath(p), p).toBe(true);
    }
  });
  it("is false for auth, app, booking and look-alike paths (they keep Clerk)", () => {
    for (const p of ["/sign-in", "/sign-up", "/welcome", "/invite/abc", "/preview", "/dashboard", "/book/x", "/studiosx", "/pricing-x", "/mobile/app", "/studio/1", "/settings", ""]) {
      expect(isMarketingPath(p), p).toBe(false);
    }
    expect(isMarketingPath(null)).toBe(false);
  });
});

describe("hasClerkSessionHint", () => {
  it("reads Clerk's __client_uat cookie", () => {
    expect(hasClerkSessionHint("a=b; __client_uat=1733000000")).toBe(true);
    expect(hasClerkSessionHint("__client_uat_AbC123=1733000000; x=y")).toBe(true);
    expect(hasClerkSessionHint("__client_uat=0")).toBe(false);
    expect(hasClerkSessionHint("a=b")).toBe(false);
    expect(hasClerkSessionHint("")).toBe(false);
  });
});
