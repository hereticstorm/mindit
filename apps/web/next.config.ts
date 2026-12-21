import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@mindit/llm-providers",
    "@mindit/image-providers",
    "@mindit/audio-providers",
    "@mindit/vault",
    "@mindit/ledger",
    "@mindit/network",
  ],
  poweredByHeader: false,
  serverExternalPackages: [],
};

export default nextConfig;
