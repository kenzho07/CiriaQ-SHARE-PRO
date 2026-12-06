// GroupShare Pro on facebook.com:
//  1. a "Multi-Share" button next to each post's Share button, opening a group picker;
//  2. an import bar on facebook.com/groups/joins/ that saves the groups you are a member of.
// It only reads the page. It never clicks, types or posts on Facebook: picked groups go to the
// GroupShare queue, where the user shares to each group through Facebook's own dialog.
// Facebook changes its markup often: every lookup below has a fallback and fails quietly.
(() => {
  if (window.__groupSharePro) return;
  window.__groupSharePro = true;

  const SHARE_LABEL = /^(share|ibahagi|i-share|send this to friends or post it on your profile\.?)$/i;
  const POST_LINK = /\/(posts|permalink|videos|reel|photos?)\b|\/share\/[prv]\/|story_fbid=|[?&]fbid=|\/watch\/?\?v=/;
  const FB_ORIGIN = /^https:\/\/(?:www|web|m)\.facebook\.com\//;
  const NOT_GROUPS = new Set(['feed', 'discover', 'joins', 'create', 'notifications', 'search', 'your_groups']);
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">'
    + '<circle cx="6" cy="12" r="2.6" fill="currentColor" stroke="none"/><circle cx="18" cy="5.5" r="2" fill="currentColor" stroke="none"/>'
    + '<circle cx="18" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="18" cy="18.5" r="2" fill="currentColor" stroke="none"/>'
    + '<path d="M8 11 16 6.5M8.5 12H16M8 13l8 4.5"/></svg>';

  async function send(msg) {
    try { return (await chrome.runtime.sendMessage(msg)) || { error: 'GroupShare Pro did not answer.' }; }
    catch { return { error: 'GroupShare Pro was updated or reloaded. Refresh this page and try again.' }; }
  }

  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.filter(Boolean));
    return e;
  }

  const isDark = () => document.documentElement.classList.contains('__fb-dark-mode');

  // Shared look for everything we draw (each piece lives in its own shadow root, isolated from Facebook's CSS).
  const CSS = `
    :host { all: initial; font: 14px/1.45 system-ui, "Segoe UI", Helvetica, Arial, sans-serif;
      --bg: #fff; --sub: #F8FAFC; --text: #0F172A; --muted: #5B6779; --border: #E2E8F0;
      --primary: #2563EB; --primary-dark: #1D4ED8; --danger: #B91C1C; --warn: #92400E; --ok: #15803D; }
    :host([data-dark]) { --bg: #1C1F26; --sub: #242832; --text: #E4E6EB; --muted: #A8B0BD; --border: #363B46;
      --primary: #3B82F6; --primary-dark: #2563EB; --danger: #F87171; --warn: #FBBF24; --ok: #4ADE80; }
    * { box-sizing: border-box; }
    button, input, select, textarea { font: inherit; color: inherit; }
    :focus-visible { outline: none; box-shadow: 0 0 0 3px rgb(37 99 235 / .45); }
    svg { width: 16px; height: 16px; flex: none; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 0 14px;
      border-radius: 6px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-weight: 600; cursor: pointer; }
    .btn:hover { background: var(--sub); }
    .btn-primary { background: var(--primary); border-color: var(--primary); color: #fff; }
    .btn-primary:hover { background: var(--primary-dark); }
    .btn:disabled { opacity: .5; cursor: not-allowed; }
  `;

  function shadowHost(tag, extraCss) {
    const host = el(tag);
    if (isDark()) host.setAttribute('data-dark', '');
    const root = host.attachShadow({ mode: 'closed' });
    root.append(el('style', { text: CSS + extraCss }));
    return { host, root };
  }

  // ---------- 1. Multi-Share button ----------
  const BUTTON_CSS = `
    :host { display: inline-flex; align-items: center; margin: 0 4px; }
    .ms { min-height: 32px; padding: 0 12px; font-size: 13px; white-space: nowrap; }`;

  function findPostContext(shareBtn) {
    return shareBtn.closest('[aria-posinset], [role="article"], [role="dialog"]') || document;
  }

  function findPostUrl(ctx) {
    for (const a of ctx.querySelectorAll('a[href]')) {
      if (FB_ORIGIN.test(a.href) && POST_LINK.test(a.href) && !/comment_id=/.test(a.href)) return a.href;
    }
    return POST_LINK.test(location.href) ? location.href : '';
  }

  function addButton(shareBtn) {
    let anchor = shareBtn; // climb out of single-child wrappers so we land beside the Share action, not inside it
    for (let i = 0; i < 6 && anchor.parentElement && anchor.parentElement.childElementCount === 1; i++) anchor = anchor.parentElement;
    if (anchor.nextElementSibling?.tagName === 'GSP-MULTISHARE') return;
    const { host, root } = shadowHost('gsp-multishare', BUTTON_CSS);
    const btn = el('button', { class: 'btn btn-primary ms', type: 'button', title: 'Share this post to several of your groups' });
    btn.innerHTML = ICON; // static markup, no page data
    btn.append(el('span', { text: 'Multi-Share' }));
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPicker(findPostUrl(findPostContext(shareBtn)), btn);
    });
    root.append(btn);
    anchor.after(host);
  }

  function scanShareButtons() {
    for (const b of document.querySelectorAll('[role="button"]:not([data-gsp])')) {
      b.setAttribute('data-gsp', '');
      const label = (b.getAttribute('aria-label') || '').trim();
      const text = label ? '' : (b.textContent || '').trim();
      if (SHARE_LABEL.test(label) || (text.length < 12 && SHARE_LABEL.test(text))) addButton(b);
    }
  }

  // ---------- 2. Group picker ----------
  const PICKER_CSS = `
    .backdrop { position: fixed; inset: 0; z-index: 2147483000; background: rgb(15 23 42 / .5);
      display: grid; place-items: center; padding: 16px; }
    .dialog { width: min(520px, 100%); max-height: min(720px, calc(100vh - 32px)); display: flex; flex-direction: column;
      background: var(--bg); color: var(--text); border-radius: 12px; box-shadow: 0 20px 50px rgb(0 0 0 / .3); overflow: hidden; }
    header { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--border); }
    header .logo { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; background: var(--primary); color: #fff; }
    h2 { margin: 0; font-size: 17px; font-weight: 700; flex: 1; }
    .x { width: 36px; height: 36px; border-radius: 50%; border: 0; background: var(--sub); cursor: pointer; font-size: 20px; line-height: 1; }
    .body { padding: 14px 16px; display: grid; gap: 12px; overflow: auto; }
    label.f { font-size: 12px; font-weight: 600; display: grid; gap: 4px; }
    input[type=url], input[type=search], select, textarea { width: 100%; min-height: 38px; padding: 8px 12px; border: 1px solid var(--border);
      border-radius: 8px; background: var(--bg); }
    input[type=search] { border-radius: 999px; background: var(--sub); }
    textarea { min-height: 72px; resize: vertical; }
    .help { margin: 0; font-size: 12px; color: var(--muted); font-weight: 400; }
    .error { margin: 0; font-size: 12px; color: var(--danger); font-weight: 600; }
    .note { margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--sub); font-size: 13px; }
    .note.warn { color: var(--warn); }
    .bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .check { display: flex; align-items: center; gap: 10px; cursor: pointer; min-height: 36px; }
    .check input { width: 20px; height: 20px; margin: 0; accent-color: var(--primary); flex: none; }
    ul { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 10px; max-height: 300px; overflow: auto; }
    li + li { border-top: 1px solid var(--border); }
    li label { padding: 8px 12px; }
    li .name { flex: 1; min-width: 0; font-weight: 600; }
    li .meta { display: block; font-size: 12px; font-weight: 400; color: var(--muted); }
    li[hidden] { display: none; }
    .count { font-size: 13px; color: var(--muted); }
    .empty { text-align: center; padding: 20px 12px; display: grid; gap: 10px; justify-items: center; }
    footer { display: flex; gap: 8px; justify-content: flex-end; padding: 12px 16px; border-top: 1px solid var(--border); }
    footer .btn-primary { flex: 1; }
    .done { text-align: center; display: grid; gap: 8px; justify-items: center; padding: 12px 0; }
    .done .big { font-size: 22px; font-weight: 700; }
    .done .ok { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--ok); color: #fff; font-size: 22px; }
    summary { cursor: pointer; font-size: 13px; font-weight: 600; }`;

  let picker = null;

  function closePicker() {
    if (!picker) return;
    picker.host.remove();
    document.removeEventListener('keydown', picker.onKey, true);
    picker.opener?.focus();
    picker = null;
  }

  async function openPicker(postUrl, opener) {
    closePicker();
    const { host, root } = shadowHost('gsp-picker', PICKER_CSS);
    const body = el('div', { class: 'body' }, el('p', { class: 'help', text: 'Loading your groups…' }));
    const footer = el('footer');
    const closeBtn = el('button', { class: 'x', type: 'button', 'aria-label': 'Close', text: '×', onclick: closePicker });
    const logo = el('span', { class: 'logo' });
    logo.innerHTML = ICON;
    const dialog = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'gsp-title' },
      el('header', {}, logo, el('h2', { id: 'gsp-title', text: 'Multi-Share to groups' }), closeBtn), body, footer);
    const backdrop = el('div', { class: 'backdrop', onclick: (e) => e.target === backdrop && closePicker() }, dialog);
    root.append(backdrop);
    document.documentElement.append(host);

    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closePicker(); }
      if (e.key === 'Tab') { // keep focus inside the dialog
        const f = [...root.querySelectorAll('button, input, select, textarea, summary')].filter((x) => !x.disabled && x.offsetParent !== null);
        const i = f.indexOf(root.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1)?.focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    picker = { host, opener, onKey };
    closeBtn.focus();

    const data = await send({ type: 'get-groups' });
    if (picker?.host !== host) return;
    if (data.error) { body.replaceChildren(el('p', { class: 'error', text: data.error })); return; }
    renderPicker({ root, body, footer, data, postUrl });
  }

  function renderPicker({ root, body, footer, data, postUrl }) {
    const selected = new Set();
    const url = el('input', { type: 'url', id: 'gsp-url', value: postUrl, placeholder: 'https://www.facebook.com/…/posts/…', 'aria-describedby': 'gsp-url-help' });
    const urlHelp = el('p', { class: 'help', id: 'gsp-url-help',
      text: postUrl ? 'Detected from this post.' : 'Couldn’t read this post’s link. Use the post’s ··· menu → Copy link, and paste it here.' });
    const formError = el('p', { class: 'error', role: 'alert' });
    const message = el('textarea', { maxlength: '5000', placeholder: 'Say something about this post…', 'aria-label': 'Message' });
    const goBtn = el('button', { class: 'btn btn-primary', type: 'button', disabled: true, text: 'Share to 0 groups' });
    const importBtn = el('button', { class: 'btn', type: 'button', text: 'Import my groups', onclick: () => window.open('https://www.facebook.com/groups/joins/', '_blank', 'noopener') });

    body.replaceChildren(el('label', { class: 'f', for: 'gsp-url' }, 'Post link', url, urlHelp));
    if (data.busy) {
      body.append(el('p', { class: 'note warn', text: 'A sharing session is already in progress. Finish or stop it in the GroupShare panel first.' }));
    }

    if (!data.groups.length) {
      body.append(el('div', { class: 'empty' },
        el('strong', { text: 'No groups saved yet' }),
        el('p', { class: 'help', text: 'Import the groups you’re a member of. Your list stays on this computer.' })));
      importBtn.className = 'btn btn-primary';
      footer.replaceChildren(importBtn);
      return;
    }

    const search = el('input', { type: 'search', placeholder: 'Search for groups', 'aria-label': 'Search for groups' });
    const all = el('input', { type: 'checkbox' });
    const count = el('span', { class: 'count', 'aria-live': 'polite', text: '0 selected' });
    const rows = data.groups.map((g) => {
      const off = g.eligibility === 'unavailable';
      const box = el('input', { type: 'checkbox', value: g.id, disabled: off });
      box.addEventListener('change', () => { box.checked ? selected.add(g.id) : selected.delete(g.id); sync(); });
      const li = el('li', {}, el('label', { class: 'check' }, box,
        el('span', { class: 'name' }, g.name, el('span', { class: 'meta', text: off ? 'Marked unavailable' : g.eligibility === 'needs_review' ? 'Not checked yet' : 'Group' }))));
      li.dataset.search = g.name.toLowerCase();
      return { li, box, g, off };
    });
    const visible = () => rows.filter((r) => !r.li.hidden && !r.off);

    function sync() {
      const n = selected.size;
      count.textContent = `${n} selected`;
      goBtn.textContent = `Share to ${n} group${n === 1 ? '' : 's'}`;
      goBtn.disabled = !n || data.busy;
      const v = visible();
      const on = v.filter((r) => r.box.checked).length;
      all.checked = v.length > 0 && on === v.length;
      all.indeterminate = on > 0 && on < v.length;
    }
    all.addEventListener('change', () => {
      for (const r of visible()) { r.box.checked = all.checked; all.checked ? selected.add(r.g.id) : selected.delete(r.g.id); }
      sync();
    });
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      for (const r of rows) r.li.hidden = !r.li.dataset.search.includes(q);
      sync();
    });

    const tools = [search];
    if (data.presets.length) {
      const pick = el('select', { 'aria-label': 'Load a preset' }, el('option', { value: '', text: 'Load a preset…' }),
        ...data.presets.map((p) => el('option', { value: p.id, text: `${p.name} (${p.group_ids.length})` })));
      pick.addEventListener('change', () => {
        const p = data.presets.find((x) => x.id === pick.value);
        if (!p) return;
        const ids = new Set(p.group_ids);
        selected.clear();
        for (const r of rows) { r.box.checked = !r.off && ids.has(r.g.id); if (r.box.checked) selected.add(r.g.id); }
        sync();
      });
      tools.push(pick);
    }

    body.append(...tools,
      el('div', { class: 'bar' }, el('label', { class: 'check' }, all, 'Select all'), count),
      el('ul', { 'aria-label': 'Your groups' }, ...rows.map((r) => r.li)),
      el('details', {}, el('summary', { text: 'Add a message (optional)' }), message),
      el('p', { class: 'help', text: `Shares as ${data.identity}. You confirm each share in Facebook’s own dialog. Nothing is posted automatically.` }),
      formError);
    footer.replaceChildren(importBtn, goBtn);

    goBtn.addEventListener('click', async () => {
      formError.textContent = '';
      url.removeAttribute('aria-invalid');
      goBtn.disabled = true;
      goBtn.textContent = 'Adding to queue…';
      const r = await send({ type: 'multishare', url: url.value, groupIds: [...selected], message: message.value });
      if (r.error) {
        formError.textContent = r.error;
        if (/link/i.test(r.error)) { url.setAttribute('aria-invalid', 'true'); url.focus(); }
        sync();
        return;
      }
      showDone(root, body, footer, r);
    });
    sync();
  }

  function showDone(root, body, footer, r) {
    const status = el('p', { class: 'help' });
    const open = el('button', { class: 'btn btn-primary', type: 'button', text: 'Open GroupShare panel' });
    open.addEventListener('click', async () => {
      const res = await send({ type: 'open-panel' });
      if (res.error) status.textContent = 'Click the GroupShare Pro icon in your toolbar, then “Open workspace”.';
      else closePicker();
    });
    body.replaceChildren(el('div', { class: 'done', role: 'status' },
      el('span', { class: 'ok', 'aria-hidden': 'true', text: '✓' }),
      el('span', { class: 'big', text: `${r.queued} group${r.queued === 1 ? '' : 's'} queued` }),
      r.skipped ? el('p', { class: 'help', text: `${r.skipped} skipped: already shared there, or marked unavailable.` }) : null,
      el('p', { class: 'note', text: 'In the GroupShare panel, press “Open share dialog” for each group, post it in Facebook’s dialog, then tap the result.' }),
      status));
    footer.replaceChildren(el('button', { class: 'btn', type: 'button', text: 'Close', onclick: closePicker }), open);
    open.focus();
  }

  // ---------- 3. Import bar on facebook.com/groups/joins/ ----------
  const IMPORT_CSS = `
    .bar { position: fixed; left: 16px; bottom: 16px; z-index: 2147482999; display: flex; align-items: center; gap: 12px;
      max-width: calc(100vw - 32px); padding: 10px 12px 10px 14px; border-radius: 10px; background: var(--bg); color: var(--text);
      border: 1px solid var(--border); box-shadow: 0 8px 24px rgb(0 0 0 / .18); }
    .txt { display: grid; font-size: 13px; }
    .txt span { color: var(--muted); font-size: 12px; }
    .x { border: 0; background: none; cursor: pointer; font-size: 18px; color: var(--muted); min-width: 32px; min-height: 32px; }`;
  let importBar = null;

  function scanGroupLinks() {
    const found = new Map();
    for (const a of document.querySelectorAll('[role="main"] a[href*="/groups/"]')) {
      const m = a.href.match(/^https:\/\/(?:www|web|m)\.facebook\.com\/groups\/([^/?#]+)\/?(?:[?#]|$)/);
      if (!m || NOT_GROUPS.has(m[1].toLowerCase())) continue;
      const name = (a.innerText || '').trim().split('\n')[0].trim();
      if (!name || name.length > 120 || /^(view group|tingnan ang grupo|see all|tingnan lahat)$/i.test(name)) continue;
      found.set(m[1].toLowerCase(), { url: a.href, name });
    }
    return [...found.values()];
  }

  function updateImportBar() {
    const onJoins = location.pathname.startsWith('/groups/joins');
    if (!onJoins) { importBar?.host.remove(); importBar = null; return; }
    if (importBar?.dismissed) return;
    if (!importBar) {
      const { host, root } = shadowHost('gsp-import', IMPORT_CSS);
      const title = el('strong');
      const sub = el('span', { text: 'Scroll down to load all your groups, then import.' });
      const btn = el('button', { class: 'btn btn-primary', type: 'button' });
      const x = el('button', { class: 'x', type: 'button', 'aria-label': 'Hide', text: '×' });
      root.append(el('div', { class: 'bar', role: 'region', 'aria-label': 'GroupShare Pro import' }, el('div', { class: 'txt' }, title, sub), btn, x));
      document.documentElement.append(host);
      importBar = { host, title, sub, btn, items: [] };
      x.addEventListener('click', () => { importBar.dismissed = true; host.remove(); });
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const r = await send({ type: 'import-groups', items: importBar.items });
        btn.disabled = false;
        sub.textContent = r.error || `Added ${r.added} new group${r.added === 1 ? '' : 's'}. You now have ${r.total} saved.`;
      });
    }
    importBar.items = scanGroupLinks();
    const n = importBar.items.length;
    importBar.title.textContent = `GroupShare Pro: ${n} group${n === 1 ? '' : 's'} found`;
    importBar.btn.textContent = `Import ${n}`;
    importBar.btn.disabled = !n;
  }

  // ---------- run ----------
  let timer = 0;
  const scan = () => { timer = 0; scanShareButtons(); updateImportBar(); };
  new MutationObserver(() => { if (!timer) timer = setTimeout(scan, 400); })
    .observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
