// The factory's state, in files: draft/ideas.jsonl (ideas added, started,
// rejected, published), and for each post draft/<slug>/events.jsonl (your
// clicks, jobs started and ended). Everything else is folded from these.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DRAFT_DIR = 'draft';
export const IDEAS_FILE = join(DRAFT_DIR, 'ideas.jsonl');

export const postDir = slug => join(DRAFT_DIR, slug);
export const jobDir = (slug, job) => join(DRAFT_DIR, slug, 'jobs', job);
export const eventsFile = slug => join(DRAFT_DIR, slug, 'events.jsonl');
export const draftFile = slug => join(DRAFT_DIR, slug + '.md');

export function readJsonl(file) {
  if (!existsSync(file)) return [];
  // The last line may still be being written.
  return readFileSync(file, 'utf-8').split('\n').filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

export function appendJsonl(file, entry) {
  appendFileSync(file, JSON.stringify({ ...entry, date: new Date().toISOString() }) + '\n');
}

export function appendEvent(slug, event) {
  mkdirSync(postDir(slug), { recursive: true });
  appendJsonl(eventsFile(slug), event);
}

export function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf-8')); } catch { return undefined; }
}

// The ideas, with their latest status: undefined (saved for later),
// 'started', 'rejected' or 'published'.
export function readIdeas() {
  const ideas = new Map();
  for (const e of readJsonl(IDEAS_FILE)) {
    if (e.type == 'idea') ideas.set(e.id, { ...e, status: undefined });
    else if (e.type == 'status' && ideas.has(e.id)) Object.assign(ideas.get(e.id), { status: e.status, slug: e.slug ?? ideas.get(e.id).slug });
  }
  return [...ideas.values()];
}

// The posts the factory works on: the folders with an events.jsonl.
export function factorySlugs() {
  return readdirSync(DRAFT_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(eventsFile(d.name))).map(d => d.name);
}

// Folds a post's events into its state:
// - jobs: every job started, by id, with its state (running, done, failed);
// - queue: the jobs to start, each with an id the job-start event repeats;
// - stage: what the post waits for once nothing runs: 'questions' (your
//   approval), 'structure' (feedback or Draft), 'review', or 'failed'.
// A job's spec says what to run (see agents.js).
export function foldPost(events) {
  const s = {
    title: undefined, ideaId: undefined, stage: undefined, dropped: false,
    jobs: new Map(), queue: [], structureSession: undefined, writerSession: undefined,
    questionsJob: undefined, critiqueJob: undefined, lastRevision: undefined,
    research: undefined, // the questions being researched: { questions, done: Set of their index }
    dataFiles: 0,
    feedback: [], // what you told the questions and structure agents, in order
  };
  const queue = spec => s.queue.push(spec);
  events.forEach((e, i) => {
    switch (e.type) {
      case 'start':
        Object.assign(s, { title: e.title, ideaId: e.ideaId });
        queue({ id: `${i}-questions`, kind: 'questions' });
        break;
      case 'revise-questions':
        s.feedback.push({ about: 'questions', text: e.text });
        queue({ id: `${i}-questions`, kind: 'questions', resume: 'structure', text: e.text });
        break;
      case 'approve-questions':
        // None checked: the structure, with the data there is.
        if (!e.questions.length) {
          queue({ id: `${i}-structure`, kind: 'structure', resume: 'structure' });
          break;
        }
        s.research = { questions: e.questions, done: new Set() };
        e.questions.forEach((q, n) => queue({ id: `${i}-research-${n + 1}`, kind: 'research', question: q, index: n, file: researchFile(++s.dataFiles, q.title ?? q.question) }));
        break;
      case 'revise-structure':
        s.feedback.push({ about: 'structure', text: e.text, comments: e.comments });
        queue({ id: `${i}-structure`, kind: 'structure', resume: 'structure', text: e.text ?? '', comments: e.comments });
        break;
      case 'draft':
        queue({ id: `${i}-write`, kind: 'write' });
        break;
      case 'critic':
        queue({ id: `${i}-critic`, kind: 'critic' });
        break;
      case 'send-review':
        s.critiqueSent = true;
        queue({ id: `${i}-revise`, kind: 'revise', resume: s.writerSession ? 'writer' : undefined, findings: e.findings, comments: e.comments });
        break;
      case 'retry': {
        const job = s.jobs.get(e.job);
        if (job?.state == 'failed') queue({ ...job.spec, id: `${i}-${job.spec.kind}`, retryOf: e.job });
        break;
      }
      case 'drop':
        s.dropped = true;
        break;
      case 'job-start':
        s.queue = s.queue.filter(q => q.id != e.job);
        s.jobs.set(e.job, { id: e.job, spec: e.spec, state: 'running', start: e.date, session: e.session, pid: e.pid, model: e.model });
        break;
      case 'job-end': {
        const job = s.jobs.get(e.job);
        if (!job) break;
        Object.assign(job, { state: e.ok ? 'done' : 'failed', end: e.date, costUsd: e.costUsd, durationMs: e.durationMs, error: e.error });
        if (e.session) job.session = e.session;
        if (!e.ok) { s.stage = 'failed'; break; }
        const kind = job.spec.kind;
        if (kind == 'questions') {
          s.structureSession = job.session;
          s.questionsJob = job.id;
          s.stage = 'questions';
        } else if (kind == 'research') {
          s.research?.done.add(job.spec.index);
          if (s.research && s.research.done.size == s.research.questions.length) {
            queue({ id: `${i}-structure`, kind: 'structure', resume: 'structure' });
            s.research = undefined;
          }
        } else if (kind == 'structure') {
          s.structureSession = job.session;
          // The structure agent may ask for more data before its structure.
          if (e.moreQuestions) { s.questionsJob = job.id; s.stage = 'questions'; }
          else s.stage = 'structure';
        } else if (kind == 'write' || kind == 'revise') {
          s.writerSession = job.session;
          if (kind == 'revise') s.lastRevision = job.id;
          s.stage = 'review';
        } else if (kind == 'critic') {
          s.critiqueJob = job.id;
          s.critiqueSent = false;
          s.stage = 'review';
        }
        break;
      }
    }
  });
  s.running = [...s.jobs.values()].filter(j => j.state == 'running');
  return s;
}

// data/<NN>-<the question's first words>.md
function researchFile(n, question) {
  const words = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 6);
  return `data/${String(n).padStart(2, '0')}-${words.join('-')}.md`;
}

// A title's words joined by dashes, without accents or punctuation, like
// the published posts' file names.
export function slugify(title) {
  return title.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9\s-]/g, '')
    .trim().split(/\s+/).join('-');
}

// A file name for a post titled `title`, started today: like posts' names.
export function slugFor(title) {
  return `${new Date().toISOString().slice(0, 10)}-${slugify(title)}`;
}
