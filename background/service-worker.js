// Holds no state of its own (MV3 workers get suspended): everything is read from and written to storage.
import { load, save, pauseAllRunning, pendingCount, prune } from '../lib/store.js';
import { isCheckpointUrl } from '../lib/facebook.js';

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
