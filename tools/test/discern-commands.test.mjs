// Tests for tools/discern.mjs: state, add, ignore, commit, ref, comment and --input. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-commands.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO, NOW, folder, run, read, snapshot, event, calendar, meeting, events, block, draft, tooBig, beside, rel,
  noChanges, LOG, m, report, checked,
} from './discern-setup.mjs';

test('state opens a horizon feed\'s window at its last run, no more than 30 days ago, and ends it 14 days from now unless told', () => {
  const d = folder(), w = () => run(d, ['state', 'outlook-calendar']).json.window;
  assert.deepEqual(w(), { after: '2026-10-08T21:18:02Z', before: '2026-10-26T15:00:00Z' });
  run(d, ['commit', 'outlook-calendar', 'last-run-utc=2026-06-01T09:00:00Z', 'lookahead-duration=P7D']);
  assert.deepEqual(w(), { after: '2026-09-12T15:00:00Z', before: '2026-10-19T15:00:00Z' });
  run(d, ['commit', 'outlook-calendar', 'last-run-utc=', 'lookahead-duration=', 'kind=horizon']);
  assert.deepEqual(w(), { after: NOW, before: '2026-10-26T15:00:00Z' });
});

test('add raises the counter first, writes the inbox and refuses duplicates (E10)', () => {
  const d = folder();
  const r = run(d, ['add', 'outlook-mail'], [draft(), draft({ title: 'Prepare for supplier review', 'due-date': '2026-11-03', 'due-time': '14:00', 'feed-keys': ['mail|Supplier review – Feltcraft'] })]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.added.map(a => a.id), ['T-0034', 'T-0035']);
  assert.match(read(d, 'TASKS.md'), /<!-- next-id: 36 -->/);
  assert.match(read(d, 'INBOX.md'), /T-0034 Review the supplier sampling plan \{type: task; raised-by: Meera Ilangovan; urgency: this week; priority: medium; received-datetime: 2026-10-24 10:00; interaction: message; feed: outlook-mail\}/);
  const again = run(d, ['add', 'outlook-mail'], [draft()]);
  assert.equal(again.code, 1);
  assert.match(again.json.error, /duplicate/);
  assert.equal(run(d, ['check']).code, 0);
});

