// The factory's web server, run by the orchestrator: the state of ideas and
// posts as JSON for draft/factory.js, a stream telling it when they changed,
// the commands your clicks send, and pages for the files agents wrote and for
// their jobs. The dev server forwards /api/factory and /factory/ to it
// (factory/proxy.js).
import { existsSync, readdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, normalize, resolve } from 'node:path';
import markdownIt from 'markdown-it';
import { conversation, parseLog, toolCallText, transcriptPath } from './agents.js';
import {
  appendEvent, appendJsonl, DRAFT_DIR, draftFile, eventsFile, factorySlugs, foldPost, IDEAS_FILE, jobDir,
  postDir, readIdeas, readJson, readJsonl, slugFor,
} from './state.js';
import { loadDraftData, saveDraftData } from '../lib/drafts.js';

const md = markdownIt({ html: false, linkify: true });
md.linkify.set({ fuzzyLink: false }); // CLAUDE.md isn't a domain
const COMMANDS = ['revise-questions', 'approve-questions', 'revise-structure', 'draft', 'critic', 'send-review', 'retry', 'drop'];
const CLAUDE_PROFILER = process.env.CLAUDE_PROFILER ?? resolve('..', 'claude-profiler', 'index.js');

const escape = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const LABELS = { questions: 'Questions', structure: 'Structure', write: 'Draft', critic: 'Critical review', revise: 'Revision' };
const jobLabel = spec => spec.kind == 'research' ? `Research: ${spec.question.title ?? spec.question.question}` : LABELS[spec.kind] ?? spec.kind;

function draftTitle(slug) {
  const file = draftFile(slug);
  if (!existsSync(file)) return undefined;
  return readFileSync(file, 'utf-8').match(/^title:\s*"?(.*?)"?\s*$/m)?.[1];
}

function jobView(slug, job) {
  const result = readJson(join(jobDir(slug, job.id), 'result.json'));
  const base = `/factory/${slug}/job/${job.id}`;
  return {
    id: job.id, kind: job.spec.kind, label: jobLabel(job.spec), state: job.state, model: job.model,
    start: job.start, end: job.end, durationMs: job.durationMs, costUsd: job.costUsd, error: job.error,
    summary: result?.answer ?? result?.summary,
    hasResult: !!result,
    transcript: `${base}/transcript`,
    profile: job.session && existsSync(transcriptPath('.', job.session)) ? `${base}/profile` : undefined,
  };
}

