/**
 * The GitHub identity step of /callback, with GitHub replaced by a recording fake. The rest of
 * the sign-in (consent, PKCE, code exchange, resource binding, refresh, revocation) runs in workerd
 * in test/integration/redteam.test.ts; this covers what that suite cannot reach without a real
 * GitHub OAuth app.
 */
import { describe, expect, test } from "bun:test";
import { githubUserId } from "../../src/github.ts";

const env = { GITHUB_CLIENT_ID: "client-id", GITHUB_CLIENT_SECRET: "client-secret" };
const config = { origin: "https://mcp.example.test" };

type Call = { url: string; method: string; body: string; auth: string | null };
function fakeGitHub(answers: {
  token?: Response | Error;
  user?: Response | Error;
  delete?: Response | Error;
}) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: String(init?.body ?? ""),
      auth: headers.get("authorization"),
    });
    const pick = url.endsWith("/access_token")
      ? answers.token
      : url.endsWith("/user")
        ? answers.user
        : answers.delete;
    const a = pick ?? new Response("{}", { status: 404 });
    if (a instanceof Error) throw a;
    return a.clone();
  }) as typeof fetch;
  return { fetcher, calls };
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

describe("the GitHub identity step", () => {
  test("reads the numeric id with the PKCE verifier, then deletes the GitHub token", async () => {
    const g = fakeGitHub({
      token: json({ access_token: "gho_test" }),
      user: json({ id: 1001, login: "someone" }),
      delete: new Response(null, { status: 204 }),
    });
    expect(await githubUserId(env, config, "code-1", "verifier-1", g.fetcher)).toBe(1001);
    const [exchange, user, del] = g.calls;
    const form = new URLSearchParams(exchange?.body);
    expect(form.get("code")).toBe("code-1");
    expect(form.get("code_verifier")).toBe("verifier-1");
    expect(form.get("redirect_uri")).toBe("https://mcp.example.test/callback");
    expect(user?.auth).toBe("Bearer gho_test");
    expect(del).toMatchObject({
      method: "DELETE",
      url: "https://api.github.com/applications/client-id/token",
    });
    expect(JSON.parse(del?.body ?? "{}")).toEqual({ access_token: "gho_test" });
  });

  test("the token is deleted even when reading the user fails", async () => {
    for (const user of [new Response("", { status: 500 }), new Error("timeout")]) {
      const g = fakeGitHub({ token: json({ access_token: "gho_x" }), user });
      const result = githubUserId(env, config, "c", "v", g.fetcher);
      if (user instanceof Error) await expect(result).rejects.toThrow("timeout");
      else expect(await result).toBeNull();
      expect(g.calls.at(-1)?.method).toBe("DELETE");
    }
  });

  test("a failed exchange, or an id that is not a positive integer, yields no identity", async () => {
    for (const token of [json({ error: "bad_verification_code" }), json({}, 401)]) {
      const g = fakeGitHub({ token });
      expect(await githubUserId(env, config, "c", "v", g.fetcher)).toBeNull();
      expect(g.calls).toHaveLength(1); // nothing to delete, no user read
    }
    for (const id of ["1001", 0, -5, 1.5, Number.MAX_SAFE_INTEGER + 2, null]) {
      const g = fakeGitHub({ token: json({ access_token: "t" }), user: json({ id }) });
      expect(await githubUserId(env, config, "c", "v", g.fetcher)).toBeNull();
    }
  });

  test("a failed token deletion does not change the answer", async () => {
    const g = fakeGitHub({
      token: json({ access_token: "t" }),
      user: json({ id: 7 }),
      delete: new Error("network"),
    });
    expect(await githubUserId(env, config, "c", "v", g.fetcher)).toBe(7);
  });
});
