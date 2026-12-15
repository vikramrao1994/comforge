export const APPS_EXTENSION = "io.modelcontextprotocol/ui";
export const APP_RESOURCE_MIME = "text/html;profile=mcp-app";
export const REVIEW_DASHBOARD_URI = "ui://comforge/review-dashboard";
/** The `_meta` a tool carries to name its View (current and 1.x hosts' key). */
export const REVIEW_DASHBOARD_TOOL_META = {
    ui: { resourceUri: REVIEW_DASHBOARD_URI, visibility: ["model", "app"] },
    "ui/resourceUri": REVIEW_DASHBOARD_URI,
};
/**
 * The tools the View calls. With the dashboard on, every other tool is marked
 * `visibility: ["model"]`. The server cannot tell a View's call from the model's: keeping the
 * View to these four is the host's duty (ext-apps' AppBridge forwards any call unless the host
 * checks `isToolVisibilityModelOnly`), and these four are reads under the principal's own checks.
 */
export const REVIEW_DASHBOARD_READS = new Set([
    "comforge_pr",
    "comforge_reviews",
    "comforge_artifacts",
    "comforge_artifact_content",
]);
export const KNOWLEDGE_EXPLORER_URI = "ui://comforge/knowledge-explorer";
/** The `_meta` the knowledge tools carry to name the explorer. */
export const KNOWLEDGE_EXPLORER_TOOL_META = {
    ui: { resourceUri: KNOWLEDGE_EXPLORER_URI, visibility: ["model", "app"] },
    "ui/resourceUri": KNOWLEDGE_EXPLORER_URI,
};
/** The tools the explorer calls: the three knowledge reads, under the principal's own checks. */
export const KNOWLEDGE_EXPLORER_READS = new Set([
    "comforge_knowledge_search",
    "comforge_knowledge_get",
    "comforge_knowledge_status",
]);
/** The reads every View on this server may call; every other tool is the model's only. */
export function appReads(views) {
    return new Set([
        ...(views.reviewDashboard ? REVIEW_DASHBOARD_READS : []),
        ...(views.knowledgeExplorer ? KNOWLEDGE_EXPLORER_READS : []),
    ]);
}
/**
 * Each View's module, through the package's public entry point for it. A specifier in a variable
 * would hide the module from bundlers; each is written out.
 */
const VIEW_HTML = {
    [REVIEW_DASHBOARD_URI]: async () => (await import("@comforge/mcp/views/review-dashboard")).REVIEW_DASHBOARD_HTML,
    [KNOWLEDGE_EXPLORER_URI]: async () => (await import("@comforge/mcp/views/knowledge-explorer")).KNOWLEDGE_EXPLORER_HTML,
};
/** No network: the View talks only to the host bridge. No extra sandbox permissions. */
const VIEW_UI_META = { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true };
/**
 * The Apps extension for one server: the Views it offers, advertised under the UI extension id.
 * `createComforgeMcpServer` installs it; a host composing with `registerComforgeTools` and
 * `apps` installs `appsExtension(apps)` on its own server
 * (`new McpServer(info, { extensions: [appsExtension(apps)] })`), or the tools name Views it
 * lacks. Without an argument: the review dashboard only, as in 0.16.0.
 */
export function appsExtension(options = { reviewDashboard: true }) {
    const views = [
        ...(options.reviewDashboard === true
            ? [
                {
                    name: "comforge-review-dashboard",
                    uri: REVIEW_DASHBOARD_URI,
                    load: VIEW_HTML[REVIEW_DASHBOARD_URI],
                    title: "Comforge review dashboard",
                    description: "Read-only view of one pull request: head, checks, advisory reviews, changed files and verified artifacts.",
                },
            ]
            : []),
        ...(options.knowledgeExplorer === true
            ? [
                {
                    name: "comforge-knowledge-explorer",
                    uri: KNOWLEDGE_EXPLORER_URI,
                    load: VIEW_HTML[KNOWLEDGE_EXPLORER_URI],
                    title: "Comforge knowledge explorer",
                    description: "Read-only view of one repository's committed knowledge: freshness, search, sections with citations, and evidence you choose to share.",
                },
            ]
            : []),
    ];
    return {
        id: APPS_EXTENSION,
        setup(ctx) {
            ctx.capability({ mimeTypes: [APP_RESOURCE_MIME] });
            for (const view of views)
                ctx.mcp.registerResource(view.name, view.uri, {
                    title: view.title,
                    description: view.description,
                    mimeType: APP_RESOURCE_MIME,
                    _meta: { ui: VIEW_UI_META },
                }, async (uri) => ({
                    contents: [
                        {
                            uri: uri.href,
                            mimeType: APP_RESOURCE_MIME,
                            text: await view.load(),
                            // Hosts read the CSP from the content first, the listing second.
                            _meta: { ui: VIEW_UI_META },
                        },
                    ],
                }));
        },
    };
}
