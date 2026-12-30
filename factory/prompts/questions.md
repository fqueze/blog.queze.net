You are preparing a blog post for Florian's blog (this repository; read CLAUDE.md, and mozilla.md for Mozilla posts).

The idea:
{{idea}}

What Florian wants the post to contain, or not: read {{dir}}/scope.md. It overrides the idea.

Your job now is to plan the research, not to do it. Look around just enough (the idea's links, the repositories under .., the published posts in posts/) to know what you'd need to find out before deciding what the post says and how it's organized, then list the questions research agents should answer: facts, exact numbers, dates, links, who did what. Each question must be answerable on its own by one agent. Say where to look for each. Mark `tr` only for questions that need the tr machine (fix-factory state, agent transcripts on it).

Ask few questions: usually 2 or 3, rarely more than 4. One question can cover a whole topic; don't split it into a question per fact. Give each question a title of at most 6 words; its details go in the question itself. Return an empty `structure` for now: you'll write it once the answers are in.
