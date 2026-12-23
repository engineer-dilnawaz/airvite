import { describe, expect, it } from "vitest";
import { headingSlug } from "./text-viewer";

/**
 * A README's table of contents links to its headings by the names GitHub gives them; a different name
 * and the link goes nowhere. The same cases as the Android app's.
 */
describe("headingSlug", () => {
  const slugs = (...headings: string[]) => {
    const seen = new Map<string, number>();
    return headings.map((h) => headingSlug(h, seen));
  };

  it("lowercases, drops punctuation and turns spaces into hyphens, as GitHub does", () => {
    expect(slugs("Getting Started", "What's new?", "API: v2.0 (beta)", "snake_case & kebab-case")).toEqual([
      "getting-started",
      "whats-new",
      "api-v20-beta",
      "snake_case--kebab-case",
    ]);
  });

  it("keeps letters from any language", () => {
    expect(slugs("Café Déjà vu", "Привет мир")).toEqual(["café-déjà-vu", "привет-мир"]);
  });

  it("numbers a repeated heading -1, -2 so each link finds its own", () => {
    expect(slugs("Usage", "Usage", "Usage", "Usage-1")).toEqual(["usage", "usage-1", "usage-2", "usage-1-1"]);
  });
});
