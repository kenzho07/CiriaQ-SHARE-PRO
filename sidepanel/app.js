import * as store from '../lib/store.js';
import { parsePostUrl, parseGroupUrl, readPageContext } from '../lib/facebook.js';

const { STATUS, STATUS_LABEL, ELIGIBILITY } = store;
const view = document.getElementById('view');

let S;                    // persisted state (mirror of chrome.storage.local)
let route = 'dashboard';
const ui = {};            // screen-only state: errors, filters, inline editors, the review being built

// ---------- helpers ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const badge = (status, label) => `<span class="badge b-${esc(status)}">${esc(label ?? STATUS_LABEL[status] ?? status)}</span>`;
const fmt = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
const groupById = (id) => S.groups.find((g) => g.id === id);
// Groups of the Facebook profile/Page in use (each account keeps its own list); all groups until one is detected.
const myGroups = () => store.groupsFor(S, S.fbAccount?.key);
// What gets pasted into the group: the user's text ({group} filled in), then the post link (Facebook previews the post).
const shareText = (s, g) => [store.fillTemplate(s.message, g?.name), postById(s.postId)?.url].filter(Boolean).join('\n\n');
const clock = (ms) => { const t = Math.ceil(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const atDailyLimit = () => +S.settings.dailyLimit > 0 && store.shareActivity(S).today >= +S.settings.dailyLimit;
const postById = (id) => S.posts.find((p) => p.id === id) || (S.draft?.post?.id === id ? S.draft.post : null);
const draft = () => (S.draft ||= store.newDraft(S.settings));
const activeSession = () => S.sessions.find((s) => s.status === 'running' || s.status === 'paused');

async function commit(patch) {
  Object.assign(S, patch);
  await store.save(patch);
  render();
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 3000);
}

function go(r, opts = {}) {
  route = r;
  Object.assign(ui, opts);
  render();
  view.scrollTop = 0;
  window.scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

async function copy(text) {
  if (!text) return;
  try { await navigator.clipboard.writeText(text); toast('Text and post link copied. In the group, click “Write something…” and paste.'); }
  catch { toast('Could not copy automatically. Select the message and copy it.'); }
}

async function pageContext() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.url || !/^https:\/\/(www|web|m)\.facebook\.com\//.test(tab.url)) return null;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageContext });
    return r?.result || null;
  } catch { return null; }
}

async function refreshFbStatus() {
  const el = document.getElementById('fb-status');
  const ctx = await pageContext();
  const [cls, text] = !ctx ? ['', 'No Facebook tab'] : ctx.warning ? ['b-bad', 'Security check'] : ctx.loggedOut ? ['b-warn', 'Signed out'] : ['b-ok', 'Facebook open'];
  el.className = `badge ${cls}`;
  el.textContent = text;
}

