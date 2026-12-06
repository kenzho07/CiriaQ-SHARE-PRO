// Local-first data layer + pure queue logic. Shared by the side panel, popup and service worker.
// shortcut: everything lives in chrome.storage.local (10 MB cap, pruned by history retention);
// move sessions/logs to IndexedDB if users keep many thousands of tasks.
import { parseGroupUrl } from './facebook.js';

export const STATUS = {
  READY: 'ready',
  AWAITING: 'awaiting_user',
  SUBMITTED: 'submitted',
  PENDING: 'pending_approval',
  FAILED: 'failed',
  SKIPPED: 'skipped',
  CANCELLED: 'cancelled',
};

export const STATUS_LABEL = {
  draft: 'Draft', ready: 'Ready', awaiting_user: 'Awaiting you', submitted: 'Submitted',
  pending_approval: 'Pending approval', failed: 'Failed', skipped: 'Skipped', cancelled: 'Cancelled',
  running: 'Running', paused: 'Paused', completed: 'Completed',
};

export const ELIGIBILITY = { eligible: 'Eligible', needs_review: 'Needs review', unavailable: 'Unavailable' };

// Which task transitions are legal. Anything else is a bug, so transition() throws.
const TASK_FLOW = {
  ready: ['awaiting_user', 'skipped', 'cancelled'],
  awaiting_user: ['submitted', 'pending_approval', 'failed', 'skipped', 'ready', 'cancelled'],
  failed: ['ready', 'cancelled'],
  skipped: ['ready', 'cancelled'],
  submitted: [],
  pending_approval: ['submitted', 'failed'],
  cancelled: [],
};
const SESSION_FLOW = {
  draft: ['running', 'cancelled'],
  running: ['paused', 'completed', 'cancelled'],
  paused: ['running', 'cancelled'],
  completed: [],
  cancelled: [],
};
// Tasks that already reached (or are reaching) the group: a repeat of these is a duplicate.
const COUNTS_AS_SHARED = new Set(['submitted', 'pending_approval', 'awaiting_user']);

export const DEFAULT_SETTINGS = {
  theme: 'system',
  notifications: true,
  duplicateProtection: true,
  defaultIdentity: 'My profile',
  confirmBeforeStart: true,
  autoNext: true,
  paceMinutes: 3,   // wait after each share before the next group opens; 0 = off
  dailyLimit: 20,   // warn after this many shares in a day; 0 = no limit
  historyRetentionDays: 90,
};

const EMPTY = { groups: [], presets: [], posts: [], sessions: [], logs: [], draft: null, settings: DEFAULT_SETTINGS, syncStatus: null, templates: [], fbAccount: null, syncedAt: {} };

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

export async function load() {
  const d = await chrome.storage.local.get(EMPTY);
  d.settings = { ...DEFAULT_SETTINGS, ...d.settings };
  return d;
}
export const save = (patch) => chrome.storage.local.set(patch);

export const dupKey = (postRef, groupRef, identity) =>
  [postRef, groupRef, String(identity || '').trim().toLowerCase()].join('|');

export function newDraft(settings) {
  return { post: null, message: '', firstComment: '', identity: settings.defaultIdentity, selection: [], presetId: null };
}

/** Earlier shares of the same post to the same group as the same identity, keyed by dupKey. */
export function priorShares(state) {
  const posts = new Map(state.posts.map((p) => [p.id, p]));
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const seen = new Map();
  for (const s of state.sessions) {
    const post = posts.get(s.postId);
    for (const t of s.tasks) {
      const g = groups.get(t.groupId);
      if (post && g && COUNTS_AS_SHARED.has(t.status)) {
        seen.set(dupKey(post.ref, g.ref, s.identity), { sessionId: s.id, at: t.submittedAt || s.createdAt, status: t.status });
      }
    }
  }
  return seen;
}

/** Builds a draft session. Unavailable groups and duplicates start as skipped, with a reason the user can override. */
export function buildSession(state, { post, groupIds, identity, message, firstComment = '', presetId }) {
  const prior = state.settings.duplicateProtection ? priorShares(state) : new Map();
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const tasks = groupIds.filter((id) => groups.has(id)).map((groupId) => {
    const g = groups.get(groupId);
    const dup = prior.get(dupKey(post.ref, g.ref, identity));
    const skipReason = g.eligibility === 'unavailable' ? 'Group marked unavailable' : dup ? 'Already shared here' : '';
    return {
      id: uid(), groupId, status: skipReason ? STATUS.SKIPPED : STATUS.READY,
      skipReason, duplicateOf: dup || null, attempts: 0, error: '', submittedAt: null,
    };
  });
  return { id: uid(), postId: post.id, message, firstComment, identity, presetId, status: 'draft', pauseReason: '', tasks, createdAt: now() };
}

