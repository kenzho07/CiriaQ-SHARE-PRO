// Facebook adapter: URL validation and page reading only. It never clicks, types or submits on Facebook.

const FB_HOSTS = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'mbasic.facebook.com']);
const RESERVED_GROUP_PATHS = new Set(['feed', 'discover', 'joins', 'create', 'notifications', 'search']);

function toUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) throw new Error('Enter a Facebook link.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new Error('That is not a valid link.'); }
  if (!FB_HOSTS.has(u.hostname.toLowerCase())) throw new Error('Only facebook.com links are supported.');
  return u;
}

/** Returns {url, ref, type} for a supported post link, or throws with a user-facing message. */
export function parsePostUrl(input) {
  const u = toUrl(input);
  const p = u.pathname.replace(/\/+$/, '');
  const q = u.searchParams;
  const keep = [];
  let m, type, ref;

  if ((m = p.match(/^\/groups\/([^/]+)\/(?:posts|permalink)\/(\d+)$/))) {
    type = 'group post'; ref = `groups/${m[1].toLowerCase()}/posts/${m[2]}`;
  } else if ((m = p.match(/^\/groups\/([^/]+)$/)) && /^\d+/.test(q.get('multi_permalinks') || '')) {
    // Group post links in the news feed: /groups/<id>/?multi_permalinks=<post id>
    const id = q.get('multi_permalinks').match(/^\d+/)[0];
    return { url: `https://www.facebook.com/groups/${m[1]}/posts/${id}`, ref: `groups/${m[1].toLowerCase()}/posts/${id}`, type: 'group post' };
  } else if ((m = p.match(/^\/share\/([prv])\/([A-Za-z0-9_-]+)$/))) {
    type = { p: 'post', r: 'reel', v: 'video' }[m[1]]; ref = `share/${m[1]}/${m[2]}`;
  } else if ((m = p.match(/^\/reel\/(\d+)$/))) {
    type = 'reel'; ref = `reel/${m[1]}`;
  } else if ((p === '/permalink.php' || p === '/story.php') && /^(\d+|pfbid\w+)$/.test(q.get('story_fbid') || '')) {
    type = 'post'; ref = `story/${q.get('story_fbid')}`; keep.push('story_fbid', 'id');
  } else if ((p === '/photo' || p === '/photo.php') && /^\d+$/.test(q.get('fbid') || '')) {
    type = 'photo'; ref = `photo/${q.get('fbid')}`; keep.push('fbid');
  } else if (p === '/watch' && /^\d+$/.test(q.get('v') || '')) {
    type = 'video'; ref = `video/${q.get('v')}`; keep.push('v');
  } else if ((m = p.match(/^\/[^/]+\/videos\/(?:[^/]+\/)?(\d+)$/))) {
    type = 'video'; ref = `video/${m[1]}`;
  } else if ((m = p.match(/^\/([^/]+)\/(posts|photos)\/(?:[^/]+\/)?([A-Za-z0-9_.-]+)$/))) {
    type = m[2] === 'photos' ? 'photo' : 'post'; ref = `${m[1].toLowerCase()}/${m[2]}/${m[3]}`;
  } else {
    throw new Error('This is not a post link. On Facebook, open the post’s ··· menu and choose “Copy link”.');
  }

  const params = new URLSearchParams();
  for (const k of keep) if (q.get(k)) params.set(k, q.get(k));
  const qs = params.toString();
  return { url: `https://www.facebook.com${p}${qs ? '?' + qs : ''}`, ref, type };
}

/** Stable key for the active Facebook profile or Page, from its own link: "id:123" or "u:some.page". Throws if not one. */
export function accountKey(input) {
  const u = toUrl(input);
  if (u.pathname === '/profile.php' && /^\d+$/.test(u.searchParams.get('id') || '')) return 'id:' + u.searchParams.get('id');
  const m = u.pathname.match(/^\/([A-Za-z0-9.\-]+)\/?$/);
  if (!m || /^(home\.php|groups|watch|marketplace|gaming|friends|bookmarks)$/i.test(m[1])) throw new Error('Not a profile or Page link.');
  return 'u:' + m[1].toLowerCase();
}

/** Returns {url, ref, externalId} for a group link, or throws. */
export function parseGroupUrl(input) {
  const u = toUrl(input);
  const m = u.pathname.match(/^\/groups\/([^/]+)/);
  const slug = m && decodeURIComponent(m[1]);
  if (!slug || RESERVED_GROUP_PATHS.has(slug.toLowerCase())) {
    throw new Error('This is not a group link. It should look like facebook.com/groups/your-group.');
  }
  return {
    url: `https://www.facebook.com/groups/${encodeURIComponent(slug)}/`,
    ref: `group:${slug.toLowerCase()}`,
    externalId: /^\d+$/.test(slug) ? slug : '',
  };
}

/** Facebook's official share dialog: the user picks "Share to a group" and posts there themselves. */
export const sharerUrl = (postUrl) => 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(postUrl);

export const isCheckpointUrl = (url) => /^https:\/\/(?:www|m|web)\.facebook\.com\/(?:checkpoint|captcha)/.test(url || '');

/**
 * Injected into a Facebook tab with chrome.scripting.executeScript: must stay self-contained.
 * Reads only what is visible on the page; no cookies, tokens or storage.
 */
export function readPageContext() {
  const meta = (n) => document.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.content || '';
  const onGroup = location.pathname.startsWith('/groups/');
  return {
    url: location.href,
    title: (meta('og:title') || document.title || '').slice(0, 200),
    description: meta('og:description').slice(0, 500),
    image: meta('og:image') ? 'image' : '',
    loggedOut: !!document.querySelector('input[name="pass"]'),
    warning: /^\/(checkpoint|captcha)/.test(location.pathname),
    groupName: onGroup ? (document.querySelector('h1')?.innerText || document.title || '').trim().slice(0, 120) : '',
  };
}
