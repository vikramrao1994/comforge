import { GitHubAdapterError } from "./errors.js";
/** The publisher identity of an issue GitHub returned: a plain projection, no decision. */
export function publisherOf(issue) {
    return {
        accountId: issue.authorId,
        login: issue.author,
        accountType: issue.authorType,
        appId: issue.performedViaGitHubAppId,
        appSlug: issue.performedViaGitHubApp,
        association: issue.authorAssociation === "" ? null : issue.authorAssociation,
    };
}
export async function readSpecificationIssue(evidence, protocol, number) {
    const issue = await evidence.getIssue(number);
    if (issue.isPullRequest)
        throw new GitHubAdapterError("wrong-target", `#${number} is a pull request, not a specification issue`);
    if (issue.title.truncated || issue.body.truncated)
        throw new GitHubAdapterError("incomplete", `#${number} exceeds the text limit; its digest cannot be checked`);
    const verification = protocol.verifyPublishedSpecification({
        title: issue.title.text,
        body: issue.body.text,
    });
    return {
        issue,
        verification,
        specification: protocol.extractSpecificationBody(issue.body.text),
        verified: verification?.digestMatches === true,
        publisher: publisherOf(issue),
    };
}
/**
 * What already exists for a specification about to be published, from every issue in the
 * repository (refuses `incomplete` beyond the listing limit). `replayed`: the same idempotency
 * key already published this exact specification. `existing`: the ticket is published with
 * this digest. A key or ticket already used for different content is a `conflict`.
 */
export async function reconcileSpecification(evidence, protocol, request) {
    const published = [];
    for (const issue of await evidence.listIssues({ state: "all" })) {
        // A cut body could hide its marker, and "absent" would then invite a duplicate.
        if (issue.body.truncated)
            throw new GitHubAdapterError("incomplete", `#${issue.number} exceeds the text limit; cannot reconcile`);
        const marker = protocol.parsePublishedMarker(issue.body.text);
        if (marker)
            published.push({ issue, marker });
    }
    const sameKey = published.find((p) => p.marker.keyDigest === request.keyDigest);
    if (sameKey) {
        if (sameKey.marker.ticketId === request.ticketId && sameKey.marker.digest === request.digest)
            return { outcome: "replayed", ...sameKey };
        throw new GitHubAdapterError("conflict", "The idempotency key was already used for a different specification", {
            issue: sameKey.issue.number,
        });
    }
    const sameTicket = published.find((p) => p.marker.ticketId === request.ticketId);
    if (sameTicket) {
        if (sameTicket.marker.digest === request.digest)
            return { outcome: "existing", ...sameTicket };
        throw new GitHubAdapterError("conflict", `${request.ticketId} is already published with different content`, {
            issue: sameTicket.issue.number,
        });
    }
    return { outcome: "absent" };
}
