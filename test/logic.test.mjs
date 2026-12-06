// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePostUrl, parseGroupUrl, sharerUrl, isCheckpointUrl, accountKey } from '../lib/facebook.js';
import * as store from '../lib/store.js';

test('post URLs: supported forms normalize, tracking params dropped', () => {
  assert.deepEqual(parsePostUrl('https://m.facebook.com/acme/posts/pfbid02abc?__cft__=x&mibextid=y'),
    { url: 'https://www.facebook.com/acme/posts/pfbid02abc', ref: 'acme/posts/pfbid02abc', type: 'post' });
  assert.equal(parsePostUrl('facebook.com/permalink.php?story_fbid=123&id=456&ref=zz').url,
    'https://www.facebook.com/permalink.php?story_fbid=123&id=456');
  assert.equal(parsePostUrl('https://www.facebook.com/groups/abc/posts/999/').ref, 'groups/abc/posts/999');
  assert.equal(parsePostUrl('https://www.facebook.com/share/p/AbC12/').type, 'post');
  assert.equal(parsePostUrl('https://www.facebook.com/watch?v=42').ref, 'video/42');
  assert.equal(parsePostUrl('https://www.facebook.com/reel/77').type, 'reel');
  assert.deepEqual(parsePostUrl('https://www.facebook.com/groups/123/?multi_permalinks=456&hoisted_section_header_type=x&__cft__[0]=z'),
    { url: 'https://www.facebook.com/groups/123/posts/456', ref: 'groups/123/posts/456', type: 'group post' });
  // another person's post copied from ··· → Copy link
  assert.equal(parsePostUrl('https://www.facebook.com/permalink.php?story_fbid=pfbid0AbC12&id=1000').ref, 'story/pfbid0AbC12');
});

test('post URLs: rejects non-Facebook and non-post links', () => {
  assert.throws(() => parsePostUrl(''), /Enter/);
  assert.throws(() => parsePostUrl('https://evil.com/facebook.com/acme/posts/1'), /Only facebook/);
  assert.throws(() => parsePostUrl('https://facebook.com.evil.com/a/posts/1'), /Only facebook/);
  assert.throws(() => parsePostUrl('https://www.facebook.com/acme'), /not a post/);
  assert.throws(() => parsePostUrl('javascript:alert(1)'), /valid|Only/);
});

test('group URLs', () => {
  assert.deepEqual(parseGroupUrl('https://www.facebook.com/groups/12345/?ref=share'),
    { url: 'https://www.facebook.com/groups/12345/', ref: 'group:12345', externalId: '12345' });
  assert.equal(parseGroupUrl('facebook.com/groups/My.Group').ref, 'group:my.group');
  assert.throws(() => parseGroupUrl('https://www.facebook.com/groups/feed/'), /not a group/);
  assert.throws(() => parseGroupUrl('https://www.facebook.com/acme'), /not a group/);
});

test('sharer and checkpoint helpers', () => {
  assert.equal(sharerUrl('https://www.facebook.com/a/posts/1?x=1&y=2'),
    'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fwww.facebook.com%2Fa%2Fposts%2F1%3Fx%3D1%26y%3D2');
  assert.ok(isCheckpointUrl('https://www.facebook.com/checkpoint/1501092823525282/'));
  assert.ok(!isCheckpointUrl('https://www.facebook.com/groups/checkpoint'));
});

function state() {
  const groups = [
    { id: 'g1', ref: 'group:a', name: 'A', eligibility: 'eligible' },
    { id: 'g2', ref: 'group:b', name: 'B', eligibility: 'eligible' },
    { id: 'g3', ref: 'group:c', name: 'C', eligibility: 'unavailable' },
  ];
  return { groups, presets: [], posts: [{ id: 'p1', ref: 'acme/posts/1', url: 'u' }], sessions: [], logs: [], settings: { ...store.DEFAULT_SETTINGS } };
}
const post = { id: 'p1', ref: 'acme/posts/1' };

test('buildSession: unavailable groups skipped, others ready', () => {
  const s = store.buildSession(state(), { post, groupIds: ['g1', 'g2', 'g3', 'gone'], identity: 'Me', message: '' });
  assert.deepEqual(s.tasks.map((t) => t.status), ['ready', 'ready', 'skipped']);
});

