import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Order Sheet uploads go through server actions; the import itself refuses files over 5 MB.
  // The xlsx reader runs as plain Node code on the server, not bundled.
  serverExternalPackages: ["read-excel-file"],
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  // Tailwind CSS v4 through its Turbopack loader (ADR-0003).
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"] } } },
  // Doughs were renamed Preps; old links and bookmarks still land on the same page.
  async redirects() {
    return [
      { source: "/doughs", destination: "/preps", permanent: true },
      { source: "/doughs/:id", destination: "/preps/:id", permanent: true },
    ];
  },
};

export default nextConfig;
