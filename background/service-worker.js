// Holds no state of its own (MV3 workers get suspended): everything is read from and written to storage.
import { load, save, pauseAllRunning, pendingCount, prune, buildSession, startSession, importGroups, uid, STATUS } from '../lib/store.js';
import { isCheckpointUrl, parsePostUrl } from '../lib/facebook.js';

// ---- Messages from the Multi-Share content script (content/multishare.js). Facebook pages are untrusted:
// every field is validated here, and nothing in this handler posts anything.
const isOpen = (s) => s.status === 'running' || s.status === 'paused';

async function handle(msg) {
  const state = await load();
  switch (msg?.type) {
    case 'get-groups':
      return {
        groups: state.groups.map(({ id, name, eligibility }) => ({ id, name, eligibility })),
        presets: state.presets.map(({ id, name, group_ids }) => ({ id, name, group_ids })),
        identity: state.settings.defaultIdentity,
        importedAt: state.settings.groupsImportedAt || null,
        busy: state.sessions.some(isOpen),
      };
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
      const added = importGroups(state, items);
      await save({
        ...(added.length ? { groups: [...state.groups, ...added] } : {}),
        settings: { ...state.settings, groupsImportedAt: new Date().toISOString() },
      });
      return { added: added.length, total: state.groups.length + added.length };
    }
    case 'multishare': {
      if (state.sessions.some(isOpen)) throw new Error('A session is already in progress. Finish or stop it in the GroupShare panel first.');
      const parsed = parsePostUrl(msg.url);
      const known = new Set(state.groups.map((g) => g.id));
      const groupIds = [...new Set(Array.isArray(msg.groupIds) ? msg.groupIds : [])].filter((id) => known.has(id));
      if (!groupIds.length) throw new Error('Choose at least one group.');
      const post = { id: state.posts.find((p) => p.ref === parsed.ref)?.id || uid(), ...parsed, preview: '' };
      const session = buildSession(state, {
        post, groupIds, identity: state.settings.defaultIdentity, message: String(msg.message || '').slice(0, 5000), firstComment: String(msg.firstComment || '').slice(0, 2000),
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
  handle(msg).then(reply, (e) => reply({ error: e.message }));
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
