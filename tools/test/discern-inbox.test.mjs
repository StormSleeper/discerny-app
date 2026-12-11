// Tests for tools/discern.mjs: Dismisses, change Proposals, field changes and Priority person Proposals. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-inbox.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  folder, run, read, snapshot, event, mine, calendar, tracked, block, draft, raw, dismissed, dismissedKeys, rel,
  newPerson, newEmail, noChanges, changeLines, prio, LOG, m, report, checked, EV,
} from './discern-setup.mjs';

// Dates in their shape that are no day in the calendar: month 13, day 45, 31 February, and 29 February in a year that isn't a leap year
const IMPOSSIBLE = ['2026-13-01', '2026-12-45', '2027-02-31', '2027-02-29'];

test('match drops a candidate whose feed key is in DISMISSED.md, mail by its subject and teams by its message', () => {
  const d = folder();
  const mail = { key: 'm', scheme: 'mail', pass: 'inbound', subject: 'Toy fair preview – stand plan', sender: 'someone@example.com', when: '2026-10-12T09:00:00Z' };
  const chat = { key: 't', scheme: 'teams', pass: 'inbound', chat: '19:abcdef0123456789abcdef@thread.v2', message: '1760259600000', sender: 'someone@example.com', when: '2026-10-12T09:00:00Z' };
  const first = run(d, ['match'], [mail, chat]).json;
  assert.deepEqual(first.map(r => r.outcome), ['new', 'new']);
  dismissed(d, ...first.map(r => `- ${r.ref} {feed: outlook-mail; received-datetime: 2026-10-12 10:00; dismissed-date: 2026-10-12; reason: not actionable}`));
  const again = run(d, ['match'], [{ ...mail, subject: 'RE: Toy fair preview – stand plan' }, chat, { ...chat, key: 'other', message: '1760259700000' }]).json;
  assert.deepEqual(again.map(r => [r.outcome, r.action]), [['dismissed', 'drop'], ['dismissed', 'drop'], ['new', 'assess: capture it if actionable or FYI, otherwise ignore it']]);
  const dup = run(d, ['add', 'outlook-mail'], [draft({ 'feed-keys': [first[0].ref] })]);
  assert.equal(dup.code, 1);
  assert.match(dup.json.error, /already in the folder/);
});

test('add names the feed each Proposal came from, and refuses without one or with one FEEDS.md lacks', () => {
  const d = folder();
  const none = run(d, ['add'], [draft()]);
  assert.equal(none.code, 1);
  assert.match(none.json.error, /discern add <feed>/);
  const bad = run(d, ['add', 'outlook-mial'], [draft()]);
  assert.equal(bad.code, 1);
  assert.match(bad.json.error, /no "## outlook-mial" block/);
  assert.equal(run(d, ['add', 'defaults'], [draft()]).code, 1);
  const ok = run(d, ['add', 'teams-chat'], [draft()]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(read(d, 'INBOX.md'), /T-0034 Review the supplier sampling plan \{[^}]*; feed: teams-chat\}/);
});

