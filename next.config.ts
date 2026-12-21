import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Order Sheet uploads go through server actions; the import itself refuses files over 5 MB.
  // The xlsx reader runs as plain Node code on the server, not bundled.
  serverExternalPackages: ["read-excel-file"],
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
};

export default nextConfig;