test('add takes only names in PEOPLE.md for the people on an item, and derives received-datetime for derived items', () => {
  const d = folder(), before = snapshot(d);
  for (const [o, said] of [[{ 'raised-by': 'Ilangovan, Meera' }, /raised-by: "Ilangovan" is not a name in PEOPLE\.md/], [{ 'people-involved': ['Kwame Mensah', 'Jo Bloggs'] }, /people-involved: "Jo Bloggs" is not a name/],
    [{ 'raised-by': 'Unassigned' }, /raised-by: "Unassigned" is not a name/], [{ status: 'waiting', 'waiting-on': 'Jo Bloggs' }, /waiting-on: "Jo Bloggs" is not a name/],
    [{ status: 'waiting' }, /waiting-on is required on a waiting item/], [{ who: 'Meera Ilangovan' }, /who is an old name, not read: write raised-by, people-involved or waiting-on/]]) {
    const bad = run(d, ['add', 'outlook-mail'], [draft(o)]);
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
  const ok = run(d, ['add', 'outlook-mail'], [draft({ 'received-datetime': undefined, derived: true, 'feed-keys': ['cal|2026-10-20|mk4 fai – tue 20 oct|invite'] })]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(read(d, 'INBOX.md'), /received-datetime: 2026-10-12 16:00/);
});

test('add writes who raised an item, who is involved, as a list or with commas, and who it waits on', () => {
  const d = folder();
  const r = run(d, ['add', 'outlook-mail'], [draft({ 'people-involved': ['Kwame Mensah', 'Declan Moss', 'Kwame Mensah'] }),
    draft({ 'raised-by': undefined, 'people-involved': 'Kwame Mensah, Declan Moss', status: 'waiting', 'waiting-on': 'Kwame Mensah', interaction: 'reply', 'feed-keys': ['mail|Two'] }),
    draft({ 'raised-by': undefined, status: 'waiting', 'waiting-on': 'Unassigned', interaction: 'reply', 'feed-keys': ['mail|Three'] })]);
  assert.equal(r.code, 0, r.out);
  const t = read(d, 'INBOX.md');
  assert.match(t, /T-0034 [^\n]*\{type: task; raised-by: Meera Ilangovan; people-involved: Kwame Mensah, Declan Moss; urgency/);
  assert.match(t, /T-0035 [^\n]*\{type: task; people-involved: Kwame Mensah, Declan Moss; waiting-on: Kwame Mensah; urgency/);
  assert.match(t, /T-0036 [^\n]*\{type: task; waiting-on: Unassigned; urgency/);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /T-003[456]/.test(w)), []);
});

test('add refuses the keys and values of older Formats, naming each key\'s new name, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  const old = { title: 'Review the plan', ty: 'Task', urg: 'week', p: 2, received: '2026-10-24T09:00:00Z', src: 'Email', refs: ['mail|Old keys'], 'source-keys': ['mail|Older keys'], due: '2026-10-30', st: 'Waiting', prj: 'PRJ-0001', tg: 'x', dep: 'T-0001' };
  const r = run(d, ['add', 'outlook-mail'], [old]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /^nothing was written/);
  for (const [k, now] of [['ty', 'type'], ['urg', 'urgency'], ['p', 'priority'], ['received', 'received-datetime'], ['src', 'origin'], ['refs', 'feed-keys'], ['source-keys', 'feed-keys'],
    ['due', 'due-date and due-time'], ['st', 'status'], ['prj', 'projects'], ['tg', 'tags'], ['dep', 'dependencies']]) {
    assert.ok(r.json.error.includes(`draft 0: ${k} is an old name, not read: write ${now}`), `${k}: ${r.json.error}`);
  }
  for (const [o, said] of [[{ type: 'Task' }, /type must be one of task, process, document, fyi\b/], [{ urgency: 'week' }, /urgency must be one of today, this week/],
    [{ priority: 2 }, /priority must be one of high, medium, low/], [{ status: 'Waiting' }, /status must be waiting or in progress/],
    [{ 'due-date': '2026-10-30 09:00' }, /a time goes in due-time/], [{ 'due-time': '09:00' }, /due-time goes only beside a due-date/]]) {
    const b = run(d, ['add', 'outlook-mail'], [draft(o)]);
    assert.equal(b.code, 1, `${JSON.stringify(o)}: ${b.out}`);
    assert.match(b.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
});

test('every helper command that reads JSON refuses an old key with exit 1, and writes nothing', () => {
  const d = noChanges(folder()), before = snapshot(d);
  for (const [args, input, key, now] of [
    [['match'], [{ scheme: 'mail', subject: 'Samples', sender_name: 'Meera' }], 'sender_name', 'sender-name'],
    [['match'], [{ scheme: 'mail', subject: 'Samples', meeting_date: '2026-10-20' }], 'meeting_date', 'meeting-date'],
    [['match'], [{ scheme: 'cal', subject: 'QA weekly', date: '2026-10-12', event_id: 'ev1' }], 'event_id', 'event-id'],
    [['propose', 'outlook-mail'], [rel(['T-0012', 'T-0025'], { 'received-datetime': undefined, received: '2026-10-12T08:14:00Z' })], 'received', 'received-datetime'],
    [['propose', 'outlook-calendar'], [rel(['T-0012', 'T-0025'], { 'received-datetime': undefined, event_date: '2026-10-27' })], 'event_date', 'event-date'],
    [['events', 'outlook-calendar'], [event({ 'event-id': undefined, event_id: 'AAMkAGI-calibration-1014' })], 'event_id', 'event-id'],
    [['events', 'outlook-calendar'], [event({ web_link: 'https://example.test/e' })], 'web_link', 'web-link'],
    [['ignore'], [{ ref: 'mail|Bake-off Friday sign-up', reason: 'social' }], 'ref', 'feed-key'],
    [['ignore'], [{ 'source-key': 'mail|Bake-off Friday sign-up', reason: 'social' }], 'source-key', 'feed-key'],
  ]) {
    const r = run(d, args, input);
    assert.equal(r.code, 1, `${args[0]} ${key}: ${r.out}`);
    assert.match(r.json.error, new RegExp(`${key} is an old name, not read: write ${now}`), `${args[0]} ${key}`);
  }
  assert.deepEqual(snapshot(d), before);
});

test('add refuses a draft with an impossible due-date or received-datetime, says why in that draft\'s error, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  // month 13, day 45, 31 February, and 29 February in a year that isn't a leap year
  const impossible = ['2026-13-01', '2026-12-45', '2027-02-31', '2027-02-29'];
  for (const [o, said] of [
    ...impossible.map(x => [{ 'due-date': x }, new RegExp(`due-date "${x}" is not a day in the calendar`)]),
    ...impossible.map(x => [{ 'received-datetime': `${x} 09:00` }, new RegExp(`received-datetime "${x} 09:00" is not a real date and time`)]),
    ...impossible.map(x => [{ 'received-datetime': `${x}T10:00:00Z` }, new RegExp(`received-datetime "${x}T10:00:00Z" is not a real date and time`)]),
    [{ 'received-datetime': '2026-10-24 24:00' }, /received-datetime "2026-10-24 24:00" is not a real date and time/],
    // a wall-clock time in a named zone, as a calendar gives it
    ...impossible.map(x => [{ 'received-datetime': { dateTime: `${x}T10:00:00`, timeZone: 'Europe/London' } }, new RegExp(`received-datetime "${x}T10:00:00" is not a real date and time`)]),
  ]) {
    const r = run(d, ['add', 'outlook-mail'], [draft({ 'feed-keys': ['mail|Fine'] }), draft(o)]);
    assert.equal(r.code, 1, `${JSON.stringify(o)}: ${r.out}`);
    assert.match(r.json.error, /^nothing was written\. draft 1 \(Review the supplier sampling plan\): /);
    assert.match(r.json.error, said);
    assert.doesNotMatch(r.json.error, /draft 0/);
  }
  assert.deepEqual(snapshot(d), before);
  const ok = run(d, ['add', 'outlook-mail', '--dry-run'], [draft({ 'due-date': '2028-02-29', 'received-datetime': '2028-02-29T09:00:00Z' })]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.json.would_add[0], /due-date: 2028-02-29; received-datetime: 2028-02-29 09:00;/);
  const zoned = run(d, ['add', 'outlook-mail', '--dry-run'], [draft({ 'received-datetime': { dateTime: '2028-02-29T09:00:00', timeZone: 'Europe/London' } })]);
  assert.equal(zoned.code, 0, zoned.out);
  assert.match(zoned.json.would_add[0], /received-datetime: 2028-02-29 09:00;/);
});

test('add refuses an impossible time in a received-datetime, or an unknown time zone, in that draft\'s error, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  for (const [got, said] of [
    // in the right shape, so the message says what can't exist, not what shape to give
    ...[['2026-12-31T25:00:00Z', '25:00:00 is not a time of day'], ['2026-12-31T23:60:00Z', '23:60:00 is not a time of day'], ['2026-12-31T23:59:60Z', '23:59:60 is not a time of day'],
      ['2026-12-31T24:00:00Z', '24:00:00 is not a time of day'], ['2026-12-31T10:00:00+25:00', '+25:00 is not an offset from UTC'], ['2027-02-31T10:00:00Z', '2027-02-31 is not a day in the calendar']]
      .map(([x, why]) => [x, `received-datetime "${x}" is not a real date and time: ${why}`]),
    [{ dateTime: '2026-12-31T25:00:00', timeZone: 'Europe/London' }, 'received-datetime "2026-12-31T25:00:00" is not a real date and time: 25:00:00 is not a time of day'],
    [{ dateTime: '2026-12-31T10:00:00', timeZone: 'Mars/Olympus' }, 'unknown time zone "Mars/Olympus"'],
  ]) {
    const r = run(d, ['add', 'outlook-mail'], [draft({ 'feed-keys': ['mail|Fine'] }), draft({ 'received-datetime': got }), draft({ 'feed-keys': ['mail|Also'], 'received-datetime': got })]);
    assert.equal(r.code, 1, `${JSON.stringify(got)}: ${r.out}`);
    assert.match(r.json.error, /^nothing was written\. draft 1 \(Review the supplier sampling plan\): /, JSON.stringify(got));
    assert.ok(r.json.error.includes(said), `${JSON.stringify(got)}: ${r.json.error}`);
    assert.match(r.json.error, / \| draft 2 /, JSON.stringify(got));
    assert.doesNotMatch(r.json.error, /draft 0/);
    if (typeof got === 'string') assert.doesNotMatch(r.json.error, /time zone/);
    assert.doesNotMatch(r.json.error, /give the message time/, JSON.stringify(got));
  }
  assert.deepEqual(snapshot(d), before);
});