test('commit forgets a Dismiss once its feed can no longer read the message again, and only then', () => {
  const d = folder();
  dismissed(d,
    '- mail|Old thing {feed: outlook-mail; received-datetime: 2026-10-10 09:00; dismissed-date: 2026-10-10; reason: not actionable}',
    '- mail|Recent thing {feed: outlook-mail; received-datetime: 2026-10-12 14:30; dismissed-date: 2026-10-12; reason: not mine}',
    '- mail|Undated {feed: outlook-mail; dismissed-date: 2026-10-12; reason: duplicate}',
    '- cal|2026-10-07|qa weekly|prep {feed: outlook-calendar; event-date: 2026-10-07; dismissed-date: 2026-10-06; reason: not actionable}',
    '- cal|2026-10-11|qa weekly|prep {feed: outlook-calendar; event-date: 2026-10-11; dismissed-date: 2026-10-10; reason: not actionable}',
    '- cal|2026-10-14|qa weekly|prep {feed: outlook-calendar; event-date: 2026-10-14; dismissed-date: 2026-10-10; reason: not actionable}',
    '- mail|No feed {received-datetime: 2026-10-10 09:00; dismissed-date: 2026-10-10; reason: not actionable}');
  const left = () => dismissedKeys(read(d, 'DISMISSED.md'));
  // 2026-10-12 14:30 in London is 13:30Z; the cursor is the Read-till less PT2H.
  let c = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-12T15:00:00Z']);
  assert.equal(c.code, 0, c.out);
  assert.equal(c.json.forgotten, 2);
  // The calendar's window starts at its last run, on 2026-10-08, so it can still read an event of the 11th.
  assert.deepEqual(left(), ['mail|Recent thing', 'mail|Undated', 'cal|2026-10-11|qa weekly|prep', 'cal|2026-10-14|qa weekly|prep', 'mail|No feed']);
  // A line naming no feed waits for every stream feed, teams-chat too.
  c = run(d, ['commit', 'teams-chat', 'read-till-utc=2026-10-12T15:00:00Z']);
  assert.equal(c.json.forgotten, 1);
  assert.deepEqual(left(), ['mail|Recent thing', 'mail|Undated', 'cal|2026-10-11|qa weekly|prep', 'cal|2026-10-14|qa weekly|prep']);
  c = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-12T16:00:00Z']);
  assert.equal(c.json.forgotten, 1);
  // With no time, the end of the day it was dismissed bounds the message.
  assert.deepEqual(left(), ['mail|Undated', 'cal|2026-10-11|qa weekly|prep', 'cal|2026-10-14|qa weekly|prep']);
  c = run(d, ['commit', 'outlook-calendar', 'last-run-utc=2026-10-15T09:00:00Z'], undefined, '2026-10-15T09:00:00Z');
  assert.equal(c.json.forgotten, 2);
  assert.deepEqual(left(), ['mail|Undated']);
  c = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-14T00:00:00Z']);
  assert.equal(c.json.forgotten, 1);
  assert.deepEqual(left(), []);
  assert.match(read(d, 'DISMISSED.md'), /^# Dismissed\n<!-- header -->\n/);
  assert.equal(run(d, ['commit', 'outlook-mail', 'last-result=x']).json.forgotten, 0);
});

test('commit runs past a Dismiss whose times are no real date and time, going by its dismissed-date, or keeping it', () => {
  const d = folder();
  dismissed(d,
    '- mail|Hour 25 {feed: outlook-mail; received-datetime: 2026-10-10 25:00; dismissed-date: 2026-10-10; reason: not actionable}',
    '- mail|Day 31 {feed: outlook-mail; received-datetime: 2026-09-31 09:00; dismissed-date: 2026-10-10; reason: not actionable}',
    '- mail|No day {feed: outlook-mail; dismissed-date: 2026-09-31; reason: not actionable}',
    '- cal|2026-02-30|qa weekly {feed: outlook-calendar; event-date: 2026-02-30; dismissed-date: 2026-02-20; reason: not actionable}',
    '- cal|2026-10-11|qa weekly {feed: outlook-calendar; event-date: 2026-10-11; dismissed-date: 2026-10-10; reason: not actionable}');
  let c = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-12T15:00:00Z']);
  assert.equal(c.code, 0, c.out);
  assert.equal(c.json.forgotten, 2);
  assert.deepEqual(dismissedKeys(read(d, 'DISMISSED.md')), ['mail|No day', 'cal|2026-02-30|qa weekly', 'cal|2026-10-11|qa weekly']);
  // an event-date that is no day in the calendar is none, so the line is kept
  c = run(d, ['commit', 'outlook-calendar', 'last-run-utc=2026-10-15T09:00:00Z'], undefined, '2026-10-15T09:00:00Z');
  assert.equal(c.code, 0, c.out);
  assert.equal(c.json.forgotten, 1);
  assert.deepEqual(dismissedKeys(read(d, 'DISMISSED.md')), ['mail|No day', 'cal|2026-02-30|qa weekly']);
});

test('propose writes a Relationship, a new person and a new email under "## Changes", in the field names of FEED-SKILLS.md, and check passes', () => {
  const d = noChanges(folder()), before = read(d, 'INBOX.md').replace(/\r\n/g, '\n');
  const r = run(d, ['propose', 'outlook-mail'], [rel(['T-0012', 'T-0025']), rel(['SYS-0001', 'T-0028']), newPerson(), newEmail()]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.skipped, []);
  assert.deepEqual(changeLines(d), [
    '## Changes',
    '- Relate T-0012 and T-0025 {kind: related; feed: outlook-mail; received-datetime: 2026-10-12 09:14}',
    '  - why: Both chase the SCAR-031 8D report.',
    '- Relate SYS-0001 and T-0028 {kind: concerns; feed: outlook-mail; received-datetime: 2026-10-12 09:14}',
    '  - why: Both chase the SCAR-031 8D report.',
    '- New person Jo Bloggs {email: jo@acme.example; company: Acme; title: Buyer; items: T-0027; feed: outlook-mail; received-datetime: 2026-10-12 09:14}',
    '  - why: Asked about the dashboard.',
    '- Add email meera.i@pennywhistle.example to Meera Ilangovan (P-0003) {feed: outlook-mail; received-datetime: 2026-10-12 09:14}',
    '  - why: Signs as Meera Ilangovan.',
  ]);
  assert.ok(read(d, 'INBOX.md').replace(/\r\n/g, '\n').startsWith(before.trimEnd() + '\n\n## Changes\n'), 'the Items above are untouched, with one blank line before the heading');
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /INBOX/.test(w)), []);
});