test('duplicate protection: same post+group+identity is skipped; other identity is not; can be disabled', () => {
  const st = state();
  let s = store.buildSession(st, { post, groupIds: ['g1', 'g2'], identity: 'Me', message: '' });
  s = store.setSessionStatus(s, 'running');
  s = store.transition(s, s.tasks[0].id, 'awaiting_user');
  s = store.transition(s, s.tasks[0].id, 'submitted');
  s = store.transition(s, s.tasks[1].id, 'awaiting_user');
  s = store.transition(s, s.tasks[1].id, 'failed', 'nope');
  st.sessions.push(s);

  const again = store.buildSession(st, { post, groupIds: ['g1', 'g2'], identity: ' me ', message: '' });
  assert.equal(again.tasks[0].status, 'skipped');
  assert.ok(again.tasks[0].duplicateOf);
  assert.equal(again.tasks[1].status, 'ready', 'failed attempts are not duplicates');
  assert.equal(store.buildSession(st, { post, groupIds: ['g1'], identity: 'My Page', message: '' }).tasks[0].status, 'ready');
  st.settings.duplicateProtection = false;
  assert.equal(store.buildSession(st, { post, groupIds: ['g1'], identity: 'Me', message: '' }).tasks[0].status, 'ready');
});

test('transitions: illegal moves throw, attempts counted, session auto-completes', () => {
  let s = store.setSessionStatus(store.buildSession(state(), { post, groupIds: ['g1'], identity: 'Me', message: '' }), 'running');
  const id = s.tasks[0].id;
  assert.throws(() => store.transition(s, id, 'submitted'), /Cannot move/);
  s = store.transition(s, id, 'awaiting_user');
  assert.equal(s.tasks[0].attempts, 1);
  assert.equal(store.currentTask(s).id, id);
  s = store.transition(s, id, 'pending_approval');
  assert.ok(s.tasks[0].submittedAt);
  assert.equal(s.status, 'completed');
  assert.equal(store.currentTask(s), null);
  assert.throws(() => store.setSessionStatus(s, 'running'), /Cannot move/);
});

test('cancel and pause', () => {
  let s = store.setSessionStatus(store.buildSession(state(), { post, groupIds: ['g1', 'g2'], identity: 'Me', message: '' }), 'running');
  const st = { ...state(), sessions: [s] };
  const paused = store.pauseAllRunning(st, 'checkpoint');
  assert.equal(paused.sessions[0].status, 'paused');
  assert.equal(paused.sessions[0].pauseReason, 'checkpoint');
  assert.equal(paused.logs.length, 1);
  assert.equal(store.pauseAllRunning({ ...st, sessions: paused.sessions }, 'x').changed, false);
  s = store.setSessionStatus(paused.sessions[0], 'cancelled');
  assert.deepEqual(s.tasks.map((t) => t.status), ['cancelled', 'cancelled']);
  assert.equal(store.pendingCount({ sessions: [s] }), 0);
});

test('prune keeps open sessions and recent history', () => {
  const old = new Date(Date.now() - 100 * 864e5).toISOString();
  const st = { ...state(), sessions: [
    { id: 'old', postId: 'p1', status: 'completed', createdAt: old, tasks: [] },
    { id: 'open', postId: 'p1', status: 'paused', createdAt: old, tasks: [] },
  ], logs: [{ sessionId: 'old', timestamp: old }] };
  const r = store.prune(st, 90);
  assert.deepEqual(r.sessions.map((s) => s.id), ['open']);
  assert.equal(r.logs.length, 0);
  assert.equal(r.posts.length, 1);
});

test('CSV escapes quotes/commas and neutralizes formulas', () => {
  const csv = store.toCsv([{ a: '=HYPERLINK("x")', b: 'one, two' }]);
  assert.equal(csv, 'a,b\n"\'=HYPERLINK(""x"")","one, two"');
});

