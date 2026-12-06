// Holds no state of its own (MV3 workers get suspended): everything is read from and written to storage.
import {
  load, save, pauseAllRunning, pendingCount, prune, buildSession, startSession, importGroups, groupsFor, uid, STATUS,
} from '../lib/store.js';
import { isCheckpointUrl, parsePostUrl, accountKey } from '../lib/facebook.js';

// ---- Messages from the Multi-Share content script (content/multishare.js). Facebook pages are untrusted:
// every field is validated here, and nothing in this handler posts anything.
const isOpen = (s) => s.status === 'running' || s.status === 'paused';

// Group sync: a small Facebook window opens "Your groups" (?gsp_sync=1); the content script there scrolls the
// list, imports as it goes and reports done. No tokens or private APIs, only the page the user can see.
const SYNC_URL = 'https://www.facebook.com/groups/joins/?gsp_sync=1';

async function startSync(state) {
  const s = state.syncStatus;
  if (s?.running && s.windowId != null) {
    try { await chrome.windows.get(s.windowId); return { running: true }; } catch { /* window gone: start again */ }
  }
  const win = await chrome.windows.create({ url: SYNC_URL, type: 'popup', focused: false, width: 480, height: 640, left: 40, top: 40 });
  await save({ syncStatus: { running: true, windowId: win.id, found: 0, error: '', startedAt: new Date().toISOString() } });
  return { running: true };
}

async function endSync(state, error = '') {
  const id = state.syncStatus?.windowId;
  await save({ syncStatus: { running: false, windowId: null, found: state.syncStatus?.found || 0, error } });
  if (id != null) chrome.windows.remove(id).catch(() => {});
}

chrome.windows.onRemoved.addListener(async (id) => {
  const state = await load();
  if (state.syncStatus?.running && state.syncStatus.windowId === id) await endSync(state, state.syncStatus.found ? '' : 'The Facebook window was closed before your groups loaded.');
});