test('add puts new Items above "## Changes", and a later propose adds below what is there', () => {
  const d = noChanges(folder());
  assert.equal(run(d, ['propose', 'outlook-mail'], [rel(['T-0012', 'T-0025'])]).code, 0);
  const a = run(d, ['add', 'outlook-mail'], [draft()]);
  assert.equal(a.code, 0, a.out);
  assert.equal(run(d, ['propose', 'outlook-mail'], [newEmail()]).code, 0);
  const raw = read(d, 'INBOX.md'), t = raw.replace(/\r\n/g, '\n'), id = a.json.added[0].id;
  assert.ok(t.indexOf(id) < t.search(/^## Changes$/m), 'the new Item is above the heading');
  assert.match(t, /  - feed-key: mail\|Sampling plan\n\n## Changes\n- Relate T-0012 and T-0025 [^\n]*\n  - why: [^\n]*\n- Add email meera\.i@/);
  assert.ok(!/\r\n/.test(raw) || !/[^\r]\n/.test(raw), 'one kind of line ending');
  assert.equal(run(d, ['check']).code, 0);
});

test('propose skips what is already related, already proposed, said No to, or already someone\'s address, so a second run proposes nothing', () => {
  const d = noChanges(folder());
  fs.appendFileSync(path.join(d, 'IGNORED.md'), '- rel|T-0025|T-0009 {ignored-date: 2026-10-10; reason: the user said no}\n- person|no.thanks@acme.example {ignored-date: 2026-10-10; reason: the user said no}\n');
  const r = run(d, ['propose', 'outlook-mail'], [
    rel(['T-0007', 'T-0017']), rel(['T-0009', 'T-0025']), newPerson({ email: 'No.Thanks@acme.example' }),
    newPerson({ name: 'Someone Else', email: 'meera.ilangovan@pennywhistle.example' }), rel(['T-0012', 'T-0025']), rel(['T-0025', 'T-0012']),
  ]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.proposed, ['- Relate T-0012 and T-0025 {kind: related; feed: outlook-mail; received-datetime: 2026-10-12 09:14}']);
  assert.deepEqual(r.json.skipped.map(s => s.proposal), [0, 1, 2, 3, 5]);
  assert.match(r.json.skipped[3].why, /Meera Ilangovan's \(P-0003\)/);
  const again = run(d, ['propose', 'outlook-mail'], [rel(['T-0025', 'T-0012']), newPerson(), newPerson()]);
  assert.equal(again.code, 0, again.out);
  assert.equal(again.json.proposed.length, 1, 'Jo Bloggs once');
  assert.match(again.json.skipped[0].why, /already proposed/);
  assert.match(again.json.skipped[1].why, /twice in this batch/);
});

test('propose refuses a Proposal with no why, an end not in the folder, the wrong kind, a known name or a bad address, and writes nothing', () => {
  const d = folder(), before = read(d, 'INBOX.md');
  for (const [p, said] of [
    [rel(['T-0012', 'T-0025'], { why: '' }), /why is required/],
    [rel(['T-0012', 'T-0999']), /T-0999 is not in the folder: add a new item first/],
    [rel(['T-0012', 'SYS-0001'], { kind: 'related' }), /T-0012 and SYS-0001 is concerns, not related/],
    [rel(['T-0012', 'T-0012']), /itself/],
    [rel(['T-0012']), /two ends/],
    [newPerson({ name: 'Meera Ilangovan' }), /already in PEOPLE\.md as P-0003: propose the address as a new email/],
    [newPerson({ email: 'jo at acme' }), /not an email address/],
    [newPerson({ items: ['T-0999'] }), /T-0999 is not an open or inbox item/],
    [newEmail({ person: 'P-0999' }), /P-id of someone in PEOPLE\.md/],
    [newEmail({ 'received-datetime': undefined }), /give received-datetime/],
    [{ change: 'rename', why: 'x', 'received-datetime': '2026-10-12T08:14:00Z' }, /relationship, involved, person, email or priority/],
  ]) {
    const r = run(d, ['propose', 'outlook-mail'], [newEmail({ email: 'ok@pennywhistle.example' }), p]);
    assert.equal(r.code, 1, `${JSON.stringify(p)}: ${r.out}`);
    assert.match(r.json.error, said);
    assert.match(r.json.error, /^nothing was written/);
  }
  assert.equal(run(d, ['propose', 'nowhere'], [rel(['T-0012', 'T-0025'])]).code, 1);
  assert.equal(read(d, 'INBOX.md'), before);
});

test('propose --dry-run shows the lines and writes nothing; a horizon feed gives event-date in place of received-datetime', () => {
  const d = folder(), before = read(d, 'INBOX.md');
  const r = run(d, ['propose', 'outlook-calendar', '--dry-run'], [rel(['T-0027', 'T-0028'], { 'received-datetime': undefined, 'event-date': '2026-10-27' })]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.would_propose, ['- Relate T-0027 and T-0028 {kind: related; feed: outlook-calendar; event-date: 2026-10-27}']);
  assert.equal(read(d, 'INBOX.md'), before);
});

test('propose refuses an impossible event-date or received-datetime, says why and writes nothing; 29 February in a leap year is a day', () => {
  const d = folder(), before = snapshot(d);
  const horizon = (ev) => rel(['T-0027', 'T-0028'], { 'received-datetime': undefined, 'event-date': ev });
  const stream = (got) => rel(['T-0027', 'T-0028'], { 'received-datetime': got });
  for (const [feed, p, said] of [
    ...IMPOSSIBLE.map(x => ['outlook-calendar', horizon(x), new RegExp(`event-date "${x}" is not a day in the calendar`)]),
    ...IMPOSSIBLE.map(x => ['outlook-mail', stream(`${x} 09:14`), new RegExp(`received-datetime "${x} 09:14" is not a real date and time`)]),
    ['outlook-mail', stream('2026-10-12 24:00'), /received-datetime "2026-10-12 24:00" is not a real date and time: 24:00 is not a time of day/],
    ['outlook-mail', stream('2027-02-31T10:00:00Z'), /received-datetime "2027-02-31T10:00:00Z" is not a real date and time/],
    ['outlook-mail', stream('2026-13-01T10:00:00Z'), /received-datetime "2026-13-01T10:00:00Z" is not a real date and time/],
    ...IMPOSSIBLE.map(x => ['outlook-mail', stream({ dateTime: `${x}T10:00:00`, timeZone: 'Europe/London' }), new RegExp(`received-datetime "${x}T10:00:00" is not a real date and time`)]),
  ]) {
    const r = run(d, ['propose', feed], [p]);
    assert.equal(r.code, 1, `${JSON.stringify(p)}: ${r.out}`);
    assert.match(r.json.error, /^nothing was written\. proposal 0: /);
    assert.match(r.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
  const ok = run(d, ['propose', 'outlook-calendar', '--dry-run'], [horizon('2028-02-29')]);
  assert.equal(ok.code, 0, ok.out);
  assert.deepEqual(ok.json.would_propose, ['- Relate T-0027 and T-0028 {kind: related; feed: outlook-calendar; event-date: 2028-02-29}']);
  const got = run(d, ['propose', 'outlook-mail', '--dry-run'], [stream('2028-02-29 09:14')]);
  assert.equal(got.code, 0, got.out);
  assert.match(got.json.would_propose[0], /received-datetime: 2028-02-29 09:14\}$/);
  const zoned = run(d, ['propose', 'outlook-mail', '--dry-run'], [stream({ dateTime: '2028-02-29T09:14:00', timeZone: 'Europe/London' })]);
  assert.equal(zoned.code, 0, zoned.out);
  assert.match(zoned.json.would_propose[0], /received-datetime: 2028-02-29 09:14\}$/);
});

test('propose refuses an impossible time in a received-datetime, or an unknown time zone, as that proposal\'s own error, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  const good = rel(['T-0027', 'T-0028']), bad = (got) => rel(['T-0027', 'T-0007'], { 'received-datetime': got });
  for (const [got, said] of [
    // in the right shape, so the message says what can't exist, not what shape to give
    ...[['2026-12-31T25:00:00Z', '25:00:00 is not a time of day'], ['2026-12-31T23:60:00Z', '23:60:00 is not a time of day'], ['2026-12-31T23:59:60Z', '23:59:60 is not a time of day'],
      ['2026-12-31T24:00:00Z', '24:00:00 is not a time of day'], ['2026-12-31T10:00:00+25:00', '+25:00 is not an offset from UTC'], ['2027-02-31T10:00:00Z', '2027-02-31 is not a day in the calendar']]
      .map(([x, why]) => [x, `received-datetime "${x}" is not a real date and time: ${why}`]),
    [{ dateTime: '2026-12-31T25:00:00', timeZone: 'Europe/London' }, 'received-datetime "2026-12-31T25:00:00" is not a real date and time: 25:00:00 is not a time of day'],
    [{ dateTime: '2026-12-31T24:00:00', timeZone: 'Europe/London' }, 'received-datetime "2026-12-31T24:00:00" is not a real date and time: 24:00:00 is not a time of day'],
    [{ dateTime: '2026-12-31T10:00:00', timeZone: 'Mars/Olympus' }, 'unknown time zone "Mars/Olympus"'],
  ]) {
    const r = run(d, ['propose', 'outlook-mail'], [good, bad(got), bad(got)]);
    assert.equal(r.code, 1, `${JSON.stringify(got)}: ${r.out}`);
    assert.match(r.json.error, /^nothing was written\. proposal 1: /, JSON.stringify(got));
    assert.ok(r.json.error.includes(said), `${JSON.stringify(got)}: ${r.json.error}`);
    // the third proposal's fault is reported too: the run went on past the second
    assert.match(r.json.error, / \| proposal 2: /, JSON.stringify(got));
    assert.doesNotMatch(r.json.error, /proposal 0/);
    if (typeof got === 'string') assert.doesNotMatch(r.json.error, /time zone/);
    assert.doesNotMatch(r.json.error, /give the message time/, JSON.stringify(got));
  }
  assert.deepEqual(snapshot(d), before);
  const ok = run(d, ['propose', 'outlook-mail', '--dry-run'], [bad('2026-12-31T23:59:59.999Z'), rel(['T-0027', 'T-0009'], { 'received-datetime': '2026-12-31T10:00:00+01:00' })]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.json.would_propose[0], /received-datetime: 2026-12-31 23:59\}$/);
  assert.match(ok.json.would_propose[1], /received-datetime: 2026-12-31 09:00\}$/);
});

test('propose refuses a received-datetime with a time but no time zone, or no date at all, as that proposal\'s own error, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  const good = rel(['T-0027', 'T-0028']), bad = (got) => rel(['T-0027', 'T-0007'], { 'received-datetime': got });
  for (const [got, said] of [
    ...['2026-12-31T10:00', '2026-12-31T10:00:00', '2026-12-31'].map(x => [x, `received-datetime "${x}" has no time zone`]),
    ['next week', 'received-datetime "next week" is not a real date and time: give the message time, ISO with Z, or YYYY-MM-DD HH:MM'],
    // a real day and time in the wrong shape names no part, and gets the shape to give
    ...['2026-12-31T10:00:00 +01:00', '2026-12-31T10:00:00ZZ', '2026-12-31T10:00:00.Z', '2026-12-31T10:00junkZ'].map(x => [x, `received-datetime "${x}" is not a real date and time: give the message time, ISO with Z, or YYYY-MM-DD HH:MM`]),
  ]) {
    const r = run(d, ['propose', 'outlook-mail'], [good, bad(got), bad(got)]);
    assert.equal(r.code, 1, `${got}: ${r.out}`);
    assert.match(r.json.error, /^nothing was written\. proposal 1: /, got);
    assert.ok(r.json.error.includes(said), `${got}: ${r.json.error}`);
    assert.match(r.json.error, / \| proposal 2: /, got);
    assert.doesNotMatch(r.json.error, /proposal 0/);
  }
  assert.deepEqual(snapshot(d), before);
});

