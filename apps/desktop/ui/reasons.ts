/**
 * Reason codes in words. The engine records a code on a job (`reason`, `reasonCode`); the primary
 * screens say what it means and what the person can do, and keep the exact code for the details.
 * A code this build does not know is shown as it is, never guessed at.
 */
export interface Reason {
  /** What happened, in a sentence. */
  summary: string;
  /** What the person can do next, if anything. */
  next?: string;
}

const REASONS: Record<string, Reason> = {
  "manual-takeover": {
    summary: "You are continuing this job in your own terminal.",
    next: "Commit your work, then return the job so its head is verified.",
  },
  "manual-returned": {
    summary: "You returned this job. Its head is not verified yet.",
    next: "Retry: the repository's checks run on it, without another launch.",
  },
  "profile-changed": {
    summary: "The model or options approved for this job are not allowed any more.",
    next: "Review the approval and choose again.",
  },
  "awaiting-authorization": {
    summary: "Waiting for your approval.",
    next: "Review the approval and authorize it, or leave it.",
  },
  "authorization-missing": {
    summary: "The job has no authorization.",
    next: "Review the approval and authorize it.",
  },
  "authorization-expired": {
    summary: "The authorization expired before the job finished.",
    next: "Authorize it again if it should continue.",
  },
  "authorization-exhausted": {
    summary: "The authorization's launches are used up.",
    next: "Authorize it again with a new launch budget, or cancel the job.",
  },
  "authorization-revoked": {
    summary: "The authorization was revoked.",
    next: "Authorize it again only if the revocation was a mistake.",
  },
  "authorization-mismatch": {
    summary: "The authorization was for a different specification or head than the job now has.",
    next: "Review the job again and authorize what it is now.",
  },
  "authorization-conflict": {
    summary: "Another authorization for this job is already in place.",
    next: "Replace it from the approval screen if you meant to.",
  },
  "awaiting-answer": {
    summary: "The agent asked a question and is waiting.",
    next: "Answer it on the job's page, or stop the job.",
  },
  "awaiting-merge": {
    summary: "The pull request is open; cleanup waits until it is merged or closed.",
    next: "Review and merge the pull request on GitHub; nothing here merges.",
  },
  "preflight-failed": {
    summary: "A check before launch failed, so no agent was started.",
    next: "Fix what the findings below name, then retry.",
  },
  "verify-failed": {
    summary: "The repository's validation failed on the agent's work.",
    next: "Read the failing command's output; retry once the cause is fixed.",
  },
  "verify-unavailable": {
    summary: "Validation could not run (a tool or engine is missing). The agent's work is kept.",
    next: "Install what is missing; a retry resumes at verification without a new launch.",
  },
  "delivery-refused": {
    summary: "Delivery stopped before it wrote anything; the work is kept.",
    next: "Fix the named cause; a retry delivers again without a new launch.",
  },
  "delivery-incomplete": {
    summary: "Delivery stopped part-way and its outcome is not known.",
    next: "Reconcile the job to read back what actually happened.",
  },
  "delivery-unverified": {
    summary: "Delivery's result could not be confirmed.",
    next: "Reconcile the job to read back what actually happened.",
  },
  "completion-invalid": {
    summary: "The agent's completion did not meet the repository's contract.",
    next: "Read the fields named in the details; retry or cancel.",
  },
  "max-attempts": {
    summary: "The job used all of its attempts.",
    next: "Cancel it, or authorize a new job once the cause is fixed.",
  },
  "head-moved": {
    summary: "The branch moved while the job ran.",
    next: "Review the new head and authorize again if it should continue.",
  },
  "head-changed": {
    summary: "The branch changed since the job was authorized.",
    next: "Review the new head and authorize again.",
  },
  "specification-changed": {
    summary: "The issue's specification changed after approval.",
    next: "Review the new specification and authorize again.",
  },
  "policy-widened": {
    summary: "The repository's agent settings would allow more than the policy permits.",
    next: "Review the settings named in the details.",
  },
  "policy-unenforceable": {
    summary: "The agent policy cannot be enforced with this agent client.",
    next: "Choose an agent client that enforces it, or change the policy.",
  },
  "agent-settings-changed": {
    summary: "The agent's settings changed in the checkout during the run.",
    next: "Review the change named in the details before continuing.",
  },
  "agent-unavailable": {
    summary: "The agent client is not installed or not signed in.",
    next: "Install or sign in to the agent client, then retry.",
  },
  "agent-unsupported-version": {
    summary: "The installed agent client's version is not supported.",
    next: "Update the agent client, then retry.",
  },
  "agent-timeout": {
    summary: "The agent ran past its time limit and was stopped.",
    next: "Retry, or raise the limit in the configuration.",
  },
  "agent-exit": {
    summary: "The agent exited with an error.",
    next: "Read the output tail; retry once the cause is fixed.",
  },
  "agent-blocked": {
    summary: "The agent reported that it could not continue.",
    next: "Read its last message; answer, retry or cancel.",
  },
  "agent-cancelled": { summary: "The agent's run was cancelled." },
  "cancelled-by-owner": { summary: "You cancelled this job." },
  "cancel-requested": {
    summary: "Cancellation was requested; the engine has not confirmed it yet.",
  },
  "secrets-refused": {
    summary: "A secret the job needs was not allowed for this phase.",
    next: "Review the secret bindings in the dispatcher settings.",
  },
  "policy-changed": {
    summary: "The repository's permissions changed after this job was approved.",
    next: "Review the permissions, then approve the job again under them.",
  },
  "ci-infrastructure": {
    summary:
      "The pull request's checks failed for a reason that is not the code: cancelled, timed out or an error.",
    next: "Re-run the checks on GitHub, or look at the CI service. Nothing is corrected automatically.",
  },
  "ci-unknown": {
    summary:
      "The pull request's checks cannot be judged: an action is required, or only skipped checks reported.",
    next: "Look at the checks on GitHub. Skipped checks never count as passing.",
  },
  "follow-up-queued": {
    summary: "A follow-up round was queued within the budget you approved.",
    next: "Nothing to do: it runs when the dispatcher picks it up. You can stop the rounds from the job.",
  },
  "follow-up-skipped": {
    summary: "No follow-up round started for this event.",
    next: "The job's activity says why. A round needs your budget, this repository's permission and an unchanged policy.",
  },
  "follow-up-stopped": {
    summary: "Follow-up rounds are stopped for this pull request.",
    next: "Resume them from the job, or approve a correction yourself.",
  },
  "follow-up-resumed": {
    summary: "Follow-up rounds may start again within the budget.",
    next: "Nothing to do.",
  },
  "follow-up-expired": {
    summary: "The follow-up budget's time ran out.",
    next: "A further correction needs your approval.",
  },
  "follow-up-exhausted": {
    summary: "The follow-up budget is spent.",
    next: "A further correction needs your approval.",
  },
  "policy-unbound": {
    summary: "This job was approved before approvals recorded the permissions they cover.",
    next: "Review the repository's permissions, then approve the job again. Nothing was launched.",
  },
  "secrets-unapproved": {
    summary: "The job needs a secret that is not approved.",
    next: "Approve the secret binding in the dispatcher settings if it is intended.",
  },
  "isolation-unsupported": {
    summary: "The configured isolation is not available on this computer.",
    next: "Change the isolation setting, or run on a computer that supports it.",
  },
  "attended-not-interactive": {
    summary: "An attended run needs a person at the terminal.",
    next: "Start the dispatcher attended from a terminal, or run it unattended.",
  },
  "checkout-tampered": {
    summary: "The job's checkout changed outside the dispatcher.",
    next: "Reconcile the job; do not continue on a tampered checkout.",
  },
  "checkout-unsafe": {
    summary: "The job's checkout is not safe to use.",
    next: "Reconcile the job and read the details.",
  },
  "checkout-invalid": {
    summary: "The job's checkout is missing or invalid.",
    next: "Reconcile the job and read the details.",
  },
  "prepare-failed": {
    summary: "Preparing the checkout failed.",
    next: "Read the details; retry once the cause is fixed.",
  },
  "prepare-refused": { summary: "Preparing the checkout was refused.", next: "Read the details." },
  "process-unknown": {
    summary: "The agent process's state is unknown.",
    next: "Reconcile the job to find out what happened.",
  },
  "owner-keys-unavailable": {
    summary: "The owner keys could not all be read, so nothing was signed or sent.",
    next: "Run the doctor check; it names the source it could not read.",
  },
  "recovery-exhausted": {
    summary: "Reconciliation was tried as often as allowed.",
    next: "Read the details; cancel the job if it cannot be recovered.",
  },
  "cleanup-failed": {
    summary: "Cleanup after the pull request failed.",
    next: "Read the details; cleanup can be planned again.",
  },
  "cleanup-exhausted": {
    summary: "Cleanup was tried as often as allowed.",
    next: "Clean up the checkout by hand; the details name it.",
  },
  superseded: { summary: "A newer revision of the issue replaced this job." },
  "queue-full": {
    summary: "The dispatcher's queue is full; the job waits.",
    next: "Wait, or raise the concurrency limit.",
  },
};

/** The reason in words, or the code itself when this build does not know it. */
export function explain(code: string | null | undefined): Reason | null {
  if (!code) return null;
  return REASONS[code] ?? { summary: code };
}

/** Whether a code has words here (for tests and for showing the code separately). */
export const known = (code: string) => Object.hasOwn(REASONS, code);