/** Turns a draft session into a running one and returns the storage patch {posts, sessions, logs}. */
export function startSession(state, session, post) {
  const existing = state.posts.find((p) => p.ref === post.ref);
  const stored = existing || {
    id: post.id, source_url: post.url, url: post.url, ref: post.ref, type: post.type, preview_text: post.preview || '', created_at: now(),
  };
  const running = { ...session, postId: stored.id, status: 'running' };
  const n = running.tasks.filter((t) => t.status === STATUS.READY).length;
  const logs = [...state.logs, log(running.id, null, 'started', `${n} groups as ${running.identity}`)];
  for (const t of running.tasks) {
    if (t.duplicateOf && t.status === STATUS.READY) logs.push(log(running.id, t.id, 'repeat allowed', 'You included a group that already has this post'));
  }
  return { posts: existing ? state.posts : [...state.posts, stored], sessions: [...state.sessions, running], logs };
}

/** Groups the given Facebook account (profile or Page) is a member of. Each group lists its accounts in `owners`. */
export const groupsFor = (state, account) => (account ? state.groups.filter((g) => (g.owners || []).includes(account)) : state.groups);

/**
 * Merges {url, name} pairs read off `owner`'s "Your groups" list into the group list.
 * Known groups gain `owner` (keeping their tags, notes and history); new ones are added. Returns {groups, added}.
 */
export function importGroups(state, items, source = 'facebook import', owner = null) {
  const byRef = new Map(state.groups.map((g) => [g.ref, g]));
  const added = [];
  for (const it of items) {
    let g;
    try { g = parseGroupUrl(it?.url); } catch { continue; }
    const known = byRef.get(g.ref);
    if (known) {
      if (owner && !(known.owners || []).includes(owner)) byRef.set(g.ref, { ...known, owners: [...(known.owners || []), owner] });
      continue;
    }
    const group = {
      id: uid(), name: String(it.name || '').trim().slice(0, 120) || g.ref.slice(6), url: g.url, ref: g.ref,
      // Imported from the user's own "Your groups" list, so member: eligible until a share says otherwise.
      external_id: g.externalId, source, eligibility: 'eligible', last_verified_at: null, created_at: now(), owners: owner ? [owner] : [],
    };
    byRef.set(g.ref, group);
    added.push(group);
  }
  return { groups: [...byRef.values()], added };
}

/** Message template text for one group: {group} becomes the group's name. */
export const fillTemplate = (text, groupName) => String(text || '').replaceAll('{group}', groupName || '');

/** "Alabang, putatan ,Alabang" -> ["Alabang", "putatan"]: trimmed, deduped (case-insensitive), at most 10. */
export function parseTags(input) {
  const seen = new Set();
  const out = [];
  for (const raw of String(input || '').split(',')) {
    const t = raw.trim().replace(/\s+/g, ' ').slice(0, 30);
    if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
  }
  return out.slice(0, 10);
}

/** Every tag used on any group, sorted, one spelling per tag. */
export function allTags(groups) {
  const m = new Map();
  for (const g of groups) for (const t of g.tags || []) if (!m.has(t.toLowerCase())) m.set(t.toLowerCase(), t);
  return [...m.values()].sort((a, b) => a.localeCompare(b));
}

/** Per-group results across all sessions. rate = accepted / (accepted + failed), null until there is a result. */
export function groupStats(state) {
  const out = new Map(state.groups.map((g) => [g.id, { posted: 0, pending: 0, failed: 0, skipped: 0, last: null, rate: null }]));
  for (const s of state.sessions) {
    for (const t of s.tasks) {
      const r = out.get(t.groupId);
      if (!r) continue;
      if (t.status === STATUS.SUBMITTED) r.posted++;
      else if (t.status === STATUS.PENDING) r.pending++;
      else if (t.status === STATUS.FAILED) r.failed++;
      else if (t.status === STATUS.SKIPPED && !t.duplicateOf) r.skipped++;
      if (t.submittedAt && (!r.last || t.submittedAt > r.last)) r.last = t.submittedAt;
    }
  }
  for (const r of out.values()) {
    const tried = r.posted + r.pending + r.failed;
    r.rate = tried ? (r.posted + r.pending) / tried : null;
  }
  return out;
}

