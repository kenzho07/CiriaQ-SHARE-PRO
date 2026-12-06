// GroupShare Pro on facebook.com:
//  1. a "Multi-Share" button next to each post's Share button, opening a 2-step group picker;
//  2. an import bar on facebook.com/groups/joins/ that loads and saves the groups you are a member of.
// It only reads (and, for "Load all", scrolls) the page. It never clicks, types or posts on Facebook:
// picked groups go to the GroupShare queue, where the user shares to each group through Facebook's own dialog.
// Facebook changes its markup often: every lookup has fallbacks and fails quietly.
(() => {
  if (window.__groupSharePro) return;
  window.__groupSharePro = true;

  // Share-button labels: English and Filipino UI, plus Facebook's rendering-role marker.
  const SHARE_ARIA = /^(share|ibahagi|i-share)$|send this to friends|ipadala (ito )?sa mga kaibigan/i;
  const SHARE_TEXT = /^(share|ibahagi|i-share)$/i;
  const POST_LINK = /\/(posts|permalink|videos|reel|photos?)\b|\/share\/[prv]\/|story_fbid=|[?&]fbid=|\/watch\/?\?v=|[?&]multi_permalinks=/;
  const FB_ORIGIN = /^https:\/\/(?:www|web|m)\.facebook\.com\//;
  const NOT_GROUPS = new Set(['feed', 'discover', 'joins', 'create', 'notifications', 'search', 'your_groups']);
  const AVATAR_COLORS = ['#15803D', '#C2410C', '#1D4ED8', '#BE123C', '#7E22CE', '#0F766E'];
  const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">'
    + '<circle cx="6" cy="12" r="2.6" fill="currentColor" stroke="none"/><circle cx="18" cy="5.5" r="2" fill="currentColor" stroke="none"/>'
    + '<circle cx="18" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="18" cy="18.5" r="2" fill="currentColor" stroke="none"/>'
    + '<path d="M8 11 16 6.5M8.5 12H16M8 13l8 4.5"/></svg>';
  // Full-colour "Hub G" brand mark for the picker header (same geometry as assets/icons, see scripts/make-icons.mjs).
  const LOGO = '<svg viewBox="0 0 128 128" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#1D4ED8"/>'
    + '<path d="M69.9 30.52A34 34 0 1 0 97.67 68.73H62" fill="none" stroke="#fff" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>'
    + '<path d="M62 68.73 85.25 32.5M62 68.73 98.71 48.54" stroke="#FACC15" stroke-width="5" stroke-linecap="round"/>'
    + '<circle cx="85.25" cy="32.5" r="7" fill="#FACC15"/><circle cx="98.71" cy="48.54" r="7" fill="#FACC15"/>'
    + '<circle cx="62" cy="68.73" r="9.5" fill="#FACC15" stroke="#1D4ED8" stroke-width="3"/></svg>';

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
    e.append(...kids.filter((k) => k != null && k !== false));
    return e;
  }

  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function ago(iso) {
    if (!iso) return 'never imported';
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 1 ? 'updated just now' : m < 60 ? `updated ${m}m ago` : m < 1440 ? `updated ${Math.round(m / 60)}h ago` : `updated ${Math.round(m / 1440)}d ago`;
  }
  function avatar(name) {
    const ch = (name.match(/[\p{L}\p{N}]/u) || Array.from(name.trim()))[0] || '?';
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return el('span', { class: 'av', 'aria-hidden': 'true', style: `background:${AVATAR_COLORS[h % AVATAR_COLORS.length]}`, text: ch.toUpperCase() });
  }

  const isDark = () => document.documentElement.classList.contains('__fb-dark-mode');

  // Each piece lives in its own closed shadow root, isolated from Facebook's CSS.
  const CSS = `
    :host { all: initial; font: 14px/1.45 system-ui, "Segoe UI", Helvetica, Arial, sans-serif;
      --bg: #fff; --sub: #F1F5F9; --text: #0F172A; --muted: #5B6779; --border: #E2E8F0; --tint: #EFF6FF;
      --primary: #2563EB; --primary-dark: #1D4ED8; --on-tint: #1D4ED8; --danger: #B91C1C; --warn: #92400E;
      --ok: #15803D; --ok-tint: #DCFCE7; }
    :host([data-dark]) { --bg: #1C1F26; --sub: #2A2F3A; --text: #E4E6EB; --muted: #A8B0BD; --border: #363B46; --tint: #1E2A44;
      --primary: #3B82F6; --primary-dark: #2563EB; --on-tint: #93C5FD; --danger: #F87171; --warn: #FBBF24;
      --ok: #4ADE80; --ok-tint: #14301F; }
    * { box-sizing: border-box; }
    button, input, select, textarea { font: inherit; color: inherit; }
    :focus-visible { outline: none; box-shadow: 0 0 0 3px rgb(37 99 235 / .45); }
    svg { width: 16px; height: 16px; flex: none; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px; padding: 0 16px;
      border-radius: 8px; border: 1px solid transparent; background: var(--sub); color: var(--text); font-weight: 600; cursor: pointer; }
    .btn:hover { filter: brightness(.96); }
    .btn-primary { background: var(--primary); color: #fff; }
    .btn-primary:hover { background: var(--primary-dark); filter: none; }
    .btn-sm { min-height: 32px; padding: 0 12px; font-size: 13px; }
    .btn:disabled { opacity: .45; cursor: not-allowed; filter: none; }
  `;

  function shadowHost(tag, extraCss) {
    const host = el(tag);
    if (isDark()) host.setAttribute('data-dark', '');
    const root = host.attachShadow({ mode: 'closed' });
    root.append(el('style', { text: CSS + extraCss }));
    return { host, root };
  }

  // ---------- 1. Multi-Share button ----------
  const BUTTON_CSS = `:host { display: inline-flex; align-items: center; margin: 0 4px; }
    .ms { min-height: 32px; padding: 0 12px; font-size: 13px; white-space: nowrap; border-radius: 6px; }`;
  const done = new WeakSet();
  let added = 0;

  const postContext = (shareBtn) => shareBtn.closest('[aria-posinset], [role="article"], [role="dialog"]') || document;
  function scanPostLinks(ctx) {
    let fromComment = '';
    for (const a of ctx.querySelectorAll('a[href]')) {
      if (!FB_ORIGIN.test(a.href) || !POST_LINK.test(a.href)) continue;
      if (!/comment_id=/.test(a.href)) return a.href;
      fromComment ||= a.href; // a comment's link is the post's link plus ?comment_id=
    }
    if (!fromComment) return '';
    const u = new URL(fromComment);
    u.searchParams.delete('comment_id');
    u.searchParams.delete('reply_comment_id');
    return u.href;
  }

  async function findPostUrl(ctx) {
    let url = scanPostLinks(ctx);
    if (!url && ctx !== document) {
      // Facebook fills in the timestamp's real link (href "?__cft__…" until then) when it gets hover or keyboard focus.
      // Focus it the way Tab would, read the link, give focus back. Read-only, never a click.
      const prev = document.activeElement;
      const hidden = [...ctx.querySelectorAll('a[aria-labelledby], a[href^="?"], a[href="#"]')].slice(0, 8);
      for (const a of hidden) {
        a.focus({ preventScroll: true });
        for (let i = 0; i < 6 && !url; i++) { await new Promise((r) => setTimeout(r, 100)); url = scanPostLinks(ctx); }
        a.blur();
        if (url) break;
      }
      prev?.focus?.({ preventScroll: true });
    }
    return url || (POST_LINK.test(location.href) ? location.href : '');
  }

  function addButton(shareBtn) {
    let anchor = shareBtn; // climb out of single-child wrappers so we land beside the Share action, not inside it
    for (let i = 0; i < 6 && anchor.parentElement && anchor.parentElement.childElementCount === 1; i++) anchor = anchor.parentElement;
    if (anchor.nextElementSibling?.tagName === 'GSP-MULTISHARE') return;
    const { host, root } = shadowHost('gsp-multishare', BUTTON_CSS);
    const btn = el('button', { class: 'btn btn-primary ms', type: 'button', title: 'Share this post to several of your groups' });
    btn.innerHTML = ICON; // static markup, no page data
    btn.append(el('span', { text: 'Multi-Share' }));
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPicker(await findPostUrl(postContext(shareBtn)), btn);
    });
    root.append(btn);
    anchor.after(host);
    added++;
  }

  // Only a post's own Share action. Facebook's composer / Post settings dialog also has a "Share" (publish) button;
  // putting our element inside that React form can break it mid-post (stuck on "Posting"), so dialogs without a post are skipped.
  function onPost(b) {
    const post = b.closest('[aria-posinset], [role="article"]');
    if (!post) return false;
    const dlg = b.closest('[role="dialog"]');
    return !dlg || dlg.contains(post);
  }

  function scanShareButtons() {
    const found = new Set();
    for (const e of document.querySelectorAll('[data-ad-rendering-role="share_button"]')) found.add(e.closest('[role="button"]') || e);
    for (const b of document.querySelectorAll('[role="button"][aria-label]')) if (SHARE_ARIA.test(b.getAttribute('aria-label'))) found.add(b);
    for (const b of document.querySelectorAll('[role="button"]:not([aria-label])')) {
      const t = b.textContent.trim();
      if (t.length < 12 && SHARE_TEXT.test(t)) found.add(b);
    }
    const before = added;
    for (const b of found) {
      if (done.has(b) || !onPost(b)) continue;
      done.add(b); // only real share buttons are remembered; others are re-checked as Facebook fills in labels
      addButton(b);
    }
    if (added !== before) console.info(`[GroupShare Pro] Multi-Share added to ${added} post(s).`);
  }

  // ---------- 2. Group picker (step 1: choose groups, step 2: text + first comment) ----------
  const PICKER_CSS = `
    .backdrop { position: fixed; inset: 0; z-index: 2147483000; background: rgb(15 23 42 / .5); display: grid; place-items: center; padding: 16px; }
    .dialog { position: relative; width: min(560px, 100%); height: min(760px, calc(100vh - 32px)); display: flex; flex-direction: column;
      background: var(--bg); color: var(--text); border-radius: 14px; box-shadow: 0 24px 60px rgb(0 0 0 / .3); overflow: hidden; }
    header { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--border); }
    header .logo { display: grid; place-items: center; width: 32px; height: 32px; color: var(--primary); }
    header .logo svg { width: 28px; height: 28px; }
    .ttl { flex: 1; min-width: 0; }
    h2 { margin: 0; font-size: 19px; font-weight: 700; line-height: 1.25; }
    .sub { font-size: 12px; color: var(--muted); }
    .x { width: 38px; height: 38px; border-radius: 50%; border: 0; background: var(--sub); cursor: pointer; font-size: 22px; line-height: 1; flex: none; }
    .scroll { flex: 1; overflow: hidden auto; padding: 14px 18px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-content: start; }
    .search { width: 100%; min-height: 46px; padding: 10px 16px; border: 2px solid var(--border); border-radius: 12px; background: var(--bg); }
    .search:focus { border-color: var(--primary); box-shadow: none; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .count { font-size: 13px; color: var(--muted); }
    .tint { background: var(--tint); color: var(--on-tint); }
    .list { list-style: none; margin: 0 -18px; padding: 0; }
    .list li { display: flex; align-items: center; gap: 12px; padding: 8px 18px; min-height: 52px; }
    .list li:hover { background: var(--sub); }
    .list li[hidden] { display: none; }
    .av { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; flex: none; font-size: 15px; }
    .gname { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gname small { display: block; font-weight: 400; font-size: 12px; color: var(--muted); }
    .add { min-width: 84px; }
    .add[aria-pressed="true"] { background: var(--ok-tint); color: var(--ok); }
    .add:disabled { background: var(--sub); color: var(--muted); }
    .picked { border-top: 1px solid var(--border); padding: 10px 18px; max-height: 120px; overflow: auto; display: grid; gap: 8px; }
    .picked[hidden] { display: none; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; max-width: 240px; padding: 4px 6px 4px 12px; border-radius: 999px; border: 0;
      background: var(--tint); color: var(--on-tint); font-size: 13px; font-weight: 600; cursor: pointer; }
    .chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chip b { font-size: 15px; line-height: 1; padding: 0 4px; }
    .link { border: 0; background: none; color: var(--primary); font-weight: 600; cursor: pointer; font-size: 13px; padding: 4px; }
    footer { display: flex; gap: 10px; padding: 14px 18px; border-top: 1px solid var(--border); }
    footer > * { flex: 1; }
    .saverow { display: flex; gap: 8px; padding: 10px 18px 0; }
    .saverow[hidden] { display: none; }
    .saverow input { flex: 1; min-height: 40px; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); }
    .menu { position: absolute; top: 64px; right: 64px; z-index: 2; min-width: 220px; max-height: 300px; overflow: auto; margin: 0; padding: 6px; list-style: none;
      background: var(--bg); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 12px 30px rgb(0 0 0 / .18); }
    .menu[hidden] { display: none; }
    .menu button { width: 100%; text-align: left; border: 0; background: none; padding: 8px 10px; border-radius: 6px; cursor: pointer; }
    .menu button:hover { background: var(--sub); }
    .menu small { color: var(--muted); }
    label.f { display: grid; gap: 6px; font-size: 14px; font-weight: 700; }
    label.f em { font-style: normal; font-weight: 400; color: var(--muted); }
    .field { width: 100%; min-height: 42px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg); font-weight: 400; }
    textarea.field { min-height: 96px; resize: vertical; }
    .help { margin: 0; font-size: 12px; font-weight: 400; color: var(--muted); }
    .error { margin: 0; font-size: 13px; color: var(--danger); font-weight: 600; }
    .note { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--sub); font-size: 13px; }
    .note.warn { color: var(--warn); }
    details { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 13px; }
    summary { cursor: pointer; font-weight: 600; }
    .dialog.compact { height: auto; }
    .done { text-align: center; display: grid; gap: 10px; justify-items: center; padding: 24px 0; }
    .done .big { font-size: 22px; font-weight: 700; }
    .done .ok { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; background: var(--ok); color: #fff; font-size: 24px; }
    .empty { text-align: center; padding: 32px 12px; display: grid; gap: 10px; justify-items: center; }`;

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
    const dialog = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'gsp-title' },
      el('div', { class: 'scroll' }, el('p', { class: 'help', text: 'Loading your groups…' })));
    const backdrop = el('div', { class: 'backdrop', onclick: (e) => e.target === backdrop && closePicker() }, dialog);
    root.append(backdrop);
    document.documentElement.append(host);

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        const menu = root.querySelector('.menu:not([hidden])');
        if (menu) { menu.hidden = true; return; }
        closePicker();
      }
      if (e.key === 'Tab') { // keep focus inside the dialog
        const f = [...root.querySelectorAll('button, input, textarea, summary')].filter((x) => !x.disabled && x.offsetParent !== null);
        const i = f.indexOf(root.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1)?.focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    picker = { host, opener, onKey };

    const data = await send({ type: 'get-groups' });
    if (picker?.host !== host) return;
    const ctx = { root, dialog, data, postUrl, selected: new Set(), presetId: null, message: '', firstComment: '', query: '', step: 'groups' };
    picker.ctx = ctx;
    if (data.error) return dialog.replaceChildren(head(ctx, 'Multi-Share', ''), el('div', { class: 'scroll' }, el('p', { class: 'error', text: data.error })));
    if (!data.account) {
      return dialog.replaceChildren(head(ctx, 'Multi-Share', ''), el('div', { class: 'scroll' }, el('div', { class: 'empty' },
        el('strong', { text: 'Which profile or Page are you using?' }),
        el('p', { class: 'help', text: 'GroupShare keeps a separate group list for each profile and Page. Open your Facebook home page once so it can see which one is active, then press Multi-Share again.' }),
        el('button', { class: 'btn btn-primary', type: 'button', text: 'Open Facebook home', onclick: () => window.open('https://www.facebook.com/', '_blank', 'noopener') }))));
    }
    // Load groups automatically the first time, and refresh a list older than a day.
    const stale = !data.importedAt || Date.now() - Date.parse(data.importedAt) > 864e5;
    if ((!data.groups.length || stale) && !data.sync?.running) syncGroups(ctx);
    stepGroups(ctx);
  }

  async function syncGroups(ctx) {
    ctx.data.sync = { running: true, found: 0, error: '' };
    const r = await send({ type: 'sync-groups' });
    if (r.error) ctx.data.sync = { running: false, found: 0, error: r.error };
    if (ctx.step === 'groups') stepGroups(ctx);
  }

  // Groups arrive from the sync window through storage: refresh the open picker, keeping selection, search and scroll.
  let refreshTimer = 0;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !picker?.ctx || !(changes.groups || changes.syncStatus || changes.presets)) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      const ctx = picker?.ctx;
      if (!ctx) return;
      const data = await send({ type: 'get-groups' });
      if (data.error || picker?.ctx !== ctx) return;
      ctx.data = data;
      if (ctx.step === 'groups') stepGroups(ctx, true);
    }, 400);
  });

  function head(ctx, title, sub, extra) {
    const logo = el('span', { class: 'logo' });
    logo.innerHTML = LOGO; // static markup, no page data
    return el('header', {}, logo,
      el('div', { class: 'ttl' }, el('h2', { id: 'gsp-title', text: title }), sub ? el('div', { class: 'sub', text: sub }) : null),
      extra, el('button', { class: 'x', type: 'button', 'aria-label': 'Close', text: '×', onclick: closePicker }));
  }

  function stepGroups(ctx, keepView = false) {
    const { dialog, data, selected } = ctx;
    ctx.step = 'groups';
    const total = data.groups.length;
    const syncing = !!data.sync?.running;
    const subtitle = syncing ? `Loading your groups from Facebook… ${plural(Math.max(data.sync.found, total), 'group')} so far`
      : `${plural(total, 'group')} for ${data.account} · ${ago(data.importedAt)}`;
    const syncBtn = el('button', { class: 'btn btn-sm', type: 'button', disabled: syncing, title: 'Reload your groups from Facebook',
      text: syncing ? 'Syncing…' : '↻ Sync', onclick: () => syncGroups(ctx) });
    const syncNote = data.sync?.error ? el('p', { class: 'note warn', text: data.sync.error })
      : syncing ? el('p', { class: 'note', text: 'A small Facebook window is loading your groups. It closes by itself. Nothing is shared or changed.' }) : null;
    const oldScroll = keepView ? dialog.querySelector('.scroll')?.scrollTop : 0;
    const typing = keepView && ctx.root.activeElement?.classList.contains('search');
    const importBtn = () => el('button', { class: 'btn btn-primary', type: 'button', text: 'Import my Facebook groups',
      onclick: () => window.open('https://www.facebook.com/groups/joins/', '_blank', 'noopener') });

    if (!total) {
      dialog.replaceChildren(head(ctx, 'Select Groups To Share With', subtitle, syncBtn),
        el('div', { class: 'scroll' }, syncNote, el('div', { class: 'empty' },
          el('strong', { text: syncing ? 'Loading your groups…' : 'No groups saved yet' }),
          el('p', { class: 'help', text: syncing ? 'They will appear here as they load.' : 'Press ↻ Sync to load the groups you’re a member of. Your list stays on this computer.' }),
          syncing ? null : importBtn())));
      return;
    }

    // Presets menu
    const menu = el('ul', { class: 'menu', hidden: true, role: 'menu' });
    const fillMenu = () => menu.replaceChildren(...(data.presets.length ? data.presets.map((p) => el('li', {}, el('button', {
      type: 'button', role: 'menuitem', onclick: () => { loadPreset(p); menu.hidden = true; },
    }, p.name, el('small', { text: ` · ${plural(p.group_ids.length, 'group')}` })))) : [el('li', { class: 'help', style: 'padding:8px 10px', text: 'No presets yet. Pick groups, then “Save as Preset”.' })]));
    fillMenu();
    const presetsBtn = el('button', { class: 'btn btn-sm', type: 'button', 'aria-haspopup': 'menu', text: 'Presets',
      onclick: () => { menu.hidden = !menu.hidden; if (!menu.hidden) menu.querySelector('button')?.focus(); } });

    const search = el('input', { class: 'search', type: 'search', value: ctx.query, placeholder: 'Search your groups… e.g. “buy and sell”', 'aria-label': 'Search your groups' });
    const count = el('span', { class: 'count', 'aria-live': 'polite' });
    const chips = el('div', { class: 'chips' });
    const pickedTitle = el('strong', { style: 'font-size:13px' });
    const picked = el('div', { class: 'picked', 'aria-label': 'Your list' },
      el('div', { class: 'row' }, pickedTitle, el('button', { class: 'link', type: 'button', text: 'Clear all', onclick: () => { selected.clear(); ctx.presetId = null; sync(); } })),
      chips);
    const saveName = el('input', { placeholder: 'Preset name, e.g. Muntinlupa buy & sell', maxlength: '60', 'aria-label': 'Preset name' });
    const saveMsg = el('p', { class: 'help', role: 'status', style: 'padding:6px 18px 0' });
    const saveRow = el('form', { class: 'saverow', hidden: true }, saveName,
      el('button', { class: 'btn btn-sm btn-primary', type: 'submit', text: 'Save' }),
      el('button', { class: 'btn btn-sm', type: 'button', text: 'Cancel', onclick: () => { saveRow.hidden = true; } }));
    saveRow.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await send({ type: 'save-preset', name: saveName.value, groupIds: [...selected] });
      if (r.error) { saveMsg.textContent = r.error; return; }
      data.presets.push(r.preset);
      ctx.presetId = r.preset.id;
      fillMenu();
      saveRow.hidden = true;
      saveName.value = '';
      saveMsg.textContent = `Saved preset “${r.preset.name}”.`;
    });
    const saveBtn = el('button', { class: 'btn', type: 'button', text: 'Save as Preset', onclick: () => { saveRow.hidden = false; saveMsg.textContent = ''; saveName.focus(); } });
    const nextBtn = el('button', { class: 'btn btn-primary', type: 'button', onclick: () => stepCompose(ctx) });

    const rows = data.groups.map((g) => {
      const off = g.eligibility === 'unavailable';
      const btn = el('button', { class: 'btn btn-sm add', type: 'button', 'aria-pressed': 'false', 'aria-label': `Add ${g.name}`, disabled: off });
      btn.addEventListener('click', () => { selected.has(g.id) ? selected.delete(g.id) : selected.add(g.id); ctx.presetId = null; sync(); });
      const li = el('li', {}, avatar(g.name),
        el('span', { class: 'gname', title: g.name }, g.name, off ? el('small', { text: 'Marked unavailable' }) : null), btn);
      li.dataset.search = [g.name, ...g.tags].join(' ').toLowerCase();
      return { li, btn, g, off };
    });
    const visible = () => rows.filter((r) => !r.li.hidden && !r.off);
    const tagMap = new Map(); // first spelling of each tag wins, as in the panel
    for (const t of data.groups.flatMap((g) => g.tags)) if (!tagMap.has(t.toLowerCase())) tagMap.set(t.toLowerCase(), t);
    const tagNames = [...tagMap.values()].sort((a, b) => a.localeCompare(b));
    const tagRow = tagNames.length ? el('div', { class: 'chips', 'aria-label': 'Add groups by tag' }, ...tagNames.map((t) => el('button', {
      class: 'btn btn-sm tint', type: 'button', text: `+ ${t}`, title: `Add every group tagged “${t}”`,
      onclick: () => {
        for (const r of rows) if (!r.off && r.g.tags.some((x) => x.toLowerCase() === t.toLowerCase())) selected.add(r.g.id);
        ctx.presetId = null;
        sync();
      },
    }))) : null;

    function loadPreset(p) {
      selected.clear();
      const ok = new Set(rows.filter((r) => !r.off).map((r) => r.g.id));
      for (const id of p.group_ids) if (ok.has(id)) selected.add(id);
      ctx.presetId = p.id;
      sync();
    }

    function sync() {
      const n = selected.size;
      const shown = rows.filter((r) => !r.li.hidden).length;
      count.textContent = shown === total ? plural(total, 'group') : `${shown} of ${total} groups`;
      for (const r of rows) {
        const on = selected.has(r.g.id);
        r.btn.setAttribute('aria-pressed', String(on));
        r.btn.textContent = r.off ? 'Unavailable' : on ? '✓ Added' : '+ Add';
        r.btn.className = `btn btn-sm add ${on || r.off ? '' : 'tint'}`;
      }
      picked.hidden = !n;
      pickedTitle.textContent = `Your list (${n})`;
      chips.replaceChildren(...[...selected].map((id) => {
        const g = data.groups.find((x) => x.id === id);
        return el('button', { class: 'chip', type: 'button', 'aria-label': `Remove ${g.name}`, title: g.name,
          onclick: () => { selected.delete(id); ctx.presetId = null; sync(); } }, el('span', { text: g.name }), el('b', { 'aria-hidden': 'true', text: '×' }));
      }));
      saveBtn.disabled = !n;
      nextBtn.disabled = !n || data.busy;
      nextBtn.textContent = n ? `Share to ${plural(n, 'Group')}` : 'Share';
    }

    const applySearch = () => {
      ctx.query = search.value;
      const q = search.value.trim().toLowerCase();
      for (const r of rows) r.li.hidden = !r.li.dataset.search.includes(q);
      sync();
    };
    search.addEventListener('input', applySearch);

    dialog.replaceChildren(
      head(ctx, 'Select Groups To Share With', subtitle, el('div', { class: 'row' }, syncBtn, presetsBtn)), menu,
      el('div', { class: 'scroll' },
        search, tagRow, syncNote,
        data.busy ? el('p', { class: 'note warn', text: 'A sharing session is already in progress. Finish or stop it in the GroupShare panel first.' }) : null,
        el('div', { class: 'row' }, count, el('div', { class: 'row' },
          el('button', { class: 'btn btn-sm tint', type: 'button', text: '☑ Select all', onclick: () => { for (const r of visible()) selected.add(r.g.id); ctx.presetId = null; sync(); } }),
          el('button', { class: 'btn btn-sm', type: 'button', text: '↺ Reset', onclick: () => { selected.clear(); ctx.presetId = null; search.value = ''; applySearch(); } }))),
        el('ul', { class: 'list', 'aria-label': 'Your groups' }, ...rows.map((r) => r.li))),
      picked, saveRow, saveMsg,
      el('footer', {}, saveBtn, nextBtn));
    for (const id of ctx.selected) if (!data.groups.some((g) => g.id === id)) ctx.selected.delete(id);
    applySearch();
    if (keepView) dialog.querySelector('.scroll').scrollTop = oldScroll;
    if (!keepView || typing) search.focus();
  }

  function stepCompose(ctx) {
    const { dialog, data, selected } = ctx;
    ctx.step = 'compose';
    const names = [...selected].map((id) => data.groups.find((g) => g.id === id)?.name).filter(Boolean);
    const n = names.length;
    const url = el('input', { class: 'field', type: 'url', value: ctx.postUrl, placeholder: 'https://www.facebook.com/…/posts/…' });
    const text = el('textarea', { class: 'field', maxlength: '5000', placeholder: 'What’s on your mind?' });
    text.value = ctx.message;
    const tpl = data.templates.length ? el('select', { class: 'field', 'aria-label': 'Use a template' },
      el('option', { value: '', text: 'Use a template…' }), ...data.templates.map((t) => el('option', { value: t.id, text: t.name }))) : null;
    tpl?.addEventListener('change', () => {
      const t = data.templates.find((x) => x.id === tpl.value);
      if (t) { text.value = t.text; text.focus(); }
    });
    const comment = el('textarea', { class: 'field', maxlength: '2000', placeholder: 'Added as a comment under each post that goes live', style: 'min-height:64px' });
    comment.value = ctx.firstComment;
    const err = el('p', { class: 'error', role: 'alert' });
    const go = el('button', { class: 'btn btn-primary', type: 'button', text: `Add ${plural(n, 'group')} to queue` });

    go.addEventListener('click', async () => {
      err.textContent = '';
      url.removeAttribute('aria-invalid');
      go.disabled = true;
      go.textContent = 'Adding…';
      ctx.message = text.value;
      ctx.firstComment = comment.value;
      const r = await send({ type: 'multishare', url: url.value, groupIds: [...selected], message: text.value, firstComment: comment.value, presetId: ctx.presetId });
      if (r.error) {
        err.textContent = r.error;
        if (/link/i.test(r.error)) { url.setAttribute('aria-invalid', 'true'); url.focus(); }
        go.disabled = false;
        go.textContent = `Add ${plural(n, 'group')} to queue`;
        return;
      }
      stepDone(ctx, r);
    });

    dialog.replaceChildren(
      head(ctx, 'Share to Multiple Groups', `${plural(n, 'group')} · you confirm each one`),
      el('div', { class: 'scroll' },
        el('details', {}, el('summary', { text: `${plural(n, 'group')}: ${names.slice(0, 2).join(' · ')}${n > 2 ? ' …' : ''}` }),
          el('p', { class: 'help', style: 'margin-top:8px', text: names.join(' · ') })),
        el('label', { class: 'f' }, 'Post link', url,
          el('span', { class: 'help', text: ctx.postUrl ? 'Detected from this post.' : 'Couldn’t read this post’s link. Use the post’s ··· menu → Copy link, and paste it here.' })),
        el('label', { class: 'f' }, el('span', {}, 'Post text ', el('em', { text: '— optional' })), tpl, text,
          el('span', { class: 'help', text: 'Write {group} to put each group’s name in, e.g. “Hi mga ka-{group}!”.' })),
        el('label', { class: 'f' }, el('span', {}, 'First comment ', el('em', { text: '— optional' })), comment,
          el('span', { class: 'help', text: 'GroupShare copies it for you after each share goes live, so you can paste it as the first comment. Skip it for groups that hold posts for admin approval.' })),
        el('p', { class: 'note', text: `Next: in the GroupShare panel, open each group (your text and the post link are copied), paste, post, and mark the result. Posting as ${data.identity}. Nothing is posted automatically.` }),
        err),
      el('footer', {}, el('button', { class: 'btn', type: 'button', text: 'Back', onclick: () => stepGroups(ctx) }), go));
    (ctx.postUrl ? text : url).focus();
  }

  function stepDone(ctx, r) {
    const status = el('p', { class: 'help', role: 'status' });
    const open = el('button', { class: 'btn btn-primary', type: 'button', text: 'Open GroupShare panel' });
    open.addEventListener('click', async () => {
      const res = await send({ type: 'open-panel' });
      if (res.error) status.textContent = 'Click the GroupShare Pro icon in your toolbar, then “Open workspace”.';
      else closePicker();
    });
    ctx.step = 'done';
    ctx.dialog.classList.add('compact');
    ctx.dialog.replaceChildren(head(ctx, 'Added to your queue', ''),
      el('div', { class: 'scroll' }, el('div', { class: 'done', role: 'status' },
        el('span', { class: 'ok', 'aria-hidden': 'true', text: '✓' }),
        el('span', { class: 'big', text: `${plural(r.queued, 'group')} queued` }),
        r.skipped ? el('p', { class: 'help', text: `${r.skipped} skipped: already shared there, or marked unavailable.` }) : null,
        el('p', { class: 'note', text: 'In the GroupShare panel, press “Open group” for each group, paste into “Write something…”, post, then tap the result.' }),
        status)),
      el('footer', {}, el('button', { class: 'btn', type: 'button', text: 'Close', onclick: closePicker }), open));
    open.focus();
  }

  // ---------- 3. Import bar on facebook.com/groups/joins/ ----------
  const IMPORT_CSS = `
    .bar { position: fixed; left: 16px; bottom: 16px; z-index: 2147482999; display: flex; align-items: center; gap: 10px;
      max-width: calc(100vw - 32px); padding: 10px 10px 10px 14px; border-radius: 12px; background: var(--bg); color: var(--text);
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

  // "Load all": scrolls Your groups to the bottom until Facebook stops adding groups, then imports. Read-only.
  // In the sync window opened from the picker (?gsp_sync=1) it runs by itself and imports as it goes.
  const SYNC_WINDOW = new URLSearchParams(location.search).has('gsp_sync');
  async function loadAllAndImport() {
    const bar = importBar;
    bar.loadBtn.disabled = bar.btn.disabled = true;
    let last = -1;
    for (let still = 0, i = 0; still < 4 && i < 250 && importBar === bar && !bar.stop; i++) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      await new Promise((r) => setTimeout(r, 1200));
      const items = scanGroupLinks();
      still = items.length === last ? still + 1 : 0;
      if (SYNC_WINDOW && items.length !== last) await send({ type: 'import-groups', items });
      last = items.length;
      bar.sub.textContent = `Loading… ${plural(items.length, 'group')} so far. Nothing is shared or changed.`;
    }
    if (importBar !== bar) return;
    await importNow();
    bar.loadBtn.disabled = false;
    if (SYNC_WINDOW) send({ type: 'sync-done', error: last > 0 ? '' : 'No groups found. Make sure you are logged in to Facebook.' });
  }

  async function importNow() {
    const bar = importBar;
    bar.items = scanGroupLinks();
    bar.btn.disabled = true;
    const r = await send({ type: 'import-groups', items: bar.items });
    bar.btn.disabled = false;
    bar.sub.textContent = r.error || `Added ${r.added} new. You now have ${plural(r.total, 'group')} in GroupShare.`;
  }

  function updateImportBar() {
    if (!location.pathname.startsWith('/groups/joins')) { importBar?.host.remove(); importBar = null; return; }
    if (importBar?.dismissed) return;
    if (!importBar) {
      const { host, root } = shadowHost('gsp-import', IMPORT_CSS);
      const title = el('strong');
      const sub = el('span', { text: 'Load all to get every group, or import the ones shown.' });
      const loadBtn = el('button', { class: 'btn btn-sm btn-primary', type: 'button', text: 'Load all & import' });
      const btn = el('button', { class: 'btn btn-sm', type: 'button' });
      const x = el('button', { class: 'x', type: 'button', 'aria-label': 'Hide', text: '×' });
      root.append(el('div', { class: 'bar', role: 'region', 'aria-label': 'GroupShare Pro import' }, el('div', { class: 'txt' }, title, sub), loadBtn, btn, x));
      document.documentElement.append(host);
      importBar = { host, title, sub, btn, loadBtn, items: [] };
      x.addEventListener('click', () => { importBar.dismissed = importBar.stop = true; host.remove(); });
      btn.addEventListener('click', importNow);
      loadBtn.addEventListener('click', loadAllAndImport);
      if (SYNC_WINDOW) {
        if (document.querySelector('input[name="pass"]')) send({ type: 'sync-done', error: 'Log in to Facebook first, then sync again.' });
        else setTimeout(loadAllAndImport, 1500); // let Facebook render the first page of groups
      }
    }
    importBar.items = scanGroupLinks();
    const n = importBar.items.length;
    importBar.title.textContent = `GroupShare Pro: ${plural(n, 'group')} found`;
    importBar.btn.textContent = `Import ${n}`;
    if (!importBar.loadBtn.disabled) importBar.btn.disabled = !n;
  }

  // ---------- 4. Which profile or Page is active ----------
  // On the home feed, the first link in Facebook's left "Shortcuts" menu is the profile or Page you are using.
  // Its link and name are sent to the worker so each account sees only its own groups. Nothing else is read.
  let lastAccount = '';
  function detectAccount() {
    const nav = [...document.querySelectorAll('[role="navigation"][aria-label]')].find((n) => /shortcut/i.test(n.getAttribute('aria-label')));
    const a = nav?.querySelector('a[href]');
    const name = a?.textContent.trim();
    if (!name || !FB_ORIGIN.test(a.href) || a.href + '|' + name === lastAccount) return;
    lastAccount = a.href + '|' + name;
    send({ type: 'account', url: a.href, name });
  }

  // ---------- run ----------
  let timer = 0;
  const scan = () => { timer = 0; detectAccount(); scanShareButtons(); updateImportBar(); };
  new MutationObserver(() => { if (!timer) timer = setTimeout(scan, 500); })
    .observe(document.documentElement, { childList: true, subtree: true });
  scan();
  console.info('[GroupShare Pro] Multi-Share is running on this page.');
})();
