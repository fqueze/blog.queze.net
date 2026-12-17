# Writing posts

Drafts are `draft/<date>-<slug>.md`, reviewed in the browser; review comments get pasted here. "Publish" creates `posts/<date>-<slug>.md`: commit only that file, as "Blog about …". Don't push. Later edits to a published post go inside the sentence, before its period: "… soon (EDIT: [landed](url))."

For posts in the Mozilla category, also follow [mozilla.md](mozilla.md).

## Style
- Short. No padding intros, no filler at the end; the last sentence must make sense.
- No jokes in serious technical posts (other posts may be funny).
- Lists of examples: 1–3 words per item, mostly links.
- Headings say what the section is, not what it isn't.
- No vague "This"/"it": name the thing.
- When I give context in a comment, it's for you, not for the post.

## Accuracy
- Don't overclaim: no "always", "every", "in progress", "last step" unless it's literally true.
- No "~" approximations or "(with X)" shortcuts: get exact numbers, and be ready to explain how you counted.
- Verify subagent claims (authorship, dates, status) before using them.

## Links
- Link to another post with `{% post <file name without date> link text %}`, not its URL.
- Put the link on the phrase it supports, not on a jargon word that looks like a definition link.
- If there's no doc for something, don't link to a loosely related page.