test('add refuses a received-datetime with a time but no time zone, or no date at all, in that draft\'s error, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  for (const [got, said] of [
    ...['2026-12-31T10:00', '2026-12-31T10:00:00', '2026-12-31'].map(x => [x, `received-datetime "${x}" has no time zone`]),
    ['next week', 'received-datetime "next week" is not a real date and time: give the message time, ISO with Z, or YYYY-MM-DD HH:MM'],
    // a real day and time in the wrong shape names no part, and gets the shape to give
    ...['2026-12-31T10:00:00 +01:00', '2026-12-31T10:00:00ZZ', '2026-12-31T10:00:00.Z', '2026-12-31T10:00junkZ'].map(x => [x, `received-datetime "${x}" is not a real date and time: give the message time, ISO with Z, or YYYY-MM-DD HH:MM`]),
  ]) {
    const r = run(d, ['add', 'outlook-mail'], [draft({ 'feed-keys': ['mail|Fine'] }), draft({ 'received-datetime': got }), draft({ 'feed-keys': ['mail|Also'], 'received-datetime': got })]);
    assert.equal(r.code, 1, `${got}: ${r.out}`);
    assert.match(r.json.error, /^nothing was written\. draft 1 \(Review the supplier sampling plan\): /, got);
    assert.ok(r.json.error.includes(said), `${got}: ${r.json.error}`);
    assert.match(r.json.error, / \| draft 2 /, got);
    assert.doesNotMatch(r.json.error, /draft 0/);
  }
  assert.deepEqual(snapshot(d), before);
});

