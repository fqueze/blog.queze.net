The research is done. Its files:
{{dataFiles}}

Read them, then return in your report's `structure` the post's structure, for Florian to review in a minute: the order in which the post says things, not a summary of the facts. In this form:

```
# <title>
Point: <what a reader should take away, in one sentence>

1. Intro: <what the opening says to make the reader care, in one line>
2. <section heading>: <what this section establishes, in one line> (data/01)
   - <subsection, if it needs some>: <its role, in one line> (data/02)
3. …
N. End: <what the post concludes with, in one line>
```

One line per section, in the order the post goes: 2 or 3 sections between the intro and the end, sometimes 4. A section can have subsections when it needs them. A section's line says its role in the argument, not its details: the details are in the data files, and the draft will take them from there.

Follow the scope ({{dir}}/scope.md) and CLAUDE.md's style rules. If something essential is still missing, return the questions that need answering and an empty `structure`; otherwise return no questions. The factory writes `structure` to {{dir}}/structure.md: don't write any file.
