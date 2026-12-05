import type { MetadataRoute } from "next";

/**
 * PWA manifest, served by Next's metadata route at `/manifest.webmanifest`.
 *
 * `display: standalone` is what removes Safari's toolbars once the app is
 * added to the home screen; `background_color` / `theme_color` match the
 * default Gruvbox Dark palette so the launch screen does not flash white.
 *
 * The icons are static files under `public/icons/` (192 and 512, plus a
 * maskable 512). Generated from `src/app/favicon.ico`; keeping them as plain
 * PNGs means the manifest works the same in every browser.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FeedWise",
    short_name: "FeedWise",
    description: "AI 增强的 RSS 阅读器",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#282828",
    theme_color: "#282828",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