/** Shares recorded today (local time) and when the last one was: the daily limit and the pacing timer. */
export function shareActivity(state, at = Date.now()) {
  const day = new Date(at).toDateString();
  let today = 0;
  let last = 0;
  for (const s of state.sessions) {
    for (const t of s.tasks) {
      if ((t.status !== STATUS.SUBMITTED && t.status !== STATUS.PENDING) || !t.submittedAt) continue;
      const ms = Date.parse(t.submittedAt);
      if (new Date(ms).toDateString() === day) today++;
      if (ms > last) last = ms;
    }
  }
  return { today, last };
}

/** Milliseconds left before the next group should open (safe pacing). */
export function waitMs(state, at = Date.now()) {
  const { last } = shareActivity(state, at);
  const pace = (+state.settings.paceMinutes || 0) * 60000;
  return last && pace ? Math.max(0, pace - (at - last)) : 0;
}

export function log(sessionId, taskId, action, details = '') {
  return { id: uid(), sessionId, taskId, action, details, timestamp: now() };
}

/** Returns a new session with one task moved to `to`. Throws on an illegal move. */
export function transition(session, taskId, to, error = '') {
  const tasks = session.tasks.map((t) => {
    if (t.id !== taskId) return t;
    if (!TASK_FLOW[t.status]?.includes(to)) throw new Error(`Cannot move a task from ${t.status} to ${to}.`);
    return {
      ...t,
      status: to,
      attempts: to === STATUS.AWAITING ? t.attempts + 1 : t.attempts,
      error: to === STATUS.FAILED ? error : '',
      skipReason: to === STATUS.READY ? '' : t.skipReason,
      submittedAt: to === STATUS.SUBMITTED || to === STATUS.PENDING ? now() : t.submittedAt,
    };
  });
  return autoComplete({ ...session, tasks });
}

export function setSessionStatus(session, to, pauseReason = '') {
  if (!SESSION_FLOW[session.status]?.includes(to)) throw new Error(`Cannot move a session from ${session.status} to ${to}.`);
  const tasks = to === 'cancelled'
    ? session.tasks.map((t) => (t.status === STATUS.READY || t.status === STATUS.AWAITING ? { ...t, status: STATUS.CANCELLED } : t))
    : session.tasks;
  return { ...session, tasks, status: to, pauseReason: to === 'paused' ? pauseReason : '' };
}

// A running session with nothing left to do is completed.
function autoComplete(session) {
  const open = session.tasks.some((t) => t.status === STATUS.READY || t.status === STATUS.AWAITING);
  return session.status === 'running' && !open ? { ...session, status: 'completed' } : session;
}

export const currentTask = (session) =>
  session.tasks.find((t) => t.status === STATUS.AWAITING) || session.tasks.find((t) => t.status === STATUS.READY) || null;

export function stats(session) {
  const c = Object.fromEntries(Object.values(STATUS).map((s) => [s, 0]));
  for (const t of session.tasks) c[t.status]++;
  const done = c.submitted + c.pending_approval + c.failed + c.skipped + c.cancelled;
  return { ...c, total: session.tasks.length, done, open: c.ready + c.awaiting_user };
}

/** Pauses every running session; used when Facebook shows a checkpoint, CAPTCHA or restriction. */
export function pauseAllRunning(state, reason) {
  const logs = [];
  const sessions = state.sessions.map((s) => {
    if (s.status !== 'running') return s;
    logs.push(log(s.id, null, 'paused', reason));
    return setSessionStatus(s, 'paused', reason);
  });
  return { sessions, logs: [...state.logs, ...logs], changed: logs.length > 0 };
}

/** Drops finished sessions and logs older than the retention window. Open sessions are always kept. */
export function prune(state, days, at = Date.now()) {
  const cutoff = at - days * 864e5;
  const sessions = state.sessions.filter((s) => !['completed', 'cancelled'].includes(s.status) || Date.parse(s.createdAt) >= cutoff);
  const keep = new Set(sessions.map((s) => s.id));
  const logs = state.logs.filter((l) => keep.has(l.sessionId) && Date.parse(l.timestamp) >= cutoff);
  const usedPosts = new Set(sessions.map((s) => s.postId));
  if (state.draft?.post) usedPosts.add(state.draft.post.id);
  const posts = state.posts.filter((p) => usedPosts.has(p.id));
  return { sessions, logs, posts };
}