test('add refuses a Meeting: an Event comes from the calendar, and work for one is a Task', () => {
  const d = folder(), before = snapshot(d);
  for (const type of ['meeting', 'Meeting']) {
    const r = run(d, ['add', 'outlook-mail'], [draft({ type, 'due-date': '2026-11-03' })]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.json.error, /a Meeting is an Event, which comes from the calendar.*a Task/);
  }
  assert.deepEqual(snapshot(d), before);
});

test('an interrupted run leaves a gap, never a duplicate ID (E14)', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('<!-- next-id: 32 -->', '<!-- next-id: 34 -->'));
  const r = run(d, ['add', 'outlook-mail'], [draft()]);
  assert.deepEqual(r.json.added.map(a => a.id), ['T-0034']);
  assert.equal(run(d, ['check']).code, 0);
});

test('ignore refuses containers unless asked and skips repeats', () => {
  const d = folder();
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'teams|lunchclub|*', reason: 'personal' }]).code, 1);
  const r = run(d, ['ignore'], [{ 'feed-key': 'teams|lunchclub|*', reason: 'personal', container: true }, { 'feed-key': 'mail|Bake-off Friday sign-up', reason: 'social' }]);
  assert.equal(r.json.ignored, 1);
  assert.match(read(d, 'IGNORED.md'), /^- teams\|lunchclub\|\* \{ignored-date: 2026-10-12; reason: personal\}$/m);
  // a reason never breaks the braces
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'mail|Weekly digest', reason: 'noise; {automated}' }]).json.ignored, 1);
  assert.match(read(d, 'IGNORED.md'), /^- mail\|Weekly digest \{ignored-date: 2026-10-12; reason: noise, ,automated,\}$/m);
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'mail|Weekly digest' }]).json.ignored, 0, 'read back as ignored');
});

