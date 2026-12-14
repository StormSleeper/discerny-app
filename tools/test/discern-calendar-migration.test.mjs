// Tests for tools/discern.mjs: the calendar Migration. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-calendar-migration.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  REPO, DATA, CORE_FILE, committed, pinned, upgraded, folder, run, read, snapshot, event, calendar, tracked,
  meeting, focus, block, script, rel, LOG, inferred, m, CALENDAR_SCRIPT, migrateCalendar, beforeCalendar,
  afterCalendar, WAS, checked, RICH, stoppedAnywhere, beforeItsCalendar, EV,
} from './discern-setup.mjs';

test('the calendar Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(CALENDAR_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the calendar Migration makes an Event of every dated Meeting, one over 30 days past in the archive, with what it can keep', () => {
  const { d, f } = afterCalendar(RICH);
  assert.deepEqual(f('CALENDAR.md'), [
    '- EV-0001 Board review {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled; people-involved: Cy Dunn, Ben Cole; projects: PRJ-0001; feed: outlook-calendar; kept: this}',
    '  - origin: Email "Board"', '  - description: Bring the pack.', '    And the minutes.', '  - link: [Pack](drafts/EV-0001-pack.md)', '  - feed-key: cal|2026-10-20|board review', '  - feed-key: calid|AAA',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-10-19 09:00; to: 2026-10-20 10:00}', '    Moved in the calendar.', ...WAS('T-0001'),
    '- EV-0002 Supplier call {kind: meeting; start-date: 2026-10-15; status: scheduled; people-involved: Cy Dunn}', ...WAS('T-0010'),
    '- EV-0003 Kick-off {kind: meeting; start-date: 2026-09-12; status: scheduled; people-involved: Cy Dunn}', '  - feed-key: cal|2026-09-12|kick-off', ...WAS('T-0020')]);
  assert.deepEqual(f('CALENDAR-ARCHIVE.md'), ['- EV-0004 Old kick-off {kind: meeting; start-datetime: 2026-09-11 11:00; status: scheduled}', ...WAS('T-0021')]);
  // written as the app writes it, under the header the app uses
  const C = new Function(`${fs.readFileSync(CORE_FILE, 'utf8')};return {evParse, evSerialize, CAL_HEAD, CAL_ARCHIVE_HEAD};`)();
  [['CALENDAR.md', C.CAL_HEAD], ['CALENDAR-ARCHIVE.md', C.CAL_ARCHIVE_HEAD]].forEach(([n, head]) => {
    assert.deepEqual(C.evParse(read(d, n)).pre, head.map(l => l.replace('next-id: 1', 'next-id: 5')));
    assert.equal(C.evSerialize(C.evParse(read(d, n))), read(d, n));
  });
  checked(d);
});

