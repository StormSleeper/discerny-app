// Tests for tools/discern.mjs: the Example's date tool. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-refresh-dates.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  folder, run, read, snapshot, calendar, draft, hasDates, shift, LOG, EV,
} from './discern-setup.mjs';

test('refresh-dates --to a week later moves the dates and records the new as-of date', { skip: !hasDates }, () => {
  const d = folder();
  const r = shift(d, '--to', '2026-10-19');
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'TASKS.md'), /T-0001 .*due-date: 2026-10-21; status: in progress; received-datetime: 2026-08-10 09:12\}/);
  assert.match(read(d, 'README.md'), /\*\*As of:\*\* Monday 19 October 2026/);
});

test('refresh-dates moves every kind of date, in prose too, and leaves times of day as written', { skip: !hasDates }, () => {
  const d = folder();
  assert.equal(shift(d, '--to', '2026-11-02').code, 0);
  const tasks = read(d, 'TASKS.md'), inbox = read(d, 'INBOX.md'), calendar = read(d, 'CALENDAR.md');
  assert.match(calendar, /EV-0001 [^\n]*start-datetime: 2026-12-08 09:30;/);
  assert.match(calendar, /end-datetime: 2026-11-04 11:30;/);
  assert.match(calendar, /Martin Gale \(2 Sep\)/);
  assert.match(read(d, 'CALENDAR-ARCHIVE.md'), /start-datetime: 2026-09-10 11:00;/);
  assert.match(tasks, /from Meera Ilangovan \(24 Aug\)/);
  assert.match(tasks, /the ISO 9001 audit on 8 Dec\./);
  assert.match(calendar, /Three-day recertification audit, 8–10 Dec,/);
  assert.match(calendar, /feed-key: cal\|2026-12-08\|pennywhistle recertification audit/);
  assert.match(calendar, /"Mk4 FAI – Tue 10 Nov"/);
  assert.match(inbox, /due-date: 2026-11-04; received-datetime: 2026-10-29 14:32;/);
  assert.match(inbox, /print order goes in on Wed 4 Nov\./);
  assert.match(calendar, /feed-key: cal\|2026-11-10\|mk4 fai – tue 10 nov/);
  assert.match(read(d, 'PEOPLE.md'), /history: \{changed-date: 2026-07-22; changed: title\}/);
  assert.match(read(d, 'PEOPLE.md'), /Left Pennywhistle on 3 Oct 2026\./);
  assert.match(read(d, 'PROJECTS.md'), /Current certificate expires 21 Jan 2027\./);
  assert.match(read(d, 'FEEDS.md'), /read-till-utc: 2026-10-29T15:05:41Z/);
  assert.match(read(d, 'ASK-AGENT-LOG.md'), /- T-0007 \{requested-datetime: 2026-10-22 16:48; actioned-datetime: 2026-10-23 09:05\}\r?\n  - request: .*promised for 6 Nov/);
  assert.match(read(d, 'IGNORED.md'), /scheduled maintenance Sat 3 Oct \{ignored-date: 2026-09-29;/);
  const draft = read(d, path.join('drafts', 'T-0007-scar-031-chaser.md'));
  assert.match(draft, /Requested: 2026-10-22 16:48/);
  assert.match(draft, /by 6 November\./);
});

test('refresh-dates forward and back with --to gives byte-identical files', { skip: !hasDates }, () => {
  const d = folder(), before = snapshot(d);
  assert.equal(shift(d, '--to', '2027-01-11').code, 0);
  assert.match(read(d, 'TASKS.md'), /load tests were run on 31 Dec–2 Jan/);
  const back = shift(d, '--to', '2026-10-12');
  assert.equal(back.code, 0, back.out);
  assert.deepEqual(snapshot(d), before);
});

test('refresh-dates run a second time changes nothing', { skip: !hasDates }, () => {
  for (const args of [[], ['--to', '2026-11-30']]) {
    const d = folder();
    assert.equal(shift(d, ...args).code, 0);
    const once = snapshot(d);
    const again = shift(d, ...args);
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(snapshot(d), once, args.join(' '));
  }
});

test('refresh-dates refuses a --to date that is not a whole number of weeks away, and changes nothing', { skip: !hasDates }, () => {
  const d = folder(), before = snapshot(d);
  const r = shift(d, '--to', '2026-10-15');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /whole number of weeks/);
  assert.deepEqual(snapshot(d), before);
});

test('a copy shifted by refresh-dates passes check', { skip: !hasDates }, () => {
  const d = folder();
  assert.equal(shift(d, '--to', '2026-12-07').code, 0);
  const r = run(d, ['check']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.ok, true);
});

test('the tests\' copy of the Example is as of Monday 12 October 2026, however far its dates have been moved on', { skip: !hasDates }, () => {
  assert.match(read(folder(), 'README.md'), /\*\*As of:\*\* Monday 12 October 2026/);
});