test('add and ignore create a missing INBOX.md or IGNORED.md with the starter file\'s header', () => {
  const header = (t) => t.split(/\r?\n/).slice(0, t.split(/\r?\n/).findIndex(l => !l.trim())).join('\n');
  const starter = (f) => header(fs.readFileSync(path.join(REPO, 'new_discerny_repo', f), 'utf8'));
  const d = folder();
  fs.rmSync(path.join(d, 'INBOX.md'));
  fs.rmSync(path.join(d, 'IGNORED.md'));
  assert.equal(run(d, ['add', 'outlook-mail'], [draft()]).code, 0);
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'mail|Bake-off Friday sign-up', reason: 'social' }]).code, 0);
  assert.equal(header(read(d, 'INBOX.md')), starter('INBOX.md'));
  assert.equal(header(read(d, 'IGNORED.md')), starter('IGNORED.md'));
});

test('state: day windows from the cursor minus overlap, ask window, horizon and backfill (E9, E17)', () => {
  const d = folder();
  const s = run(d, ['state', 'outlook-mail']).json;
  assert.equal(s.kind, 'stream');
  assert.equal(s.windows[0].after, '2026-10-08T13:05:41Z');
  assert.equal(s.windows.at(-1).before, NOW);
  assert.deepEqual(s.ask_window, { after: '2026-10-07T21:14:03Z', before: '2026-10-11T15:00:00Z' });
  assert.equal(s.user.name, 'Imogen Hartley');
  assert.equal(s['priority-people'][0].name, 'Oliver Pemberton');
  assert.equal(s['page-cap'], 10);
  assert.deepEqual(s.user.emails, ['imogen.hartley@pennywhistle.example']);
  run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T13:05:41Z']);
  assert.equal(run(d, ['state', 'outlook-mail']).json.windows[0].after, '2026-10-10T11:05:41Z');
  const h = run(d, ['state', 'outlook-calendar']).json;
  assert.equal(h.kind, 'horizon');
  assert.deepEqual(h.window, { after: '2026-10-08T21:18:02Z', before: '2026-10-26T15:00:00Z' });
  run(d, ['commit', 'teams-chat', 'gap-utc=2026-09-28T00:00:00Z/2026-09-30T10:46:00Z']);
  const b = run(d, ['state', 'teams-chat']).json;
  assert.equal(b.mode, 'backfill');
  assert.equal(b.windows.length, 3);
  assert.equal(b.ask_window, undefined);
  run(d, ['commit', 'teams-chat', 'gap-utc=']);
  assert.doesNotMatch(read(d, 'FEEDS.md'), /gap-utc:/);
  const none = run(d, ['state', 'gmail']);
  assert.equal(none.code, 2);
});

test('state hands out the ask window as day-long ask windows, oldest first, so an ask pass can finish one day at a time', () => {
  const s = run(folder(), ['state', 'outlook-mail']).json;
  assert.deepEqual(s.ask_windows, [
    { after: '2026-10-07T21:14:03Z', before: '2026-10-08T21:14:03Z' },
    { after: '2026-10-08T21:14:03Z', before: '2026-10-09T21:14:03Z' },
    { after: '2026-10-09T21:14:03Z', before: '2026-10-10T21:14:03Z' },
    { after: '2026-10-10T21:14:03Z', before: '2026-10-11T15:00:00Z' },
  ]);
});

test('state hands out the day a Run found too big as hour-long windows, and the days either side a day long', () => {
  const d = folder();
  assert.equal(run(d, tooBig).code, 0);
  const w = run(d, ['state', 'outlook-mail'], undefined, '2026-10-12T18:00:00Z').json.windows;
  assert.equal(w.length, 27);
  assert.deepEqual(w[0], { after: '2026-10-10T11:05:41Z', before: '2026-10-10T13:05:41Z' });
  assert.deepEqual(w[1], { after: '2026-10-10T13:05:41Z', before: '2026-10-10T14:05:41Z' });
  assert.deepEqual(w[24], { after: '2026-10-11T12:05:41Z', before: '2026-10-11T13:05:41Z' });
  assert.deepEqual(w[25], { after: '2026-10-11T13:05:41Z', before: '2026-10-12T13:05:41Z' });
  assert.deepEqual(w[26], { after: '2026-10-12T13:05:41Z', before: '2026-10-12T18:00:00Z' });
});

