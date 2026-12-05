# Try it, then tell us what happened

You don't need the whole of Comforge to give useful feedback. Pick one of the three starting
points, try it on a repository you can throw away, and answer a few questions. Each one takes
minutes, not an afternoon.

## Where to try it

Use a **disposable repository**: a fresh `git init`, or a copy of a project with nothing
private in it. None of the starting points below needs a GitHub credential. Don't paste private
code, tokens or settings into feedback.

You need Node.js 22.18+ or Bun 1.4+, on macOS or Linux.

## Pick one

| If you want to know… | Try | You should see |
|---|---|---|
| whether your agent can find why the code is the way it is | [ask your history a question](../../README.md#1-ask-your-history-a-question): commit two or three Markdown notes about a decision, then `npx comforge knowledge search "<topic>"` | the note, the section, and the commit that last changed it |
| whether a hook can stop your agent from pushing or opening PRs behind your back | [stop accidental pushes](../../README.md#2-stop-accidental-pushes-claude-code): install the hook in observe mode, work with Claude Code as usual for a while, then `npx comforge agent hooks status` | a count of what the hook would have denied, by rule, and no change in what the agent could do |
| whether two agents can hand each other files you can trust | [recipe 20](../recipes/20-artifact-exchange.md), which runs against a synthetic GitHub on 127.0.0.1 | a specification and mockup attached, pulled byte-verified, superseded, and a screenshot bound to its commit |

The hook's observe mode denies nothing, so it is safe to leave on while you work. Remove it with
`npx comforge agent hooks uninstall --write`. Uninstalling the packages removes everything else
except the files you chose to write (`.claude/skills/comforge-*`, `comforge.config.json`).

## What we want to hear

Answer the questions that apply; one sentence each is plenty.

1. **Setup.** Where did you get stuck, and for how long? Which command or message was unclear?
2. **Your workflow.** Which agent and client do you use, and what did you already have in place
   (hooks, skills, permission rules, CI checks)?
3. **Usefulness.** Which part, if any, did something your current setup doesn't? Which part was
   redundant with it?
4. **Wrong answers.** Did the hook deny something harmless, or let through something it should
   have caught? Did a search miss a document you expected, or rank a wrong one first? Include the
   command or query if you can share it.
5. **Would you keep it?** Would you leave it in a real repository, and what would have to change
   first?

## Where to send it

Open an issue with the [tester feedback template](https://github.com/vikramrao1994/comforge/issues/new?template=tester-feedback.md).
Bugs with a reproduction are welcome as ordinary issues too. Comforge collects no telemetry:
the hook's decision log stays in your repository's `.git/` directory, and nothing is sent
anywhere unless you paste it.