async function handle(msg, sender) {
  const state = await load();
  switch (msg?.type) {
    case 'account': {
      // The active profile/Page, read by the content script from Facebook's own left menu. Name and link only.
      const name = String(msg.name || '').trim().slice(0, 120);
      const key = accountKey(msg.url);
      if (!name) throw new Error('No account name.');
      if (state.fbAccount?.key !== key || state.fbAccount?.name !== name) await save({ fbAccount: { key, name, seenAt: new Date().toISOString() } });
      return { ok: true };
    }
    case 'get-groups': {
      const acct = state.fbAccount;
      return {
        account: acct ? acct.name : null,
        groups: (acct ? groupsFor(state, acct.key) : []).map(({ id, name, eligibility, tags }) => ({ id, name, eligibility, tags: tags || [] })),
        templates: state.templates.map(({ id, name, text }) => ({ id, name, text })),
        presets: state.presets.map(({ id, name, group_ids }) => ({ id, name, group_ids })),
        identity: acct ? acct.name : state.settings.defaultIdentity,
        importedAt: (acct && state.syncedAt[acct.key]) || null,
        sync: state.syncStatus ? { running: state.syncStatus.running, found: state.syncStatus.found, error: state.syncStatus.error } : null,
        busy: state.sessions.some(isOpen),
      };
    }
    case 'save-preset': {
      const name = String(msg.name || '').trim().slice(0, 60);
      if (!name) throw new Error('Give the preset a name.');
      const known = new Set(state.groups.map((g) => g.id));
      const group_ids = [...new Set(Array.isArray(msg.groupIds) ? msg.groupIds : [])].filter((id) => known.has(id));
      if (!group_ids.length) throw new Error('Add at least one group first.');
      const t = new Date().toISOString();
      const preset = { id: uid(), name, group_ids, created_at: t, updated_at: t };
      await save({ presets: [...state.presets, preset] });
      return { preset: { id: preset.id, name, group_ids } };
    }
    case 'check-post':
      return { post: parsePostUrl(msg.url) };
    case 'import-groups': {
      const items = Array.isArray(msg.items) ? msg.items.slice(0, 5000) : [];
      const owner = state.fbAccount?.key;
      if (!owner) throw new Error('Open your Facebook home page once so GroupShare knows which profile or Page you are using, then import again.');
      const { groups, added } = importGroups(state, items, 'facebook import', owner);
      await save({ groups, syncedAt: { ...state.syncedAt, [owner]: new Date().toISOString() } });
      const fromSync = state.syncStatus?.running && sender.tab?.windowId === state.syncStatus.windowId;
      if (fromSync) await save({ syncStatus: { ...state.syncStatus, found: items.length } });
      return { added: added.length, total: groupsFor({ groups }, owner).length, sync: fromSync };
    }
    case 'sync-groups':
      return startSync(state);
    case 'sync-done':
      if (state.syncStatus?.running && sender.tab?.windowId === state.syncStatus.windowId) await endSync(state, String(msg.error || '').slice(0, 200));
      return { ok: true };
    case 'multishare': {
      if (state.sessions.some(isOpen)) throw new Error('A session is already in progress. Finish or stop it in the GroupShare panel first.');
      const parsed = parsePostUrl(msg.url);
      const known = new Set(state.groups.map((g) => g.id));
      const groupIds = [...new Set(Array.isArray(msg.groupIds) ? msg.groupIds : [])].filter((id) => known.has(id));
      if (!groupIds.length) throw new Error('Choose at least one group.');
      const post = { id: state.posts.find((p) => p.ref === parsed.ref)?.id || uid(), ...parsed, preview: '' };
      const session = buildSession(state, {
        post, groupIds, identity: state.fbAccount?.name || state.settings.defaultIdentity, message: String(msg.message || '').slice(0, 5000), firstComment: String(msg.firstComment || '').slice(0, 2000),
        presetId: typeof msg.presetId === 'string' && state.presets.some((p) => p.id === msg.presetId) ? msg.presetId : null,
      });
      const queued = session.tasks.filter((t) => t.status === STATUS.READY).length;
      if (!queued) throw new Error('Every selected group already has this post or is marked unavailable.');
      await save(startSession(state, session, post));
      await chrome.storage.session.set({ route: 'progress' });
      return { queued, skipped: session.tasks.length - queued };
    }
    default:
      throw new Error('Unknown request.');
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) return false;
  if (msg?.type === 'open-panel') {
    // Called first, synchronously, so Chrome still counts the user's click as the gesture that allows it.
    chrome.sidePanel.open({ windowId: sender.tab.windowId }).then(() => reply({ ok: true }), (e) => reply({ error: e.message }));
    return true;
  }
  handle(msg, sender).then(reply, (e) => reply({ error: e.message }));
  return true;
});

async function refreshBadge() {
  const n = pendingCount(await load());
  await chrome.action.setBadgeBackgroundColor({ color: '#2563EB' });
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
}

// FR-011: a checkpoint / CAPTCHA page in any Facebook tab pauses every running session.
chrome.tabs.onUpdated.addListener(async (_tabId, info) => {
  if (!isCheckpointUrl(info.url)) return;
  const state = await load();
  const { sessions, logs, changed } = pauseAllRunning(state, 'Facebook asked for a security check. Resolve it on Facebook, then resume.');
  if (!changed) return;
  await save({ sessions, logs });
  if (state.settings.notifications) {
    chrome.notifications.create({
      type: 'basic', iconUrl: '/assets/icons/icon128.png', title: 'GroupShare Pro paused',
      message: 'Facebook showed a security check. Nothing more will be shared until you resume.',
    });
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.sessions) refreshBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await load();
  await save(prune(state, state.settings.historyRetentionDays));
  refreshBadge();
});
chrome.runtime.onInstalled.addListener(refreshBadge);
