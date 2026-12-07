/**
 * The GitHub identity step of sign-in (src/auth.ts, /callback): GitHub proves who the user is,
 * and nothing else. Separate from auth.ts so it can be tested without the Worker runtime.
 */
import type { Env } from "./env.ts";

const GITHUB_TOKEN = "https://github.com/login/oauth/access_token";
const GITHUB_USER = "https://api.github.com/user";
const GITHUB_TIMEOUT_MS = 8_000;

/**
 * The GitHub identity step: exchange the code (with the PKCE verifier), read the numeric user id,
 * and always delete the GitHub token afterwards. `fetcher` is replaceable for tests only.
 */
export async function githubUserId(
  env: Pick<Env, "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET">,
  config: { origin: string },
  code: string,
  verifier: string,
  fetcher: typeof fetch = fetch,
): Promise<number | null> {
  const exchange = await fetcher(GITHUB_TOKEN, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: `${config.origin}/callback`,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
  });
  const token = exchange.ok
    ? ((await exchange.json()) as { access_token?: unknown }).access_token
    : undefined;
  if (typeof token !== "string" || token.length === 0) return null;
  try {
    const user = await fetcher(GITHUB_USER, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "user-agent": "comforge-knowledge-mcp",
      },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    const id = user.ok ? ((await user.json()) as { id?: unknown }).id : undefined;
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
  } finally {
    // The GitHub token is not kept: delete it now (best effort; it also expires unused).
    await fetcher(`https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/token`, {
      method: "DELETE",
      headers: {
        authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
        accept: "application/vnd.github+json",
        "user-agent": "comforge-knowledge-mcp",
        "content-type": "application/json",
      },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    }).catch(() => {});
  }
}
