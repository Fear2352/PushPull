import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/features", "/pricing", "/about"],
        disallow: [
          "/dashboard",
          "/library",
          "/settings",
          "/workspace",
          "/discover",
          "/feed",
          "/log",
          "/stats",
          "/schedule",
          "/active-programs",
          "/starred",
          "/login",
          "/register",
          "/verify-email",
          "/users",
        ],
      },
    ],
    sitemap: "https://push-pull.dev/sitemap.xml",
  };
}
