import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    // Let Tailwind process our CSS
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
