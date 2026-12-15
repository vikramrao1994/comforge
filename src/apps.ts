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

export const APPS_EXTENSION = "io.modelcontextprotocol/ui";
export const APP_RESOURCE_MIME = "text/html;profile=mcp-app";
export const REVIEW_DASHBOARD_URI = "ui://comforge/review-dashboard";
/** The `_meta` a tool carries to name its View (current and 1.x hosts' key). */
export const REVIEW_DASHBOARD_TOOL_META = {
  ui: { resourceUri: REVIEW_DASHBOARD_URI, visibility: ["model", "app"] },
  "ui/resourceUri": REVIEW_DASHBOARD_URI,
} as const;

/**
 * The tools the View calls. With the dashboard on, every other tool is marked
 * `visibility: ["model"]`. The server cannot tell a View's call from the model's: keeping the
 * View to these four is the host's duty (ext-apps' AppBridge forwards any call unless the host
 * checks `isToolVisibilityModelOnly`), and these four are reads under the principal's own checks.
 */
export const REVIEW_DASHBOARD_READS: ReadonlySet<string> = new Set([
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
} as const;
/** The tools the explorer calls: the three knowledge reads, under the principal's own checks. */
export const KNOWLEDGE_EXPLORER_READS: ReadonlySet<string> = new Set([
  "comforge_knowledge_search",
  "comforge_knowledge_get",
  "comforge_knowledge_status",
]);

export interface AppsOptions {
  /** The read-only pull request dashboard on `comforge_pr`. */
  reviewDashboard?: boolean;
  /** 0.17.0: the read-only knowledge explorer on the three knowledge tools. */
  knowledgeExplorer?: boolean;
}

/** The reads every View on this server may call; every other tool is the model's only. */
export function appReads(views: { reviewDashboard: boolean; knowledgeExplorer: boolean }) {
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
  [REVIEW_DASHBOARD_URI]: async () =>
    (await import("@comforge/mcp/views/review-dashboard")).REVIEW_DASHBOARD_HTML,
  [KNOWLEDGE_EXPLORER_URI]: async () =>
    (await import("@comforge/mcp/views/knowledge-explorer")).KNOWLEDGE_EXPLORER_HTML,
} as const;

/** No network: the View talks only to the host bridge. No extra sandbox permissions. */
const VIEW_UI_META = { csp: { connectDomains: [], resourceDomains: [] }, prefersBorder: true };

/**
 * The Apps extension for one server: the Views it offers, advertised under the UI extension id.
 * `createComforgeMcpServer` installs it; a host composing with `registerComforgeTools` and
 * `apps` installs `appsExtension(apps)` on its own server
 * (`new McpServer(info, { extensions: [appsExtension(apps)] })`), or the tools name Views it
 * lacks. Without an argument: the review dashboard only, as in 0.16.0.
 */
export function appsExtension(options: AppsOptions = { reviewDashboard: true }): ServerExtension {
  const views = [
    ...(options.reviewDashboard === true
      ? [
          {
            name: "comforge-review-dashboard",
            uri: REVIEW_DASHBOARD_URI,
            load: VIEW_HTML[REVIEW_DASHBOARD_URI],
            title: "Comforge review dashboard",
            description:
              "Read-only view of one pull request: head, checks, advisory reviews, changed files and verified artifacts.",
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
            description:
              "Read-only view of one repository's committed knowledge: freshness, search, sections with citations, and evidence you choose to share.",
          },
        ]
      : []),
  ];
  return {
    id: APPS_EXTENSION,
    setup(ctx) {
      ctx.capability({ mimeTypes: [APP_RESOURCE_MIME] });
      for (const view of views)
        ctx.mcp.registerResource(
          view.name,
          view.uri,
          {
            title: view.title,
            description: view.description,
            mimeType: APP_RESOURCE_MIME,
            _meta: { ui: VIEW_UI_META },
          },
          async (uri) => ({
            contents: [
              {
                uri: uri.href,
                mimeType: APP_RESOURCE_MIME,
                text: await view.load(),
                // Hosts read the CSP from the content first, the listing second.
                _meta: { ui: VIEW_UI_META },
              },
            ],
          }),
        );
    },
  };
}
