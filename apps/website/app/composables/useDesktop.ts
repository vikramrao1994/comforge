import desktop from "../../.generated/data/desktop.json";
import type { DesktopData } from "../../lib/desktop";

/**
 * The desktop application as recorded: its releases, files, checksums and signing states from the
 * committed release records, and its captures from the capture manifest (lib/desktop.ts,
 * scripts/sync.ts). Nothing here is typed into a page.
 */
export function useDesktop() {
  const data = desktop as unknown as DesktopData;
  const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
  return { ...data, megabytes };
}
