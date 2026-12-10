// Tests for tools/discern.mjs: the prep Migration. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-prep.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DATA, CORE_FILE, committed, pinned, upgraded, folder, read, snapshot, event, mine, calendar, meeting, events,
  focus, script, dismissed, m, checked, PREP_SCRIPT, migratePrep, beforePrep, afterPrep, PEV, EV,
} from './discern-setup.mjs';

test('the prep Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(PREP_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the prep Migration gives a Meeting its organiser\'s address where its origin names the organiser and a Person with an email', () => {
  const { d, f, out } = afterPrep({
    events: [
      ...PEV(1, 'Board', '2026-10-20 10:00', 'people-involved: Cy Dunn; projects: PRJ-0001; feed: outlook-calendar', 'Calendar "Board" organised by Ben Cole'),
      ...PEV(2, 'Lunch', '2026-10-21 12:00', '', 'Calendar invite "Lunch, then a walk" from Ada Byrne (23 Oct)'),
      ...PEV(3, 'Chat', '2026-10-21 14:00', '', 'Email "Chat" from Ben Cole'),
      ...PEV(4, 'Sync', '2026-10-21 15:00', '', 'Calendar "Sync" organised by Cy Dunn, 21 Oct 15:00–16:00'),
      ...PEV(5, 'Old', '2026-10-22 10:00', 'organiser-email: other@x.example', 'Calendar "Old" organised by Ben Cole'),
      ...PEV(6, 'Who', '2026-10-22 11:00', '', 'Calendar "Who" organised by unknown'),
      ...PEV(7, 'Plain', '2026-10-22 12:00'),
      '- EV-0008 Focus time {kind: focus; start-datetime: 2026-10-22 13:00; status: scheduled}', '  - origin: Calendar "Focus time" organised by Ben Cole',
      ...PEV(9, 'Typed', '2026-10-22 14:00', '', 'Calendar "Typed" organised by ben.cole@x.example'),
    ],
    archive: PEV(10, 'Past', '2026-09-01 10:00', '', 'Calendar "Past" organised by Ben Cole'),
  });
  const heads = f('CALENDAR.md').filter(l => /^- EV/.test(l));
  assert.deepEqual(heads, [
    '- EV-0001 Board {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled; people-involved: Cy Dunn; organiser-email: ben.cole@x.example; projects: PRJ-0001; feed: outlook-calendar}',
    '- EV-0002 Lunch {kind: meeting; start-datetime: 2026-10-21 12:00; status: scheduled; organiser-email: ada@x.example}',
    '- EV-0003 Chat {kind: meeting; start-datetime: 2026-10-21 14:00; status: scheduled}',
    '- EV-0004 Sync {kind: meeting; start-datetime: 2026-10-21 15:00; status: scheduled}',
    '- EV-0005 Old {kind: meeting; start-datetime: 2026-10-22 10:00; status: scheduled; organiser-email: other@x.example}',
    '- EV-0006 Who {kind: meeting; start-datetime: 2026-10-22 11:00; status: scheduled}',
    '- EV-0007 Plain {kind: meeting; start-datetime: 2026-10-22 12:00; status: scheduled}',
    '- EV-0008 Focus time {kind: focus; start-datetime: 2026-10-22 13:00; status: scheduled}',
    '- EV-0009 Typed {kind: meeting; start-datetime: 2026-10-22 14:00; status: scheduled; organiser-email: ben.cole@x.example}']);
  assert.equal(f('CALENDAR-ARCHIVE.md')[0], '- EV-0010 Past {kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled; organiser-email: ben.cole@x.example}');
  assert.match(out, /^CALENDAR\.md\n {2}3 Meetings have their organiser's address, from their origin: EV-0001, EV-0002, EV-0009$/m);
  assert.match(out, /^CALENDAR-ARCHIVE\.md\n {2}1 Meeting has its organiser's address, from its origin: EV-0010$/m);
  // written as the app writes it
  const C = new Function(`${fs.readFileSync(CORE_FILE, 'utf8')};return {evParse, evSerialize};`)();
  ['CALENDAR.md', 'CALENDAR-ARCHIVE.md'].forEach(n => assert.equal(C.evSerialize(C.evParse(read(d, n))), read(d, n), n));
  checked(d);
});

test('the prep Migration takes out each waiting prep Proposal and what waits on it, so its Meeting is asked about instead, and lists them', () => {
  const key = (date, s) => `  - feed-key: cal|${date}|${s}|prep`;
  const { d, f, out } = afterPrep({
    events: [...PEV(1, 'Board review', '2026-10-20 10:00'), '  - feed-key: cal|2026-10-20|board review', ...PEV(2, 'Past', '2026-10-01 10:00'), '  - feed-key: cal|2026-10-01|past',
      '- EV-0003 Gone {kind: meeting; start-datetime: 2026-10-22 10:00; status: cancelled}', '  - feed-key: cal|2026-10-22|gone'],
    tasks: ['- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', key('2026-10-20', 'board review')],
    inbox: ['- [ ] T-0011 Get ready for the board {type: task; urgency: soon; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-calendar}', '  - origin: Calendar "Board review" organised by Ben Cole', key('2026-10-20', 'Board review'),
      '- [ ] T-0012 Prepare for Past {type: task; interaction: none}', key('2026-10-01', 'past'),
      '- [ ] T-0013 Prepare for Gone {type: task; interaction: none}', key('2026-10-22', 'gone'),
      '- [ ] T-0014 Prepare for Missing {type: task; interaction: none}', key('2026-10-23', 'missing'),
      '- [ ] T-0015 Prepare for Board review {type: task; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-mail}', '  - origin: Sub-tasks of T-0001, the meeting "Board review"', '  - [ ] Print the pack',
      '- [ ] T-0016 Read the minutes {type: task; received-datetime: 2026-10-11 09:00; feed: outlook-mail}', '  - feed-key: mail|Minutes'],
    changes: ['- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.',
      '- Relate T-0012 and EV-0002 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-01}', '  - why: It is to get ready for this meeting.',
      '- Relate T-0015 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It holds what were the meeting\'s sub-tasks.',
      '- Add Ben Cole (P-0002) to the people involved in T-0014 {feed: outlook-calendar; event-date: 2026-10-23}', '  - why: Organises it.',
      '- Relate T-0016 and T-0011 {kind: related; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Same meeting.',
      '- New person Dee Ely {email: dee@y.example; items: T-0011, T-0016; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Writes about both.',
      '- New person Eve Fox {email: eve@y.example; items: T-0012; feed: outlook-calendar; event-date: 2026-10-01}', '  - why: Organises it.'],
    rels: ['- T-0013 -> EV-0003 {kind: prepares}', '- T-0004 ~ T-0016 {kind: related}'],
  });
  assert.deepEqual(f('INBOX.md'), [
    '- [ ] T-0015 Prepare for Board review {type: task; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-mail}', '  - origin: Sub-tasks of T-0001, the meeting "Board review"', '  - [ ] Print the pack',
    '- [ ] T-0016 Read the minutes {type: task; received-datetime: 2026-10-11 09:00; feed: outlook-mail}', '  - feed-key: mail|Minutes',
    '## Changes', '- Relate T-0015 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It holds what were the meeting\'s sub-tasks.',
    '- New person Dee Ely {email: dee@y.example; items: T-0016; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Writes about both.',
    '- New person Eve Fox {email: eve@y.example; feed: outlook-calendar; event-date: 2026-10-01}', '  - why: Organises it.'], 'a new person keeps the Items left, and is still proposed');
  assert.deepEqual(f('RELATIONSHIPS.md'), ['- T-0004 ~ T-0016 {kind: related}']);
  assert.deepEqual(f('TASKS.md'), ['- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', key('2026-10-20', 'board review')], 'one the user has accepted stays');
  assert.match(out, /^INBOX\.md\n {2}4 prep Proposals go, and 6 changes waiting on them: the page asks about prep for each Meeting itself$/m);
  assert.match(out, /^ {2}T-0011 Get ready for the board: EV-0001 Board review is asked about instead$/m);
  assert.match(out, /^ {2}T-0012 Prepare for Past: EV-0002 Past is past, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0013 Prepare for Gone: EV-0003 Gone is cancelled, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0014 Prepare for Missing: its Meeting isn't in the calendar, so nothing is asked$/m);
  assert.match(out, /^RELATIONSHIPS\.md\n(?: {2}.*\n)* {2}1 line went with the prep Proposal it named$/m);
  checked(d);
  // with none left, the heading goes too
  const only = afterPrep({ events: [...PEV(1, 'Board review', '2026-10-20 10:00'), '  - feed-key: cal|2026-10-20|board review'], inbox: ['- [ ] T-0011 Get ready {type: task; interaction: none}', key('2026-10-20', 'board review')],
    changes: ['- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.'] });
  assert.equal(read(only.d, 'INBOX.md'), '# Inbox\n');
  checked(only.d);
});

test('the prep Migration says when each Meeting whose prep Proposal goes will be asked about, as the page works it out', () => {
  const key = (date, s) => `  - feed-key: cal|${date}|${s}|prep`, org = 'organiser-email: ben.cole@x.example';
  const ev = (n, title, start, meta) => [...PEV(n, title, start, meta), `  - feed-key: cal|${start.slice(0, 10)}|${title.toLowerCase()}`];
  const prop = (n, title, date) => [`- [ ] T-00${n} Prepare for ${title} {type: task; interaction: none}`, key(date, title.toLowerCase())];
  const { out } = afterPrep({
    events: [...ev(1, 'Later', '2026-11-20 10:00'), ...ev(2, 'Open house', '2026-10-20 10:00', 'show-as: free'), ...ev(3, 'Turned down', '2026-10-20 11:00', 'response: declined'),
      ...ev(4, 'Standup', '2026-10-14 09:00', org), ...ev(5, 'Standup', '2026-10-15 09:00', org),
      ...ev(6, 'Weekly', '2026-10-23 15:00', org), ...ev(7, 'Weekly', '2026-10-16 15:00', org)],
    inbox: [...prop(11, 'Later', '2026-11-20'), ...prop(12, 'Open house', '2026-10-20'), ...prop(13, 'Turned down', '2026-10-20'), ...prop(14, 'Standup', '2026-10-14'), ...prop(15, 'Weekly', '2026-10-23')],
  });
  assert.match(out, /^ {2}T-0011 Prepare for Later: EV-0001 Later is asked about from 2026-11-06 10:00$/m);
  assert.match(out, /^ {2}T-0012 Prepare for Open house: EV-0002 Open house is free, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0013 Prepare for Turned down: EV-0003 Turned down was declined, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0014 Prepare for Standup: EV-0004 Standup repeats daily, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0015 Prepare for Weekly: EV-0006 Weekly is asked about from 2026-10-20 15:00$/m);
});

test('the prep Migration turns an earlier No to prep for a Meeting still to come into prep: no on it', () => {
  const { d, f, out } = afterPrep({
    events: [...PEV(1, 'Board review', '2026-10-20 10:00', 'acknowledged: no; feed: outlook-calendar'), '  - feed-key: cal|2026-10-20|board review',
      ...PEV(2, 'Past', '2026-10-01 10:00'), '  - feed-key: cal|2026-10-01|past', ...PEV(3, 'Chat', '2026-10-21 10:00'), '  - feed-key: cal|2026-10-21|chat',
      ...PEV(4, 'Done already', '2026-10-21 11:00', 'prep: no'), '  - feed-key: cal|2026-10-21|done already', ...PEV(5, 'Other', '2026-10-21 12:00'), '  - feed-key: cal|2026-10-21|other'],
    ignored: ['- cal|2026-10-20|Board Review|prep {ignored-date: 2026-10-10; reason: no prep needed}', '- cal|2026-10-01|past|prep {ignored-date: 2026-09-30; reason: no prep needed}',
      '- cal|2026-10-21|done already|prep {ignored-date: 2026-10-10; reason: no prep needed}', '- cal|2026-10-21|other {ignored-date: 2026-10-10; reason: not mine}'],
    dismissed: ['- cal|2026-10-21|chat|prep {feed: outlook-calendar; event-date: 2026-10-21; dismissed-date: 2026-10-10; reason: not actionable}'],
  });
  assert.deepEqual(f('CALENDAR.md').filter(l => /^- EV/.test(l)), [
    '- EV-0001 Board review {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled; acknowledged: no; prep: no; feed: outlook-calendar}',
    '- EV-0002 Past {kind: meeting; start-datetime: 2026-10-01 10:00; status: scheduled}',
    '- EV-0003 Chat {kind: meeting; start-datetime: 2026-10-21 10:00; status: scheduled; prep: no}',
    '- EV-0004 Done already {kind: meeting; start-datetime: 2026-10-21 11:00; status: scheduled; prep: no}',
    '- EV-0005 Other {kind: meeting; start-datetime: 2026-10-21 12:00; status: scheduled}']);
  assert.match(out, /^ {2}2 Meetings you said need no prep have prep: no, so you aren't asked: EV-0001, EV-0003$/m);
  assert.equal(f('IGNORED.md').length, 4, 'what was said stays');
  checked(d);
});

test('the prep Migration has RELATIONSHIPS.md name books; it previews and changes nothing, --write keeps line endings, and again it changes nothing', () => {
  const x = {
    events: [...PEV(1, 'Board review', '2026-10-20 10:00', '', 'Calendar "Board review" organised by Ben Cole'), '  - feed-key: cal|2026-10-20|board review'],
    inbox: ['- [ ] T-0011 Get ready {type: task; interaction: none}', '  - feed-key: cal|2026-10-20|board review|prep'],
    changes: ['- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.'],
    ignored: ['- cal|2026-10-20|board review|prep {ignored-date: 2026-10-10; reason: no prep needed}'],
  };
  const d = beforePrep({ ...x, eol: '\r\n' }), before = snapshot(d), p = migratePrep(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^Would change:\nCALENDAR\.md\n/);
  assert.deepEqual(snapshot(d), before);
  const w = migratePrep(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.equal(w.stdout.replace('Changed:', 'Would change:'), p.stdout);
  assert.match(read(d, 'RELATIONSHIPS.md'), /\(concerns, owns, uses, prepares, books\)/);
  const lf = afterPrep(x).d;
  for (const f of ['CALENDAR.md', 'INBOX.md', 'RELATIONSHIPS.md']) {
    assert.doesNotMatch(read(d, f), /[^\r]\n/, f);
    assert.equal(read(d, f).replace(/\r/g, ''), read(lf, f), f);
  }
  const after = snapshot(d), again = migratePrep(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('an Upgrade of the Example gives its Meetings from calendar invites their organiser\'s address, and RELATIONSHIPS.md names books', () => {
  const d = folder(), cal = read(d, 'CALENDAR.md'), head = id => new RegExp(`^- ${id} [^\r\n]*`, 'm').exec(cal)[0];
  for (const [id, who] of [['EV-0003', 'oliver.pemberton'], ['EV-0008', 'helena.sorensen'], ['EV-0009', 'oliver.pemberton']]) assert.match(head(id), new RegExp(`; organiser-email: ${who}@`), id);
  assert.doesNotMatch(head('EV-0001'), /organiser-email/, 'an Email origin names who sent it, not who organises it');
  assert.match(read(d, 'RELATIONSHIPS.md'), /\(concerns, owns, uses, prepares, books\)/);
});

test('an Upgrade of the Example at Release v0.4.0.11 with a prep Proposal waiting takes it out and its Relate with it, and check passes', (t) => {
  const from = committed('v0.4.0.11');
  if (from === DATA) return t.skip('the test data has no history');
  const d = pinned(from), inbox = read(d, 'INBOX.md'), eol = /\r\n/.test(inbox) ? '\r\n' : '\n';
  const key = /^ {2}- source-key: (cal\|[^|\r\n]*\|mk4 fai[^|\r\n]*)\r?$/m.exec(inbox)[1];
  const next = +/next-id: (\d+)/.exec(read(d, 'TASKS.md'))[1], id = `T-${String(next).padStart(4, '0')}`;
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/next-id: \d+/, `next-id: ${next + 1}`));
  const prep = [`- [ ] ${id} Prepare for Mk4 FAI {type: task; urgency: soon; priority: medium; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-calendar}`, `  - source-key: ${key}|prep`].join(eol);
  fs.writeFileSync(path.join(d, 'INBOX.md'), inbox.replace(`${eol}## Changes`, `${prep}${eol}${eol}## Changes`));
  const up = upgraded(d);
  assert.ok(!read(up, 'INBOX.md').includes(id), read(up, 'INBOX.md'));
  assert.ok(!read(up, 'RELATIONSHIPS.md').includes(id));
  checked(up);
  const after = snapshot(up), again = migratePrep(up, '--write');
  assert.match(again.stdout, /^Nothing to change/);
  assert.deepEqual(snapshot(up), after);
});

