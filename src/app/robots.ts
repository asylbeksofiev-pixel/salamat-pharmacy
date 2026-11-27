import type { MetadataRoute } from "next";
import { env } from "@/server/env";
import { PRIVATE_PATHS } from "@/lib/private-paths";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  if (!env.allowIndexing) {
    // Staging / pre-launch: nothing is indexed until ALLOW_INDEXING=true.
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: PRIVATE_PATHS }],
    sitemap: `${env.appUrl}/sitemap.xml`,
    host: env.appUrl,
  };
}
