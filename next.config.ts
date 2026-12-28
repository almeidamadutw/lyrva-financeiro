import type { NextConfig } from "next";
import { hubFrameAncestors } from "./lib/hub-support";

const nextConfig: NextConfig = {
  serverExternalPackages: ["playwright-core", "@sparticuz/chromium"],
  outputFileTracingIncludes: {
    "/api/clinicorp/sorocaba": [
      "./node_modules/playwright-core/**/*", "./node_modules/@sparticuz/chromium/**/*", "./node_modules/modern-tar/**/*",
    ],
  },
  async headers() {
    return ["/painel", "/hub/indisponivel"].map(source => ({
      source,
      headers: [{ key: "Content-Security-Policy", value: hubFrameAncestors }],
    }));
  },
};

export default nextConfig;