test('importGroups: valid, new, named groups only', () => {
  const st = state();
  const { added } = store.importGroups(st, [
    { url: 'https://www.facebook.com/groups/a/', name: 'Already saved' },
    { url: 'https://www.facebook.com/groups/Muntinlupa.Serbisyo/?ref=x', name: '  Muntinlupa Serbisyo at Sumbong ' },
    { url: 'https://www.facebook.com/groups/muntinlupa.serbisyo/', name: 'dup in same batch' },
    { url: 'https://evil.com/groups/x/', name: 'bad' },
    { url: 'https://www.facebook.com/groups/feed/', name: 'Feed' },
    null,
  ]);
  assert.deepEqual(added.map((g) => [g.name, g.ref, g.eligibility]), [['Muntinlupa Serbisyo at Sumbong', 'group:muntinlupa.serbisyo', 'eligible']]);
});

test('startSession: reuses a known post and logs the start', () => {
  const st = state();
  const s = store.buildSession(st, { post: { id: 'new-id', ref: 'acme/posts/1' }, groupIds: ['g1'], identity: 'Me', message: '' });
  const patch = store.startSession(st, s, { id: 'new-id', ref: 'acme/posts/1', url: 'u' });
  assert.equal(patch.posts.length, 1);
  assert.equal(patch.sessions[0].postId, 'p1');
  assert.equal(patch.sessions[0].status, 'running');
  assert.equal(patch.logs[0].action, 'started');
});

test('templates and tags', () => {
  assert.equal(store.fillTemplate('Hi mga ka-{group}! {group}', 'Putatan'), 'Hi mga ka-Putatan! Putatan');
  assert.equal(store.fillTemplate('', 'X'), '');
  assert.deepEqual(store.parseTags(' Alabang, putatan ,alabang,, Buy  & Sell'), ['Alabang', 'putatan', 'Buy & Sell']);
  assert.deepEqual(store.allTags([{ tags: ['b', 'A'] }, { tags: ['a'] }, {}]), ['A', 'b']);
});

test('groupStats: accepted rate per group, duplicates not counted as skips', () => {
  const st = state();
  st.sessions.push({ id: 's', tasks: [
    { groupId: 'g1', status: 'submitted', submittedAt: '2026-12-01T10:00:00Z' },
    { groupId: 'g1', status: 'failed' },
    { groupId: 'g1', status: 'pending_approval', submittedAt: '2026-12-02T10:00:00Z' },
    { groupId: 'g2', status: 'skipped', duplicateOf: {} },
  ] });
  const m = store.groupStats(st);
  assert.deepEqual(m.get('g1'), { posted: 1, pending: 1, failed: 1, skipped: 0, last: '2026-12-02T10:00:00Z', rate: 2 / 3 });
  assert.equal(m.get('g2').rate, null);
  assert.equal(m.get('g2').skipped, 0);
});

test('pacing and daily count', () => {
  const st = state();
  const at = Date.parse('2026-12-06T12:00:00');
  st.settings.paceMinutes = 3;
  assert.equal(store.waitMs(st, at), 0, 'no shares yet: no wait');
  st.sessions.push({ id: 's', tasks: [
    { groupId: 'g1', status: 'submitted', submittedAt: new Date(at - 60000).toISOString() },
    { groupId: 'g2', status: 'submitted', submittedAt: new Date(at - 2 * 864e5).toISOString() },
    { groupId: 'g2', status: 'failed', submittedAt: null },
  ] });
  assert.equal(store.shareActivity(st, at).today, 1);
  assert.equal(store.waitMs(st, at), 120000);
  assert.equal(store.waitMs(st, at + 200000), 0);
  st.settings.paceMinutes = 0;
  assert.equal(store.waitMs(st, at), 0);
});

test('accounts: each profile/Page keeps its own groups', () => {
  assert.equal(accountKey('https://www.facebook.com/profile.php?id=6155&ref=x'), 'id:6155');
  assert.equal(accountKey('https://www.facebook.com/MuntinlupaSerbisyo/?ref=bookmarks'), 'u:muntinlupaserbisyo');
  assert.throws(() => accountKey('https://www.facebook.com/groups/'), /Not a profile/);
  assert.throws(() => accountKey('https://evil.com/me'), /Only facebook/);

  let st = state();
  st.groups = [{ id: 'g1', ref: 'group:a', name: 'A', tags: ['x'] }]; // saved before accounts existed: no owners
  assert.equal(store.groupsFor(st, 'u:page1').length, 0, 'unowned groups are hidden once an account is known');
  let r = store.importGroups(st, [{ url: 'https://www.facebook.com/groups/a/', name: 'A' }, { url: 'https://www.facebook.com/groups/b/', name: 'B' }], 'facebook import', 'u:page1');
  st = { ...st, groups: r.groups };
  assert.deepEqual(store.groupsFor(st, 'u:page1').map((g) => g.name), ['A', 'B']);
  assert.deepEqual(st.groups[0].tags, ['x'], 're-synced group keeps its tags');
  r = store.importGroups(st, [{ url: 'https://www.facebook.com/groups/b/', name: 'B' }], 'facebook import', 'u:page2');
  st = { ...st, groups: r.groups };
  assert.deepEqual(store.groupsFor(st, 'u:page2').map((g) => g.name), ['B']);
  assert.equal(store.groupsFor(st, 'u:page1').length, 2, 'the other account still has its groups');
  assert.equal(r.added.length, 0);
});

