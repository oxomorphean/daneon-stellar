import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  turbopack: { root: process.cwd() },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'; " +
              "connect-src 'self' https://soroban-testnet.stellar.org https://friendbot.stellar.org https://horizon-testnet.stellar.org" +
              (process.env.NODE_ENV === "development" ? " ws://127.0.0.1:* ws://localhost:*" : ""),
          },
        ],
      },
    ];
  },
};

export default config;
