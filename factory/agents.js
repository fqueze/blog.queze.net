// What a job runs: its prompt (factory/prompts/), its report's schema
// (factory/schemas/), the tools it may use, and the claude command line.
// Only the writer edits a file: research and structure agents return their
// Markdown in their report, and the orchestrator writes it.
// Also reads its stream-json log (out.log).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { draftFile, postDir, readIdeas } from './state.js';

export const MODEL = 'opus';
const here = import.meta.dirname;

// Read anywhere, look things up, run the tools that only read.
const READ_TOOLS = [
  'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch',
  'Bash(profiler-cli:*)', 'Bash(fx-tests:*)', 'Bash(searchfox-cli:*)',
  'Bash(cd:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(git blame:*)', 'Bash(git grep:*)',
  'Bash(git rev-parse:*)', 'Bash(git diff:*)', 'Bash(git ls-files:*)',
  'Bash(curl:*)', 'Bash(jq:*)', 'Bash(ls:*)', 'Bash(wc:*)', 'Bash(head:*)', 'Bash(tail:*)',
  'Bash(grep:*)', 'Bash(sort:*)', 'Bash(uniq:*)', 'Bash(cat:*)',
];
// How the writer makes the images it puts in the post.
const IMAGES = `Images: the post shows the photos and screenshots the research files place in it. Make each one yourself, in a folder of {{dir}}/ with a short name for the post (like \`bx\` or \`isw8001\`) that \`ls pict\` doesn't list yet; reference it by that path, like \`![alt](isw8001/annonce.jpg)\`. Publishing copies the folder to pict/. Make it with \`magick <source> -auto-orient -resize '1000x1000>' -quality 85 <dest>\` (keep PNG screenshots in PNG); crop it with \`-crop\` where the research says to hide something, and look at the result. Run each command alone, one \`mkdir\`, \`ls\` or \`magick\` per Bash call with full paths: \`&&\`, \`|\`, \`;\` and variables get it denied. Never leave a TODO in place of an image.`;
const canWrite = path => [`Edit(${path})`, `Write(${path})`];

const promptFile = spec =>
  spec.kind == 'questions' && spec.resume ? 'revise-questions'
  : spec.kind == 'structure' && (spec.text || spec.comments?.length) ? 'revise-structure'
  : spec.kind;
const schemaFile = spec => spec.kind == 'questions' ? 'structure' : spec.kind;

// Writes {{name}} as vars[name].
function render(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!(name in vars)) throw new Error(`No value for {{${name}}}`);
    return vars[name];
  });
}

const list = items => items.map((x, i) => `${i + 1}. ${x}`).join('\n');

function ideaText(ideaId) {
  const idea = readIdeas().find(i => i.id == ideaId);
  if (!idea) return '(none)';
  return [idea.title, idea.what && `What: ${idea.what}`, idea.why && `Why: ${idea.why}`, idea.links && `Links: ${idea.links}`]
    .filter(Boolean).join('\n');
}

function dataFiles(slug) {
  const dir = join(postDir(slug), 'data');
  return existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.md')).map(f => `draft/${slug}/data/${f}`) : [];
}

// The prompt, schema and tools of a job of post `slug`.
export function jobAgent(slug, post, spec) {
  const vars = {
    slug, title: post.title ?? slug, idea: ideaText(post.ideaId), text: spec.text ?? '',
    dir: `draft/${slug}`, draft: draftFile(slug),
    dataFiles: list(dataFiles(slug)) || '(none yet)',
  };
  // Comments on a text: what they're about, quoted with some context.
  const quoted = comments => list((comments ?? []).map(c => c.general ? `On the whole: ${c.text}` :
    `Re: "…${c.anchor?.prefix ?? ''}[[${c.selectedText || c.anchor?.exact}]]${c.anchor?.suffix ?? ''}…": ${c.text}`));
  if (spec.comments?.length && spec.kind == 'structure')
    vars.text = [spec.text, `Comments on it (the quoted text is [[in brackets]] with some context around it):\n${quoted(spec.comments)}`].filter(Boolean).join('\n\n');
  let tools = [...READ_TOOLS];
  if (spec.kind == 'research') {
    const q = spec.question;
    Object.assign(vars, {
      question: q.question, why: q.why ?? '', sources: q.sources ?? '', file: `draft/${slug}/${spec.file}`,
      tr: q.tr ? 'You may read the `tr` machine with `ssh tr <command>` (only commands that read).'
               : 'You may not use the `tr` machine.',
    });
    if (q.tr) tools.push('Bash(ssh tr:*)');
  } else if (spec.kind == 'write' || spec.kind == 'revise') {
    tools.push(...canWrite(draftFile(slug)), 'Bash(magick:*)', 'Bash(mkdir:*)');
    vars.images = IMAGES.replaceAll('{{dir}}', vars.dir);
    vars.findings = list((spec.findings ?? []).map(f => `"${f.quote}": ${f.problem} Fix: ${f.fix}`)) || '(none)';
    vars.comments = quoted(spec.comments) || '(none)';
    vars.feedback = post.feedback.map(f => `On the ${f.about}: ${[f.text, f.comments?.length ? quoted(f.comments) : ''].filter(Boolean).join('\n')}`)
      .join('\n\n') || '(none)';
  }
  const prompt = render(readFileSync(join(here, 'prompts', promptFile(spec) + '.md'), 'utf-8'), vars);
  const schema = readFileSync(join(here, 'schemas', schemaFile(spec) + '.json'), 'utf-8');
  return { prompt, schema, tools };
}