test('check warns about a line under "## Changes" it cannot read, or a Relationship naming an ID that is gone', () => {
  const d = folder();
  fs.appendFileSync(path.join(d, 'INBOX.md'), '\n## Changes\n- Rename T-0012 {feed: outlook-mail}\n- Relate T-0012 and T-0999 {kind: related; feed: outlook-mail}\n  - why: x\n');
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.ok(c.json.warnings.some(w => /unrecognised line "- Rename T-0012/.test(w)), c.out);
  assert.ok(c.json.warnings.some(w => /names T-0999, which does not exist/.test(w)), c.out);
  assert.ok(!c.json.warnings.some(w => /T-0030: unrecognised/.test(w)), 'the Changes are not taken for lines of the last Item');
});

// ---------------------------------------------------------------- field changes and Priority person Proposals
test('change moves a Due date with a Comment to acknowledge naming the field, its old value and its new one, and check passes', () => {
  const d = folder();
  const r = run(d, ['change', 'T-0012', '--author', 'email', '--field', 'due-date', '--to', '2026-11-06', 'Kwame says the roll-out slips a week.']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.json.field, r.json.from, r.json.to], ['due-date', '', '2026-11-06']);
  const t = read(d, 'TASKS.md');
  assert.match(t, /^- \[ \] T-0012 Roll out goods-in inspection procedure QP-08 rev F \{[^}]*; priority: medium; due-date: 2026-11-06; status: in progress; received-datetime: [^}]*\}\r?$/m);
  assert.match(t, /\n  - comment: \{added-datetime: 2026-10-12 16:00; author: email; acknowledged: no; changed: due-date; from: ; to: 2026-11-06\}\r?\n    Kwame says the roll-out slips a week\.\r?\n/);
  const on = run(d, ['change', 'T-0012', '--author', 'email', '--field', 'waiting-on', '--to', 'Kwame Mensah', 'Kwame owes the dates.']);
  assert.equal(on.code, 0, on.out);
  const s = run(d, ['change', 'T-0012', '--author', 'email', '--field', 'status', '--to', 'waiting', 'Waiting on the temps.']);
  assert.equal(s.code, 0, s.out);
  assert.match(read(d, 'TASKS.md'), /changed: status; from: in progress; to: waiting\}/);
  // a time goes beside the date, and "" clears it
  assert.equal(run(d, ['change', 'T-0012', '--author', 'email', '--field', 'due-time', '--to', '14:00', 'By 2pm.']).code, 0);
  assert.match(read(d, 'TASKS.md'), /due-date: 2026-11-06; due-time: 14:00; status: waiting;/);
  assert.equal(run(d, ['change', 'T-0012', '--author', 'email', '--field', 'due-time', '--to', '', 'Any time that day.']).code, 0);
  assert.match(read(d, 'TASKS.md'), /due-date: 2026-11-06; status: waiting;/);
  assert.match(read(d, 'TASKS.md'), /changed: due-time; from: 14:00; to: \}/);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /T-0012/.test(w)), []);
});

