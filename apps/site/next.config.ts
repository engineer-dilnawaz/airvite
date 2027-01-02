import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Older links, the desktop app's menu among them, open these pages as .html.
  async rewrites() {
    return ["dashboard", "privacy", "feedback"].map((name) => ({ source: `/${name}.html`, destination: `/${name}` }));
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