export function claudeArgs({ schema, tools, session, resume }) {
  return [
    '-p', '--output-format', 'stream-json', '--verbose',
    ...(resume ? ['--resume', resume] : ['--session-id', session]),
    '--model', MODEL, '--json-schema', schema,
    '--permission-mode', 'dontAsk', '--allowedTools', ...tools,
    '--add-dir', resolve('..'),
  ];
}

// The result line of a stream-json log, and the model of its init line.
export function parseLog(text) {
  const out = { done: false };
  for (const line of text.split('\n')) {
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.type == 'system' && msg.subtype == 'init') out.model = msg.model;
    if (msg.type == 'result') {
      Object.assign(out, {
        done: true, session: msg.session_id, report: msg.structured_output,
        // After a --resume, it's the cost of the whole session so far.
        sessionCostUsd: msg.total_cost_usd, durationMs: msg.duration_ms, isError: msg.is_error,
        error: msg.is_error ? (msg.result ?? (msg.errors ?? []).join('; ')) : undefined,
      });
    }
  }
  return out;
}

// The log as a conversation, as fix-factory's conversationOf: what the agent
// and the user said, and the tool calls with their output. A subagent's own
// conversation runs beside the main one: only its tool calls are kept.
export function conversation(log) {
  const turns = [];
  const calls = new Map();
  for (const line of log.split('\n')) {
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if ((msg?.type != 'assistant' && msg?.type != 'user') || !Array.isArray(msg.message?.content)) continue;
    const subagent = typeof msg.parent_tool_use_id == 'string';
    for (const b of msg.message.content) {
      if (b.type == 'tool_use' && b.id && b.name) {
        const call = { kind: 'call', id: b.id, tool: b.name, input: b.input ?? {}, subagent };
        calls.set(b.id, call);
        turns.push(call);
      } else if (b.type == 'tool_result' && calls.has(b.tool_use_id)) {
        const call = calls.get(b.tool_use_id);
        call.output = typeof b.content == 'string' ? b.content
          : Array.isArray(b.content) ? b.content.map(c => c.text ?? `[${c.type}]`).join('\n') : '';
        call.error = b.is_error === true;
      } else if (b.type == 'text' && b.text?.trim() && !subagent) {
        turns.push(msg.type == 'assistant' ? { kind: 'said', text: b.text } : { kind: 'user', text: b.text, synthetic: !!msg.isSynthetic });
      }
    }
  }
  return turns;
}

// A tool call in short form: the command's first line, the path, the
// pattern, the description, the URL or the query.
export function toolCallText(name, input) {
  const str = k => typeof input[k] == 'string' ? input[k] : undefined;
  switch (name) {
    case 'Bash': return (str('command')?.split('\n')[0] ?? '').replace(/^cd \S+\s*(?:&&|;)\s*/, '');
    case 'Read': case 'Edit': case 'MultiEdit': case 'Write': return str('file_path') ?? '';
    case 'Grep': case 'Glob': return str('pattern') ?? '';
    case 'Agent': case 'Task': return str('description') ?? '';
    case 'WebFetch': return str('url') ?? '';
    case 'WebSearch': return str('query') ?? '';
    default: return Object.values(input).find(x => typeof x == 'string') ?? '';
  }
}

// Where Claude Code keeps a session's transcript, for a job run in `cwd`.
export function transcriptPath(cwd, session) {
  const config = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  return join(config, 'projects', resolve(cwd).replace(/[^A-Za-z0-9]/g, '-'), `${session}.jsonl`);
}
