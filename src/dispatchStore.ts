/**
 * 0.18.0: a dispatch host over a receiver's store, through the optional `@comforge/dispatch`
 * package (`/receiver`). This package does not depend on it: it is loaded here, once, through a
 * specifier no bundler follows. When it is not installed there is no dispatch host, and the
 * dispatch tools are not listed.
 *
 * The store is what a developer-owned receiver kept from the signed events a local dispatcher
 * sent out. This server only reads it; it never reaches the dispatcher or the machine it runs on.
 */
import type { DispatchFeed, DispatchHost } from "./host.ts";

const PACKAGE = "@comforge/dispatch/receiver";
const CONTROL = "@comforge/dispatch/control";

/**
 * 0.19.0: an entry point of the optional `@comforge/dispatch`, or null when it is not installed
 * (or too old to have it). The one place this package loads it.
 */
export async function loadDispatchModule<T>(_entry: "control"): Promise<T | null> {
  try {
    return (await import(CONTROL)) as T;
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    const message = String((error as Error)?.message ?? "");
    // Only the package itself (or its entry point) being absent means "no control": a broken
    // install (a missing dependency of it, a syntax error) is an error the operator must see.
    const itself = message.includes("@comforge/dispatch");
    if (itself && /MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code))
      return null;
    if (itself && !code && /Cannot find (package|module)/.test(message)) return null;
    throw error;
  }
}

interface ReceiverModule {
  readReceiverConfig(file: string): {
    sources: unknown[];
    staleAfterSeconds: number;
  };
  openStoreReader(
    directory: string,
    options: { sources: unknown[]; staleAfterSeconds: number },
  ): { feed(repository: string): DispatchFeed | null };
}

export interface StoreDispatchOptions {
  /** The receiver's store directory. */
  directory: string;
  /** The receiver's configuration file: its sources decide which heartbeats count where. */
  configFile: string;
}

/**
 * A dispatch host reading a receiver's store, or null when `@comforge/dispatch` is not
 * installed. Each repository binding is served its own `owner/name` feed only.
 */
export async function createStoreDispatch(
  options: StoreDispatchOptions,
): Promise<DispatchHost | null> {
  let mod: ReceiverModule;
  try {
    mod = (await import(PACKAGE)) as ReceiverModule;
  } catch (error) {
    const code = (error as { code?: string }).code ?? "";
    // Only "not installed" is null; a broken install is an error the operator should see.
    if (/MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED/.test(code))
      return null;
    if (!code && /Cannot find (package|module)/.test(String((error as Error)?.message)))
      return null;
    throw error;
  }
  if (typeof mod.openStoreReader !== "function" || typeof mod.readReceiverConfig !== "function")
    return null;
  const config = mod.readReceiverConfig(options.configFile);
  const reader = mod.openStoreReader(options.directory, {
    sources: config.sources,
    staleAfterSeconds: config.staleAfterSeconds,
  });
  return {
    feed: (repository) => reader.feed(`${repository.owner}/${repository.name}`) ?? undefined,
  };
}
