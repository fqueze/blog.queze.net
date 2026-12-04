# Mozilla posts

- A bug is "bug 1234" linking to the bug. The link title is "Bug N - <the real Bugzilla summary>", taken from the REST API, never a commit message.
- Several bugs for one item: a link on each word, or a buglist. A count of bugs links to a buglist of exactly those bugs. Counting patches is fine when a bug had several.
- Only call something a user-facing bug if users can really hit it. Local runs can still differ from CI.
- Never mention fix-factory in posts (not public yet); "an agent" is fine. Don't mention the private debugging skill either.
- Agent transcripts are on the `tr` machine: `ssh tr`, then grep `~/.claude/projects/*/*.jsonl` (subagents are in `*/subagents/`). Fix-factory job events, with each job's `--session-id`, are in `/build/fix-factory-state/requests/<request>/events.jsonl`; investigation notes are under `items/<item>/notes/`. On `tr`, `fx-tests` needs `PATH=$HOME/.nvm/versions/node/v24.15.0/bin:$PATH`.
