import type { NextConfig } from "next";
import { hubFrameAncestors } from "./lib/hub-support";

const nextConfig: NextConfig = {
  async headers() {
    return ["/painel", "/hub/indisponivel"].map(source => ({
      source,
      headers: [{ key: "Content-Security-Policy", value: hubFrameAncestors }],
    }));
  },
};

export default nextConfig;
