import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { errorMessage } from "./errors";

/* B1: the Splits tab save toast used `err.message`, which for a ConvexError is
   the stringified payload ("Uncaught ConvexError: {code, message}"), not the
   sentence the server put in `data.message`. errorMessage reads that field. */
describe("errorMessage", () => {
  const clean =
    "Only the studio owner can change a contributor's email or share, clear the signatures, or unmark the sheet once someone has already signed.";

  it("B1: a ConvexError save refusal shows the server's sentence, not the raw payload", () => {
    const err = new ConvexError({ code: "CAPABILITY_DENIED", message: clean });
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("CAPABILITY_DENIED");
    expect(err.message).not.toBe(clean);
    expect(errorMessage(err, "Could not save the split sheet.")).toBe(clean);
  });

  it("falls back when the error has no message", () => {
    expect(errorMessage({}, "Could not save the split sheet.")).toBe(
      "Could not save the split sheet.",
    );
  });
});