/** One row per task across sessions, newest first: the History screen and its export. */
export function historyRows(state) {
  const posts = new Map(state.posts.map((p) => [p.id, p]));
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const rows = [];
  for (const s of state.sessions) {
    if (s.status === 'draft') continue;
    for (const t of s.tasks) {
      rows.push({
        sessionId: s.id, taskId: t.id, groupId: t.groupId,
        group: groups.get(t.groupId)?.name || '(removed group)',
        post: posts.get(s.postId)?.url || '',
        identity: s.identity, status: t.status, attempts: t.attempts,
        error: t.error || t.skipReason || '', at: t.submittedAt || s.createdAt,
      });
    }
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

export function toCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  // Leading = + - @ would run as a formula in spreadsheet apps.
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}

/** Count of tasks still waiting in running or paused sessions: the toolbar badge and popup number. */
export const pendingCount = (state) =>
  state.sessions.filter((s) => s.status === 'running' || s.status === 'paused').reduce((n, s) => n + stats(s).open, 0);

// Skips that say nothing about the group: you left it out before starting, or it was already unavailable.
const NEUTRAL_SKIPS = new Set(['Skipped by you', 'Group marked unavailable']);

/**
 * Groups whose last `n` results in a row were failed or skipped: likely closed, left, or not accepting shares.
 * Groups already unavailable are left out, and "Keep" (group.keptAt) restarts the count from that moment.
 */
export function deadGroups(state, n = 3) {
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const runs = new Map();
  for (const s of [...state.sessions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    for (const t of s.tasks) {
      const g = groups.get(t.groupId);
      if (!g || (g.keptAt && s.createdAt <= g.keptAt)) continue;
      const bad = t.status === STATUS.FAILED || (t.status === STATUS.SKIPPED && !t.duplicateOf && !NEUTRAL_SKIPS.has(t.skipReason));
      if (bad) runs.set(g.id, (runs.get(g.id) || 0) + 1);
      else if (t.status === STATUS.SUBMITTED || t.status === STATUS.PENDING) runs.set(g.id, 0);
    }
  }
  return state.groups.filter((g) => g.eligibility !== 'unavailable' && (runs.get(g.id) || 0) >= n);
}

const FB_URL = /^https:\/\/(?:www|web|m)\.facebook\.com\//;

/**
 * Checks a parsed backup file (the JSON "Download backup" writes) and returns the storage contents to restore.
 * Only known keys are kept, each must have the right shape, and every group and post link must be a Facebook link.
 */
export function backupPatch(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.groups)) throw new Error('This file is not a GroupShare Pro backup.');
  const patch = {};
  for (const [k, empty] of Object.entries(EMPTY)) {
    if (!(k in data) || k === 'syncStatus') continue; // sync state belongs to a window that no longer exists
    const v = data[k];
    const isObj = v !== null && typeof v === 'object' && !Array.isArray(v);
    const ok = Array.isArray(empty) ? Array.isArray(v) : empty === null ? v === null || isObj : isObj;
    if (!ok) throw new Error(`The backup's “${k}” data is damaged.`);
    patch[k] = v;
  }
  for (const g of patch.groups) {
    if (typeof g?.id !== 'string' || typeof g.name !== 'string' || !FB_URL.test(g.url)) throw new Error('The backup has a group with a missing name or a link that is not Facebook.');
  }
  for (const p of patch.posts || []) {
    if (typeof p?.id !== 'string' || !FB_URL.test(p.url)) throw new Error('The backup has a post link that is not Facebook.');
  }
  for (const s of patch.sessions || []) {
    if (typeof s?.id !== 'string' || !Array.isArray(s.tasks) || typeof s.createdAt !== 'string') throw new Error('The backup has a damaged session.');
  }
  patch.settings = { ...DEFAULT_SETTINGS, ...(patch.settings || {}) };
  return patch;
}

/** When to remind about a running session: {at, kind:'next'|'day', left, group} or null (nothing to remind about). */
export function nextReminder(state, at = Date.now()) {
  const s = state.sessions.find((x) => x.status === 'running');
  const cur = s && currentTask(s);
  if (!cur || cur.status !== STATUS.READY) return null; // nothing left, or a group is open and the user is on it
  const left = stats(s).open;
  const groupId = cur.groupId;
  const limit = +state.settings.dailyLimit || 0;
  if (limit && shareActivity(state, at).today >= limit) {
    const d = new Date(at);
    return { at: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 8).getTime(), kind: 'day', left, groupId }; // 8 AM tomorrow
  }
  const wait = waitMs(state, at);
  return wait ? { at: at + wait, kind: 'next', left, groupId } : null;
}