test('change adds people to the people involved, each once, and never takes anyone off', () => {
  const d = folder(), line = () => read(d, 'TASKS.md').split(/\r?\n/).find(l => l.includes('T-0012 '));
  const add = (to) => run(d, ['change', 'T-0012', '--author', 'email', '--field', 'people-involved', '--to', to, 'Copied in.']);
  const r = add('Declan Moss, Kwame Mensah, Bethan Rhys');
  assert.equal(r.code, 0, r.out);
  assert.match(line(), /people-involved: Kwame Mensah, Declan Moss, Bethan Rhys;/);
  assert.match(read(d, 'TASKS.md'), /author: email; acknowledged: no; changed: people-involved; from: Kwame Mensah; to: Kwame Mensah, Declan Moss, Bethan Rhys\}\r?\n    Copied in\./);
  const after = read(d, 'TASKS.md');
  assert.equal(add('Declan Moss').json.unchanged, true);
  assert.equal(read(d, 'TASKS.md'), after);
  // the user's Undo took them off, and they stay off; someone new beside them still goes on
  fs.writeFileSync(path.join(d, 'TASKS.md'), after.replace('people-involved: Kwame Mensah, Declan Moss, Bethan Rhys;', 'people-involved: Kwame Mensah;').replace('acknowledged: no; changed: people-involved', 'changed: people-involved'));
  const again = add('Bethan Rhys');
  assert.match(again.json.why, /already has a Comment adding Bethan Rhys: a change applies once/);
  assert.match(line(), /people-involved: Kwame Mensah;/);
  assert.equal(add('Bethan Rhys, Tomasz Kowalczyk').json.to, 'Kwame Mensah, Tomasz Kowalczyk');
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /T-0012/.test(w)), []);
});

