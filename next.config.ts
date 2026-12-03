import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: '/(.*)', headers: [
      { key: 'Content-Security-Policy', value: "frame-ancestors 'self' " + new URL(process.env.CEO_HUB_ORIGIN || 'https://cc-one-hub.vercel.app').origin },
      { key: 'Referrer-Policy', value:'same-origin' }
    ] }];
  },
};

export default nextConfig;
