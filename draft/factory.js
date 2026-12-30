// The factory's controls (see factory/): the draft list (/draft/) and the
// panel of a draft's page. They read the state
// from /api/factory again when the factory says it changed, and send your
// clicks as commands.
(function () {
  'use strict';

  const PROFILER = 'http://localhost:4242';

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // The ideas' links are Markdown.
  const mdLinks = s => esc(s).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
  const cost = usd => usd ? `$${usd.toFixed(2)}` : '';
  const duration = ms => {
    const s = Math.round(ms / 1000);
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 3600)}h${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
  };
  const time = iso => iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const data = await r.json();
    if (!r.ok) { alert(data.error); throw new Error(data.error); }
    return data;
  }
  const command = (slug, type, body) => post(`/api/factory/posts/${slug}/${type}`, body);

  // Tasks

  // What's open (rows, tasks) is in the URL's hash, so reloading the page
  // shows the same.
  const opened = new Set(decodeURIComponent(location.hash.slice(1)).split(',').filter(Boolean));
  document.addEventListener('toggle', e => {
    const key = e.target.dataset?.key;
    if (!key || e.target.open == opened.has(key)) return;
    if (e.target.open) opened.add(key); else opened.delete(key);
    history.replaceState(null, '', opened.size ? '#' + [...opened].join(',') : location.pathname);
  }, true);
  for (const d of document.querySelectorAll('details[data-key]')) d.open = opened.has(d.dataset.key);
  // An opened published post past the first ones shows them all.
  const hiddenOpen = document.querySelector('li[hidden] details[open]');
  if (hiddenOpen) {
    const ul = hiddenOpen.closest('ul');
    for (const li of ul.querySelectorAll('li[hidden]')) li.hidden = false;
    ul.querySelector('li.more')?.remove();
  }

  // A task's line, as fix-factory's jobs: what it is, its model, time and
  // cost (opening its profile), its outcome under it. Opened, its conversation.
  const profileUrl = j => j.profile && `${PROFILER}/from-url/${encodeURIComponent(location.origin + j.profile)}`;
  const modelName = m => m ? m[0].toUpperCase() + m.slice(1) : '';

  function jobLine(slug, j, shown) {
    const running = j.state == 'running';
    const time = running ? `running <span class="elapsed" data-start="${j.start}"></span>` : j.durationMs ? duration(j.durationMs) : '';
    const link = (text, title) => profileUrl(j) ? `<a class="cost" href="${profileUrl(j)}" target="_blank" title="${title}">${text}</a>` : text;
    const sub = [modelName(j.model), j.costUsd !== undefined ? time : link(time, 'Its profile, so far'),
      j.costUsd !== undefined ? link(cost(j.costUsd) || '$0.00', 'Its profile') : ''].filter(Boolean).join(' · ');
    const outcome = j.state == 'failed' ? j.error : j.id == shown ? '' : j.summary;
    const key = `job:${slug}:${j.id}`;
    return `<details class="job" data-key="${key}" data-job="${j.id}" data-slug="${slug}"${running ? ' data-live' : ''}${opened.has(key) ? ' open' : ''}>
      <summary><span class="res ${running ? 'run' : j.state == 'done' ? 'ok' : 'bad'}">${esc(j.label)}</span> <span class="sub">${sub}</span>
      ${j.hasResult ? ` · <a class="sub" href="/factory/${slug}/job/${j.id}/result" target="_blank">report</a>` : ''}
      ${outcome ? `<span class="outcome" title="${esc(outcome)}">${esc(outcome)}</span>` : ''}</summary>
      <div class="activity">Loading…</div></details>`;
  }

  // Tasks, newest first. Folded under a line saying how many and their cost
  // (they're for debugging), but for the running ones. shown: the job whose
  // answer is shown above the list already.
  function jobList(slug, jobs, shown) {
    const lines = list => list.slice().reverse().map(j => jobLine(slug, j, shown)).join('');
    const running = jobs.filter(j => j.state == 'running');
    const ended = jobs.filter(j => j.state != 'running');
    const total = ended.reduce((sum, j) => sum + (j.costUsd ?? 0), 0);
    const key = `tasks:${slug}`;
    return `<div class="jobs">${lines(running)}${ended.length ? `<details class="fold" data-key="${key}"${opened.has(key) ? ' open' : ''}>
      <summary>Tasks: ${ended.length} ended${total ? ` · ${cost(total)}` : ''}${ended.some(j => j.state == 'failed') ? ` · <span class="res bad">${ended.filter(j => j.state == 'failed').length} failed</span>` : ''}</summary>
      <div class="jobs">${lines(ended)}</div></details>` : ''}</div>`;
  }

  // An opened task's conversation, loaded then, and again while it runs.
  async function loadActivity(details) {
    const r = await fetch(`/factory/${details.dataset.slug}/job/${details.dataset.job}/transcript?fragment`);
    const div = details.querySelector('.activity');
    if (div.dataset.html != (div.dataset.html = await r.text())) div.innerHTML = div.dataset.html;
  }
  document.addEventListener('toggle', e => {
    if (e.target.matches?.('details.job') && e.target.open) loadActivity(e.target);
  }, true);
  function loadOpenedTasks() {
    for (const d of document.querySelectorAll('details.job[open]'))
      if (!d.querySelector('.activity').dataset.html) loadActivity(d);
  }
  setInterval(() => {
    if (document.hidden) return;
    for (const d of document.querySelectorAll('details.job[open][data-live]')) loadActivity(d);
  }, 3000);

  function updateElapsed() {
    for (const span of document.querySelectorAll('.elapsed'))
      span.textContent = duration(Date.now() - new Date(span.dataset.start));
  }

  // A post on the draft list

  function status(p) {
    if (p.stage == 'working') {
      const running = p.jobs.filter(j => j.state == 'running');
      return `⏳ ${running.length ? running.map(j => esc(j.label)).join(', ') : 'starting'}`;
    }
    if (p.stage == 'questions') {
      const n = p.questions?.questions?.length ?? 0;
      return `❓ ${n} question${n == 1 ? '' : 's'} to approve`;
    }
    if (p.stage == 'structure') return '🧱 Structure to review';
    if (p.stage == 'failed') return `❌ ${esc(p.failed?.label)} failed`;
    if (p.stage == 'review') return `📝 Ready for review${p.comments ? ` (${p.comments} new comment${p.comments > 1 ? 's' : ''})` : ''}`;
    return '';
  }

  function controls(p) {
    if (p.stage == 'questions') {
      const q = p.questions;
      // What the agent says, then a few words per question, the details
      // under it, read only when needed.
      return `<p class="status">${esc(q.answer)} Check the questions to research, or uncheck them all to get the structure with the data there is.</p>
        <ul class="checks">${(q.questions ?? []).map((x, i) => `<li><label>
        <input type="checkbox" name="q" value="${i}" checked> <b>${esc(x.title ?? x.question)}</b>${x.tr ? ' <span class="tag" title="Checking it allows the agent to read the tr machine">tr</span>' : ''}</label>
        ${x.title ? `<div class="details">${esc(x.question)}</div>` : ''}
        <div class="where">Why: ${esc(x.why)} — Where: ${esc(x.sources)}</div></li>`).join('')}</ul>
        <textarea name="text" rows="3" placeholder="What to change in these questions"></textarea>
        <button data-do="approve-questions">Research the checked questions</button> <button data-do="revise-questions">Revise</button>`;
    }
    if (p.stage == 'structure')
      return `<p class="status">Read the <a href="/factory/${p.slug}/file/structure.md" target="_blank">structure</a> and comment on it there (select text), then send your comments from that page, or write feedback here, or start the draft.</p><textarea name="text" rows="3" placeholder="Feedback on the structure"></textarea>
        <button data-do="revise-structure">Revise</button> <button data-do="draft">Draft</button>`;
    if (p.stage == 'review')
      return `<p><a href="/draft/${p.slug}/">Review the draft</a>, where the critical review and sending the comments are.</p>`;
    if (p.stage == 'failed')
      return `<p class="error">${esc(p.failed?.error)}</p><button data-do="retry">Retry</button>`;
    return '';
  }

  // A row: one line (its name, and what's at its right) that hovering grows to
  // two (line2), and clicking opens into the whole item (body).
  const row = (attrs, key, name, right, line2, body) => `<li ${attrs}><details class="row" data-key="${key}"${opened.has(key) ? ' open' : ''}>
    <summary><span class="line1"><span class="name">${name}</span><span class="right">${right}</span></span>
    <span class="line2">${line2 || '&nbsp;'}</span></summary><div class="body">${body}</div></details></li>`;
  // Markdown lists as one line.
  const oneLine = s => String(s ?? '').replace(/^\s*- /gm, '').replace(/\s*\n\s*/g, '; ');

  // A post started from an idea keeps showing what the idea said, and the
  // scope you gave it.
  const ideaDetails = i => `${i.why ? `<p class="idea-text">Why: ${mdLinks(i.why)}</p>` : ''}
    ${i.links ? `<p class="idea-links">${mdLinks(i.links)}</p>` : ''}`;

  const links = list => list.length ? `<p class="links">${list.map(l => `<a href="${l.href}" target="_blank">${esc(l.label)}</a>`).join(' · ')}</p>` : '';

  // The questions, headed by the link to the latest ones, and what research
  // found for each: a line or two, its data file behind its title.
  function researchList(p) {
    const questions = p.links.find(l => l.label == 'Questions');
    if (!p.research.length) return links(questions ? [questions] : []);
    const head = questions ? `<a href="${questions.href}" target="_blank">Question</a> answers:` : 'Question answers:';
    return `<p class="links">${head}</p>${p.research.length ? `<ul class="data">${p.research.map(d =>
      `<li><a href="${d.href}" target="_blank">${esc(d.title)}</a><div class="answer">${d.answer}</div></li>`).join('')}</ul>` : ''}`;
  }

  function postItem(p) {
    return row(`data-slug="${p.slug}"`, `post:${p.slug}`, esc(p.title),
      `${status(p)}${p.costUsd ? ` <span class="cost">${cost(p.costUsd)}</span>` : ''}`,
      p.idea ? mdLinks(oneLine(p.idea.what)) : '',
      `${p.idea ? ideaDetails(p.idea) : ''}
      ${p.scope ? `<p class="idea-text">Scope: ${esc(p.scope)}</p>` : ''}
      ${researchList(p)}
      ${links(p.links.filter(l => l.label != 'Questions'))}
      <div class="controls">${controls(p)}</div>
      ${jobList(p.slug, p.jobs, p.stage == 'questions' ? p.questions.job : undefined)}
      <p><button class="small" data-do="drop">Drop this post</button></p>`);
  }

  function ideaItem(i) {
    return row(`data-idea="${i.id}"`, `idea:${i.id}`, esc(i.title), esc(i.section ?? ''), mdLinks(oneLine(i.what)),
      `${ideaDetails(i)}
      <textarea name="scope" rows="4" placeholder="What the post should contain, or not">${esc(i.what)}</textarea>
      <button data-do="start">Start</button> <button class="small" data-do="reject">Reject</button>`);
  }

  // Lists are rendered again only where their items changed, keeping what's
  // open and what you typed elsewhere.
  function renderList(ul, items, key, render) {
    const old = new Map([...ul.children].map(li => [li.dataset[key], li]));
    const lis = items.map(item => {
      const id = String(key == 'slug' ? item.slug : item.id);
      const json = JSON.stringify(item);
      const li = old.get(id);
      if (li && li.dataset.json == json) return li;
      const tmp = document.createElement('ul');
      tmp.innerHTML = render(item);
      tmp.firstElementChild.dataset.json = json;
      return tmp.firstElementChild;
    });
    if (!items.length) {
      if (!ul.querySelector('li.none')) ul.innerHTML = '<li class="none">None.</li>';
      return;
    }
    // Only the rows that changed or moved are put in again: moving a row
    // would take the focus out of what you're typing in.
    lis.forEach((li, i) => {
      if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] ?? null);
    });
    while (ul.children.length > lis.length) ul.lastElementChild.remove();
  }

  async function refreshList() {
    const r = await fetch('/api/factory');
    const state = await r.json();
    // Said only when the factory doesn't answer.
    const down = document.getElementById('factory-down');
    down.hidden = r.ok;
    if (!r.ok) return down.textContent = state.error;
    const ready = state.posts.filter(p => p.stage == 'review' && p.hasDraft);
    renderList(document.getElementById('ready'), ready, 'slug', postItem);
    renderList(document.getElementById('progress'), state.posts.filter(p => !ready.includes(p)), 'slug', postItem);
    renderList(document.getElementById('ideas'), state.ideas, 'idea', ideaItem);
    loadOpenedTasks();
    updateElapsed();
  }

  async function onListClick(e) {
    e.target.closest('[data-expand]')?.classList.toggle('open'); // a task's prompt
    const more = e.target.closest('li.more');
    if (more) {
      for (const li of more.parentNode.querySelectorAll('li[hidden]')) li.hidden = false;
      return more.remove();
    }
    const button = e.target.closest('button[data-do]');
    if (!button) return;
    const li = button.closest('li');
    const what = button.dataset.do;
    const text = li.querySelector('textarea')?.value.trim();
    button.disabled = true;
    try {
      if (li.dataset.idea) {
        if (what == 'start') {
          await post(`/api/factory/ideas/${li.dataset.idea}/start`, { scope: text });
        } else if (confirm('Reject this idea?')) {
          await post(`/api/factory/ideas/${li.dataset.idea}/reject`);
        }
      } else {
        const slug = li.dataset.slug;
        if (what == 'approve-questions') {
          const p = JSON.parse(li.dataset.json);
          const questions = [...li.querySelectorAll('input[name=q]:checked')].map(c => p.questions.questions[c.value]);
          if (!questions.length && !confirm('No question checked: write the structure with the data there is?')) return;
          await command(slug, what, { questions });
        } else if (what == 'revise-questions' || what == 'revise-structure') {
          if (!text) return alert('Say what to change first.');
          await command(slug, what, { text });
        } else if (what == 'retry') {
          await command(slug, what, { job: JSON.parse(li.dataset.json).failed.id });
        } else if (what != 'drop' || confirm('Drop this post? Its idea is marked as rejected.')) {
          await command(slug, what);
        }
      }
      await refreshList();
    } finally {
      button.disabled = false;
    }
  }

  // The panel of a draft's page

  async function refreshPanel(panel) {
    const slug = panel.dataset.slug;
    const r = await fetch(`/api/factory/posts/${slug}`);
    if (!r.ok) return; // the factory isn't running
    const p = await r.json();
    const json = JSON.stringify(p);
    if (panel.dataset.json == json) return updateElapsed();
    panel.dataset.json = json;
    const running = p.jobs.filter(j => j.state == 'running');
    const c = p.critique;
    panel.innerHTML = `<div class="factory-head">
        <span>${running.length ? `⏳ ${running.map(j => esc(j.label)).join(', ')} <span class="elapsed" data-start="${running[0].start}"></span>` : p.stage == 'failed' ? `❌ ${esc(p.failed.label)} failed: ${esc(p.failed.error)}` : ''}</span>
        <span><button data-do="critic"${running.length ? ' disabled' : ''}>Critical review</button>
        <button data-do="send"${running.length ? ' disabled' : ''}>Send to factory</button>
        ${p.costUsd ? `<a href="/draft/" title="What its agents cost; their tasks are on the draft list">${cost(p.costUsd)}</a>` : ''}</span></div>
      ${p.revision ? `<details><summary>Last revision: ${esc(p.revision.summary)}</summary><ul>${(p.revision.replies ?? []).map(r => `<li><q>${esc(r.about)}</q>: ${esc(r.reply)}</li>`).join('')}</ul></details>` : ''}
      ${c && !c.sent ? `<div class="findings"><b>Critical review</b> (<a href="/factory/${slug}/job/${c.job}/transcript">transcript</a>): check the findings to send.
        ${c.findings.length ? `<ul class="checks">${c.findings.map((f, i) => `<li><label><input type="checkbox" name="f" value="${i}" checked>
          <q>${esc(f.quote)}</q> ${esc(f.problem)} <i>Fix: ${esc(f.fix)}</i></label></li>`).join('')}</ul>` : '<p>No finding.</p>'}</div>` : ''}`;
    updateElapsed();
  }

  async function onPanelClick(panel, e) {
    const button = e.target.closest('button[data-do]');
    if (!button) return;
    const slug = panel.dataset.slug;
    if (button.dataset.do == 'critic') {
      await command(slug, 'critic');
    } else {
      const p = JSON.parse(panel.dataset.json);
      const findings = [...panel.querySelectorAll('input[name=f]:checked')].map(c => p.critique.findings[c.value]);
      const data = await (await fetch(`/api/draft/${slug}/data`)).json();
      const comments = (data.comments ?? []).filter(c => !c.exported);
      if (!findings.length && !comments.length) return alert('No new comment and no checked finding to send.');
      await command(slug, 'send-review', { findings, comments });
      location.reload(); // the comments sent are no longer new
    }
    await refreshPanel(panel);
  }

  // Start

  // Now, and whenever something changed in draft/; also once connected again
  // after the factory restarted.
  function onChange(refresh) {
    const events = new EventSource('/api/factory/events');
    events.onopen = refresh;
    events.onmessage = refresh;
    events.onerror = refresh; // which says when the factory isn't running
  }

  const form = document.getElementById('new-idea');
  if (form) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      await post('/api/factory/ideas', { title: form.title.value, what: form.what.value });
      form.reset();
      refreshList();
    });
    document.addEventListener('click', onListClick);
    onChange(refreshList);
  }

  const panel = document.getElementById('factory-panel');
  if (panel) {
    panel.addEventListener('click', e => onPanelClick(panel, e));
    onChange(() => refreshPanel(panel));
  }

  setInterval(updateElapsed, 1000);
})();
