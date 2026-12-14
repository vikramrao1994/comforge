/**
 * The browser half of tooling/apps/viewHost.ts: a minimal MCP Apps host built on the official
 * AppBridge (@modelcontextprotocol/ext-apps/app-bridge). It renders the View in a sandboxed
 * iframe (`allow-scripts` only, no same origin) under the CSP built from the View resource's own
 * `_meta.ui.csp` (empty domain lists: no network), keeps the View to the tools whose visibility
 * includes it, and forwards those calls to the host's server-side endpoint. Query:
 * ?theme=light|dark&pr=N.
 */
import {
  AppBridge,
  isToolVisibilityModelOnly,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
const pr = Number(params.get("pr") ?? "0");
document.documentElement.dataset.theme = theme;
document.body.style.background = theme === "dark" ? "#020617" : "#f1f5f9";

const call = async (body: unknown) =>
  (await fetch("/call", { method: "POST", body: JSON.stringify(body) })).json();

interface UiCsp {
  connectDomains?: string[];
  resourceDomains?: string[];
  frameDomains?: string[];
  baseUriDomains?: string[];
}
/** The View's CSP from its resource metadata, as the MCP Apps specification derives it. */
function cspOf(csp: UiCsp): string {
  const list = (xs: string[] | undefined, none = "'none'") =>
    xs && xs.length > 0 ? xs.join(" ") : none;
  const resources = (csp.resourceDomains ?? []).join(" ");
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${resources}`.trim(),
    `style-src 'unsafe-inline' ${resources}`.trim(),
    `img-src data: ${resources}`.trim(),
    `font-src ${list(csp.resourceDomains)}`,
    `connect-src ${list(csp.connectDomains)}`,
    `frame-src ${list(csp.frameDomains)}`,
    `base-uri ${list(csp.baseUriDomains)}`,
    "form-action 'none'",
  ].join("; ");
}

const resource = (await (await fetch("/view")).json()) as {
  html: string;
  meta: { ui?: { csp?: UiCsp } } | null;
  tools: { name: string; _meta?: Record<string, unknown> }[];
};
const csp = cspOf(resource.meta?.ui?.csp ?? {});
document.body.dataset.csp = csp;
const view = resource.html.replace(
  "<head>",
  `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`,
);
const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts");
frame.title = "Comforge review dashboard";
frame.style.cssText = "width:100%;height:100vh;border:0;display:block";
frame.srcdoc = view;
document.body.append(frame);
await new Promise((r) => frame.addEventListener("load", r, { once: true }));

const bridge = new AppBridge(
  null,
  { name: "comforge-view-host", version: "1" },
  { serverTools: {} },
  { hostContext: { theme, displayMode: "inline" } },
);
const refused: string[] = [];
bridge.oncalltool = async (request) => {
  // The host's duty: a tool whose visibility excludes the View is not the View's to call.
  const tool = resource.tools.find((t) => t.name === request.name);
  if (!tool || isToolVisibilityModelOnly(tool as never)) {
    refused.push(request.name);
    document.body.dataset.refused = refused.join(",");
    throw new Error(`${request.name} is not available to this View`);
  }
  return call(request);
};
bridge.onsizechange = ({ height }) => {
  if (height) frame.style.height = `${Math.ceil(height) + 4}px`;
};
bridge.oninitialized = async () => {
  const args = { repository: "widgets", number: pr };
  await bridge.sendToolInput({ arguments: args });
  await bridge.sendToolResult(await call({ name: "comforge_pr", arguments: args }));
  document.body.dataset.sent = "true";
};
const target = frame.contentWindow as Window;
await bridge.connect(new PostMessageTransport(target, target));