test('the calendar Migration gives a Meeting\'s sub-tasks to a Task that prepares it: a Proposal for a Proposal, a done Task once it is done', () => {
  const { d, f } = afterCalendar(RICH);
  assert.deepEqual(f('TASKS.md'), [
    '- [ ] T-0090 Prepare for Board review {type: task; projects: PRJ-0001; urgency: soon; priority: high; due-date: 2026-10-20; due-time: 10:00}', '  - origin: Sub-tasks of T-0001, the meeting "Board review"', '  - [x] Book the room', '  - [ ] Print the pack',
    '- [ ] T-0002 Write the pack {type: task; urgency: soon}', '- [ ] T-0003 Act on it {type: task; urgency: later; dependencies: T-0002}',
    '- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', '  - feed-key: cal|2026-10-20|board review|prep',
    '- [ ] T-0005 Some day catch-up {type: task; people-involved: Cy Dunn; urgency: later}', '  - [ ] Pick a day']);
  assert.match(read(d, 'TASKS.md'), /^<!-- next-id: 93 -->$/m);
  assert.deepEqual(f('INBOX.md').slice(0, 6), [
    '- [ ] T-0091 Prepare for Supplier call {type: task; urgency: soon; priority: medium; due-date: 2026-10-15; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-mail}',
    '  - origin: Sub-tasks of T-0010, the meeting "Supplier call"', '  - [ ] Read the quote', '- [ ] T-0011 Get ready for the board {type: task; urgency: soon; interaction: none}', '  - feed-key: cal|2026-10-20|Board review|prep',
    '- [ ] T-0012 Prepare for Supplier call {type: task; urgency: soon; interaction: none}']);
  assert.deepEqual(f('DONE.md'), ['- [x] T-0092 Prepare for Kick-off {type: task; urgency: soon; priority: medium; due-date: 2026-09-12; done-date: 2026-09-12}', '  - origin: Sub-tasks of T-0020, the meeting "Kick-off"', '  - [x] Slides',
    '- [x] T-0022 Prepare for Kick-off {type: task; done-date: 2026-09-10}', '  - feed-key: cal|2026-09-12|kick-off']);
  const only = afterCalendar({ tasks: ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', '  - [x] Ask'], next: 2 });
  assert.ok(only.none('TASKS.md'));
  assert.deepEqual(only.f('DONE.md'), ['- [x] T-0002 Prepare for Chat {type: task; due-date: 2026-10-20; done-date: 2026-10-12}', '  - origin: Sub-tasks of T-0001, the meeting "Chat"', '  - [x] Ask']);
  assert.deepEqual(only.f('RELATIONSHIPS.md'), ['- T-0002 -> EV-0001 {kind: prepares}']);
  checked(only.d);
});

test('the calendar Migration names the Event wherever a line named the Meeting, and leaves the IDs in prose', () => {
  const { d, f } = afterCalendar(RICH);
  assert.deepEqual(f('RELATIONSHIPS.md'), ['- T-0004 -> EV-0001 {kind: prepares}', '- EV-0003 ~ T-0002 {kind: related}', '- EV-0001 -> SYS-0001 {kind: concerns}', '- T-0002 ~ T-0004 {kind: related}',
    '- T-0022 -> EV-0003 {kind: prepares}', '- EV-0001 ~ T-0002 {kind: related}', '- EV-0001 ~ T-0005 {kind: related}', '- EV-0001 ~ T-0003 {kind: related}', '- T-0090 -> EV-0001 {kind: prepares}', '- T-0092 -> EV-0003 {kind: prepares}']);
  assert.deepEqual(f('INBOX.md').slice(6), ['## Changes', '- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: Prep.',
    '- Relate T-0002 and EV-0002 {kind: related; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Same.', '- Add Ben Cole (P-0002) to the people involved in EV-0002 {feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Copied.',
    '- New person Eli Fox {email: e@x.example; items: T-0002, EV-0001; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Wrote.',
    '- Relate T-0091 and EV-0002 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-15}', '  - why: It holds what were the meeting\'s sub-tasks.']);
  assert.deepEqual(f('ASK-AGENT.md'), ['- EV-0001 {requested-datetime: 2026-10-12 09:00}', '    Is T-0001 on?', '- T-0002 {requested-datetime: 2026-10-12 09:00}', '    Yes?']);
  assert.deepEqual(f('ASK-AGENT-LOG.md'), ['- EV-0001 {requested-datetime: 2026-10-10 09:00; actioned-datetime: 2026-10-10 10:00}', '  - request: Draft it for T-0001', '  - result: Wrote drafts/EV-0001-pack.md (not sent)']);
  assert.deepEqual(f('IGNORED.md'), ['- rel|EV-0001|EV-0003 {ignored-date: 2026-10-01}', '- mail|x {ignored-date: 2026-10-01; reason: deleted by user (T-0001)}']);
  assert.deepEqual(f('INTERACTIONS.md'), ['- 2026-10-01 P-0002 message EV-0001', '- 2026-09-12 P-0003 done EV-0004 {inferred: yes}', '- 2026-10-01 P-0002 comment T-0002']);
  assert.deepEqual(fs.readdirSync(path.join(d, 'drafts')).sort(), ['EV-0001-pack.md', 'T-0002-x.md']);
  assert.equal(read(d, 'drafts/EV-0001-pack.md'), '# Draft\n\n- For: EV-0001 (Board)\n\nSee T-0001.');
  assert.match(read(d, 'RELATIONSHIPS.md'), /\(concerns, owns, uses, prepares\)/);
});

test('the calendar Migration lists what an Event has no place for, the Meetings no calendar run has seen, and the Meetings that became Tasks', () => {
  const { out } = afterCalendar(RICH);
  assert.match(out, /^ {2}EV-0001 Board review: status waiting; tags Money; priority high; urgency soon$/m);
  assert.match(out, /^ {2}EV-0002 Supplier call: urgency soon$/m, 'medium is what every Meeting from the calendar had');
  assert.match(out, /^Never seen in your calendar, .*\n {2}EV-0002 Supplier call\n {2}EV-0003 Kick-off\n {2}EV-0004 Old kick-off$/m);
  assert.match(out, /^ {2}T-0005 Some day catch-up: a Meeting with no date, so now a Task$/m);
});

test('the calendar Migration makes the "Cancelled: " title the status, and a change of date or time one of the start', () => {
  const c = (at, f, from, to, more = '') => `  - comment: {added-datetime: 2026-10-${at} 09:00; author: calendar; changed: ${f}; from: ${from}; to: ${to}${more}}`.replace('from: ;', 'from:;');
  const { f, out } = afterCalendar({ tasks: ['- [ ] T-0001 Cancelled: Lunch {type: meeting; due-date: 2026-10-21; due-time: 12:30}', c('01', 'due-date', '2026-10-14', '2026-10-21'), '    A week on.', c('02', 'due-time', '12:00', '12:30'), '    Later.',
    c('03', 'status', '', 'waiting', '; acknowledged: no'), '    Waits.', c('04', 'people-involved', '', 'Cy Dunn', '; acknowledged: no'), '    Cy too.', '  - comment: {added-datetime: 2026-10-05 09:00; author: email; acknowledged: no; suggests: done; sender: P-0002}', '    It is off.'] });
  assert.deepEqual(f('CALENDAR.md').slice(0, -2), ['- EV-0001 Lunch {kind: meeting; start-datetime: 2026-10-21 12:30; status: cancelled}',
    '  - comment: {added-datetime: 2026-10-01 09:00; author: calendar; changed: start-date; from: 2026-10-14; to: 2026-10-21}', '    A week on.',
    '  - comment: {added-datetime: 2026-10-02 09:00; author: calendar; changed: start-datetime; from: 2026-10-21 12:00; to: 2026-10-21 12:30}', '    Later.',
    '  - comment: {added-datetime: 2026-10-03 09:00; author: calendar; acknowledged: no}', '    Waits.', '  - comment: {added-datetime: 2026-10-04 09:00; author: calendar; changed: people-involved; from:; to: Cy Dunn; acknowledged: no}', '    Cy too.',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: email; acknowledged: no; sender: P-0002}', '    It is off.']);
  assert.match(out, /EV-0001 has 1 Comment that changed a field an Event doesn't have/);
});

test('the calendar Migration asks once about what a prep Proposal prepares, and keeps a No to relating the two', () => {
  const meeting = ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', '  - feed-key: cal|2026-10-20|chat'], key = '  - feed-key: cal|2026-10-20|chat|prep';
  const prep = afterCalendar({ tasks: meeting, inbox: ['- [ ] T-0002 Read up {type: task}', key] });
  assert.deepEqual(prep.f('INBOX.md').slice(2), ['## Changes', '- Relate T-0002 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.']);
  const no = afterCalendar({ tasks: [...meeting, '- [ ] T-0002 Read up {type: task}', key], ignored: ['- rel|T-0001|T-0002 {ignored-date: 2026-10-01}'] });
  assert.ok(no.none('RELATIONSHIPS.md'));
  assert.match(no.out, /T-0002 prepares for EV-0001 by its feed key, but you said No/);
  const open = afterCalendar({ tasks: [...meeting, '- [ ] T-0002 Read up {type: task; dependencies: T-0001}', key], changes: ['- Relate T-0002 and T-0001 {kind: related; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: Prep.'] });
  assert.deepEqual(open.f('RELATIONSHIPS.md'), ['- T-0002 -> EV-0001 {kind: prepares}']);
  assert.doesNotMatch(read(open.d, 'INBOX.md'), /Changes|Relate/, 'a question already answered is not asked');
  assert.equal(open.f('TASKS.md')[0], '- [ ] T-0002 Read up {type: task}');
  [prep, no, open].forEach(x => checked(x.d));
});

test('the calendar Migration has a calendar feed look 14 days ahead and stop excluding focus blocks', () => {
  const feeds = (...ls) => afterCalendar({ feeds: ['## outlook-mail', '- exclude-subject: (?i)focus', '', '## outlook-calendar', ...ls] });
  const block = (r) => read(r.d, 'FEEDS.md').split('## outlook-calendar\n')[1].trim().split('\n');
  const a = feeds('- lookahead-duration: P7D', '- exclude-subject:', '  - (?i)^focus time', '  - (?i)fellowship', '- invite-check-cap: 6');
  assert.deepEqual(block(a), ['- lookahead-duration: P14D', '- exclude-subject:', '  - (?i)fellowship', '- invite-check-cap: 6']);
  assert.match(a.out, /no longer excludes "\(\?i\)\^focus time", which would keep focus blocks out of the calendar\. Whatever else it kept out will now come in too$/m);
  assert.match(read(a.d, 'FEEDS.md'), /## outlook-mail\n- exclude-subject: \(\?i\)focus\n/, 'a mail feed keeps its own');
  assert.deepEqual(block(feeds('- lookahead-duration: P3W', '- exclude-subject:', '  - ^PREP', '- surface-only-if-tracked: true')), ['- lookahead-duration: P3W', '- surface-only-if-tracked: true']);
  assert.deepEqual(block(feeds('- kind: horizon', '- exclude-subject: fellowship, focus')), ['- kind: horizon', '- exclude-subject: fellowship']);
  const many = feeds('- lookahead-duration: P14D', '- exclude-subject: ^focus, ^(prep|yoga), fellowship');
  assert.match(many.out, /no longer excludes "\^focus" or "\^\(prep\|yoga\)", which would keep focus blocks out of the calendar\. Whatever else they kept out will now come in too$/m);
});

test('the calendar Migration gives a Meeting the calendar feed that saw it: the only one, or outlook-calendar among several', () => {
  const tasks = ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', '  - feed-key: calid|A', '- [ ] T-0002 Typed in {type: meeting; due-date: 2026-10-21}'];
  const of = (...names) => afterCalendar({ tasks, feeds: names.flatMap(n => [`## ${n}`, '- kind: horizon', '']) });
  const first = r => r.f('CALENDAR.md')[0], never = r => /^Never seen in your calendar, .*\n((?: {2}.*\n)+)/m.exec(r.out)[1];
  for (const r of [of('holidays'), of('outlook-calendar', 'holidays'), of('holidays', 'outlook-calendar')]) {
    assert.match(first(r), /; feed: (holidays|outlook-calendar)\}$/);
    assert.equal(never(r), '  EV-0002 Typed in\n');
  }
  assert.match(first(of('holidays', 'outlook-calendar')), /feed: outlook-calendar/);
  // with no telling which, no calendar run will cancel it and the user can delete it, so it is listed too
  for (const r of [of('holidays', 'rota'), of()]) {
    assert.equal(first(r), '- EV-0001 Chat {kind: meeting; start-date: 2026-10-20; status: scheduled}');
    assert.equal(never(r), '  EV-0001 Chat\n  EV-0002 Typed in\n');
  }
});

test('the calendar Migration previews and changes nothing; --write keeps line endings; again, it changes nothing', () => {
  const d = beforeCalendar({ ...RICH, eol: '\r\n' }), before = snapshot(d), p = migrateCalendar(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^Would change:\nCALENDAR\.md\n/);
  assert.deepEqual(snapshot(d), before);
  const w = migrateCalendar(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.equal(w.stdout.replace('Changed:', 'Would change:'), p.stdout);
  const lf = afterCalendar(RICH).d;
  for (const f of ['CALENDAR.md', 'CALENDAR-ARCHIVE.md', 'TASKS.md', 'INBOX.md', 'DONE.md', 'RELATIONSHIPS.md', 'FEEDS.md', 'drafts/EV-0001-pack.md']) {
    assert.doesNotMatch(read(d, f), /[^\r]\n/, f);
    assert.equal(read(d, f).replace(/\r/g, ''), read(lf, f), f);
  }
  const after = snapshot(d), again = migrateCalendar(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('the calendar Migration makes the calendar files as they start, in a folder with no Meetings', () => {
  const d = beforeCalendar({ tasks: ['- [ ] T-0001 A task {type: task}'], feeds: [] });
  assert.equal(migrateCalendar(d, '--write').status, 0);
  for (const f of ['CALENDAR.md', 'CALENDAR-ARCHIVE.md']) assert.equal(read(d, f), fs.readFileSync(path.join(REPO, 'new_discerny_repo', f), 'utf8').replace(/\r/g, ''), f);
});

test('the calendar Migration has INTERACTIONS.md say that a line can name an Event, in a folder with no Meeting too', () => {
  const d = beforeCalendar({ tasks: ['- [ ] T-0001 A task {type: task}'], inter: ['- 2026-10-01 P-0002 message T-0001'] });
  const old = fs.readFileSync(path.join(REPO, 'new_discerny_repo', 'INTERACTIONS.md'), 'utf8').replace(/\r/g, '').replace('<T-#### or EV-####>', 'T-####');
  assert.match(old, /<kind> T-####/);
  fs.writeFileSync(path.join(d, 'INTERACTIONS.md'), old + '- 2026-10-01 P-0002 message T-0001\n');
  const w = migrateCalendar(d, '--write');
  assert.match(w.stdout, /INTERACTIONS\.md\n  header comment names Events/);
  assert.equal(read(d, 'INTERACTIONS.md'), fs.readFileSync(path.join(REPO, 'new_discerny_repo', 'INTERACTIONS.md'), 'utf8').replace(/\r/g, '') + '- 2026-10-01 P-0002 message T-0001\n');
  assert.match(migrateCalendar(d, '--write').stdout, /^Nothing to change/);
});

test('the calendar Migration picks up where it was stopped, after any file, to the same end', () => {
  const start = beforeCalendar(RICH), end = afterCalendar(RICH).d, order = migrateCalendar(start).stdout.split('\n').filter(l => /^\S+\.md$/.test(l));
  assert.ok(order.length > 10, order.join());
  assert.deepEqual([order[0], order.at(-1)], ['CALENDAR.md', 'TASKS.md']);
  const all = (d) => Object.fromEntries(fs.readdirSync(d, { recursive: true }).filter(f => /\.md$/.test(f)).map(f => [f.replaceAll(path.sep, '/'), read(d, f)]));
  for (let n = 1; n < order.length; n++) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-'));
    fs.cpSync(start, d, { recursive: true });
    order.slice(0, n).forEach(f => {
      const to = f.replace('T-0001', 'EV-0001');
      if (to !== f) fs.rmSync(path.join(d, f));
      fs.copyFileSync(path.join(end, to), path.join(d, to));
    });
    const w = migrateCalendar(d, '--write');
    assert.equal(w.status, 0, w.stderr);
    assert.deepEqual(all(d), all(end), `stopped after ${order[n - 1]}`);
  }
});

test('the calendar Migration makes one Event of a Meeting that is the same in two files, and removes both', () => {
  const copy = ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20; urgency: soon}', '  - description: The same', '  - [ ] Read up'], other = '- [ ] T-0002 Write it {type: task}';
  for (const [where, x] of [['TASKS.md and INBOX.md', { tasks: [...copy, other], inbox: copy }], ['TASKS.md and DONE.md', { tasks: [...copy, other], done: copy }], ['INBOX.md and DONE.md', { tasks: [other], inbox: copy, done: copy }], ['TASKS.md', { tasks: [...copy, other, ...copy] }]]) {
    const r = afterCalendar(x), all = ['TASKS.md', 'INBOX.md', 'DONE.md'].map(f => read(r.d, f)).join('\n');
    assert.deepEqual(r.f('CALENDAR.md'), ['- EV-0001 Chat {kind: meeting; start-date: 2026-10-20; status: scheduled}', '  - description: The same', ...WAS('T-0001')], where);
    assert.ok(r.out.includes(`EV-0001 Chat, 2026-10-20, was T-0001 in ${where}\n`), r.out);
    assert.doesNotMatch(all, /^- \[.\] T-0001 /m, where);
    assert.equal(all.match(/Prepare for Chat/g).length, 1, where);
    checked(r.d);
    stoppedAnywhere(x);
  }
  // one with no date stays an Item, once
  const none = ['- [ ] T-0001 Chat {type: meeting; urgency: soon}'], x = { tasks: none, inbox: none, done: none }, r = afterCalendar(x);
  assert.deepEqual([r.f('TASKS.md'), r.none('INBOX.md'), r.none('DONE.md')], [['- [ ] T-0001 Chat {type: task; urgency: soon}'], true, true]);
  checked(r.d);
  stoppedAnywhere(x);
});

test('the calendar Migration stops, in the preview too, when a Meeting\'s ID is in two files that differ, naming the ID and the files', () => {
  const m = '- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', x = '- [ ] T-0002 Call {type: meeting; due-date: 2026-10-21}';
  for (const [where, more] of [
    [/T-0001 is in TASKS\.md and DONE\.md/, { tasks: [m, x], done: [m.replace('[ ]', '[x]').replace('}', '; done-date: 2026-10-20}')] }],
    [/T-0001 is in TASKS\.md and INBOX\.md/, { tasks: [m, x], inbox: [m, '  - description: More'] }],
    [/T-0001 is in INBOX\.md and DONE\.md/, { tasks: [x], inbox: [m], done: ['- [x] T-0001 Chat {type: task; done-date: 2026-10-01}'] }],
    [/T-0001 is in TASKS\.md twice/, { tasks: [m, m.replace('Chat', 'Chats')] }],
  ]) {
    const d = beforeCalendar(more), before = snapshot(d);
    for (const args of [[], ['--write']]) {
      const r = migrateCalendar(d, ...args);
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stderr, where);
      assert.doesNotMatch(r.stderr, /T-0002/);
      assert.deepEqual(snapshot(d), before);
    }
  }
  // two Items that share an ID and are no Meeting are not its business, and each keeps its own dependencies
  const two = afterCalendar({ tasks: [m, '- [ ] T-0003 Write it {type: task; dependencies: T-0001, T-0004}', '- [ ] T-0004 Read it {type: task}'], inbox: ['- [ ] T-0003 Write it up {type: task; dependencies: T-0004}'] });
  assert.equal(two.f('TASKS.md')[0], '- [ ] T-0003 Write it {type: task; dependencies: T-0004}');
  assert.equal(two.f('INBOX.md')[0], '- [ ] T-0003 Write it up {type: task; dependencies: T-0004}');
  const one = afterCalendar({ tasks: [m, '- [ ] T-0003 Write it {type: task; dependencies: T-0001}', '- [ ] T-0004 Read it {type: task}'], inbox: ['- [ ] T-0003 Write it up {type: task; dependencies: T-0004}'] });
  assert.equal(one.f('TASKS.md')[0], '- [ ] T-0003 Write it {type: task}');
  assert.equal(one.f('INBOX.md')[0], '- [ ] T-0003 Write it up {type: task; dependencies: T-0004}');
});

test('the calendar Migration numbers a new Task above every Item ID any file names, and fills no gap', () => {
  const meeting = (id, title) => [`- [ ] ${id} ${title} {type: meeting; due-date: 2026-10-20}`, '  - [ ] Read up'];
  const x = { tasks: meeting('T-0005', 'Chat'), inbox: meeting('T-0006', 'Call'), done: meeting('T-0007', 'Sync').map(l => l.replace('[ ]', '[x]')), next: 3 };
  for (const [more, first] of [
    [{}, 8],
    [{ ignored: ['- mail|x {ignored-date: 2026-10-01; reason: deleted by user (T-0040)}'] }, 41],
    [{ log: ['- T-0041 {requested-datetime: 2026-10-10 09:00; actioned-datetime: 2026-10-10 10:00}', '  - request: Do it'] }, 42],
    [{ inter: ['- 2026-10-01 P-0002 message T-0042'] }, 43],
    [{ drafts: { 'T-0043-x.md': ['# Draft'] } }, 44],
    [{ tasks: [...x.tasks, '  - description: See T-0044, not AT-0090 or T-20261012'] }, 45],
    [{ next: 60 }, 60],
  ]) {
    const given = { ...x, ...more }, r = afterCalendar(given), ids = ['TASKS.md', 'INBOX.md', 'DONE.md'].map(f => /^- \[.\] (T-\d+) Prepare for /m.exec(read(r.d, f))[1]);
    assert.deepEqual(ids, [0, 1, 2].map(n => 'T-' + String(first + n).padStart(4, '0')));
    assert.match(read(r.d, 'TASKS.md'), new RegExp(`^<!-- next-id: ${first + 3} -->$`, 'm'));
    if (!given.drafts) stoppedAnywhere(given);
  }
  // with no counter at all
  const d = beforeCalendar(x);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('<!-- next-id: 3 -->\n', ''));
  assert.equal(migrateCalendar(d, '--write').status, 0);
  assert.match(read(d, 'TASKS.md'), /^- \[ \] T-0008 Prepare for Chat /m);
  assert.match(read(d, 'TASKS.md'), /^<!-- next-id: 11 -->$/m);
});

for (const [what, rev] of [['before its CALENDAR.md', beforeItsCalendar()], ['at Release v0.4.0.11', 'v0.4.0.11']]) {
  test(`an Upgrade of the Example ${what} leaves no Meeting Item, keeps each one as an Event, and check passes`, (t) => {
    const from = committed(rev);
    if (from === DATA) return t.skip('the test data has no history');
    const was = ['TASKS.md', 'INBOX.md', 'DONE.md'].flatMap(f => [...read(from, f).matchAll(/^- \[[ x]\] (T-\d+) .*\{type: meeting[;}]/gm)].map(m => m[1]));
    assert.ok(was.length > 5);
    const d = upgraded(pinned(from)), cal = read(d, 'CALENDAR.md') + read(d, 'CALENDAR-ARCHIVE.md');
    assert.deepEqual([...cal.matchAll(/^ {4}Was (T-\d+)\.$/gm)].map(m => m[1]).sort(), was.sort());
    ['TASKS.md', 'INBOX.md', 'DONE.md'].forEach(f => assert.doesNotMatch(read(d, f), /type: meeting/));
    ['RELATIONSHIPS.md', 'ASK-AGENT.md', 'INTERACTIONS.md'].forEach(f => was.forEach(id => assert.ok(!read(d, f).includes(id), `${f} names ${id}`)));
    was.forEach(id => assert.doesNotMatch(read(d, 'INBOX.md').split('## Changes')[1], new RegExp(`^- .*${id}`, 'm')));
    checked(d);
    const after = snapshot(d), again = migrateCalendar(d, '--write');
    assert.match(again.stdout, /^Nothing to change/);
    assert.deepEqual(snapshot(d), after);
  });
}

