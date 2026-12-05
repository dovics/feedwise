import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

// The root layout is a server component: importing it drags in the next-intl
// server runtime, which resolves `next/navigation` through Next's real module
// graph. None of that matters for reading its static `metadata` / `viewport`
// exports, so the runtime pieces are stubbed.
vi.mock("next-intl", () => ({ NextIntlClientProvider: () => null }));
vi.mock("next-intl/server", () => ({ getMessages: async () => ({}) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ notFound: () => {} }));
vi.mock("@/components/AuthProvider", () => ({ default: () => null }));
vi.mock("@/components/RootProviders", () => ({ RootProviders: () => null }));
vi.mock("@/i18n/navigation", () => ({
  locales: ["zh", "en"],
  defaultLocale: "zh",
  isLocale: (value: unknown) => value === "zh" || value === "en",
}));

const root = path.resolve(__dirname, "../..");

/**
 * PWA contract. The manifest is a metadata route (`app/manifest.ts`), and the
 * viewport is exported from the root layout, so both can be imported and
 * asserted directly instead of scraping the rendered HTML.
 */
describe("PWA manifest", () => {
  it("is served from a metadata route with standalone display", async () => {
    const manifestModule = await import("@/app/manifest");
    const manifest = manifestModule.default();

    expect(manifest.name).toBe("FeedWise");
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toMatch(/^#/);
    expect(manifest.theme_color).toMatch(/^#/);
  });

  it("declares the 192 and 512 icons iOS/Android need", async () => {
    const manifest = (await import("@/app/manifest")).default();
    const sizes = (manifest.icons ?? []).map((icon) => icon.sizes);

    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    for (const icon of manifest.icons ?? []) {
      expect(icon.src).toMatch(/^\/icons\//);
    }
  });

  it("ships the icons the manifest points at", async () => {
    const manifest = (await import("@/app/manifest")).default();
    for (const icon of manifest.icons ?? []) {
      expect(fs.existsSync(path.join(root, "public", icon.src)), icon.src).toBe(true);
    }
  });
});

describe("viewport and app icons", () => {
  it("opts into viewport-fit=cover so safe-area insets resolve", async () => {
    const { viewport } = await import("@/app/layout");
    // Without this, every `env(safe-area-inset-*)` in the app computes to 0
    // and the reader's bottom padding silently does nothing.
    expect(viewport.viewportFit).toBe("cover");
    expect(String(viewport.themeColor)).toMatch(/^#/);
  });

  it("declares an apple-touch-icon for the iOS home screen", async () => {
    const { metadata } = await import("@/app/layout");
    const icons = metadata.icons as { apple?: string | Array<{ url: string }> };
    const apple = Array.isArray(icons?.apple)
      ? icons.apple.map((icon) => icon.url)
      : [icons?.apple];
    expect(apple.some((url) => typeof url === "string" && url.startsWith("/icons/"))).toBe(true);
  });

  it("ships the apple-touch-icon file", async () => {
    const { metadata } = await import("@/app/layout");
    const icons = metadata.icons as { apple?: string | Array<{ url: string }> };
    const apple = Array.isArray(icons?.apple)
      ? icons.apple.map((icon) => icon.url)
      : [icons?.apple];
    for (const url of apple) {
      if (typeof url !== "string") continue;
      expect(fs.existsSync(path.join(root, "public", url)), url).toBe(true);
    }
  });

  it("references the manifest from the root metadata", async () => {
    const { metadata } = await import("@/app/layout");
    expect(metadata.manifest).toBe("/manifest.webmanifest");
  });
});
