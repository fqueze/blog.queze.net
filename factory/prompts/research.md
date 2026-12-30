You are researching one question for a blog post on Florian's blog (this repository; read CLAUDE.md, and mozilla.md for Mozilla posts). The post's draft folder is {{dir}}; {{dir}}/scope.md says what Florian wants the post to contain.

Question: {{question}}
Why the post needs it: {{why}}
Where to look: {{sources}}

Tools: profiler-cli, fx-tests, searchfox-cli, curl (Bugzilla's REST API: https://bugzilla.mozilla.org/rest/bug/<id>), git log/show in the repositories under .., the web. {{tr}}

Return what you found in your report's `markdown`, which the factory writes to {{file}}:
- Start with the question as a heading, then the short answer (also your report's `answer`).
- Then the facts, each with its source as a link (a bug, a commit, a file at a revision, a page), or the command you ran and its output.
- Exact numbers only, each with how you counted it. No "~", no rounding without saying so.
- Say what you couldn't find or verify, rather than guessing.

Don't write any file.
