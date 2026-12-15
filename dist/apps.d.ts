/**
 * MCP Apps (`io.modelcontextprotocol/ui`, @modelcontextprotocol/ext-apps 2.0.4): two opt-in,
 * read-only Views, each on its own: the review dashboard for one pull request, and (0.17.0) the
 * knowledge explorer over one repository's committed knowledge.
 *
 * The review dashboard. `comforge_pr` names the View in its
 * `_meta.ui.resourceUri`; a host that supports Apps reads `ui://comforge/review-dashboard` and
 * renders it in its sandbox, then hands it the `comforge_pr` result. The View reads reviews,
 * artifacts and previews through the host's tool bridge, which calls this same server: the same
 * principal, profile and repository checks apply, and the View holds no credential.
 *
 * Off unless the host passes `apps: { reviewDashboard: true }`, and only where the principal
 * lists `comforge_pr` (never on a knowledge-only host). A client without Apps support sees the
 * same tool and results, plus a `_meta` it ignores.
 *
 * The knowledge explorer (`apps: { knowledgeExplorer: true }`): named by the three knowledge
 * tools, listed only where the principal lists all three, and reading only those three. Its
 * sharing of evidence with the model is the person's explicit action in the View.
 *
 * Each View's HTML (built from packages/mcp/views by tooling/apps/buildViews.ts) is a module of
 * its own, loaded only when its resource is read, through its public entry point
 * (`@comforge/mcp/views/review-dashboard`, `@comforge/mcp/views/knowledge-explorer`): a host
 * bundle that turns a View off may leave that specifier out (the bundling contract in the MCP
 * reference), and one with Apps off carries neither.
 */
import type { ServerExtension } from "@modelcontextprotocol/server";
export declare const APPS_EXTENSION = "io.modelcontextprotocol/ui";
export declare const APP_RESOURCE_MIME = "text/html;profile=mcp-app";
export declare const REVIEW_DASHBOARD_URI = "ui://comforge/review-dashboard";
/** The `_meta` a tool carries to name its View (current and 1.x hosts' key). */
export declare const REVIEW_DASHBOARD_TOOL_META: {
    readonly ui: {
        readonly resourceUri: "ui://comforge/review-dashboard";
        readonly visibility: readonly ["model", "app"];
    };
    readonly "ui/resourceUri": "ui://comforge/review-dashboard";
};
/**
 * The tools the View calls. With the dashboard on, every other tool is marked
 * `visibility: ["model"]`. The server cannot tell a View's call from the model's: keeping the
 * View to these four is the host's duty (ext-apps' AppBridge forwards any call unless the host
 * checks `isToolVisibilityModelOnly`), and these four are reads under the principal's own checks.
 */
export declare const REVIEW_DASHBOARD_READS: ReadonlySet<string>;
export declare const KNOWLEDGE_EXPLORER_URI = "ui://comforge/knowledge-explorer";
/** The `_meta` the knowledge tools carry to name the explorer. */
export declare const KNOWLEDGE_EXPLORER_TOOL_META: {
    readonly ui: {
        readonly resourceUri: "ui://comforge/knowledge-explorer";
        readonly visibility: readonly ["model", "app"];
    };
    readonly "ui/resourceUri": "ui://comforge/knowledge-explorer";
};
/** The tools the explorer calls: the three knowledge reads, under the principal's own checks. */
export declare const KNOWLEDGE_EXPLORER_READS: ReadonlySet<string>;
export interface AppsOptions {
    /** The read-only pull request dashboard on `comforge_pr`. */
    reviewDashboard?: boolean;
    /** 0.17.0: the read-only knowledge explorer on the three knowledge tools. */
    knowledgeExplorer?: boolean;
}
/** The reads every View on this server may call; every other tool is the model's only. */
export declare function appReads(views: {
    reviewDashboard: boolean;
    knowledgeExplorer: boolean;
}): Set<string>;
/**
 * The Apps extension for one server: the Views it offers, advertised under the UI extension id.
 * `createComforgeMcpServer` installs it; a host composing with `registerComforgeTools` and
 * `apps` installs `appsExtension(apps)` on its own server
 * (`new McpServer(info, { extensions: [appsExtension(apps)] })`), or the tools name Views it
 * lacks. Without an argument: the review dashboard only, as in 0.16.0.
 */
export declare function appsExtension(options?: AppsOptions): ServerExtension;
