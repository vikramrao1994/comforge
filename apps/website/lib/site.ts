/**
 * The site's public origin: canonical links, the sitemap and robots.txt all use it. Production is
 * https://comforge.dev (a Cloudflare custom domain on the `comforge` Worker); previews and local
 * builds keep it, so search engines are pointed at production. SITE_URL overrides it.
 */
export const SITE_ORIGIN = "https://comforge.dev";

export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  return (env.SITE_URL || SITE_ORIGIN).replace(/\/$/, "");
}