test('deadGroups: 3 failed/skipped in a row, reset by a success, Keep and neutral skips', () => {
  const st = state();
  const sess = (createdAt, g1, g2) => ({ id: createdAt, createdAt, tasks: [{ groupId: 'g1', ...g1 }, { groupId: 'g2', ...g2 }] });
  const fail = { status: 'failed' }, ok = { status: 'submitted' }, skip = { status: 'skipped', skipReason: '' };
  st.sessions.push(sess('2026-12-01', fail, ok), sess('2026-12-02', skip, fail), sess('2026-12-03', fail, fail));
  assert.deepEqual(store.deadGroups(st).map((g) => g.id), ['g1'], 'g2 had a success in between');
  st.sessions.push(sess('2026-12-04', ok, fail));
  assert.deepEqual(store.deadGroups(st).map((g) => g.id), ['g2']);
  st.groups[1].keptAt = '2026-12-03T12:00:00Z';
  assert.deepEqual(store.deadGroups(st), [], 'Keep restarts the count');
  st.groups[1].keptAt = null;
  st.sessions[3].tasks[1] = { groupId: 'g2', status: 'skipped', skipReason: 'Skipped by you' };
  assert.deepEqual(store.deadGroups(st).map((g) => g.id), [], 'a skip you chose before starting does not count');
});

test('backupPatch: restores known keys, rejects damaged or non-Facebook data', () => {
  const ok = { groups: [{ id: 'g', name: 'G', url: 'https://www.facebook.com/groups/1/' }], presets: [], syncStatus: { running: true }, junk: 1, settings: { paceMinutes: 5 } };
  const p = store.backupPatch(ok);
  assert.equal(p.groups.length, 1);
  assert.ok(!('syncStatus' in p) && !('junk' in p));
  assert.equal(p.settings.paceMinutes, 5);
  assert.equal(p.settings.dailyLimit, store.DEFAULT_SETTINGS.dailyLimit);
  assert.throws(() => store.backupPatch([]), /not a GroupShare/);
  assert.throws(() => store.backupPatch({ groups: {} }), /not a GroupShare/);
  assert.throws(() => store.backupPatch({ groups: [], presets: 'x' }), /presets/);
  assert.throws(() => store.backupPatch({ groups: [{ id: 'g', name: 'G', url: 'javascript:alert(1)' }] }), /not Facebook/);
  assert.throws(() => store.backupPatch({ groups: [], posts: [{ id: 'p', url: 'https://evil.com/' }] }), /not Facebook/);
});

test('nextReminder: after the pacing wait, or tomorrow once the daily limit is reached', () => {
  const st = state();
  const at = Date.parse('2026-12-06T12:00:00');
  st.settings.paceMinutes = 3;
  st.settings.dailyLimit = 2;
  const done = { groupId: 'g1', status: 'submitted', submittedAt: new Date(at - 60000).toISOString() };
  st.sessions.push({ id: 's', status: 'running', createdAt: 'x', tasks: [done, { groupId: 'g2', status: 'ready' }] });
  assert.deepEqual(store.nextReminder(st, at), { at: at + 120000, kind: 'next', left: 1, groupId: 'g2' });
  st.sessions[0].tasks.unshift({ ...done });
  const r = store.nextReminder(st, at);
  assert.equal(r.kind, 'day');
  assert.equal(new Date(r.at).getDate(), 7);
  st.sessions[0].tasks[2].status = 'awaiting_user';
  assert.equal(store.nextReminder(st, at), null, 'the group is open: no reminder');
});
