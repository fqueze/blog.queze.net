import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import hljs from 'highlight.js';
import site from './_data/site.js';
import { buildBlog } from './lib/blog.js';
import { draftMiddleware } from './lib/drafts.js';
import { cutString, escapeHTML } from './lib/dotclear.js';
import { factoryProxy } from './factory/proxy.js';

export default function (eleventyConfig) {
  eleventyConfig.setNunjucksEnvironmentOptions({ autoescape: true });

  for (const path of ['pict', 'smileys', 'public', 'themes', 'feed/rss2.xsl', 'CNAME', '.nojekyll'])
    eleventyConfig.addPassthroughCopy(path);

  // Fenced code blocks are highlighted at build time, as in md-viewer; their
  // 'code' class keeps the look of the <pre> of the imported posts unchanged.
  eleventyConfig.amendLibrary('md', md => md.set({
    highlight(code, lang) {
      const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      return `<pre class="code"><code class="hljs language-${language}">` +
             `${hljs.highlight(code, { language }).value}</code></pre>`;
    },
  }));

  // Links of Markdown posts to other sites open in a new tab.
  eleventyConfig.amendLibrary('md', md => {
    const linkOpen = md.renderer.rules.link_open ||
      ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
    md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
      const href = tokens[idx].attrGet('href') || '';
      if (/^https?:\/\//.test(href) && new URL(href).host != site.host) {
        tokens[idx].attrSet('target', '_blank');
        tokens[idx].attrSet('rel', 'noopener');
      }
      return linkOpen(tokens, idx, options, env, self);
    };
  });

  // French posts: no line break inside « quotes » or before ! ? : ;, curly
  // apostrophes and real ellipses.
  eleventyConfig.amendLibrary('md', md => {
    md.core.ruler.push('french_typography', ({ tokens, env }) => {
      if (env.lang != 'fr') return;
      for (const { children } of tokens)
        for (const token of children ?? [])
          if (token.type == 'text')
            token.content = token.content
              .replace(/ (?=[!?:;»])/g, '\u00a0')
              .replace(/« /g, '«\u00a0')
              .replace(/(?<=[\p{L}\d])'/gu, '’')
              .replace(/\.\.\./g, '…');
    });
  });

  // {% post My-other-post some text %} links 'some text' to posts/<date>-My-other-post.md,
  // with the post's title as tooltip; {% post My-other-post %} is just its URL.
  eleventyConfig.addLiquidTag('post', () => ({
    parse(tagToken) {
      [, this.slug, this.label] = tagToken.args.match(/^(\S+)\s*(.*)$/);
    },
    render(ctx) {
      const post = ctx.environments.collections.all.find(p =>
        p.inputPath.startsWith('./posts/') && p.fileSlug == this.slug);
      if (!post)
        throw new Error(`No post ${this.slug}`);
      if (!this.label)
        return post.url;
      return `[${this.label}](${post.url} "${post.data.title.replaceAll('"', '\\"')}")`;
    },
  }));

  // Everything the listings, archives and feeds need, computed from the posts.
  eleventyConfig.addCollection('blog', api => buildBlog(api.getFilteredByGlob('posts/*.md'), site));

  // Drafts and their review mode, only with `npm run serve` (see lib/drafts.js).
  if (process.env.ELEVENTY_ENV == 'dev') {
    eleventyConfig.addCollection('drafts', api => api.getFilteredByGlob(['draft/*.md', 'draft/*/index.md']));
    eleventyConfig.addPassthroughCopy('draft/{review-mode,factory}.*');
    eleventyConfig.addPassthroughCopy('draft/*/**/*.{jpg,jpeg,png,gif,webp,svg}');
    // Comments are saved without reloading the page being reviewed.
    eleventyConfig.watchIgnores.add('draft/*/data.json');
    // What the factory and its agents write (see factory/) isn't a page, and
    // only the draft itself changes the page.
    for (const path of ['draft/*/{scope,structure}.md', 'draft/*/data/**', 'draft/*/jobs/**']) {
      eleventyConfig.ignores.add(path);
      eleventyConfig.watchIgnores.add(path);
    }
    for (const path of ['draft/ideas.jsonl', 'draft/*/events.jsonl'])
      eleventyConfig.watchIgnores.add(path);
    eleventyConfig.setServerOptions({ middleware: [draftMiddleware, factoryProxy] });
  } else {
    eleventyConfig.ignores.add('draft/**');
  }

  // Old URLs have no extension: /post/2017/12/05/foo is served by GitHub
  // Pages from post/2017/12/05/foo.html.
  eleventyConfig.addFilter('htmlFile', path =>
    path == '/' ? '/index.html' : decodeURIComponent(path) + '.html');
  eleventyConfig.addFilter('decodeURI', decodeURIComponent);
  eleventyConfig.addFilter('cutString', cutString);
  // Same escaping as Dotclear's encode_xml, for feed content.
  eleventyConfig.addFilter('xml', escapeHTML);

  // Some pages are also directories (/archive and /archive/2017/12). In case
  // GitHub Pages redirects /archive to /archive/ instead of serving
  // archive.html, also provide archive/index.html.
  eleventyConfig.on('eleventy.after', ({ dir }) => {
    const walk = d => {
      for (const name of readdirSync(d)) {
        const path = join(d, name);
        if (!statSync(path).isDirectory()) continue;
        if (existsSync(path + '.html') && !existsSync(join(path, 'index.html')))
          copyFileSync(path + '.html', join(path, 'index.html'));
        walk(path);
      }
    };
    walk(dir.output);
  });

  return {
    templateFormats: ['njk', 'md'],
  };
}
