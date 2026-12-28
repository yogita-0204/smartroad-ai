import path from "path";
import type { NextConfig } from "next";

const backendOrigin =
  process.env.SMARTROAD_BACKEND_URL || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname),
  experimental: {
    // Allow CPU video inference and cold model loading up to 5 minutes
    proxyTimeout: 300_000,
  },
  async rewrites() {
    return [
      {
        source: "/api/backend/:path*",
        destination: `${backendOrigin}/:path*`,
      },
    ];
  },
};

export default nextConfig;
