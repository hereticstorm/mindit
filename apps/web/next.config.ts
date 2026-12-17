import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@mindit/llm-providers"],
  poweredByHeader: false,
};

export default nextConfig;
