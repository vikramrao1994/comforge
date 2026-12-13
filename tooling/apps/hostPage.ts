/**
 * The browser half of tooling/apps/viewHost.ts: a minimal MCP Apps host built on the official
 * AppBridge (@modelcontextprotocol/ext-apps/app-bridge). It renders the View in a sandboxed
 * iframe (`allow-scripts` only, no same origin) under the CSP the View's resource metadata allows
 * (no network: inline script and style, data: images), and forwards the View's tool calls to the
 * host's server-side endpoint, which calls the comforge server. Query: ?theme=light|dark&pr=N.
 */
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
const pr = Number(params.get("pr") ?? "0");
document.documentElement.dataset.theme = theme;
document.body.style.background = theme === "dark" ? "#020617" : "#f1f5f9";

const call = async (body: unknown) =>
  (await fetch("/call", { method: "POST", body: JSON.stringify(body) })).json();

const csp =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
const view = (await (await fetch("/view")).text()).replace(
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
bridge.oncalltool = async (request) => call(request);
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