// Everything the draft list and the draft page show about a post.
export function postView(slug) {
  const post = foldPost(readJsonl(eventsFile(slug)));
  const data = loadDraftData(slug);
  const dir = postDir(slug);
  const jobs = [...post.jobs.values()].map(j => jobView(slug, j));
  const fileLink = (label, path) => existsSync(join(dir, path)) ? [{ label, href: `/factory/${slug}/file/${path}` }] : [];
  const resultLink = (label, job) => job ? [{ label, href: `/factory/${slug}/job/${job}/result` }] : [];
  const dataDir = join(dir, 'data');
  const links = [
    ...resultLink('Questions', post.questionsJob),
    ...fileLink('Structure', 'structure.md'),
    ...(existsSync(draftFile(slug)) ? [{ label: 'Draft', href: `/draft/${slug}/` }] : []),
    ...resultLink('Critique', post.critiqueJob),
  ];
  const result = job => job ? readJson(join(jobDir(slug, job), 'result.json')) : undefined;
  // The research: each data file, with its question's title and short answer
  // (from its agent's report, or the file's first paragraph).
  const researched = new Map([...post.jobs.values()].filter(j => j.spec.kind == 'research' && j.state == 'done')
    .map(j => [j.spec.file, { title: j.spec.question.title, answer: result(j.id)?.answer }]));
  const research = (existsSync(dataDir) ? readdirSync(dataDir).filter(f => f.endsWith('.md')).sort() : []).map(f => {
    const known = researched.get(`data/${f}`) ?? {};
    const text = readFileSync(join(dataDir, f), 'utf-8');
    const firstParagraph = text.replace(/^#.*\n+/, '').split(/\n\s*\n/)[0].replace(/^\*\*Short answer[.:]?\*\*:?\s*/i, '');
    return {
      title: known.title ?? text.match(/^#\s+(.*)/)?.[1] ?? f, href: `/factory/${slug}/file/data/${f}`,
      answer: md.renderInline(known.answer ?? firstParagraph).replaceAll("<a href", "<a target=\"_blank\" href"),
    };
  });
  return {
    slug, title: draftTitle(slug) ?? post.title ?? slug, ideaId: post.ideaId,
    idea: readIdeas().find(i => i.id == post.ideaId),
    scope: existsSync(join(dir, 'scope.md')) ? readFileSync(join(dir, 'scope.md'), 'utf-8').trim() : undefined,
    stage: post.running.length || post.queue.length ? 'working' : post.stage ?? (existsSync(draftFile(slug)) ? 'review' : undefined),
    dropped: post.dropped, published: data.post ? { post: data.post, url: data.url } : undefined,
    hasDraft: existsSync(draftFile(slug)),
    comments: (data.comments ?? []).filter(c => !c.exported).length,
    costUsd: jobs.reduce((sum, j) => sum + (j.costUsd ?? 0), 0),
    links, research, jobs,
    questions: post.stage == 'questions' ? { job: post.questionsJob, ...result(post.questionsJob) } : undefined,
    critique: post.critiqueJob ? { job: post.critiqueJob, sent: post.critiqueSent, ...result(post.critiqueJob) } : undefined,
    revision: result(post.lastRevision),
    failed: post.stage == 'failed' ? jobs.findLast(j => j.state == 'failed') : undefined,
  };
}

// The drafts written before the factory, or by hand, are posts too.
function allSlugs() {
  const handWritten = readdirSync('draft').filter(f => /^\d{4}-.*\.md$/.test(f)).map(f => f.slice(0, -3));
  return [...new Set([...factorySlugs(), ...handWritten])];
}

function state() {
  return {
    // The latest first.
    ideas: readIdeas().filter(i => !i.status).reverse(),
    posts: allSlugs().map(postView).filter(p => !p.published && !p.dropped),
  };
}

function nextIdeaId() {
  return readIdeas().reduce((max, i) => Math.max(max, i.id), 0) + 1;
}

function startIdea(id, scope) {
  const idea = readIdeas().find(i => i.id == id);
  if (!idea) throw new Error(`No idea ${id}`);
  if (idea.status) throw new Error(`Idea ${id} is already ${idea.status}`);
  const slug = slugFor(idea.title);
  if (existsSync(eventsFile(slug))) throw new Error(`${slug} already exists`);
  appendEvent(slug, { type: 'start', ideaId: id, title: idea.title });
  // The idea as you edited it before starting the post.
  writeFileSync(join(postDir(slug), 'scope.md'), (scope.trim() || idea.what?.trim() || idea.title) + '\n');
  appendJsonl(IDEAS_FILE, { type: 'status', id, status: 'started', slug });
  return { slug };
}

function command(slug, type, body) {
  if (!COMMANDS.includes(type)) throw new Error(`Unknown command ${type}`);
  if (type == 'send-review') {
    // The comments sent are no longer new.
    const data = loadDraftData(slug);
    const sent = new Set(body.comments.map(c => c.id));
    for (const c of data.comments ?? []) if (sent.has(c.id)) c.exported = true;
    saveDraftData(slug, data);
  }
  if (type == 'revise-structure' && body.comments?.length) {
    const file = structureComments(slug);
    const saved = readJson(file) ?? { comments: [] };
    const sent = new Set(body.comments.map(c => c.id));
    for (const c of saved.comments) if (sent.has(c.id)) c.exported = true;
    writeFileSync(file, JSON.stringify(saved, null, 2) + '\n');
  }
  if (type == 'drop') {
    const { ideaId } = foldPost(readJsonl(eventsFile(slug)));
    if (ideaId) appendJsonl(IDEAS_FILE, { type: 'status', id: ideaId, status: 'rejected', slug });
  }
  appendEvent(slug, { type, ...body });
  return postView(slug);
}

// Pages

function page(title, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escape(title)}</title>
<link rel="stylesheet" href="/draft/factory.css"></head><body class="factory-page">
<p><a href="/draft/">« Drafts</a></p><h1>${escape(title)}</h1>${body}</body></html>`;
}

// A job's report in words.
function reportHtml(r) {
  let body = r.answer ? `<p>${escape(r.answer)}</p>` : '';
  if (r.questions) body += `<ol class="questions">${r.questions.map(q => `<li><b>${escape(q.title ?? q.question)}</b>${q.tr ? ' <span class="tag">tr</span>' : ''}
    ${q.title ? `<div>${escape(q.question)}</div>` : ''}<div class="sub">Why: ${escape(q.why)} — Where: ${escape(q.sources)}</div></li>`).join('')}</ol>`;
  if (r.findings) body += r.findings.length ? `<ol>${r.findings.map(f => `<li><q>${escape(f.quote)}</q> ${escape(f.problem)}
    <div class="sub">Fix: ${escape(f.fix)}</div></li>`).join('')}</ol>` : '<p>No finding.</p>';
  if (r.summary) body += `<p>${escape(r.summary)}</p>`;
  if (r.replies?.length) body += `<ul>${r.replies.map(x => `<li><q>${escape(x.about)}</q>: ${escape(x.reply)}</li>`).join('')}</ul>`;
  return body;
}

function resultPage(slug, job) {
  const r = readJson(join(jobDir(slug, job), 'result.json')) ?? {};
  return page(`${slug}: ${job}`, `<div class="report">${reportHtml(r)}</div><p><a href="/factory/${slug}/job/${job}/transcript">Transcript</a></p>`);
}

// The conversation, as fix-factory's renderActivity: the prompt (clicked to
// expand), what the agent said, its runs of tool calls with the earlier ones
// folded, its report. `fragment` without the page around it, for a task's
// line opened on the draft list.
const SHOWN_CALLS = 3;
const MAX_TEXT = 3000;
const clip = t => t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}\n… ${t.length - MAX_TEXT} more characters` : t;
const plural = (n, word) => `${n} ${word}${n == 1 ? '' : 's'}`;

function callHtml(c) {
  const text = toolCallText(c.tool, c.input);
  const input = c.tool == 'Bash' && typeof c.input.command == 'string' ? c.input.command : JSON.stringify(c.input, null, 2);
  return `<details class="call${c.subagent ? ' subagent' : ''}${c.error ? ' bad' : ''}"${c.subagent ? ' title="in a subagent"' : ''}><summary><b>${escape(c.tool)}</b>${
    text ? ` <span class="mono">${escape(text)}</span>` : ''}${c.output === undefined ? ' <span class="sub">…</span>' : ''}</summary><pre class="in">${escape(clip(input))}</pre>${
    c.output ? `<pre class="out">${escape(clip(c.output))}</pre>` : ''}</details>`;
}

function callRun(calls) {
  const folded = calls.length > SHOWN_CALLS + 1 ? calls.slice(0, -SHOWN_CALLS) : [];
  return `<div class="calls">${folded.length ? `<details class="more"><summary>${plural(folded.length, 'earlier tool call')}</summary>${folded.map(callHtml).join('')}</details>` : ''}${
    calls.slice(folded.length).map(callHtml).join('')}</div>`;
}

function transcriptPage(slug, job, fragment) {
  const dir = jobDir(slug, job);
  const log = existsSync(join(dir, 'out.log')) ? readFileSync(join(dir, 'out.log'), 'utf-8') : '';
  const prompt = existsSync(join(dir, 'prompt.md')) ? readFileSync(join(dir, 'prompt.md'), 'utf-8') : '';
  const groups = [];
  for (const t of conversation(log).filter(t => t.kind != 'call' || t.tool != 'StructuredOutput')) {
    const last = groups.at(-1);
    if (t.kind == 'call' && last?.[0].kind == 'call') last.push(t);
    else groups.push([t]);
  }
  const turn = t => t.kind == 'said' ? `<div class="turn agent md">${md.render(t.text)}</div>`
    : t.synthetic ? `<div class="calls"><details class="call"><summary>instructions</summary><pre class="out">${escape(clip(t.text))}</pre></details></div>`
    : `<div class="turn user md">${md.render(t.text)}</div>`;
  const s = parseLog(log);
  const err = existsSync(join(dir, 'err.log')) ? readFileSync(join(dir, 'err.log'), 'utf-8').trim() : '';
  const end = s.report ? `<div class="turn agent report">${reportHtml(s.report)}</div>`
    : s.error ? `<div class="turn agent bad">${escape(s.error)}</div>`
    : !s.done && err ? `<div class="turn agent bad"><pre>${escape(clip(err))}</pre></div>`
    : !s.done ? '<div class="sub">working…</div>' : '';
  const links = fragment ? `<div class="sub links"><a href="/factory/${slug}/job/${job}/transcript" target="_blank">Full page</a> · <a href="/factory/${slug}/job/${job}/log" target="_blank">stream-json log</a></div>` : '';
  const body = `${links}<div class="convo">${prompt ? `<div class="turn user prompt md" data-expand title="Click to expand">${md.render(prompt)}</div>` : ''}${
    groups.map(g => g[0].kind == 'call' ? callRun(g) : turn(g[0])).join('')}${end}</div>`;
  return fragment ? body : page(`${slug}: ${job}`, `<div class="activity">${body}</div>
    <script>document.addEventListener('click', e => e.target.closest('[data-expand]')?.classList.toggle('open'));</script>`);
}

function profile(slug, job) {
  const post = foldPost(readJsonl(eventsFile(slug)));
  const session = post.jobs.get(job)?.session;
  const file = session && transcriptPath('.', session);
  if (!file || !existsSync(file)) throw Object.assign(new Error('No transcript'), { status: 404 });
  const profiler = createRequire(CLAUDE_PROFILER)(CLAUDE_PROFILER);
  return profiler.createFirefoxProfile(profiler.readJsonlFile(file));
}

// structure.md, with the review mode: comments saved in
// structure-comments.json, sent to the structure agent with Send to factory.
const structureComments = slug => join(postDir(slug), 'structure-comments.json');
function structurePage(slug) {
  const file = join(postDir(slug), 'structure.md');
  if (!existsSync(file)) throw Object.assign(new Error('No structure yet'), { status: 404 });
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escape(slug)}: structure</title>
<link rel="stylesheet" href="/draft/review-mode.css"><link rel="stylesheet" href="/draft/factory.css"></head><body class="factory-page">
<p><a href="/draft/">« Drafts</a></p>
<div class="review-export-banner"><div class="review-export-info"><span>Structure review</span>
  <button class="review-comment-count" title="Copy all the comments">0 comments</button><button class="review-export-new-btn" hidden></button></div>
  <div class="review-export-info"><button id="send-structure">Send to factory</button></div></div>
<div class="post" data-slug="${slug}" data-comments-url="/api/factory/posts/${slug}/structure-comments"><div class="post-content md">${md.render(readFileSync(file, 'utf-8'))}</div></div>
<script src="/draft/review-mode.js"></script>
<script>
document.getElementById('send-structure').addEventListener('click', async () => {
  const { comments } = await (await fetch('/api/factory/posts/${slug}/structure-comments')).json();
  const sent = comments.filter(c => !c.exported);
  if (!sent.length) return alert('No new comment to send.');
  const r = await fetch('/api/factory/posts/${slug}/revise-structure', { method: 'POST', body: JSON.stringify({ comments: sent }) });
  if (!r.ok) return alert((await r.json()).error);
  location.href = '/draft/#post:${slug}';
});
</script></body></html>`;
}

// Inside draft/<slug>/ only.
function filePage(slug, path) {
  if (path == 'structure.md') return structurePage(slug);
  const file = normalize(join(postDir(slug), path));
  if (!file.startsWith(postDir(slug) + '/') || !file.endsWith('.md') || !existsSync(file))
    throw Object.assign(new Error('No such file'), { status: 404 });
  return page(`${slug}: ${path}`, `<div class="md">${md.render(readFileSync(file, 'utf-8'))}</div>`);
}

function handle(req, res, next) {
  const url = new URL(req.url, 'http://localhost');
  const path = decodeURIComponent(url.pathname);
  const send = (status, type, body) => {
    res.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' });
    res.end(body);
  };
  const json = (status, data) => send(status, 'application/json', JSON.stringify(data));
  const html = body => send(200, 'text/html; charset=utf-8', body);
  const fail = e => e.status == 404 ? send(404, 'text/plain', e.message) : json(500, { error: e.message });
  let m;
  try {
    if (req.method == 'GET') {
      if (path == '/api/factory') return json(200, state());
      if (path == '/api/factory/events') return listen(res);
      if ((m = path.match(/^\/api\/factory\/posts\/([\w-]+)$/))) return json(200, postView(m[1]));
      if ((m = path.match(/^\/api\/factory\/posts\/([\w-]+)\/structure-comments$/)))
        return json(200, readJson(structureComments(m[1])) ?? { comments: [] });
      if ((m = path.match(/^\/factory\/([\w-]+)\/file\/(.+)$/))) return html(filePage(m[1], m[2]));
      if ((m = path.match(/^\/factory\/([\w-]+)\/job\/([\w-]+)\/(result|transcript|log|profile)$/))) {
        const [, slug, job, what] = m;
        if (what == 'result') return html(resultPage(slug, job));
        if (what == 'transcript') return html(transcriptPage(slug, job, url.searchParams.has('fragment')));
        if (what == 'log') return send(200, 'text/plain; charset=utf-8', readFileSync(join(jobDir(slug, job), 'out.log')));
        return json(200, profile(slug, job));
      }
      return next();
    }
    if (!['POST', 'PATCH'].includes(req.method) || !path.startsWith('/api/factory/')) return next();
  } catch (e) {
    return fail(e);
  }

  let body = '';
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    try {
      const data = body ? JSON.parse(body) : {};
      if (req.method == 'PATCH' && (m = path.match(/^\/api\/factory\/posts\/([\w-]+)\/structure-comments$/))) {
        writeFileSync(structureComments(m[1]), JSON.stringify({ comments: data.comments ?? [] }, null, 2) + '\n');
        return json(200, { success: true });
      }
      if (path == '/api/factory/ideas') {
        if (!data.title?.trim()) throw new Error('No title');
        const id = nextIdeaId();
        appendJsonl(IDEAS_FILE, { type: 'idea', id, title: data.title.trim(), what: data.what?.trim() || undefined });
        return json(200, { id });
      }
      if ((m = path.match(/^\/api\/factory\/ideas\/(\d+)\/(start|reject)$/))) {
        if (m[2] == 'start') return json(200, startIdea(Number(m[1]), data.scope ?? ''));
        appendJsonl(IDEAS_FILE, { type: 'status', id: Number(m[1]), status: 'rejected' });
        return json(200, {});
      }
      if ((m = path.match(/^\/api\/factory\/posts\/([\w-]+)\/([\w-]+)$/))) return json(200, command(m[1], m[2], data));
      json(404, { error: 'Not found' });
    } catch (e) {
      fail(e);
    }
  });
}

// Pages get a message when something in draft/ changed, rather than asking
// again and again. What agents write while they run (their jobs/) isn't a
// change: their end is in events.jsonl.
const listeners = new Set();
function listen(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  res.write('retry: 2000\n\n');
  listeners.add(res);
  res.on('close', () => listeners.delete(res));
}
let pending;
function changed(file) {
  if (!file || file.includes('/jobs/')) return;
  clearTimeout(pending);
  pending = setTimeout(() => { for (const res of listeners) res.write('data: change\n\n'); }, 200);
}

export function startServer(port) {
  watch(DRAFT_DIR, { recursive: true }, (_, file) => changed(file));
  // Kept alive through proxies.
  setInterval(() => { for (const res of listeners) res.write(': ping\n\n'); }, 30000);
  createServer((req, res) => handle(req, res, () => {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  })).listen(port, 'localhost');
}
