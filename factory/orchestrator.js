// Starts the jobs the posts' events ask for, and records their end.
// Run from the blog's root: `npm start` runs it beside `npm run serve`, with
// node --watch, restarting it when its code changes. It also runs the
// factory's web server (server.js).
// Jobs run detached, so they outlive a restart of this script: a job ended
// once its process is gone, whatever ran it.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claudeArgs, jobAgent, MODEL, parseLog } from './agents.js';
import { FACTORY_PORT } from './proxy.js';
import { startServer } from './server.js';
import { appendEvent, factorySlugs, foldPost, jobDir, postDir, readJsonl, eventsFile } from './state.js';

const MAX_AGENTS = 4;
const POLL_MS = 2000;
// Agents run in moz-local-sandbox's mozsb (https://github.com/padenot/moz-local-sandbox/):
// started inside it (its TMPDIR is under ~/.sandbox/), the orchestrator's
// children are in it too; otherwise each agent is started with mozsb claude.
const inSandbox = /\/\.sandbox\//.test(process.env.TMPDIR ?? '');
const CLAUDE = inSandbox ? ['claude'] : ['mozsb', 'claude'];
if (!inSandbox && spawnSync('which', ['mozsb']).status != 0) {
  console.error('mozsb is needed to run agents in a sandbox: see https://github.com/padenot/moz-local-sandbox/');
  process.exit(1);
}

const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code == 'EPERM'; }
};

function start(slug, post, spec) {
  const dir = jobDir(slug, spec.id);
  mkdirSync(dir, { recursive: true });
  const resume = spec.resume && post[spec.resume + 'Session'];
  const session = resume ?? randomUUID();
  let agent;
  try {
    agent = jobAgent(slug, post, spec);
  } catch (e) {
    appendEvent(slug, { type: 'job-start', job: spec.id, spec, session, model: MODEL });
    appendEvent(slug, { type: 'job-end', job: spec.id, ok: false, error: e.message });
    return;
  }
  writeFileSync(join(dir, 'prompt.md'), agent.prompt);
  const args = claudeArgs({ ...agent, session, resume });
  writeFileSync(join(dir, 'spec.json'), JSON.stringify({ spec, args: [...CLAUDE, ...args] }, null, 2) + '\n');
  const stdin = openSync(join(dir, 'prompt.md'), 'r');
  const out = openSync(join(dir, 'out.log'), 'a');
  const err = openSync(join(dir, 'err.log'), 'a');
  const env = { ...process.env };
  delete env.CLAUDECODE; // when started from a Claude Code session
  const child = spawn(CLAUDE[0], [...CLAUDE.slice(1), ...args], { detached: true, stdio: [stdin, out, err], env });
  for (const fd of [stdin, out, err]) closeSync(fd);
  child.on('error', e => console.error(`${slug} ${spec.id}: ${e.message}`));
  child.unref();
  appendEvent(slug, { type: 'job-start', job: spec.id, spec, session, pid: child.pid, model: MODEL });
  console.log(`${slug}: started ${spec.id}`);
}

// What a job whose process is gone did, from its log.
function finish(slug, post, job) {
  const dir = jobDir(slug, job.id);
  const log = parseLog(existsSync(join(dir, 'out.log')) ? readFileSync(join(dir, 'out.log'), 'utf-8') : '');
  const report = log.report;
  if (report) writeFileSync(join(dir, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  // The Markdown research and structure agents return.
  const kind = job.spec.kind;
  if (kind == 'research' && report?.markdown) {
    mkdirSync(join(postDir(slug), 'data'), { recursive: true });
    writeFileSync(join(postDir(slug), job.spec.file), report.markdown.trimEnd() + '\n');
  }
  if ((kind == 'questions' || kind == 'structure') && report?.structure?.trim())
    writeFileSync(join(postDir(slug), 'structure.md'), report.structure.trimEnd() + '\n');
  // A resumed session reports what the whole session cost so far.
  const earlier = [...post.jobs.values()]
    .filter(j => j.id != job.id && j.session == job.session && j.costUsd)
    .reduce((sum, j) => sum + j.costUsd, 0);
  const stderr = existsSync(join(dir, 'err.log')) ? readFileSync(join(dir, 'err.log'), 'utf-8').trim() : '';
  const ok = log.done && !log.isError && !!report;
  appendEvent(slug, {
    type: 'job-end', job: job.id, ok, session: log.session,
    costUsd: log.sessionCostUsd !== undefined ? Math.max(0, log.sessionCostUsd - earlier) : undefined,
    durationMs: log.durationMs,
    error: ok ? undefined : log.error || (log.done ? 'No report' : stderr.split('\n').pop() || 'Stopped before its end'),
    moreQuestions: job.spec.kind == 'structure' && report?.questions?.length > 0 ? true : undefined,
  });
  console.log(`${slug}: ${job.id} ${ok ? 'done' : 'failed'}`);
}

function tick() {
  const posts = factorySlugs().map(slug => ({ slug, post: foldPost(readJsonl(eventsFile(slug))) }));
  let running = 0;
  for (const { slug, post } of posts) {
    for (const job of post.running) {
      if (job.pid && alive(job.pid)) running++;
      else finish(slug, post, job);
    }
  }
  for (const { slug } of posts) {
    // Folded again: a job that just ended may queue the next one.
    const post = foldPost(readJsonl(eventsFile(slug)));
    if (post.dropped) continue;
    for (const spec of post.queue) {
      if (running >= MAX_AGENTS) return;
      start(slug, post, spec);
      running++;
    }
  }
}

startServer(FACTORY_PORT);
console.log(`Blog factory: watching draft/*/events.jsonl, serving on port ${FACTORY_PORT}, agents ${inSandbox ? 'in this sandbox' : 'in mozsb'}`);
setInterval(() => {
  try { tick(); } catch (e) { console.error(e); }
}, POLL_MS);