test('commit takes the end of an hour in the split day as a Read-till, keeps split while inside that day, and drops it once past', () => {
  const d = folder();
  assert.equal(run(d, tooBig).code, 0);
  const later = '2026-10-12T18:00:00Z';
  const inside = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T18:05:41Z', `last-run-utc=${later}`]);
  assert.equal(inside.code, 0, inside.out);
  assert.match(read(d, 'FEEDS.md'), /- split-utc: 2026-10-10T13:05:41Z/);
  const past = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-11T13:05:41Z', `last-run-utc=${later}`]);
  assert.equal(past.code, 0, past.out);
  assert.doesNotMatch(read(d, 'FEEDS.md'), /split-utc:/);
});

test('commit creates a block and replaces list keys with a value', () => {
  const d = folder();
  run(d, ['commit', 'gmail', 'read-till-utc=2026-10-05T00:00:00Z', 'overlap-duration=PT2H']);
  run(d, ['commit', 'teams-chat', 'exclude-chat=19:lunch-club', 'last-result=fetched 3, inbox +1']);
  const t = read(d, 'FEEDS.md');
  assert.match(t, /## gmail\n- read-till-utc: 2026-10-05T00:00:00Z\n- overlap-duration: PT2H/);
  assert.match(t, /- exclude-chat: 19:lunch-club\n- exclude-text/);
  assert.match(t, /- last-result: fetched 3, inbox \+1/);
});

test('commit refuses a key that is not written with hyphens, naming the key it should be, and writes nothing', () => {
  const d = folder(), before = read(d, 'FEEDS.md');
  const r = run(d, ['commit', 'outlook-mail', 'last_run_utc=2026-10-12T15:00:00Z']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /last_run_utc is not a FEEDS\.md key[^"]*last-run-utc/);
  assert.equal(read(d, 'FEEDS.md'), before);
});

// The Example's outlook-mail Run at NOW reads from 8 Oct 13:05:41 (the Read-till less 2 hours) in five windows:
// four a day long, then 12 Oct 13:05:41 to 15:00. Its ask window runs from 7 Oct 21:14:03 to 11 Oct 15:00.
test('commit after a Run reports a feed caught up when its Read-till and ask cursor reach the ends of their windows', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', `read-till-utc=${NOW}`, 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 0, report: 'outlook-mail: caught up' });
});

test('commit after a Run that stopped one window short reports one day still to read', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-12T13:05:41Z', 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 1, report: 'outlook-mail: 1 day still to read, run again' });
});

test('commit after a Run that read two of its five windows reports three days still to read', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T13:05:41Z', 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 3, report: 'outlook-mail: 3 days still to read, run again' });
});

test('commit refuses a Read-till that is not the end of one of the Run\'s windows with exit 1, names the ends, and writes nothing', () => {
  const d = folder();
  const before = read(d, 'FEEDS.md');
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-11T09:30:00Z', `last-run-utc=${NOW}`, 'last-result=fetched 40']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /read-till-utc 2026-10-11T09:30:00Z/);
  assert.match(r.json.error, /2026-10-09T13:05:41Z, 2026-10-10T13:05:41Z, 2026-10-11T13:05:41Z, 2026-10-12T13:05:41Z, 2026-10-12T15:00:00Z/);
  assert.equal(read(d, 'FEEDS.md'), before);
});

test('commit takes the Read-till a feed already has, from a Run that spent page-cap inside its first window', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-08T15:05:41Z', 'split-utc=2026-10-08T13:05:41Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'FEEDS.md'), /- read-till-utc: 2026-10-08T15:05:41Z[^]*- split-utc: 2026-10-08T13:05:41Z/);
});

test('commit takes any Read-till when it is not a Run\'s: a start set with no last-run, or a feed\'s first', () => {
  const d = folder();
  assert.equal(run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-11T09:30:00Z']).code, 0);
  assert.match(read(d, 'FEEDS.md'), /- read-till-utc: 2026-10-11T09:30:00Z/);
  const first = run(d, ['commit', 'gmail', 'read-till-utc=2026-10-11T09:30:00Z', `last-run-utc=${NOW}`]);
  assert.equal(first.code, 0, first.out);
  assert.match(read(d, 'FEEDS.md'), /## gmail\r?\n- read-till-utc: 2026-10-11T09:30:00Z/);
});

test('commit counts asks still to check only from waiting-max-age before the Run, since older ones have aged out', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', `read-till-utc=${NOW}`, 'waiting-checked-till-utc=2026-09-01T00:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 20, report: 'outlook-mail: 20 days still to read, run again' });
});

