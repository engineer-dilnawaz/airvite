import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The owner's dashboard, the privacy note and the feedback form are plain pages in public/.
  async rewrites() {
    return ["dashboard", "privacy", "feedback"].map((name) => ({ source: `/${name}`, destination: `/${name}.html` }));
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
