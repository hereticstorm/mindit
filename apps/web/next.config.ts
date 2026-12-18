import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@mindit/llm-providers",
    "@mindit/image-providers",
    "@mindit/audio-providers",
  ],
  poweredByHeader: false,
};

export default nextConfig;
