// The integration code: what you put in your own tool or agent host.
// #region production
import {
  type Commenter,
  createExchange,
  createGitHubHttp,
  createGitHubThread,
  createIssueArtifactProvider,
  createReleaseAssetProvider,
  type Provider,
  type ProviderId,
  type ThreadReader,
} from "@comforge/artifacts";

/** The exchange against real GitHub: the platform `fetch`, a token from the environment. */
export function githubExchange(repository: `${string}/${string}`, viewer: string) {
  const [owner, name] = repository.split("/") as [string, string];
  const http = createGitHubHttp({ token: async () => process.env.GITHUB_TOKEN ?? "" });
  const thread = createGitHubThread(http, repository);
  return exchangeFor(repository, viewer, thread, {
    "github-issue-artifact": createIssueArtifactProvider(http, { owner, name }),
    "github-release-asset": createReleaseAssetProvider(http, { owner, name }),
  });
}
// #endregion production

/** Any thread and any storage: the same exchange, whoever hosts the conversation and the bytes. */
export function exchangeFor(
  repository: string,
  viewer: string,
  thread: ThreadReader & Commenter,
  providers: Partial<Record<ProviderId, Provider>>,
  clock?: () => Date,
) {
  return createExchange({ repository, viewer, thread, commenter: thread, providers, clock });
}
