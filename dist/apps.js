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
/** No network: the View talks only to the host bridge. No extra sandbox permissions. */
const VIEW_UI_META = { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true };
/**
 * The Apps extension for one server: the View resource, advertised under the UI extension id.
 * `createComforgeMcpServer` installs it; a host composing with
 * `registerComforgeTools` and `apps.reviewDashboard` installs `appsExtension()` on its own server
 * (`new McpServer(info, { extensions: [appsExtension()] })`), or the tool names a View it lacks.
 */
export function appsExtension() {
    return {
        id: APPS_EXTENSION,
        setup(ctx) {
            ctx.capability({ mimeTypes: [APP_RESOURCE_MIME] });
            ctx.mcp.registerResource("comforge-review-dashboard", REVIEW_DASHBOARD_URI, {
                title: "Comforge review dashboard",
                description: "Read-only view of one pull request: head, checks, advisory reviews, changed files and verified artifacts.",
                mimeType: APP_RESOURCE_MIME,
                _meta: { ui: VIEW_UI_META },
            }, async (uri) => {
                const { REVIEW_DASHBOARD_HTML } = await import("./apps/reviewDashboardView.js");
                return {
                    contents: [
                        {
                            uri: uri.href,
                            mimeType: APP_RESOURCE_MIME,
                            text: REVIEW_DASHBOARD_HTML,
                            // Hosts read the CSP from the content first, the listing second.
                            _meta: { ui: VIEW_UI_META },
                        },
                    ],
                };
            });
        },
    };
}