test('commit after a Run that left an ask unclassified on 9 Oct reports the days of asks still to check, though its Read-till caught up', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', `read-till-utc=${NOW}`, 'waiting-checked-till-utc=2026-10-09T09:59:59Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 3, report: 'outlook-mail: 3 days still to read, run again' });
});

test('ref adds a feed key after the others, once', () => {
  const d = folder();
  assert.equal(run(d, ['ref', 'T-0012', 'mail|QP-08 rev F rollout']).code, 0);
  assert.match(read(d, 'TASKS.md'), /feed-key: teams\|19:c40e9a\|\d+\n {2}- feed-key: mail\|QP-08 rev F rollout\n/);
  const tasks = read(d, 'TASKS.md'), again = run(d, ['ref', 'T-0012', 'mail|QP-08 rev F rollout']);
  assert.equal(again.json.unchanged, true);
  assert.equal(read(d, 'TASKS.md'), tasks);
  assert.equal(run(d, ['ref', 'P-0003', 'mail|x']).code, 1);
});

test('note is no longer a command, and apply_task_updates is gone from the state', () => {
  const d = folder();
  assert.equal(run(d, ['note', 'T-0028', 'Print order moved']).code, 1);
  assert.equal('apply_task_updates' in run(d, ['state', 'outlook-mail']).json, false);
});

test('comment appends a stamped Comment after the item\'s others, before its sub-tasks, and keeps every other line', () => {
  const d = folder(), before = read(d, 'TASKS.md');
  const r = run(d, ['comment', 'T-0001', '--author', 'email', '--to-acknowledge', 'Meera replied on 12 Oct: the fixture passed.']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json, { id: 'T-0001', author: 'email', 'added-datetime': '2026-10-12 16:00', acknowledge: true, file: 'TASKS.md' });
  const tasks = read(d, 'TASKS.md');
  assert.match(tasks, /    Ask Meera whether[^\n]*\n  - comment: \{added-datetime: 2026-10-12 16:00; author: email; acknowledged: no\}\n    Meera replied on 12 Oct: the fixture passed\.\n  - \[x\] Root cause analysis signed off\n/);
  const added = '  - comment: {added-datetime: 2026-10-12 16:00; author: email; acknowledged: no}\n    Meera replied on 12 Oct: the fixture passed.\n';
  assert.equal(tasks.replace(added, ''), before);
  // One that needs no acknowledging, and one on a Record, which goes after its Description and links.
  run(d, ['comment', 'T-0001', '--author', 'email', 'You replied on 12 Oct.']);
  assert.match(read(d, 'TASKS.md'), /the fixture passed\.\n  - comment: \{added-datetime: 2026-10-12 16:00; author: email\}\n    You replied on 12 Oct\.\n  - \[x\]/);
  assert.equal(run(d, ['comment', 'PRJ-0001', '--author', 'agent', 'Go/no-go moved to 30 Oct.']).code, 0);
  assert.match(read(d, 'PROJECTS.md'), /EN71-Test-Plan\.xlsx\)\n  - comment: \{added-datetime: 2026-10-12 16:00; author: agent\}\n    Go\/no-go moved to 30 Oct\.\n- Proscenium/);
  assert.equal(run(d, ['check']).code, 0);
});

test('comment refuses a missing author, the user\'s word, a word that isn\'t one, and an ID that isn\'t there', () => {
  const d = folder(), before = snapshot(d);
  for (const args of [['T-0001', 'Text'], ['T-0001', '--author', 'user', 'Text'], ['T-0001', '--author', 'Outlook Mail', 'Text'],
    ['T-0001', '--author', 'email'], ['T-0999', '--author', 'email', 'Text'], ['X-1', '--author', 'email', 'Text']]) {
    assert.equal(run(d, ['comment', ...args]).code, 1, args.join(' '));
  }
  assert.deepEqual(snapshot(d), before);
});