test('change keeps a waiting Item saying who it waits on: named before its status, changed but never cleared', () => {
  const d = folder(), go = (id, field, to) => run(d, ['change', id, '--author', 'email', '--field', field, '--to', to, 'Why.']);
  assert.match(go('T-0012', 'status', 'waiting').json.error, /doesn't say who it waits on: change its waiting-on first/);
  assert.equal(go('T-0012', 'waiting-on', 'Unassigned').code, 0);
  assert.equal(go('T-0012', 'status', 'waiting').code, 0);
  assert.match(go('T-0012', 'waiting-on', '').json.error, /is waiting, so it must say who on/);
  const r = go('T-0012', 'waiting-on', 'Declan Moss');
  assert.deepEqual([r.json.from, r.json.to], ['Unassigned', 'Declan Moss']);
  assert.equal(go('T-0012', 'waiting-on', 'Declan Moss').json.unchanged, true);
  assert.equal(run(d, ['check']).code, 0);
});

test('change applies a change once: the same value again, or after an Undo put the old one back, changes nothing', () => {
  const d = folder(), args = ['change', 'T-0012', '--author', 'email', '--field', 'due-date', '--to', '2026-11-06', 'Slips a week.'];
  assert.equal(run(d, args).code, 0);
  const after = read(d, 'TASKS.md'), again = run(d, args);
  assert.equal(again.code, 0, again.out);
  assert.equal(again.json.unchanged, true);
  assert.equal(read(d, 'TASKS.md'), after);
  // the user's Undo: the old value back, the Comment acknowledged
  fs.writeFileSync(path.join(d, 'TASKS.md'), after.replace(/(T-0012 [^\n]*)due-date: 2026-11-06; /, '$1').replace('acknowledged: no; changed: due-date; from: ; to: 2026-11-06', 'changed: due-date; from: ; to: 2026-11-06'));
  const undone = read(d, 'TASKS.md'), re = run(d, args);
  assert.equal(re.json.unchanged, true, re.out);
  assert.match(re.json.why, /applies once/);
  assert.equal(read(d, 'TASKS.md'), undone);
});

test('change refuses the user\'s own fields, closing an Item, a done Item, a bad value, and records other than Items and People', () => {
  const d = folder(), before = snapshot(d);
  for (const [args, said] of [
    [['T-0012', '--field', 'urgency', '--to', 'today'], /urgency is the user's own judgement/],
    [['T-0012', '--field', 'projects', '--to', 'PRJ-0001'], /projects is the user's own judgement/],
    [['T-0012', '--field', 'status', '--to', 'Done'], /closing an Item stays the user's[^"]*--suggests done/],
    [['T-0012', '--field', 'done-date', '--to', '2026-10-12'], /closing an Item stays the user's/],
    [['T-0002', '--field', 'due-date', '--to', '2026-11-06'], /T-0002 is done/],
    [['T-0012', '--field', 'due-date', '--to', 'next week'], /YYYY-MM-DD/],
    [['T-0012', '--field', 'due-date', '--to', '2026-11-06 09:00'], /a time goes in due-time/],
    [['T-0012', '--field', 'due-time', '--to', '9am'], /HH:MM/],
    [['T-0012', '--field', 'due-time', '--to', '09:00'], /T-0012 has no due-date/],
    [['T-0012', '--field', 'status', '--to', 'blocked'], /waiting, in progress/],
    [['T-0012', '--field', 'waiting-on', '--to', 'Jo Bloggs'], /one name in PEOPLE\.md/],
    [['T-0012', '--field', 'waiting-on', '--to', 'Declan Moss, Bethan Rhys'], /one name in PEOPLE\.md/],
    [['T-0012', '--field', 'people-involved', '--to', 'Declan Moss, Jo Bloggs'], /"Jo Bloggs" is not a name in PEOPLE\.md/],
    [['T-0012', '--field', 'people-involved', '--to', ''], /never takes anyone off/],
    [['T-0012', '--field', 'raised-by', '--to', 'Declan Moss'], /raised-by says who brought the Item, so a Skill gives it only on a new one/],
    [['P-0003', '--field', 'emails', '--to', 'x@y.example'], /title, company, department, manager/],
    [['PRJ-0001', '--field', 'status', '--to', 'done'], /not an Item, a Meeting or a Person/],
    [['T-0012', '--field', 'due-date'], /usage/],
    // the names of older Formats
    [['T-0012', '--field', 'who', '--to', 'Declan Moss'], /who is an old name, not read: write waiting-on or people-involved/],
    [['T-0012', '--field', 'due', '--to', '2026-11-06'], /due is an old name, not read: write due-date or due-time/],
    [['T-0012', '--field', 'st', '--to', 'waiting'], /st is an old name, not read: write status/],
    [['P-0005', '--field', 'co', '--to', 'Puppet Studio'], /co is an old name, not read: write company/],
  ]) {
    const r = run(d, ['change', args[0], '--author', 'email', ...args.slice(1), 'why']);
    assert.equal(r.code, 1, `${args.join(' ')}: ${r.out}`);
    assert.match(r.json.error, said);
  }
  assert.match(run(d, ['change', 'T-0012', '--author', 'user', '--field', 'due-date', '--to', '2026-11-06', 'x']).json.error, /only the user writes Comments as user/);
  assert.deepEqual(snapshot(d), before);
});

test('change refuses an impossible due-date, says why and writes nothing; 29 February in a leap year is a day', () => {
  const d = folder(), before = snapshot(d);
  for (const to of IMPOSSIBLE) {
    const r = run(d, ['change', 'T-0012', '--author', 'email', '--field', 'due-date', '--to', to, 'Slips.']);
    assert.equal(r.code, 1, `${to}: ${r.out}`);
    assert.match(r.json.error, new RegExp(`--to for due-date is "${to}", which is not a day in the calendar`));
  }
  assert.deepEqual(snapshot(d), before);
  const ok = run(d, ['change', 'T-0012', '--author', 'email', '--field', 'due-date', '--to', '2028-02-29', 'Slips a long way.']);
  assert.equal(ok.code, 0, ok.out);
  assert.match(read(d, 'TASKS.md'), /T-0012 [^\n]*due-date: 2028-02-29;/);
});

test('change on a Person sets the field, with a history line, checked-date and a Comment to acknowledge', () => {
  const d = folder();
  const r = run(d, ['change', 'P-0005', '--author', 'email', '--field', 'company', '--to', 'Puppet Studio', 'Signs as Puppet Studio now.']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.field, 'company');
  const p = read(d, 'PEOPLE.md');
  assert.match(p, /^- Bethan Rhys \{id: P-0005; company: Puppet Studio; [^}]*checked-date: 2026-10-12[^}]*\}\r?$/m);
  assert.match(p, /\n  - history: \{changed-date: 2026-10-12; changed: company\}\r?\n    Central Functions → Puppet Studio\r?\n/);
  assert.match(p, /\n  - comment: \{added-datetime: 2026-10-12 16:00; author: email; acknowledged: no; changed: company; from: Central Functions; to: Puppet Studio\}\r?\n    Signs as Puppet Studio now\.\r?\n/);
  assert.equal(run(d, ['change', 'P-0005', '--author', 'email', '--field', 'manager', '--to', 'Nobody Known', 'x']).code, 1);
  assert.equal(run(d, ['check']).code, 0);
});

test('comment --suggests done marks news that an Item is finished, and only with --to-acknowledge on an Item', () => {
  const d = folder();
  const r = run(d, ['comment', 'T-0012', '--author', 'teams', '--to-acknowledge', '--suggests', 'done', 'Kwame says the team is trained.']);
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'TASKS.md'), /\n  - comment: \{added-datetime: 2026-10-12 16:00; author: teams; acknowledged: no; suggests: done\}\r?\n    Kwame says the team is trained\.\r?\n/);
  assert.equal(run(d, ['comment', 'T-0012', '--author', 'teams', '--suggests', 'done', 'x']).code, 1);
  assert.equal(run(d, ['comment', 'P-0003', '--author', 'teams', '--to-acknowledge', '--suggests', 'done', 'x']).code, 1);
  assert.equal(run(d, ['comment', 'T-0012', '--author', 'teams', '--to-acknowledge', '--suggests', 'open', 'x']).code, 1);
  assert.equal(run(d, ['check']).code, 0);
});

test('a match on a tracked Item says to apply a field change with discern change and to send finished news with --suggests done', () => {
  const r = run(folder(), ['match'], [{ key: 'm', scheme: 'teams', chat: '19:c40e9a', message: '1758532500211', sender: 'kwame.mensah@pennywhistle.example' }]);
  const m = r.json[0];
  assert.equal(m.outcome, 'open', r.out);
  assert.match(m.action, /discern change T-0012 --author teams --sender 'Kwame Mensah' --field <due-date, due-time, status, waiting-on or people-involved> --to '<the new value>'/);
  assert.match(m.action, /discern comment T-0012 --author teams --to-acknowledge --suggests done --sender 'Kwame Mensah'/);
  assert.doesNotMatch(m.action, /in the report/);
});

test('check warns about a Comment that changed a field no Skill changes, or suggests anything but done', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/(T-0012 [^\n]*\n)/, '$1  - comment: {added-datetime: 2026-10-12 09:00; author: email; acknowledged: no; changed: urgency; from: soon; to: today}\n    x\n  - comment: {added-datetime: 2026-10-12 09:01; author: email; suggests: closed}\n    y\n'));
  const c = run(d, ['check']);
  assert.ok(c.json.warnings.some(w => /changed: urgency, a field no Skill changes/.test(w)), c.out);
  assert.ok(c.json.warnings.some(w => /suggests: closed/.test(w)), c.out);
});

