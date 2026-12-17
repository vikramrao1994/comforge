/**
 * 0.18.0: a dispatch host over a receiver's store, through the optional `@comforge/dispatch`
 * package (`/receiver`). This package does not depend on it: it is loaded here, once, through a
 * specifier no bundler follows. When it is not installed there is no dispatch host, and the
 * dispatch tools are not listed.
 *
 * The store is what a developer-owned receiver kept from the signed events a local dispatcher
 * sent out. This server only reads it; it never reaches the dispatcher or the machine it runs on.
 */
import type { DispatchHost } from "./host.ts";
/**
 * 0.19.0: an entry point of the optional `@comforge/dispatch`, or null when it is not installed
 * (or too old to have it). The one place this package loads it.
 */
export declare function loadDispatchModule<T>(_entry: "control"): Promise<T | null>;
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
export declare function createStoreDispatch(options: StoreDispatchOptions): Promise<DispatchHost | null>;