function applyTheme() {
  const t = S.settings.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : S.settings.theme;
  document.documentElement.dataset.theme = t;
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const steps = (n) => `<ol class="steps" aria-label="Share steps">${['Post', 'Groups', 'Review']
  .map((s, i) => `<li class="${i < n ? 'done' : ''}" ${i === n ? 'aria-current="step"' : ''}>${i + 1}. ${s}</li>`).join('')}</ol>`;

const empty = (text, action, label) =>
  `<div class="card empty"><p class="muted">${text}</p>${action ? `<button class="btn btn-primary" data-act="${action}">${label}</button>` : ''}</div>`;

// ---------- screens ----------
const screens = {
  dashboard() {
    const act = activeSession();
    const allTasks = S.sessions.flatMap((s) => s.tasks);
    const count = (st) => allTasks.filter((t) => t.status === st).length;
    const metrics = [
      ['Groups', myGroups().length], ['Presets', S.presets.length],
      ['Active sessions', S.sessions.filter((s) => s.status === 'running' || s.status === 'paused').length],
      ['Submitted', count(STATUS.SUBMITTED) + count(STATUS.PENDING)], ['Failed', count(STATUS.FAILED)],
    ];
    const recent = S.sessions.filter((s) => s.status !== 'draft').slice(-5).reverse();
    const logs = S.logs.slice(-6).reverse();
    return `
      <div class="row-between"><h1 class="page-title">Overview</h1>
        <button class="btn btn-primary" data-route="compose">Share a post</button></div>
      ${act ? `<div class="callout ${act.status === 'paused' ? 'warn' : ''}">
          <div class="row-between"><strong>Session in progress</strong>${badge(act.status)}</div>
          <p class="small muted">${store.stats(act).open} of ${act.tasks.length} groups left.${act.pauseReason ? ' ' + esc(act.pauseReason) : ''}</p>
          <button class="btn btn-sm" data-act="open-session" data-id="${act.id}">Continue session</button></div>` : ''}
      ${!myGroups().length ? empty('Add the Facebook groups you share to. Everything stays on this computer.', 'go-groups', 'Add your first group') : ''}
      <section class="metrics" aria-label="Totals">${metrics.map(([l, v]) =>
        `<div class="card metric"><div class="value">${v}</div><div class="label">${l}</div></div>`).join('')}</section>
      <section class="stack"><h2 class="section-title">Recent sessions</h2>
        ${recent.length ? `<ul class="list">${recent.map((s) => {
          const st = store.stats(s);
          return `<li><div class="main"><span class="truncate post-url">${esc(postById(s.postId)?.url || 'Unknown post')}</span>
            <span class="small muted">${fmt(s.createdAt)} · ${st.submitted + st.pending_approval}/${st.total} submitted</span></div>
            ${badge(s.status)}<button class="btn btn-sm btn-ghost" data-act="open-session" data-id="${s.id}" aria-label="View session">View</button></li>`;
        }).join('')}</ul>` : '<p class="small muted">No sessions yet.</p>'}
      </section>
      ${S.presets.length ? `<section class="stack"><h2 class="section-title">Presets</h2><ul class="list">${S.presets.slice(0, 4).map((p) =>
        `<li><div class="main"><span class="name truncate">${esc(p.name)}</span><span class="small muted">${p.group_ids.length} groups</span></div>
         <button class="btn btn-sm" data-act="load-preset" data-id="${p.id}">Use</button></li>`).join('')}</ul></section>` : ''}
      <section class="stack"><h2 class="section-title">Recent activity</h2>
        ${logs.length ? `<ul class="list">${logs.map(logItem).join('')}</ul>` : '<p class="small muted">Nothing yet.</p>'}
      </section>`;
  },

  compose() {
    const d = draft();
    const p = d.post;
    return `
      <h1 class="page-title">Share a post</h1>${steps(0)}
      <form class="card stack" data-form="detect" novalidate>
        <div class="field"><label for="post-url">Facebook post link</label>
          <input id="post-url" name="url" class="input" type="url" placeholder="https://www.facebook.com/…/posts/…"
            value="${esc(ui.postInput ?? p?.url ?? '')}" ${ui.postError ? 'aria-invalid="true" aria-describedby="post-err"' : ''}>
          ${ui.postError ? `<p id="post-err" class="error">${esc(ui.postError)}</p>` : '<p class="help">Any post you can share: yours, a Page’s or another person’s. Use the post’s ··· menu → Copy link, or open the post and use the current tab.</p>'}
        </div>
        <div class="row wrap"><button class="btn btn-primary" type="submit">Detect post</button>
          <button class="btn" type="button" data-act="post-from-tab">Use current tab</button></div>
      </form>
      ${p ? `<section class="card stack" aria-label="Post preview">
          <div class="row-between"><span class="section-title">Post</span>${badge('ok', p.type)}</div>
          ${p.title ? `<strong>${esc(p.title)}</strong>` : ''}
          ${p.preview ? `<p class="small">${esc(p.preview)}</p>` : '<p class="small muted">No preview text. Facebook only shows it on the post’s own page.</p>'}
          ${p.attachment ? '<p class="small muted">Has an image or media attachment.</p>' : ''}
          <a class="post-url" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>
        </section>
        <section class="card stack">
          ${S.templates.length ? `<div class="field"><label for="tpl">Use a template</label>
            <select id="tpl" class="select" data-change="use-template"><option value="">Choose…</option>
              ${S.templates.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>` : ''}
          <div class="field"><div class="row-between"><label for="msg">Message (optional)</label>
            <span id="msg-count" class="small muted num">${d.message.length} / 5000</span></div>
            <textarea id="msg" class="textarea" maxlength="5000" data-input="message" placeholder="Say something about this post…">${esc(d.message)}</textarea>
            <p class="help">Copied with the post link for you to paste in each group. Write <strong>{group}</strong> to put the group’s name in, e.g. “Hi mga ka-{group}!”.</p>
            <div class="row"><button class="btn btn-sm" type="button" data-act="save-template">Save as template</button></div></div>
          <div class="field"><label for="first-comment">First comment (optional)</label>
            <textarea id="first-comment" class="textarea" maxlength="2000" data-input="firstComment" placeholder="Added as a comment under each post that goes live">${esc(d.firstComment || '')}</textarea>
            <p class="help">After each share goes live, copy it here and paste it as the first comment.</p></div>
          <div class="field"><label for="identity">Share as</label>
            <input id="identity" class="input" data-change="identity" value="${esc(d.identity)}">
            <p class="help">Your profile or a Page name. Facebook decides what you can actually post as in each group.</p></div>
        </section>` : ''}
      <div class="actions-bar"><button class="btn btn-primary" data-route="select" ${p ? '' : 'disabled'}>Continue to groups</button></div>`;
  },

  select() {
    const d = draft();
    const sel = new Set(d.selection);
    const editing = ui.editPresetId && S.presets.find((p) => p.id === ui.editPresetId);
    if (!myGroups().length) return `<h1 class="page-title">Choose groups</h1>${editing ? '' : steps(1)}${empty('You have no groups yet.', 'go-groups', 'Add groups')}`;
    return `
      <h1 class="page-title">${editing ? `Edit preset: ${esc(editing.name)}` : 'Choose groups'}</h1>${editing ? '' : steps(1)}
      ${!editing && S.presets.length ? `<div class="field"><label for="preset-pick">Load a preset</label>
        <select id="preset-pick" class="select" data-change="load-preset-select"><option value="">Choose…</option>
          ${S.presets.map((p) => `<option value="${p.id}" ${d.presetId === p.id ? 'selected' : ''}>${esc(p.name)} (${p.group_ids.length})</option>`).join('')}
        </select></div>` : ''}
      ${store.allTags(myGroups()).length ? `<div class="field"><span class="label">Add by tag</span><div class="row wrap">
        ${store.allTags(myGroups()).map((t) => `<button class="btn btn-sm" data-act="select-tag" data-tag="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div></div>` : ''}
      <div class="field"><label for="g-search">Search groups</label>
        <input id="g-search" class="input" type="search" data-filter="#g-list" placeholder="Name or link"></div>
      <div class="row-between wrap"><span class="small num" aria-live="polite"><strong>${sel.size}</strong> selected</span>
        <div class="row"><button class="btn btn-sm" data-act="select-eligible">Select all eligible</button>
          <button class="btn btn-sm btn-ghost" data-act="select-clear">Clear</button></div></div>
      <ul id="g-list" class="list">${myGroups().map((g) => {
        const off = g.eligibility === 'unavailable';
        return `<li data-search="${esc((g.name + ' ' + g.url).toLowerCase())}">
          <label class="check"><input type="checkbox" data-change="toggle-group" value="${g.id}" ${sel.has(g.id) ? 'checked' : ''} ${off ? 'disabled' : ''}>
            <span class="main"><span class="name truncate">${esc(g.name)}</span><span class="small muted truncate">${esc(g.url)}</span></span></label>
          ${badge(g.eligibility, ELIGIBILITY[g.eligibility])}</li>`;
      }).join('')}</ul>
      ${editing ? `<div class="actions-bar"><button class="btn" data-act="cancel-preset-edit">Cancel</button>
          <button class="btn btn-primary" data-act="save-preset-edit">Save preset</button></div>`
        : `<form class="card stack" data-form="save-preset"><div class="field"><label for="preset-name">Save this selection as a preset</label>
            <div class="row"><input id="preset-name" name="name" class="input" placeholder="e.g. Local community" maxlength="60">
            <button class="btn" type="submit" ${sel.size ? '' : 'disabled'}>Save</button></div></div></form>
          <div class="actions-bar"><button class="btn" data-route="compose">Back</button>
            <button class="btn btn-primary" data-act="to-review" ${sel.size && d.post ? '' : 'disabled'}>Review queue</button></div>
          ${!d.post ? '<p class="help">Pick a post first (step 1) to continue.</p>' : ''}`}`;
  },

  review() {
    const d = draft();
    const r = ui.review;
    if (!r || !d.post) return empty('Nothing to review yet.', 'go-compose', 'Pick a post');
    const dups = r.tasks.filter((t) => t.duplicateOf);
    const ready = r.tasks.filter((t) => t.status === STATUS.READY).length;
    return `
      <h1 class="page-title">Review queue</h1>${steps(2)}
      <section class="card stack small">
        <div><span class="label">Post</span><div class="post-url">${esc(d.post.url)}</div></div>
        <div><span class="label">Share as</span><div>${esc(d.identity)}</div></div>
        ${d.message ? `<div><span class="label">Message</span><p class="quote">${esc(d.message)}</p></div>` : ''}
        ${d.firstComment ? `<div><span class="label">First comment</span><p class="quote">${esc(d.firstComment)}</p></div>` : ''}
      </section>
      ${dups.length ? `<div class="callout warn" role="alert"><strong>${dups.length} duplicate${dups.length > 1 ? 's' : ''} skipped</strong>
        <p class="small">You already shared this post to ${dups.length > 1 ? 'these groups' : 'this group'} as ${esc(d.identity)}. Include one only if you mean to repeat it.</p></div>` : ''}
      <ul class="list">${r.tasks.map((t) => {
        const g = groupById(t.groupId);
        return `<li><div class="main"><span class="name truncate">${esc(g?.name)}</span>
          ${t.skipReason ? `<span class="small muted">${esc(t.skipReason)}${t.duplicateOf ? ' on ' + fmt(t.duplicateOf.at) : ''}</span>` : ''}</div>
          ${badge(t.status)}
          ${t.status === STATUS.READY ? `<button class="btn btn-sm btn-ghost" data-act="review-skip" data-id="${t.id}">Skip</button>`
            : g?.eligibility !== 'unavailable' ? `<button class="btn btn-sm" data-act="review-include" data-id="${t.id}">Include</button>` : ''}</li>`;
      }).join('')}</ul>
      <p class="small muted">${ready} group${ready === 1 ? '' : 's'} will be queued. You open and confirm each share yourself. Nothing is posted automatically.</p>
      <div class="actions-bar"><button class="btn" data-act="cancel-review">Cancel</button>
        <button class="btn" data-route="select">Back</button>
        <button class="btn btn-primary" data-act="start-session" ${ready ? '' : 'disabled'}>Start session</button></div>`;
  },

  progress() {
    const s = S.sessions.find((x) => x.id === ui.sessionId) || activeSession();
    if (!s) return empty('No session selected.', 'go-compose', 'Share a post');
    const st = store.stats(s);
    const post = postById(s.postId);
    const cur = s.status === 'running' ? store.currentTask(s) : null;
    const g = cur && groupById(cur.groupId);
    const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
    const open = s.status === 'running' || s.status === 'paused';
    const wait = cur?.status === STATUS.READY ? store.waitMs(S) : 0;
    const today = store.shareActivity(S).today;
    const limit = +S.settings.dailyLimit;
    return `
      <div class="row-between"><h1 class="page-title">Session</h1>${badge(s.status)}</div>
      <p class="post-url muted">${esc(post?.url)}</p>
      ${s.pauseReason ? `<div class="callout warn" role="alert"><strong>Paused</strong><p class="small">${esc(s.pauseReason)}</p></div>` : ''}
      <div class="stack"><div class="bar" role="progressbar" aria-label="Session progress" aria-valuemin="0" aria-valuemax="${st.total}" aria-valuenow="${st.done}"><span style="width:${pct}%"></span></div>
        <section class="metrics" aria-label="Session totals">
          ${[['Total', st.total], ['Submitted', st.submitted + st.pending_approval], ['Left', st.open], ['Shared today', limit ? `${today} / ${limit}` : today], ['Failed', st.failed], ['Skipped', st.skipped + st.cancelled]]
            .map(([l, v]) => `<div class="card metric"><div class="value">${v}</div><div class="label">${l}</div></div>`).join('')}
        </section></div>
      ${cur ? `<section class="card current stack" aria-label="Current group">
          <div class="row-between"><span class="section-title">Now sharing to</span>${badge(cur.status)}</div>
          <strong>${esc(g?.name)}</strong>
          ${g?.notes ? `<div class="callout"><span class="label">Group rules</span><p class="small quote">${esc(g.notes)}</p></div>` : ''}
          ${cur.status === STATUS.READY ? `
            ${limit && today >= limit ? `<div class="callout warn" role="alert"><strong>Daily limit reached</strong>
              <p class="small">You shared to ${today} groups today (your limit is ${limit}). Sharing a lot in one day can get your account limited. Continue tomorrow, or open the group anyway.</p></div>` : ''}
            ${wait ? `<p class="small" aria-live="polite">Safe pacing: next group in <strong id="pace-left" class="num">${clock(wait)}</strong>${ui.autoOpen === cur.id ? ', then it opens by itself' : ''}.</p>` : ''}
            <ol class="steps-text small"><li>Open the group (your text and the post link are copied).</li>
              <li>In the group, click <strong>Write something…</strong>, paste (Ctrl+V), wait for the post preview, and press <strong>Post</strong>.</li>
              <li>Come back here and record what happened.</li></ol>
            <div class="row wrap"><button class="btn btn-primary" data-act="open-share" data-id="${cur.id}" ${wait ? 'disabled' : ''}>Open group</button>
              <button class="btn btn-ghost" data-act="task-skip" data-id="${cur.id}">Skip group</button></div>`
          : ui.failing === cur.id ? `
            <div class="field"><label for="fail-reason">What went wrong?</label>
              <select id="fail-reason" class="select">${['Group does not allow this share', 'Share option was not available', 'Posted on my profile or Page instead', 'Facebook showed an error', 'Network problem', 'Other']
                .map((x) => `<option>${x}</option>`).join('')}</select></div>
            <div class="row"><button class="btn btn-danger" data-act="task-fail-confirm" data-id="${cur.id}">Record failure</button>
              <button class="btn btn-ghost" data-act="task-fail-cancel">Back</button></div>`
          : `
            <p class="small">Did it post in <strong>${esc(g?.name)}</strong>?</p>
            <div class="outcomes"><button class="btn btn-primary" data-act="task-submitted" data-id="${cur.id}">Yes, submitted</button>
              <button class="btn" data-act="task-pending" data-id="${cur.id}">Needs admin approval</button>
              <button class="btn" data-act="task-failed" data-id="${cur.id}">It failed</button>
              <button class="btn" data-act="task-skip" data-id="${cur.id}">Skip group</button></div>
            <p class="help">Shortcuts: <kbd>Alt+Shift+P</kbd> submitted · <kbd>Alt+Shift+A</kbd> needs approval. Change them at chrome://extensions/shortcuts.</p>
            <div class="row wrap"><button class="btn btn-sm btn-ghost" data-act="open-share" data-id="${cur.id}">Reopen group</button>
              <button class="btn btn-sm btn-ghost" data-act="copy-msg">Copy text + link</button>
              ${s.firstComment ? `<button class="btn btn-sm btn-ghost" data-act="copy-comment">Copy first comment</button>` : ''}</div>`}
        </section>` : ''}
      ${open ? `<div class="actions-bar">${s.status === 'running'
          ? '<button class="btn btn-ghost btn-danger" data-act="fb-warning">Facebook warned me</button><button class="btn" data-act="session-pause">Pause</button>'
          : '<button class="btn btn-primary" data-act="session-resume">Resume</button>'}
        <button class="btn btn-danger" data-act="session-stop">Stop session</button></div>` : ''}
      <section class="stack"><h2 class="section-title">Groups</h2><ul class="list">${s.tasks.map((t) =>
        `<li><div class="main"><span class="name truncate">${esc(groupById(t.groupId)?.name || '(removed group)')}</span>
          ${t.error || t.skipReason ? `<span class="small muted">${esc(t.error || t.skipReason)}</span>` : ''}
          ${t.submittedAt ? `<span class="small muted">${fmt(t.submittedAt)}</span>` : ''}</div>
          ${badge(t.status)}${open && (t.status === STATUS.FAILED || t.status === STATUS.SKIPPED)
            ? `<button class="btn btn-sm btn-ghost" data-act="task-requeue" data-id="${t.id}">${t.status === STATUS.FAILED ? 'Retry' : 'Include'}</button>` : ''}</li>`).join('')}</ul></section>
      <section class="stack"><h2 class="section-title">Activity</h2><ul class="list">${S.logs.filter((l) => l.sessionId === s.id).slice(-15).reverse().map(logItem).join('')}</ul></section>`;
  },

  groups() {
    const f = ui.eligFilter || '';
    const tag = (ui.tagFilter || '').toLowerCase();
    const mine = myGroups();
    const tags = store.allTags(mine);
    const gs = store.groupStats(S);
    const SORTS = {
      best: (a, b) => (gs.get(b.id).rate ?? -1) - (gs.get(a.id).rate ?? -1) || a.name.localeCompare(b.name),
      recent: (a, b) => (gs.get(b.id).last || '').localeCompare(gs.get(a.id).last || ''),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    const list = mine.filter((g) => (!f || g.eligibility === f) && (!tag || (g.tags || []).some((t) => t.toLowerCase() === tag)))
      .sort(SORTS[ui.groupSort] || (() => 0));
    return `
      <h1 class="page-title">Groups</h1>
      <form class="card stack" data-form="add-group" novalidate>
        <div class="field"><label for="g-url">Group link</label>
          <input id="g-url" name="url" class="input" placeholder="https://www.facebook.com/groups/…" value="${esc(ui.groupInput ?? '')}"
            ${ui.groupError ? 'aria-invalid="true" aria-describedby="g-err"' : ''}>
          ${ui.groupError ? `<p id="g-err" class="error">${esc(ui.groupError)}</p>` : ''}</div>
        <div class="field"><label for="g-name">Name</label>
          <input id="g-name" name="name" class="input" placeholder="As it appears on Facebook" maxlength="120"></div>
        <div class="row wrap"><button class="btn btn-primary" type="submit">Add group</button>
          <button class="btn" type="button" data-act="group-from-tab">Add the group open in this tab</button></div>
      </form>
      ${S.fbAccount ? `<p class="small muted">Groups of <strong>${esc(S.fbAccount.name)}</strong>, the profile or Page open on Facebook.${S.groups.length > mine.length ? ` ${S.groups.length - mine.length} other group${S.groups.length - mine.length === 1 ? ' belongs' : 's belong'} to other accounts and ${S.groups.length - mine.length === 1 ? 'is' : 'are'} hidden.` : ''}</p>` : ''}
      ${deadNotice(mine)}
      ${mine.length ? `
        <div class="filters"><div class="field"><label for="g-search2">Search</label>
            <input id="g-search2" class="input" type="search" data-filter="#g-manage"></div>
          <div class="field"><label for="g-filter">Eligibility</label>
            <select id="g-filter" class="select" data-change="elig-filter"><option value="">All</option>
              ${Object.entries(ELIGIBILITY).map(([k, v]) => `<option value="${k}" ${f === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="field"><label for="g-tag">Tag</label>
            <select id="g-tag" class="select" data-change="tag-filter"><option value="">All</option>
              ${tags.map((t) => `<option value="${esc(t)}" ${tag === t.toLowerCase() ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
          <div class="field"><label for="g-sort">Sort</label>
            <select id="g-sort" class="select" data-change="group-sort">
              ${[['', 'Date added'], ['best', 'Best accepted first'], ['recent', 'Recently shared'], ['name', 'Name']]
                .map(([k, v]) => `<option value="${k}" ${(ui.groupSort || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
        <p class="help">Group membership doesn’t guarantee you can share there. Open a group to check, then set its eligibility. That records it as verified.</p>
        <ul id="g-manage" class="list">${list.map((g) => ui.editGroupId === g.id ? groupEditor(g) : `
          <li data-search="${esc([g.name, g.url, ...(g.tags || []), g.notes || ''].join(' ').toLowerCase())}">
            <div class="main"><a class="name truncate" href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.name)}</a>
              <span class="small muted">${statLine(gs.get(g.id))}</span>
              ${(g.tags || []).length ? `<span class="tags">${g.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</span>` : ''}
              ${g.notes ? `<span class="small truncate" title="${esc(g.notes)}">Rules: ${esc(g.notes)}</span>` : ''}</div>
            <label class="visually-hidden" for="el-${g.id}">Eligibility for ${esc(g.name)}</label>
            <select id="el-${g.id}" class="select" data-change="set-elig" data-id="${g.id}">
              ${Object.entries(ELIGIBILITY).map(([k, v]) => `<option value="${k}" ${g.eligibility === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
            <button class="btn btn-sm btn-ghost" data-act="edit-group" data-id="${g.id}" aria-label="Tags and rules for ${esc(g.name)}">Edit</button>
            <button class="btn btn-sm btn-ghost btn-danger" data-act="remove-group" data-id="${g.id}" aria-label="Remove ${esc(g.name)}">Remove</button>
          </li>`).join('') || '<li class="muted small">No groups match this filter.</li>'}</ul>`
        : empty('No groups yet. Paste a group link above, or open a group on Facebook and add it from the tab.')}`;
  },

  presets() {
    return `
      <h1 class="page-title">Presets</h1>
      <form class="card stack" data-form="new-preset"><div class="field"><label for="np-name">New preset</label>
        <div class="row"><input id="np-name" name="name" class="input" placeholder="e.g. Business community" maxlength="60" required>
        <button class="btn btn-primary" type="submit">Create</button></div></div></form>
      ${S.presets.length ? `<ul class="list">${S.presets.map((p) => ui.renameId === p.id ? `
          <li><form class="row" style="flex:1" data-form="rename-preset" data-id="${p.id}">
            <label class="visually-hidden" for="rn-${p.id}">Preset name</label>
            <input id="rn-${p.id}" name="name" class="input" value="${esc(p.name)}" maxlength="60" required>
            <button class="btn btn-sm btn-primary" type="submit">Save</button>
            <button class="btn btn-sm btn-ghost" type="button" data-act="rename-cancel">Cancel</button></form></li>` : `
          <li><div class="main"><span class="name truncate">${esc(p.name)}</span>
              <span class="small muted">${p.group_ids.length} groups · edited ${fmt(p.updated_at)}</span></div>
            <button class="btn btn-sm" data-act="load-preset" data-id="${p.id}">Load</button>
            <button class="btn btn-sm btn-ghost" data-act="edit-preset" data-id="${p.id}">Edit</button>
            <button class="btn btn-sm btn-ghost" data-act="rename-preset" data-id="${p.id}">Rename</button>
            <button class="btn btn-sm btn-ghost btn-danger" data-act="delete-preset" data-id="${p.id}" aria-label="Delete ${esc(p.name)}">Delete</button></li>`).join('')}</ul>`
        : empty('Presets save a set of groups so you can pick them in one click.')}
      <section class="stack"><h2 class="section-title">Message templates</h2>
        ${S.templates.length ? `<ul class="list">${S.templates.map((t) => `
          <li><div class="main"><span class="name truncate">${esc(t.name)}</span><span class="small muted truncate">${esc(t.text)}</span></div>
            <button class="btn btn-sm btn-ghost btn-danger" data-act="delete-template" data-id="${t.id}" aria-label="Delete template ${esc(t.name)}">Delete</button></li>`).join('')}</ul>`
          : '<p class="small muted">Write a message when you share a post, then press “Save as template”. Use {group} for the group’s name.</p>'}</section>`;
  },

  history() {
    const h = (ui.hist ||= { status: '', group: '', from: '', to: '' });
    const rows = filteredHistory();
    return `
      <div class="row-between"><h1 class="page-title">History</h1>
        <div class="row"><button class="btn btn-sm" data-act="export-csv" ${rows.length ? '' : 'disabled'}>Export CSV</button>
          <button class="btn btn-sm" data-act="export-json" ${rows.length ? '' : 'disabled'}>JSON</button></div></div>
      <div class="filters">
        <div class="field"><label for="h-status">Status</label><select id="h-status" class="select" data-change="hist" data-key="status">
          <option value="">All</option>${Object.values(STATUS).map((s) => `<option value="${s}" ${h.status === s ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}</select></div>
        <div class="field"><label for="h-group">Group</label><select id="h-group" class="select" data-change="hist" data-key="group">
          <option value="">All</option>${S.groups.map((g) => `<option value="${g.id}" ${h.group === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="h-from">From</label><input id="h-from" type="date" class="input" data-change="hist" data-key="from" value="${esc(h.from)}"></div>
        <div class="field"><label for="h-to">To</label><input id="h-to" type="date" class="input" data-change="hist" data-key="to" value="${esc(h.to)}"></div>
      </div>
      ${rows.length ? `<ul class="list">${rows.map((r) => `
        <li><div class="main"><span class="name truncate">${esc(r.group)}</span>
            <span class="small muted truncate">${esc(r.post)}</span>
            <span class="small muted">${fmt(r.at)} · as ${esc(r.identity)}${r.error ? ' · ' + esc(r.error) : ''}</span></div>
          ${badge(r.status)}
          ${r.status === STATUS.FAILED && groupById(r.groupId) ? `<button class="btn btn-sm" data-act="retry" data-session="${r.sessionId}" data-group="${r.groupId}">Retry</button>` : ''}
          <button class="btn btn-sm btn-ghost" data-act="open-session" data-id="${r.sessionId}" aria-label="Open session">Session</button></li>`).join('')}</ul>`
        : empty(S.sessions.length ? 'No records match these filters.' : 'Your shares will be listed here.')}`;
  },

  settings() {
    const s = S.settings;
    const chk = (key, label, help) => `<label class="check"><input type="checkbox" data-change="setting" data-key="${key}" ${s[key] ? 'checked' : ''}>
      <span>${label}${help ? `<br><span class="help">${help}</span>` : ''}</span></label>`;
    return `
      <h1 class="page-title">Settings</h1>
      <section class="card stack">
        <div class="field"><label for="st-theme">Theme</label><select id="st-theme" class="select" data-change="setting" data-key="theme">
          ${['system', 'light', 'dark'].map((t) => `<option value="${t}" ${s.theme === t ? 'selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></div>
        <div class="field"><label for="st-id">Default “Share as”</label>
          <input id="st-id" class="input" data-change="setting" data-key="defaultIdentity" value="${esc(s.defaultIdentity)}"></div>
        ${chk('duplicateProtection', 'Duplicate protection', 'Skip groups that already got this post from the same identity.')}
        ${chk('confirmBeforeStart', 'Confirm before starting a session')}
        ${chk('autoNext', 'Open the next group automatically', 'After you record a result, the next group opens and your text and the post link are copied. You still post each one.')}
        <div class="field"><label for="st-pace">Safe pacing: wait between groups</label><select id="st-pace" class="select" data-change="setting" data-key="paceMinutes">
          ${[0, 1, 2, 3, 5, 10].map((m) => `<option value="${m}" ${+s.paceMinutes === m ? 'selected' : ''}>${m ? `${m} minute${m > 1 ? 's' : ''}` : 'Off'}</option>`).join('')}</select>
          <p class="help">After each share, the next group waits this long. Spacing shares out lowers the chance of Facebook limiting your account.</p></div>
        <div class="field"><label for="st-limit">Daily limit</label><select id="st-limit" class="select" data-change="setting" data-key="dailyLimit">
          ${[0, 10, 15, 20, 30, 50].map((n) => `<option value="${n}" ${+s.dailyLimit === n ? 'selected' : ''}>${n ? `${n} groups a day` : 'No limit'}</option>`).join('')}</select>
          <p class="help">GroupShare warns you and stops opening groups by itself once you reach it.</p></div>
        ${chk('notifications', 'Notifications', 'Remind me when the next group is ready after the pacing wait, or when a new day starts and groups are still left. Also tell me when a Facebook security check pauses a session.')}
        <div class="field"><label for="st-ret">Keep history for</label><select id="st-ret" class="select" data-change="setting" data-key="historyRetentionDays">
          ${[30, 90, 180, 365].map((d) => `<option value="${d}" ${+s.historyRetentionDays === d ? 'selected' : ''}>${d} days</option>`).join('')}</select></div>
      </section>
      <section class="card stack"><h2 class="section-title">Your data</h2>
        <p class="small">All data stays in this browser. There is no GroupShare Pro account or server.</p>
        <div class="row wrap"><button class="btn" data-act="backup">Download backup</button>
          <button class="btn" data-act="restore">Restore backup</button>
          <button class="btn btn-danger" data-act="clear-all">Delete all data</button></div>
        <input id="restore-file" type="file" accept=".json,application/json" data-change="restore" hidden></section>
      <section class="card stack small"><h2 class="section-title">Privacy</h2>
        <p>GroupShare Pro never asks for your Facebook password and never reads cookies, tokens or messages. It only reads the post or group page you are looking at, when you press a button, and it never clicks or posts on Facebook for you.</p></section>
      <section class="card stack small"><h2 class="section-title">About</h2>
        <p>GroupShare Pro ${esc(chrome.runtime.getManifest().version)}, by CiriaQ Technologies.</p></section>`;
  },
};

// Groups that failed or were skipped 3 times in a row: suggest marking them unavailable (and out of presets).
function deadNotice(mine) {
  const ids = new Set(mine.map((g) => g.id));
  const dead = store.deadGroups(S).filter((g) => ids.has(g.id));
  if (!dead.length) return '';
  return `<div class="callout warn stack" role="status"><strong>${dead.length === 1 ? '1 group isn’t working' : `${dead.length} groups aren’t working`}</strong>
    <p class="small">The last 3 shares to ${dead.length === 1 ? 'this group' : 'these groups'} failed or were skipped. ${dead.length === 1 ? 'It' : 'They'} may be closed, may not allow shares, or you may have left.</p>
    <ul class="small">${dead.map((g) => `<li><a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.name)}</a></li>`).join('')}</ul>
    <div class="row wrap"><button class="btn btn-sm btn-primary" data-act="dead-unavailable">Mark unavailable and remove from presets</button>
      <button class="btn btn-sm btn-ghost" data-act="dead-keep">Keep them</button></div></div>`;
}

// "3 posted · 1 pending · 1 failed · 80% accepted · last Dec 6": what the Groups tab shows per group.
function statLine(r) {
  if (!r.posted && !r.pending && !r.failed && !r.skipped) return 'No shares yet';
  const parts = [`${r.posted} posted`, `${r.pending} pending`, `${r.failed} failed`];
  if (r.skipped) parts.push(`${r.skipped} skipped`);
  if (r.rate != null) parts.push(`${Math.round(r.rate * 100)}% accepted`);
  if (r.last) parts.push(`last ${fmt(r.last)}`);
  return parts.join(' · ');
}

function groupEditor(g) {
  return `<li><form class="stack" style="flex:1" data-form="group-meta" data-id="${g.id}">
    <strong>${esc(g.name)}</strong>
    <div class="field"><label for="gt-${g.id}">Tags</label>
      <input id="gt-${g.id}" name="tags" class="input" value="${esc((g.tags || []).join(', '))}" placeholder="e.g. Putatan, Buy & Sell" maxlength="300">
      <p class="help">Separate with commas. Pick groups by tag when you share.</p></div>
    <div class="field"><label for="gn-${g.id}">Rules / notes</label>
      <textarea id="gn-${g.id}" name="notes" class="textarea" maxlength="500" placeholder="e.g. Weekends only · no links in the text">${esc(g.notes || '')}</textarea>
      <p class="help">Shown in the panel before you open this group.</p></div>
    <div class="row"><button class="btn btn-sm btn-primary" type="submit">Save</button>
      <button class="btn btn-sm btn-ghost" type="button" data-act="edit-group-cancel">Cancel</button></div></form></li>`;
}

function logItem(l) {
  const g = l.taskId && S.sessions.find((s) => s.id === l.sessionId)?.tasks.find((t) => t.id === l.taskId);
  return `<li><div class="main"><span class="small"><strong>${esc(l.action)}</strong>${g ? ' · ' + esc(groupById(g.groupId)?.name) : ''}${l.details ? ' · ' + esc(l.details) : ''}</span>
    <span class="small muted">${fmt(l.timestamp)}</span></div></li>`;
}

function filteredHistory() {
  const h = ui.hist || {};
  return store.historyRows(S).filter((r) =>
    (!h.status || r.status === h.status) && (!h.group || r.groupId === h.group)
    && (!h.from || r.at.slice(0, 10) >= h.from) && (!h.to || r.at.slice(0, 10) <= h.to));
}

function render() {
  if (!S) return;
  applyTheme();
  const navRoute = { select: 'compose', review: 'compose', progress: 'dashboard' }[route] || route;
  document.querySelectorAll('.tab').forEach((t) => (t.dataset.route === navRoute ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current')));
  view.innerHTML = screens[route]();
}

// ---------- session updates ----------
async function updateSession(id, fn, action, taskId, details) {
  const idx = S.sessions.findIndex((s) => s.id === id);
  const sessions = [...S.sessions];
  try { sessions[idx] = fn(sessions[idx]); }
  catch (e) { toast(e.message); return; }
  const logs = [...S.logs, store.log(id, taskId, action, details)];
  if (sessions[idx].status === 'completed' && S.sessions[idx].status !== 'completed') logs.push(store.log(id, null, 'completed'));
  await commit({ sessions, logs });
}
const progressSession = () => S.sessions.find((x) => x.id === ui.sessionId) || activeSession();
const OUTCOMES = new Set([STATUS.SUBMITTED, STATUS.PENDING, STATUS.FAILED, STATUS.SKIPPED]);
const taskAct = (to, action, details) => async (el) => {
  const id = progressSession().id;
  await updateSession(id, (s) => store.transition(s, el.dataset.id, to, details), action, el.dataset.id, details);
  // Auto-next: once a group has its result, open the next group's page. The user still posts it.
  const s = S.sessions.find((x) => x.id === id);
  const next = s?.status === 'running' && store.currentTask(s);
  if (!S.settings.autoNext || !OUTCOMES.has(to) || !next) return;
  if (atDailyLimit()) return toast('Daily limit reached. The next group won’t open by itself.');
  if (store.waitMs(S) > 0) { ui.autoOpen = next.id; return render(); } // the pacing timer opens it
  await openShare(s, next);
};

async function openShare(s, t) {
  if (t.status === STATUS.READY) await updateSession(s.id, (x) => store.transition(x, t.id, STATUS.AWAITING), 'opened group', t.id);
  if (ui.shareTabId) chrome.tabs.remove(ui.shareTabId).catch(() => {}); // close the previous group's dialog tab
  // The group's own page: whatever is posted there lands in the group (Facebook's share window starts on your own Feed).
  ui.shareTabId = (await chrome.tabs.create({ url: groupById(t.groupId).url })).id;
  copy(shareText(s, groupById(t.groupId)));
}

// ---------- actions ----------
const actions = {
  'go-groups': () => go('groups'),
  'go-compose': () => go('compose'),
  'open-session': (el) => go('progress', { sessionId: el.dataset.id }),

  async 'post-from-tab'() {
    const ctx = await pageContext();
    if (!ctx) { ui.postError = 'Open the Facebook post in the current tab first.'; return render(); }
    if (ctx.warning) { ui.postError = 'Facebook is showing a security check in that tab. Resolve it there first.'; return render(); }
    await setPost(ctx.url, ctx);
  },

  async 'select-eligible'() {
    draft().selection = myGroups().filter((g) => g.eligibility === 'eligible').map((g) => g.id);
    await commit({ draft: S.draft });
  },
  async 'select-tag'(el) {
    const tag = el.dataset.tag.toLowerCase();
    const ids = myGroups().filter((g) => g.eligibility !== 'unavailable' && (g.tags || []).some((t) => t.toLowerCase() === tag)).map((g) => g.id);
    Object.assign(draft(), { selection: [...new Set([...draft().selection, ...ids])], presetId: null });
    await commit({ draft: S.draft });
    toast(`Added ${ids.length} group${ids.length === 1 ? '' : 's'} tagged “${el.dataset.tag}”.`);
  },
  async 'save-template'() {
    const text = draft().message.trim();
    if (!text) return toast('Write a message first, then save it as a template.');
    const name = (prompt('Template name', text.slice(0, 40)) || '').trim().slice(0, 60);
    if (!name) return;
    await commit({ templates: [...S.templates, { id: store.uid(), name, text, created_at: store.now() }] });
    toast(`Saved template “${name}”.`);
  },
  async 'delete-template'(el) {
    const t = S.templates.find((x) => x.id === el.dataset.id);
    if (!confirm(`Delete the template “${t.name}”?`)) return;
    await commit({ templates: S.templates.filter((x) => x !== t) });
  },
  'edit-group': (el) => { ui.editGroupId = el.dataset.id; render(); document.getElementById(`gt-${el.dataset.id}`)?.focus(); },
  'edit-group-cancel': () => { ui.editGroupId = null; render(); },
  async 'select-clear'() { Object.assign(draft(), { selection: [], presetId: null }); await commit({ draft: S.draft }); },

  async 'load-preset'(el) {
    const p = S.presets.find((x) => x.id === el.dataset.id);
    Object.assign(draft(), { selection: p.group_ids.filter(groupById), presetId: p.id });
    await store.save({ draft: S.draft });
    toast(`Loaded “${p.name}”.`);
    go(S.draft.post ? 'select' : 'compose', { editPresetId: null });
  },
  'edit-preset'(el) {
    const p = S.presets.find((x) => x.id === el.dataset.id);
    ui.savedSelection = draft().selection;
    draft().selection = [...p.group_ids];
    go('select', { editPresetId: p.id });
  },
  async 'save-preset-edit'() {
    const presets = S.presets.map((p) => (p.id === ui.editPresetId ? { ...p, group_ids: [...draft().selection], updated_at: store.now() } : p));
    draft().selection = ui.savedSelection || [];
    ui.editPresetId = null;
    await store.save({ presets, draft: S.draft });
    S.presets = presets;
    toast('Preset saved.');
    go('presets');
  },
  'cancel-preset-edit'() { draft().selection = ui.savedSelection || []; go('presets', { editPresetId: null }); },
  'rename-preset': (el) => go('presets', { renameId: el.dataset.id }),
  'rename-cancel': () => go('presets', { renameId: null }),
  async 'delete-preset'(el) {
    const p = S.presets.find((x) => x.id === el.dataset.id);
    if (!confirm(`Delete the preset “${p.name}”? The groups themselves are kept.`)) return;
    await commit({ presets: S.presets.filter((x) => x !== p) });
  },

  'to-review'() {
    const d = draft();
    ui.review = store.buildSession(S, { post: d.post, groupIds: d.selection, identity: d.identity, message: d.message, firstComment: d.firstComment || '', presetId: d.presetId });
    go('review');
  },
  'review-skip'(el) { setReviewTask(el.dataset.id, STATUS.SKIPPED, 'Skipped by you'); },
  'review-include'(el) { setReviewTask(el.dataset.id, STATUS.READY, ''); },
  async 'cancel-review'() {
    if (!confirm('Discard this share? Your saved groups and presets are kept.')) return;
    ui.review = null;
    S.draft = store.newDraft(S.settings);
    await store.save({ draft: S.draft });
    go('dashboard');
  },
  async 'start-session'() {
    const r = ui.review;
    const n = r.tasks.filter((t) => t.status === STATUS.READY).length;
    if (activeSession()) return toast('Finish or stop the session in progress first.');
    if (S.settings.confirmBeforeStart && !confirm(`Start sharing to ${n} group${n === 1 ? '' : 's'}? You will confirm each one on Facebook.`)) return;
    ui.review = null;
    await commit({ ...store.startSession(S, r, draft().post), draft: store.newDraft(S.settings) });
    go('progress', { sessionId: r.id });
  },

  async 'open-share'(el) {
    const s = progressSession();
    if (atDailyLimit() && !confirm('You reached your daily limit. Open this group anyway?')) return;
    await openShare(s, s.tasks.find((x) => x.id === el.dataset.id));
  },
  'copy-msg'() {
    const s = progressSession();
    const cur = store.currentTask(s);
    copy(shareText(s, cur && groupById(cur.groupId)));
  },
  async 'copy-comment'() {
    const s = progressSession();
    const cur = store.currentTask(s);
    try { await navigator.clipboard.writeText(store.fillTemplate(s.firstComment, cur && groupById(cur.groupId)?.name)); toast('First comment copied. Paste it under the post once it’s live.'); }
    catch { toast('Could not copy automatically.'); }
  },
  'task-submitted': taskAct(STATUS.SUBMITTED, 'submitted'),
  'task-pending': taskAct(STATUS.PENDING, 'pending approval'),
  'task-skip': taskAct(STATUS.SKIPPED, 'skipped'),
  'task-requeue': taskAct(STATUS.READY, 'queued again'),
  'task-failed': (el) => go('progress', { failing: el.dataset.id }),
  'task-fail-cancel': () => go('progress', { failing: null }),
  async 'task-fail-confirm'(el) {
    const reason = document.getElementById('fail-reason').value;
    ui.failing = null;
    await taskAct(STATUS.FAILED, 'failed', reason)(el);
  },
  async 'fb-warning'() {
    await updateSession(progressSession().id, (s) => store.setSessionStatus(s, 'paused', 'You reported a Facebook warning. Wait until Facebook lifts it before resuming.'), 'paused', null, 'Facebook warning reported');
  },
  'session-pause': () => updateSession(progressSession().id, (s) => store.setSessionStatus(s, 'paused', 'Paused by you.'), 'paused'),
  'session-resume': () => updateSession(progressSession().id, (s) => store.setSessionStatus(s, 'running'), 'resumed'),
  async 'session-stop'() {
    if (!confirm('Stop this session? Groups not yet shared will be cancelled.')) return;
    await updateSession(progressSession().id, (s) => store.setSessionStatus(s, 'cancelled'), 'stopped');
  },

  async 'group-from-tab'() {
    const ctx = await pageContext();
    if (!ctx?.url.includes('/groups/')) { ui.groupError = 'Open a Facebook group in the current tab first.'; return go('groups'); }
    await addGroup(ctx.url, ctx.groupName, 'current tab');
  },
  async 'remove-group'(el) {
    const g = groupById(el.dataset.id);
    if (!confirm(`Remove “${g.name}”? It will also be removed from presets. History keeps its records.`)) return;
    const presets = S.presets.map((p) => ({ ...p, group_ids: p.group_ids.filter((id) => id !== g.id) }));
    if (S.draft) S.draft.selection = S.draft.selection.filter((id) => id !== g.id);
    await commit({ groups: S.groups.filter((x) => x !== g), presets, draft: S.draft });
  },

  'export-csv': () => download(`groupshare-history-${new Date().toISOString().slice(0, 10)}.csv`, store.toCsv(filteredHistory()), 'text/csv'),
  'export-json': () => download(`groupshare-history-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(filteredHistory(), null, 2), 'application/json'),
  async retry(el) {
    const s = S.sessions.find((x) => x.id === el.dataset.session);
    const p = postById(s.postId);
    if (!p) return toast('The original post is no longer stored.');
    const d = draft();
    const same = d.post?.ref === p.ref && d.identity === s.identity;
    S.draft = { ...d, post: { id: p.id, url: p.url, ref: p.ref, type: p.type, preview: p.preview_text },
      identity: s.identity, message: same ? d.message : s.message,
      selection: [...new Set([...(same ? d.selection : []), el.dataset.group])] };
    await store.save({ draft: S.draft });
    actions['to-review']();
  },

  async backup() {
    download(`groupshare-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await chrome.storage.local.get(null), null, 2), 'application/json');
  },
  restore: () => document.getElementById('restore-file').click(),
  async 'dead-unavailable'() {
    const ids = new Set(store.deadGroups(S).filter((g) => myGroups().includes(g)).map((g) => g.id));
    const t = store.now();
    await commit({
      groups: S.groups.map((g) => (ids.has(g.id) ? { ...g, eligibility: 'unavailable', last_verified_at: t } : g)),
      presets: S.presets.map((p) => ({ ...p, group_ids: p.group_ids.filter((id) => !ids.has(id)) })),
    });
    toast(`${ids.size} group${ids.size === 1 ? '' : 's'} marked unavailable. Set ${ids.size === 1 ? 'it' : 'them'} back to Eligible any time.`);
  },
  async 'dead-keep'() {
    const ids = new Set(store.deadGroups(S).map((g) => g.id));
    await commit({ groups: S.groups.map((g) => (ids.has(g.id) ? { ...g, keptAt: store.now() } : g)) });
  },
  async 'clear-all'() {
    if (!confirm('Delete all groups, presets, sessions and history from this browser? This cannot be undone. Download a backup first if unsure.')) return;
    await chrome.storage.local.clear();
    S = await store.load();
    go('dashboard');
    toast('All data deleted.');
  },
};

// Replaces everything in this browser with a backup file, after checking it and asking first.
async function restoreBackup(input) {
  const file = input.files[0];
  input.value = ''; // choosing the same file again still fires change
  if (!file) return;
  let patch;
  try {
    if (file.size > 10e6) throw new Error('This file is too big to be a GroupShare Pro backup.');
    patch = store.backupPatch(JSON.parse(await file.text()));
  } catch (e) { return toast(e instanceof SyntaxError ? 'This file is not a GroupShare Pro backup.' : e.message); }
  if (S.sessions.some((s) => s.status === 'running' || s.status === 'paused')) return toast('Finish or stop the current session before restoring a backup.');
  const n = (k) => (patch[k] || []).length;
  if (!confirm(`Restore “${file.name}”?\n\nIt has ${n('groups')} groups, ${n('presets')} presets, ${n('templates')} templates and ${n('sessions')} sessions.\n\nEverything GroupShare Pro has in this browser now will be replaced. Download a backup first if unsure.`)) return;
  await chrome.storage.local.clear();
  await store.save(patch);
  S = await store.load();
  go('dashboard');
  toast('Backup restored.');
}

function setReviewTask(id, status, skipReason) {
  ui.review = { ...ui.review, tasks: ui.review.tasks.map((t) => (t.id === id ? { ...t, status, skipReason } : t)) };
  render();
}

async function setPost(input, ctx) {
  try {
    const parsed = parsePostUrl(input);
    const known = S.posts.find((p) => p.ref === parsed.ref);
    draft().post = { id: known?.id || store.uid(), ...parsed, title: ctx?.title || '', preview: ctx?.description || known?.preview_text || '', attachment: !!ctx?.image };
    ui.postError = null; ui.postInput = null;
    await commit({ draft: S.draft });
  } catch (e) {
    ui.postError = e.message; ui.postInput = input;
    render();
    document.getElementById('post-url')?.focus();
  }
}

async function addGroup(url, name, source) {
  try {
    const g = parseGroupUrl(url);
    const owner = S.fbAccount?.key;
    const known = S.groups.find((x) => x.ref === g.ref);
    if (known && (!owner || (known.owners || []).includes(owner))) throw new Error('This group is already in your list.');
    if (known) {
      ui.groupError = null; ui.groupInput = null;
      await commit({ groups: S.groups.map((x) => (x === known ? { ...x, owners: [...(x.owners || []), owner] } : x)) });
      return toast(`Added “${known.name}”.`);
    }
    const group = {
      id: store.uid(), name: (name || '').trim() || g.ref.slice(6), url: g.url, ref: g.ref, external_id: g.externalId,
      source, eligibility: 'needs_review', last_verified_at: null, created_at: store.now(), owners: owner ? [owner] : [],
    };
    ui.groupError = null; ui.groupInput = null;
    await commit({ groups: [...S.groups, group] });
    toast(`Added “${group.name}”. Set its eligibility once you’ve checked it.`);
  } catch (e) {
    ui.groupError = e.message; ui.groupInput = url;
    render();
    document.getElementById('g-url')?.focus();
  }
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  const r = e.target.closest('[data-route]');
  if (r && !r.disabled) return go(r.dataset.route, { editPresetId: r.dataset.route === 'select' ? ui.editPresetId : null });
  const a = e.target.closest('[data-act]');
  if (a && !a.disabled) actions[a.dataset.act]?.(a, e);
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const v = Object.fromEntries(new FormData(f));
  if (f.dataset.form === 'detect') return setPost(v.url);
  if (f.dataset.form === 'add-group') return addGroup(v.url, v.name, 'manual');
  if (f.dataset.form === 'group-meta') {
    ui.editGroupId = null;
    return commit({ groups: S.groups.map((g) => (g.id === f.dataset.id ? { ...g, tags: store.parseTags(v.tags), notes: String(v.notes || '').trim().slice(0, 500) } : g)) });
  }
  const name = (v.name || '').trim();
  if (!name) return;
  if (f.dataset.form === 'save-preset' || f.dataset.form === 'new-preset') {
    const p = { id: store.uid(), name, group_ids: f.dataset.form === 'save-preset' ? [...draft().selection] : [], created_at: store.now(), updated_at: store.now() };
    await commit({ presets: [...S.presets, p] });
    if (f.dataset.form === 'new-preset') actions['edit-preset']({ dataset: { id: p.id } });
    else toast(`Saved preset “${name}”.`);
  }
  if (f.dataset.form === 'rename-preset') {
    ui.renameId = null;
    await commit({ presets: S.presets.map((p) => (p.id === f.dataset.id ? { ...p, name, updated_at: store.now() } : p)) });
  }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  const k = el.dataset.change;
  if (!k) return;
  if (k === 'toggle-group') {
    const sel = new Set(draft().selection);
    el.checked ? sel.add(el.value) : sel.delete(el.value);
    Object.assign(S.draft, { selection: [...sel], presetId: ui.editPresetId ? S.draft.presetId : null });
    if (ui.editPresetId) return render(); // preset edits are saved with "Save preset"
    return commit({ draft: S.draft });
  }
  if (k === 'load-preset-select' && el.value) return actions['load-preset']({ dataset: { id: el.value } });
  if (k === 'identity') { draft().identity = el.value.trim() || S.settings.defaultIdentity; return store.save({ draft: S.draft }); }
  if (k === 'elig-filter') { ui.eligFilter = el.value; return render(); }
  if (k === 'tag-filter') { ui.tagFilter = el.value; return render(); }
  if (k === 'group-sort') { ui.groupSort = el.value; return render(); }
  if (k === 'restore') return restoreBackup(el);
  if (k === 'use-template') {
    const t = S.templates.find((x) => x.id === el.value);
    if (t) { draft().message = t.text; return commit({ draft: S.draft }); }
    return;
  }
  if (k === 'set-elig') {
    return commit({ groups: S.groups.map((g) => (g.id === el.dataset.id ? { ...g, eligibility: el.value, last_verified_at: store.now() } : g)) });
  }
  if (k === 'hist') { ui.hist[el.dataset.key] = el.value; return render(); }
  if (k === 'setting') {
    const val = el.type === 'checkbox' ? el.checked : ['historyRetentionDays', 'paceMinutes', 'dailyLimit'].includes(el.dataset.key) ? +el.value : el.value;
    const settings = { ...S.settings, [el.dataset.key]: val };
    if (el.dataset.key === 'historyRetentionDays') { const kept = store.prune(S, val); Object.assign(S, kept); await store.save(kept); }
    return commit({ settings });
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.input === 'firstComment') {
    draft().firstComment = el.value;
    clearTimeout(el.saveTimer);
    el.saveTimer = setTimeout(() => store.save({ draft: S.draft }), 400);
  }
  if (el.dataset.input === 'message') {
    draft().message = el.value;
    document.getElementById('msg-count').textContent = `${el.value.length} / 5000`;
    clearTimeout(el.saveTimer);
    el.saveTimer = setTimeout(() => store.save({ draft: S.draft }), 400);
  }
  if (el.dataset.filter) { // filter rows in place so the search box keeps focus
    const q = el.value.trim().toLowerCase();
    document.querySelectorAll(`${el.dataset.filter} > li[data-search]`).forEach((li) => (li.hidden = !li.dataset.search.includes(q)));
  }
});

// Changes from the service worker (e.g. a checkpoint pause) or the popup.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'session' && changes.route?.newValue) { go(changes.route.newValue, { sessionId: null }); return chrome.storage.session.remove('route'); }
  if (area !== 'local') return;
  for (const [k, { newValue }] of Object.entries(changes)) if (k in S) S[k] = newValue ?? (await store.load())[k];
  const typing = document.activeElement?.matches?.('input[type=text], input:not([type]), input[type=search], input[type=url], textarea');
  if (!typing) render();
});

// Safe pacing countdown: update the clock in place; at zero, redraw and open the next group if auto-next queued it.
setInterval(() => {
  const el = document.getElementById('pace-left');
  if (!el || route !== 'progress') return;
  const ms = store.waitMs(S);
  if (ms > 0) { el.textContent = clock(ms); return; }
  render();
  const s = progressSession();
  const cur = s?.status === 'running' && store.currentTask(s);
  if (cur && cur.status === STATUS.READY && ui.autoOpen === cur.id) { ui.autoOpen = null; openShare(s, cur); }
}, 1000);

// Keyboard shortcuts (manifest "commands"), forwarded by the service worker. Same as pressing the outcome button,
// so auto-next and pacing still apply. Only records a result for a group you have opened.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== 'shortcut' || sender.id !== chrome.runtime.id || sender.tab || !S) return false;
  const s = progressSession();
  const cur = s?.status === 'running' && store.currentTask(s);
  if (!cur || cur.status !== STATUS.AWAITING) {
    toast('Open the group first, then use the shortcut after you post.');
    reply({ handled: true });
    return false;
  }
  const to = msg.outcome === 'pending' ? STATUS.PENDING : STATUS.SUBMITTED;
  if (route !== 'progress') go('progress', { sessionId: s.id });
  taskAct(to, to === STATUS.PENDING ? 'pending approval' : 'submitted', 'keyboard shortcut')({ dataset: { id: cur.id } })
    .then(() => toast(`Recorded: ${STATUS_LABEL[to]}.`));
  reply({ handled: true });
  return false;
});

chrome.tabs.onActivated.addListener(refreshFbStatus);
chrome.tabs.onUpdated.addListener((_id, info) => info.status === 'complete' && refreshFbStatus());
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);

(async function init() {
  S = await store.load();
  const { route: r } = await chrome.storage.session.get('route');
  if (r) { route = r; chrome.storage.session.remove('route'); }
  else if (activeSession()) { route = 'progress'; }
  render();
  refreshFbStatus();
})();