test('check passes on the Example, and reports an old field name or line shape planted in it as an error, saying to write the new name unless an Upgrade renames it', () => {
  const d = folder();
  assert.equal(run(d, ['check']).code, 0);
  const plant = (f, from, to) => fs.writeFileSync(path.join(d, f), read(d, f).replace(from, to));
  const pristine = snapshot(d);
  for (const [f, from, to, said, upgraded] of [
    ['TASKS.md', /(T-0012 [^\n]*); urgency: soon;/, '$1; urg: soon;', /TASKS\.md T-0012: urg is the name an older Format gave urgency/, false],
    ['TASKS.md', /(T-0012 [^\n]*); people-involved: /, '$1; who: ', /TASKS\.md T-0012: who is the name an older Format gave raised-by, people-involved and waiting-on/, true],
    ['TASKS.md', /(T-0007 [^\n]*); waiting-on: [^;]*;/, '$1;', /TASKS\.md T-0007: it is waiting but has no waiting-on/, null],
    ['RELATIONSHIPS.md', /\s*$/, '\n- T-0012 -> P-0003 {kind: involves}\n', /RELATIONSHIPS\.md: "- T-0012 -> P-0003 \{kind: involves\}" is a kind of an older Format/, true],
    ['INBOX.md', /\n- Relate T-0030 and EV-0002 \{kind: related;/, '\n- Relate T-0030 and P-0013 {kind: involves;', /INBOX\.md ## Changes: "Relate T-0030 and P-0013" proposes a kind of an older Format/, true],
    ['TASKS.md', /(T-0012 [^\n]*)\}/, '$1; asg: 2026-09-29 10:15}', /TASKS\.md T-0012: asg is the name an older Format gave received-datetime/, false],
    ['TASKS.md', /\n  - origin: /, '\n  - src: ', /a src: line is the name an older Format gave origin/, false],
    ['TASKS.md', /\n  - feed-key: /, '\n  - source-key: ', /TASKS\.md T-\d+: a source-key: line is the name an older Format gave feed-key/, true],
    ['DONE.md', /\n  - feed-key: /, '\n  - ref: ', /DONE\.md T-\d+: a ref: line is the name an older Format gave feed-key/, false],
    ['TASKS.md', /changed: due-date;/, 'changed: due;', /changed: due, the name an older Format gave due-date/, false],
    ['PEOPLE.md', /(P-0005); company: /, '$1; co: ', /PEOPLE\.md P-0005: co is the name an older Format gave company/, false],
    ['PEOPLE.md', /\n  - history: \{changed-date: (\d{4}-\d\d-\d\d); changed: title\}\n    /, '\n  - hist: $1 | Job title: ', /PEOPLE\.md P-\d+: a hist: line is the name an older Format gave history/, false],
    ['SYSTEMS.md', /(SYS-0001[^}]*); status: /, '$1; st: ', /SYSTEMS\.md SYS-0001: st is the name an older Format gave status/, false],
    ['FEEDS.md', /- page-cap:/, '- page_cap:', /FEEDS\.md ## defaults: page_cap is the name an older Format gave it/, false],
    ['RELATIONSHIPS.md', /^(- T-\d+ ~ T-\d+) \{kind: related\}$/m, '$1 | related', /RELATIONSHIPS\.md: "- T-\d+ ~ T-\d+ \| related" is in the shape of an older Format/, false],
    ['IGNORED.md', /\n- (mail\|[^\n{]*) \{ignored-date: (\d{4}-\d\d-\d\d); reason: ([^}]*)\}/, '\n$1 | $2 | $3', /IGNORED\.md: "mail\|[^"]*" is in the shape of an older Format/, false],
    ['ASK-AGENT.md', /\n- (T-\d+) \{requested-datetime: ([^}]*)\}\n    /, '\n- $1 | $2 | ', /ASK-AGENT\.md: "- T-\d+ \| \d{4}-\d\d-\d\d[^"]*" is in the shape of an older Format/, false],
    ['ASK-AGENT-LOG.md', /\n- (T-\d+) \{requested-datetime: ([^;]*); actioned-datetime: ([^}]*)\}\n  - request: /, '\n- $3 | $1 | queued $2 | ', /ASK-AGENT-LOG\.md: "- \d{4}-\d\d-\d\d \d\d:\d\d \| T-\d+ \| queued [^"]*" is in the shape of an older Format/, false],
  ]) {
    for (const [k, v] of Object.entries(pristine)) fs.writeFileSync(path.join(d, k), v);
    const had = read(d, f);
    plant(f, from, to);
    assert.notEqual(read(d, f), had, `the test plants something in ${f}: ${from}`);
    const c = run(d, ['check']);
    assert.equal(c.code, 1, `${f} ${to}: ${c.out}`);
    const e = c.json.errors.find(x => said.test(x));
    assert.ok(e, `${said}: ${c.json.errors.join(' | ')}`);
    if (upgraded === true) assert.match(e, /: run discern upgrade/);
    if (upgraded === false) { assert.match(e, /: write /, e); assert.doesNotMatch(e, /discern upgrade/, e); }
  }
});

