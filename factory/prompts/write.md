Write the blog post draft {{draft}} for Florian's blog (this repository). Follow CLAUDE.md, and mozilla.md for Mozilla posts, to the letter.

- What the post contains: {{dir}}/structure.md, which Florian approved, within {{dir}}/scope.md.
- What Florian told the agents that planned the research and the structure, in order. Don't go against any of it; when two disagree, the later one wins:

{{feedback}}

- The facts: only those in the research files below. Where one is missing, write `TODO: <what's missing>` rather than inventing it.
{{dataFiles}}
- {{images}}
- Front matter like the other drafts and posts: `title`, `date` (now, Paris time, as 2026-12-05T22:00:00), `category` (one of `_data/site.js`'s), `tags`.
- Look at a few recent posts in posts/ for the tone and the format.

Write only {{draft}} and its images.
