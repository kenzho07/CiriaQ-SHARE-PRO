import { load, pendingCount } from '../lib/store.js';
import { readPageContext } from '../lib/facebook.js';

const $ = (id) => document.getElementById(id);

let windowId;
chrome.windows.getCurrent().then((w) => (windowId = w.id));

async function openPanel(route) {
  // open() must be the first call in the click gesture; the panel picks up `route` on load or via onChanged.
  const opening = chrome.sidePanel.open({ windowId });
  if (route) await chrome.storage.session.set({ route });
  await opening;
  window.close();
}
$('open').addEventListener('click', () => openPanel());
$('settings').addEventListener('click', () => openPanel('settings'));

(async () => {
  const s = await load();
  if (s.settings.theme !== 'system') document.documentElement.dataset.theme = s.settings.theme;
  else if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.theme = 'dark';
  $('selected').textContent = s.draft?.selection?.length || 0;
  $('pending').textContent = pendingCount(s);
  $('identity').textContent = `Sharing as: ${s.draft?.identity || s.settings.defaultIdentity}`;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let ctx = null;
  if (tab?.url && /^https:\/\/(www|web|m)\.facebook\.com\//.test(tab.url)) {
    try { [{ result: ctx }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageContext }); } catch { /* tab not ready */ }
  }
  const [cls, text] = !ctx ? ['', 'No Facebook tab'] : ctx.warning ? ['b-bad', 'Security check'] : ctx.loggedOut ? ['b-warn', 'Signed out'] : ['b-ok', 'Facebook open'];
  $('fb').className = `badge ${cls}`;
  $('fb').textContent = text;
})();