test('check reports an impossible due-date, done-date, received-date or received-datetime on an Item as an error, naming its file and ID, and one in the wrong shape too', () => {
  const d = folder();
  // the field k on Item id in file f becomes v, in place of the field was
  const plant = (f, id, k, v, was = k) => {
    const t = read(d, f), next = t.replace(new RegExp(`^(- \\[.\\] ${id} [^\\n]*?)${was}: [^;}]*`, 'm'), `$1${k}: ${v}`);
    assert.notEqual(next, t, `${f} ${id} has ${was}`);
    fs.writeFileSync(path.join(d, f), next);
  };
  const shapes = { 'due-date': 'YYYY-MM-DD', 'done-date': 'YYYY-MM-DD', 'received-date': 'YYYY-MM-DD', 'received-datetime': 'YYYY-MM-DD HH:MM' };
  const [month13, day45, feb31, feb29] = IMPOSSIBLE, bad = [
    ['TASKS.md', 'T-0001', 'due-date', month13],
    ['TASKS.md', 'T-0005', 'received-datetime', `${day45} 10:00`],
    ['TASKS.md', 'T-0014', 'received-date', feb31, 'received-datetime'],
    ['INBOX.md', 'T-0028', 'due-date', feb29],
    ['INBOX.md', 'T-0027', 'received-datetime', `${feb31} 11:15`],
    ['INBOX.md', 'T-0030', 'received-date', month13, 'received-datetime'],
    ['DONE.md', 'T-0002', 'done-date', day45],
    ['DONE.md', 'T-0002', 'received-date', feb29, 'received-datetime'],
    ['DONE.md', 'T-0006', 'done-date', feb31],
    ['DONE.md', 'T-0008', 'received-datetime', `${feb29} 09:20`],
    // the wrong shape: words, an ISO time, an hour past 23
    ['TASKS.md', 'T-0007', 'due-date', 'next week'],
    ['TASKS.md', 'T-0009', 'received-datetime', '2026-10-01T13:30Z'],
    ['TASKS.md', 'T-0011', 'received-datetime', '2026-10-09 24:00'],
  ];
  bad.forEach(x => plant(...x));
  // 29 February in a leap year is a day
  plant('TASKS.md', 'T-0019', 'due-date', '2028-02-29');
  plant('TASKS.md', 'T-0019', 'received-datetime', '2028-02-29 09:00');
  plant('DONE.md', 'T-0008', 'done-date', '2028-02-29');
  const c = run(d, ['check']);
  assert.equal(c.code, 1, c.out);
  assert.deepEqual(c.json.errors.filter(e => / has (due|done|received)-date/.test(e)).sort(),
    // a date in its shape that is no day says so, as change and add do; one in the wrong shape gives the shape
    bad.map(([f, id, k, v], i) => i < 10 ? `${f} ${id} has ${k} "${v}", which is not a day in the calendar: write a real date as ${shapes[k]}` : `${f} ${id} has ${k} "${v}": write ${shapes[k]}`).sort());
});

test('propose writes a Priority person under "## Changes", and check passes', () => {
  const d = noChanges(folder());
  const r = run(d, ['propose', 'teams-chat'], [prio()]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(changeLines(d), ['## Changes', '- Make Bethan Rhys (P-0005) a Priority person {feed: teams-chat; received-datetime: 2026-10-12 09:14}', '  - why: Sent four actionable messages this week.']);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /INBOX/.test(w)), []);
});

test('propose skips a Priority person already one, or said No to less than 28 days ago, and proposes them again after', () => {
  const d = noChanges(folder());
  fs.appendFileSync(path.join(d, 'IGNORED.md'), '- priority|P-0005 {ignored-date: 2026-09-20; reason: the user said no}\n');
  const r = run(d, ['propose', 'teams-chat'], [prio(), prio({ person: 'P-0007' })]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.proposed, []);
  assert.match(r.json.skipped[0].why, /said no to Bethan Rhys \(P-0005\) as a Priority person less than 28 days ago/);
  assert.match(r.json.skipped[1].why, /already a Priority person/);
  const later = run(d, ['propose', 'teams-chat'], [prio()], '2026-10-18T10:00:00Z');
  assert.equal(later.code, 0, later.out);
  assert.deepEqual(later.json.proposed, ['- Make Bethan Rhys (P-0005) a Priority person {feed: teams-chat; received-datetime: 2026-10-12 09:14}']);
  assert.match(run(d, ['propose', 'teams-chat'], [prio()], '2026-10-18T10:00:00Z').json.skipped[0].why, /already proposed/);
});

test('two priority lines for one Person pass check, and the pause runs from the newest', () => {
  const d = noChanges(folder());
  fs.appendFileSync(path.join(d, 'IGNORED.md'), '- priority|P-0005 {ignored-date: 2026-06-01; reason: the user said no}\n- priority|P-0005 {ignored-date: 2026-09-20; reason: the user said no}\n');
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /IGNORED/.test(w)), []);
  assert.match(run(d, ['propose', 'teams-chat'], [prio()]).json.skipped[0].why, /less than 28 days ago/);
  assert.equal(run(d, ['propose', 'teams-chat'], [prio()], '2026-10-18T10:00:00Z').json.proposed.length, 1);
});

test('propose refuses a Priority person who is the user or not in PEOPLE.md', () => {
  const d = folder();
  assert.match(run(d, ['propose', 'teams-chat'], [prio({ person: 'P-0001' })]).json.error, /P-0001 is the user/);
  assert.match(run(d, ['propose', 'teams-chat'], [prio({ person: 'P-0999' })]).json.error, /P-id of someone in PEOPLE\.md/);
});

