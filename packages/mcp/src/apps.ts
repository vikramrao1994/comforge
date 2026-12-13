/**
 * MCP Apps (`io.modelcontextprotocol/ui`, @modelcontextprotocol/ext-apps 2.0.4): an opt-in,
 * read-only review dashboard for one pull request. `comforge_pr` names the View in its
 * `_meta.ui.resourceUri`; a host that supports Apps reads `ui://comforge/review-dashboard` and
 * renders it in its sandbox, then hands it the `comforge_pr` result. The View reads reviews,
 * artifacts and previews through the host's tool bridge, which calls this same server: the same
 * principal, profile and repository checks apply, and the View holds no credential.
 *
 * Off unless the host passes `apps: { reviewDashboard: true }`, and only where the principal
 * lists `comforge_pr` (never on a knowledge-only host). A client without Apps support sees the
 * same tool and results, plus a `_meta` it ignores. The View's HTML (built from
 * packages/mcp/views by tooling/apps/buildViews.ts) is loaded only when the resource is read.
 */
import type { ServerExtension } from "@modelcontextprotocol/server";

export const APPS_EXTENSION = "io.modelcontextprotocol/ui";
export const APP_RESOURCE_MIME = "text/html;profile=mcp-app";
export const REVIEW_DASHBOARD_URI = "ui://comforge/review-dashboard";
/** The `_meta` a tool carries to name its View (current and 1.x hosts' key). */
export const REVIEW_DASHBOARD_TOOL_META = {
  ui: { resourceUri: REVIEW_DASHBOARD_URI, visibility: ["model", "app"] },
  "ui/resourceUri": REVIEW_DASHBOARD_URI,
} as const;

export interface AppsOptions {
  /** The read-only pull request dashboard on `comforge_pr`. */
  reviewDashboard?: boolean;
}

/** The Apps extension for one server: the View resource, advertised under the UI extension id. */
export function appsExtension(): ServerExtension {
  return {
    id: APPS_EXTENSION,
    setup(ctx) {
      ctx.capability({ mimeTypes: [APP_RESOURCE_MIME] });
      ctx.mcp.registerResource(
        "comforge-review-dashboard",
        REVIEW_DASHBOARD_URI,
        {
          title: "Comforge review dashboard",
          description:
            "Read-only view of one pull request: head, checks, advisory reviews, changed files and verified artifacts.",
          mimeType: APP_RESOURCE_MIME,
          _meta: {
            ui: {
              // No network: the View talks only to the host bridge. No extra sandbox permissions.
              csp: { connectDomains: [], resourceDomains: [] },
              prefersBorder: true,
            },
          },
        },
        async (uri) => {
          const { REVIEW_DASHBOARD_HTML } = await import("./apps/reviewDashboardView.ts");
          return {
            contents: [{ uri: uri.href, mimeType: APP_RESOURCE_MIME, text: REVIEW_DASHBOARD_HTML }],
          };
        },
      );
    },
  };
}
