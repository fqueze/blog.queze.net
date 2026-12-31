// Drafts, reviewed with draft/review-mode.js and published to posts/. Only
// used by `npm run serve`. A draft <name> is draft/<name>.md or
// draft/<name>/index.md; draft/<name>/ also holds its images (in subfolders
// if you like) and data.json.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync }
  from 'node:fs';
import { dirname, join } from 'node:path';
import site from '../_data/site.js';
import { appendJsonl, eventsFile, foldPost, IDEAS_FILE, readJsonl, slugify } from '../factory/state.js';

const imageRe = /\.(jpe?g|png|gif|webp|svg)$/i;

function draftSource(name) {
  return [join('draft', name + '.md'), join('draft', name, 'index.md')].find(existsSync);
}

// draft/<name>/data.json holds the review comments, and the publication.
export function loadDraftData(name) {
  try {
    return JSON.parse(readFileSync(join('draft', name, 'data.json'), 'utf-8'));
  } catch {
    return { comments: [] };
  }
}

export function saveDraftData(name, data) {
  mkdirSync(join('draft', name), { recursive: true });
  writeFileSync(join('draft', name, 'data.json'), JSON.stringify(data, null, 2) + '\n');
}

// Paris wall time, as in the 'date' of posts: 2027-01-31T14:00:00.
function localNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: site.timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date()).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00`;
}

// Writes posts/<date>-<slug>.md dated now (or with the draft's date, if its
// front matter says `backdated: true`), and copies the images to pict/.
// The slug comes from the post's title, not from the draft's name.
function publishDraft(name) {
  const dir = join('draft', name);
  const published = loadDraftData(name).post;
  if (published)
    throw new Error(`Already published as ${published}`);
  const sourcePath = draftSource(name);
  const source = readFileSync(sourcePath, 'utf-8');
  const match = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match)
    throw new Error('Missing front matter');
  let [, frontMatter, body] = match;
  const title = frontMatter.match(/^title:\s*(.*)$/m)?.[1]?.replace(/^["']|["']$/g, '');
  if (!title)
    throw new Error('Missing title');
  const slug = slugify(title);
  const todos = body.match(/TODO:/g);
  if (todos)
    throw new Error(`${todos.length} TODO marker(s) left in the draft`);

  const backdated = /^backdated:\s*true\s*$/m.test(frontMatter);
  const date = backdated ? frontMatter.match(/^date:\s*(\S+)/m)?.[1] : localNow();
  if (!date)
    throw new Error('backdated: true, but no date');
  const postPath = join('posts', `${date.slice(0, 10)}-${slug}.md`);
  if (existsSync(postPath))
    throw new Error(`${postPath} already exists`);

  // Images are referenced by their path in a folder of draft/<name>/ (like bx/IMG_6644.jpg),
  // and from /pict/ with the same path in posts. Only the referenced ones are copied.
  const refRe = /(\]\(|src=")(?:\.\/)?([\w./-]+)(?=[)"\s])/g;
  const images = [...new Set([...body.matchAll(refRe)].map(m => m[2])
    .filter(p => imageRe.test(p) && !p.startsWith('/') && !p.includes('..') && !p.includes('://')))];
  for (const image of images) {
    const src = join(dir, image), dest = join('pict', image);
    if (!image.includes('/'))
      throw new Error(`${image} must be in a folder of ${dir}/ (like bx/${image}), published as pict/<folder>/`);
    if (!existsSync(src))
      throw new Error(`${src} is referenced but missing`);
    if (existsSync(dest) && !readFileSync(dest).equals(readFileSync(src)))
      throw new Error(`${dest} already exists`);
  }
  for (const image of images) {
    mkdirSync(dirname(join('pict', image)), { recursive: true });
    copyFileSync(join(dir, image), join('pict', image));
  }
  body = body.replace(refRe, (all, before, path) => images.includes(path) ? `${before}/pict/${path}` : all);

  frontMatter = frontMatter.split('\n').filter(line => !/^(date|backdated):/.test(line))
    .map(line => /^title:/.test(line) ? `${line}\ndate: ${date}` : line).join('\n');
  writeFileSync(postPath, `---\n${frontMatter}\n---\n${body}`);

  const url = `/post/${date.slice(0, 10).replaceAll('-', '/')}/${slug}`;
  const data = loadDraftData(name);
  Object.assign(data, { published: new Date().toISOString(), post: postPath, url });
  saveDraftData(name, data);
  const { ideaId } = foldPost(readJsonl(eventsFile(name)));
  if (ideaId)
    appendJsonl(IDEAS_FILE, { type: 'status', id: ideaId, status: 'published', slug: name });

  return {
    post: postPath,
    url,
    gitCommands: [
      `git add ${postPath} ${images.map(i => join('pict', i)).join(' ')}`.trim(),
      `git commit -m 'Add the "${title.replaceAll("'", "'\\''")}" post'`,
      'git push',
    ],
  };
}

// Dev server middleware for the draft API.
export function draftMiddleware(req, res, next) {
  const match = req.url.match(/^\/api\/draft\/([\w-]+)\/(data|comments|publish)$/);
  if (!match || !draftSource(match[1]))
    return next();
  const [, name, action] = match;
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  if (req.method == 'GET' && action == 'data')
    return send(200, loadDraftData(name));

  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    try {
      if (req.method == 'PATCH' && action == 'comments') {
        const data = loadDraftData(name);
        data.comments = JSON.parse(body).comments || [];
        saveDraftData(name, data);
        send(200, { success: true });
      } else if (req.method == 'POST' && action == 'publish') {
        send(200, publishDraft(name));
      } else {
        send(405, { error: 'Method not allowed' });
      }
    } catch (error) {
      send(500, { error: error.message });
    }
  });
}