test('a first name finds the one person who has it, and no one when two do, on its own and as an ask\'s recipient', () => {
  const d = folder();
  assert.equal(run(d, ['who', 'Gus']).json.name, 'Gus Whitfield');
  const ask = [{ key: 'g', scheme: 'teams', pass: 'ask', chat: '19:gus-imogen_cd34ef@unq.gbl.spaces', message: '1759914000000', 'recipient-name': 'Gus' }];
  assert.equal(run(d, ['match'], ask).json[0].who, 'Gus Whitfield');
  fs.appendFileSync(path.join(d, 'PEOPLE.md'), '- Gus Ortega {id: P-0099; company: Feltcraft}\n');
  assert.equal(run(d, ['who', 'Gus']).json.name, null);
  assert.equal(run(d, ['match'], ask).json[0].who, null);
});

test('who and log', () => {
  const d = folder();
  assert.equal(run(d, ['who', 'ihartley']).json.name, 'Imogen Hartley');
  assert.equal(run(d, ['who', 'MEERA.ILANGOVAN@pennywhistle.example']).json.name, 'Meera Ilangovan');
  run(d, ['log'], 'outlook-mail · fetched 3 · inbox +1');
  assert.match(read(d, 'REFRESH-LOG.md'), /## 2026-10-12 16:00\n\noutlook-mail · fetched 3/);
});

test('--input gives a command its JSON as an argument, the same as stdin, and is read instead of stdin', () => {
  const d = folder();
  const cands = [{ key: 'E21', scheme: 'mail', subject: 'SCAR-031 – colour variation in Russet felt, lot RF-2207' }];
  const piped = run(d, ['match'], cands);
  const arg = run(d, ['match', '--input', JSON.stringify(cands, null, 2)], 'not JSON at all');
  assert.equal(arg.code, 0, arg.out);
  assert.deepEqual(arg.json, piped.json);
  assert.match(JSON.stringify(arg.json[0]), /T-0007/);
  const m = run(d, ['events', 'outlook-calendar', '--input', JSON.stringify([event()])]);
  assert.equal(m.code, 0, m.out);
  assert.equal(m.json.added[0].title, 'Calibration review');
});

test('--input gives log its report as an argument', () => {
  const d = folder();
  const r = run(d, ['log', '--input', "calendar · fetched 4 · O'Brien's 1:1 – moved"]);
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'REFRESH-LOG.md'), /calendar · fetched 4 · O'Brien's 1:1 – moved/);
});

test('an empty or broken --input names --input, not stdin', () => {
  const d = folder();
  const empty = run(d, ['match', '--input', '  ']);
  assert.equal(empty.code, 1);
  assert.match(empty.json.error, /--input/);
  const bad = run(d, ['match', '--input', '[{key: E21}]']);
  assert.equal(bad.code, 1);
  assert.match(bad.json.error, /--input is not valid JSON/);
  assert.match(run(d, ['log', '--input', '']).json.error, /--input/);
});

test('migrate is no longer a command', () => {
  const r = run(folder(), ['migrate']);
  assert.notEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /migrate/);
});

test('add takes lists as arrays or comma-separated strings, and has a dry run', () => {
  const d = folder();
  const dry = run(d, ['add', 'outlook-mail', '--dry-run'], [draft({ tags: 'Supplier Quality, Document Control', description: 'One line.\nAnother.' })]);
  assert.match(dry.json.would_add[0], /\n  - description: One line\.\n    Another\.\n  - feed-key: mail\|Sampling plan$/);
  assert.equal(run(d, ['add', 'outlook-mail', '--dry-run'], [draft({ notes: ['Old style.'] })]).code, 1);
  assert.match(dry.json.would_add[0], /tags: Supplier Quality, Document Control/);
  assert.doesNotMatch(read(d, 'INBOX.md'), /Review the supplier sampling plan/);
  const r = run(d, ['add', 'outlook-mail'], [draft({ tags: ['Supplier Quality', 'Document Control'], projects: 'PRJ-0001' })]);
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'INBOX.md'), /projects: PRJ-0001; tags: Supplier Quality, Document Control/);
});

