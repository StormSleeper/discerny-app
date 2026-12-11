// Tests for tools/discern.mjs: preptime, the slots it finds to prepare for coming Meetings. Each test starts from a fresh copy of the Example
// (see discern-setup.mjs), its calendar holding only the Events the test gives.
//   node --test tools/test/discern-preptime.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, snapshot, calendar, tracked, focus, setTask, withSettings, CORE_FILE } from './discern-setup.mjs';

// Monday 12 October 2026, 17:30 in London: the working day is over
const EVENING = '2026-10-12T16:30:00Z';
// an Event of the kind given, start and end local "YYYY-MM-DD HH:MM", more being fields after its status
const at = (n, kind, start, end, more = '') => tracked(n, `kind: ${kind}; start-datetime: ${start}; end-datetime: ${end}; status: scheduled${more}`);
const meetingAt = (n, start, end = start.slice(0, 11) + '23:00', more = '') => at(n, 'meeting', start, end, '; response: accepted' + more);
// a Prep task with this estimate (and booked time) that prepares EV-00n
const prep = (d, id, n, estimate, booked) => {
  setTask(d, id, `type: task; priority: high; prep-estimate-duration: ${estimate}${booked ? '; prep-booked-duration: ' + booked : ''}; received-datetime: 2026-08-01 09:00`);
  fs.appendFileSync(path.join(d, 'RELATIONSHIPS.md'), `- ${id} -> EV-00${n} {kind: prepares}\n`);
  return d;
};
const preptime = (d, now = EVENING) => {
  const r = run(d, ['preptime'], undefined, now);
  assert.equal(r.code, 0, r.out);
  return r.json;
};
const task = (r, id) => r.tasks.find(t => t.id === id);
// a task's sessions, as "YYYY-MM-DD HH:MM-HH:MM"
const slots = (r, id) => task(r, id).sessions.map(s => { assert.equal(s.start.slice(0, 10), s.end.slice(0, 10)); return `${s.start}-${s.end.slice(11)}`; });
const day = (date, ...times) => times.map(t => `${date} ${t}-${new Date(Date.parse(`2000-01-01T${t}:00Z`) + 18e5).toISOString().slice(11, 16)}`);

test('preptime offers 30-minute sessions within working hours, from now on: one may end at 17:30, none starts there, none before 09:00', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-14 10:00')), 'T-0033', 10, 'PT2H');
  const r = preptime(d, '2026-10-12T15:10:00Z');
  assert.deepEqual(slots(r, 'T-0033'), [...day('2026-10-12', '16:30', '17:00'), ...day('2026-10-13', '09:00', '09:30')]);
  const { sessions, comment, changed } = task(r, 'T-0033');
  assert.deepEqual(task(r, 'T-0033'), { id: 'T-0033', meeting: 'EV-0010', need: 'PT2H', sessions, missing: 'PT0M', comment, changed });
  assert.deepEqual(slots(preptime(d, '2026-10-12T16:00:00Z'), 'T-0033'), [...day('2026-10-12', '17:00'), ...day('2026-10-13', '09:00', '09:30', '10:00')], 'on the half hour itself');
});

test('preptime offers nothing on a day off: the weekend, and a weekday [working-hours] leaves out', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-20 10:00')), 'T-0033', 10, 'PT1H');
  const friday = '2026-10-16T16:30:00Z';
  assert.deepEqual(slots(preptime(d, friday), 'T-0033'), day('2026-10-19', '09:00', '09:30'));
  withSettings(d, '[working-hours]\ntuesday = "09:00-17:30"\nwednesday = "09:00-17:30"\nthursday = "09:00-17:30"\nfriday = "09:00-17:30"\n');
  assert.deepEqual(slots(preptime(d, friday), 'T-0033'), day('2026-10-20', '09:00', '09:30'), 'Monday off; the last ends as the Meeting starts');
});

test('preptime finds working days the way the page does, from the same SETTINGS.toml', () => {
  const text = '[working-hours]\ntuesday = "09:00-10:00"\nthursday = "13:00-14:00"\nsaturday = "10:00-11:00"\n';
  const C = new Function(`${fs.readFileSync(CORE_FILE, 'utf8')};return {readSettings, workingHours, isWorkday};`)();
  const hours = C.workingHours(C.readSettings(text).values);
  const d = withSettings(prep(calendar(meetingAt(10, '2026-10-19 10:00')), 'T-0033', 10, 'PT4H'), text);
  const r = preptime(d, '2026-10-12T15:00:00Z');
  const days = [...new Set(task(r, 'T-0033').sessions.map(s => s.start.slice(0, 10)))];
  const workdays = ['12', '13', '14', '15', '16', '17', '18'].map(n => `2026-10-${n}`).filter(x => C.isWorkday(x, hours));
  assert.deepEqual(days, workdays);
  assert.deepEqual(slots(r, 'T-0033'), [...day('2026-10-13', '09:00', '09:30'), ...day('2026-10-15', '13:00', '13:30'), ...day('2026-10-17', '10:00', '10:30')]);
  assert.equal(task(r, 'T-0033').missing, 'PT1H');
});

test('preptime counts overlapping Events as one busy time, and offers only the gap after both', () => {
  const d = prep(calendar([...meetingAt(10, '2026-10-14 10:00'), ...meetingAt(11, '2026-10-13 09:00', '2026-10-13 10:00'), ...meetingAt(12, '2026-10-13 09:30', '2026-10-13 10:30')]), 'T-0033', 10, 'PT30M');
  assert.deepEqual(slots(preptime(d), 'T-0033'), day('2026-10-13', '10:30'));
});

test('preptime offers the time of a free, cancelled or declined Event, and not a Personal Event\'s, which it never names; a tentative Meeting is busy', () => {
  const d = prep(calendar([...meetingAt(10, '2026-10-15 10:00'),
    ...meetingAt(11, '2026-10-13 09:00', '2026-10-13 09:30', '; show-as: free'),
    ...tracked(12, 'kind: meeting; start-datetime: 2026-10-13 09:30; end-datetime: 2026-10-13 10:00; status: cancelled; response: accepted'),
    ...meetingAt(13, '2026-10-13 10:00', '2026-10-13 10:30').map(l => l.replace('response: accepted', 'response: declined')),
    '- EV-0014 Zyzzyva lunch {kind: personal; start-datetime: 2026-10-13 10:30; end-datetime: 2026-10-13 11:00; status: scheduled}',
    ...meetingAt(15, '2026-10-13 11:30', '2026-10-13 17:30').map(l => l.replace('response: accepted', 'response: tentative'))]), 'T-0033', 10, 'PT2H30M');
  fs.appendFileSync(path.join(d, 'RELATIONSHIPS.md'), '- T-0032 -> EV-0014 {kind: prepares}\n');
  const r = run(d, ['preptime'], undefined, EVENING);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(slots(r.json, 'T-0033'), [...day('2026-10-13', '09:00', '09:30', '10:00', '11:00'), ...day('2026-10-14', '09:00')]);
  assert.doesNotMatch(r.out, /Zyzzyva|lunch/i);
  assert.deepEqual(r.json.skipped, [{ id: 'T-0032', why: 'no meeting' }], 'a Prep task joined to a Personal Event has no Meeting');
});

test('preptime offers a Focus block with nothing alongside, even out of hours, and not one with something alongside; a PREP block is busy', () => {
  const d = prep(calendar([...meetingAt(10, '2026-10-15 10:00'), ...focus(11, 'FOCUS deep work', '2026-10-13 07:00', '2026-10-13 08:00'),
    ...focus(12, 'Focus time', '2026-10-13 09:00', '2026-10-13 10:00'), ...meetingAt(13, '2026-10-13 09:30', '2026-10-13 10:00'),
    ...focus(14, 'PREP T-0099 other', '2026-10-13 10:00', '2026-10-13 10:30'), ...focus(15, 'Focus time', '2026-10-12 19:00', '2026-10-12 20:00'),
    '- EV-0016 Gym {kind: personal; start-datetime: 2026-10-12 19:30; end-datetime: 2026-10-12 20:30; status: scheduled}']), 'T-0033', 10, 'PT2H');
  assert.deepEqual(slots(preptime(d), 'T-0033'), day('2026-10-13', '07:00', '07:30', '10:30', '11:00'));
});

test('preptime never offers more than 2 hours back to back, and leaves at least 30 minutes before the next run', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-14 10:00')), 'T-0033', 10, 'PT4H');
  assert.deepEqual(slots(preptime(d), 'T-0033'), day('2026-10-13', '09:00', '09:30', '10:00', '10:30', '11:30', '12:00', '12:30', '13:00'));
});

test('preptime counts a PREP block already in the calendar toward the 2 hours back to back, and leaves 30 minutes after it', () => {
  const withBlock = (start, end) => prep(calendar([...meetingAt(10, '2026-10-14 10:00'), ...focus(11, 'PREP T-0099 other', start, end)]), 'T-0033', 10, 'PT2H');
  assert.deepEqual(slots(preptime(withBlock('2026-10-13 09:00', '2026-10-13 11:00')), 'T-0033'), day('2026-10-13', '11:30', '12:00', '12:30', '13:00'), 'a 2-hour block: nothing straight after it');
  assert.deepEqual(slots(preptime(withBlock('2026-10-13 09:00', '2026-10-13 10:00')), 'T-0033'), day('2026-10-13', '10:00', '10:30', '11:30', '12:00'), 'an hour\'s block: an hour more, then a break');
  assert.deepEqual(slots(preptime(withBlock('2026-10-13 09:00', '2026-10-13 10:40')), 'T-0033'), day('2026-10-13', '11:30', '12:00', '12:30', '13:00'), 'a break of 20 minutes is no break');
  assert.deepEqual(slots(preptime(withBlock('2026-10-13 11:00', '2026-10-13 12:00')), 'T-0033'), day('2026-10-13', '09:00', '09:30', '10:00', '12:00'), 'a block after the sessions joins their run too');
});

test('preptime offers only the prep not yet booked, in whole sessions, and passes over a Prep task that is booked', () => {
  const d = prep(prep(calendar([...meetingAt(10, '2026-10-14 10:00'), ...meetingAt(11, '2026-10-15 10:00')]), 'T-0032', 10, 'PT4H', 'PT2H'), 'T-0033', 11, 'PT1H', 'PT15M');
  const r = preptime(d);
  assert.deepEqual([task(r, 'T-0032').need, task(r, 'T-0033').need], ['PT2H', 'PT1H']);
  assert.deepEqual(slots(r, 'T-0032'), day('2026-10-13', '09:00', '09:30', '10:00', '10:30'));
  assert.deepEqual(slots(r, 'T-0033'), day('2026-10-13', '11:30', '12:00'));
  setTask(d, 'T-0032', 'type: task; prep-estimate-duration: PT4H; prep-booked-duration: PT4H30M');
  const booked = preptime(d);
  assert.deepEqual(booked.tasks.map(t => t.id), ['T-0033']);
  assert.deepEqual(booked.skipped, [{ id: 'T-0032', meeting: 'EV-0010', why: 'booked' }]);
});

test('preptime gives a slot two Prep tasks want to the one whose Meeting is first, and the other the next', () => {
  const d = prep(prep(calendar([...meetingAt(10, '2026-10-15 10:00'), ...meetingAt(11, '2026-10-14 10:00')]), 'T-0032', 10, 'PT30M'), 'T-0033', 11, 'PT30M');
  const r = preptime(d);
  assert.deepEqual(r.tasks.map(t => t.id), ['T-0033', 'T-0032']);
  assert.deepEqual([slots(r, 'T-0033'), slots(r, 'T-0032')], [day('2026-10-13', '09:00'), day('2026-10-13', '09:30')]);
});

test('preptime reads each time in the zone in force then, across a change of clocks', () => {
  // Friday 23 October 2026 16:00Z is 17:00 in London, in summer time; Monday 26 October 09:00 is 09:00Z, in winter time
  const d = prep(calendar(meetingAt(10, '2026-10-27 10:00')), 'T-0033', 10, 'PT1H');
  assert.deepEqual(slots(preptime(d, '2026-10-23T16:00:00Z'), 'T-0033'), [...day('2026-10-23', '17:00'), ...day('2026-10-26', '09:00')]);
});

test('preptime says how much time is missing when the gaps before the Meeting are too few', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-13 10:00')), 'T-0033', 10, 'PT4H');
  const r = preptime(d);
  assert.deepEqual(slots(r, 'T-0033'), day('2026-10-13', '09:00', '09:30'));
  assert.deepEqual([task(r, 'T-0033').need, task(r, 'T-0033').missing], ['PT4H', 'PT3H']);
});

test('preptime counts an all-day Event that isn\'t free as busy all day', () => {
  const d = prep(calendar([...meetingAt(10, '2026-10-15 10:00'), '- EV-0011 Leave {kind: personal; start-date: 2026-10-13; status: scheduled}',
    '- EV-0012 Bank holiday {kind: personal; start-date: 2026-10-14; status: scheduled; show-as: free}']), 'T-0033', 10, 'PT30M');
  assert.deepEqual(slots(preptime(d), 'T-0033'), day('2026-10-14', '09:00'));
});

test('preptime passes over an Event whose start is no real date and time, and reads one whose end isn\'t as having no end', () => {
  // hand edits: an hour past 23, ISO's 24:00, an end on no day in the calendar, and a Meeting that starts at 25:00
  const d = prep(prep(calendar([...meetingAt(10, '2026-10-14 10:00'), ...at(11, 'meeting', '2026-10-13 25:00', '2026-10-13 26:00'),
    ...at(12, 'meeting', '2026-10-13 24:00', '2026-10-13 24:30'), ...at(13, 'meeting', '2026-10-13 09:00', '2027-02-31 10:00'),
    ...meetingAt(15, '2026-10-14 25:00')]),
    'T-0033', 10, 'PT1H'), 'T-0005', 15, 'PT1H');
  const r = preptime(d);
  assert.deepEqual(slots(r, 'T-0033'), [...day('2026-10-13', '09:30', '10:00')], 'EV-0013 takes a session from its start, 09:00 to 09:30; the others nothing');
  assert.deepEqual(r.skipped, [{ id: 'T-0005', why: 'no meeting' }, { id: 'T-0032', why: 'no meeting' }]);
  const allDay = prep(calendar([...meetingAt(10, '2026-10-15 10:00'), ...tracked(14, 'kind: personal; start-date: 2026-10-13; end-date: 2026-02-30; status: scheduled')]), 'T-0033', 10, 'PT1H');
  assert.deepEqual(slots(preptime(allDay), 'T-0033'), [...day('2026-10-14', '09:00', '09:30')], 'an all-day one takes only its first day');
});

test('preptime lists each Prep task it passes over, and why', () => {
  const d = calendar([...meetingAt(10, '2026-10-14 10:00'), ...tracked(11, 'kind: meeting; start-datetime: 2026-10-14 11:00; status: cancelled'),
    ...meetingAt(12, '2026-10-14 12:00').map(l => l.replace('response: accepted', 'response: declined')), ...meetingAt(13, '2026-10-12 09:00')]);
  for (const [id, n] of [['T-0001', 11], ['T-0005', 12], ['T-0007', 13]]) prep(d, id, n, 'PT1H');
  setTask(d, 'T-0009', 'type: task; prep-estimate-duration: PT1H');
  // a Task with no estimate is no Prep task
  fs.appendFileSync(path.join(d, 'RELATIONSHIPS.md'), '- T-0011 -> EV-0010 {kind: prepares}\n');
  const r = preptime(d);
  assert.deepEqual(r.tasks, []);
  assert.deepEqual(r.skipped, [{ id: 'T-0001', meeting: 'EV-0011', why: 'meeting cancelled' }, { id: 'T-0005', meeting: 'EV-0012', why: 'meeting declined' },
    { id: 'T-0007', meeting: 'EV-0013', why: 'meeting started' }, { id: 'T-0009', why: 'no meeting' }, { id: 'T-0032', why: 'no meeting' }]);
});

test('preptime writes nothing', () => {
  const d = prep(calendar([...meetingAt(10, '2026-10-14 10:00'), ...focus(11, 'PREP T-0033', '2026-10-13 09:00', '2026-10-13 10:00')]), 'T-0033', 10, 'PT4H');
  const before = snapshot(d);
  preptime(d);
  assert.deepEqual(snapshot(d), before);
});

// the Comment's first line, by which preptime knows its own suggestions again
const FIRST = 'Suggested times to prepare, to book in your calendar with the title given:';
const comment = (d, id, text, author = 'agent') => { const r = run(d, ['comment', id, '--author', author, text]); assert.equal(r.code, 0, r.out); };

test('preptime writes the Comment for each Prep task: one line a run of its sessions, with the title to book it under', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-14 10:00')), 'T-0033', 10, 'PT4H');
  setTask(d, 'T-0033', 'type: task; prep-estimate-duration: PT4H', 'Slides for the review');
  const t = task(preptime(d), 'T-0033');
  assert.equal(t.comment, [FIRST, 'Tue 13 Oct 09:00-11:00, as PREP - T-0033 Slides for the review', 'Tue 13 Oct 11:30-13:30, as PREP - T-0033 Slides for the review'].join('\n'));
  assert.equal('command' in t, false, 'no ready-made shell command: the Skill quotes the comment for its own shell');
  assert.equal(t.changed, true);
});

test('preptime joins only a task\'s own sessions: two tasks back to back get a line each', () => {
  const d = prep(prep(calendar([...meetingAt(10, '2026-10-14 10:00'), ...meetingAt(11, '2026-10-15 10:00')]), 'T-0033', 10, 'PT1H'), 'T-0032', 11, 'PT1H');
  const r = preptime(d);
  assert.equal(task(r, 'T-0033').comment, [FIRST, 'Tue 13 Oct 09:00-10:00, as PREP - T-0033 Prepare for it'].join('\n'));
  assert.equal(task(r, 'T-0032').comment, [FIRST, 'Tue 13 Oct 10:00-11:00, as PREP - T-0032 Prepare for it'].join('\n'));
});

test('preptime\'s Comment says how much time is missing before the Meeting', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-13 10:00')), 'T-0033', 10, 'PT4H');
  assert.equal(task(preptime(d), 'T-0033').comment, [FIRST, 'Tue 13 Oct 09:00-10:00, as PREP - T-0033 Prepare for it', '3 hours short: there isn\'t enough free time before EV-0010.'].join('\n'));
  setTask(d, 'T-0033', 'type: task; prep-estimate-duration: PT2H');
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), fs.readFileSync(path.join(d, 'CALENDAR.md'), 'utf8').replace('2026-10-13 10:00', '2026-10-13 09:30'));
  assert.match(task(preptime(d), 'T-0033').comment, /\n1 hour 30 minutes short: there isn't enough free time before EV-0010\.$/);
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), fs.readFileSync(path.join(d, 'CALENDAR.md'), 'utf8').replace('2026-10-13 09:30', '2026-10-13 09:00'));
  setTask(d, 'T-0033', 'type: task; prep-estimate-duration: PT30M');
  assert.equal(task(preptime(d), 'T-0033').comment, [FIRST, '30 minutes short: there isn\'t enough free time before EV-0010.'].join('\n'));
});

test('preptime says changed: false on a second run once its Comment is there, and true once the suggestion moves', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-14 10:00')), 'T-0033', 10, 'PT1H');
  const first = task(preptime(d), 'T-0033');
  comment(d, 'T-0033', first.comment);
  const again = task(preptime(d), 'T-0033');
  assert.deepEqual([again.changed, again.comment], [false, first.comment]);
  fs.appendFileSync(path.join(d, 'CALENDAR.md'), meetingAt(11, '2026-10-13 09:00', '2026-10-13 10:00').join('\n') + '\n');
  const moved = task(preptime(d), 'T-0033');
  assert.deepEqual([moved.changed, moved.comment], [true, [FIRST, 'Tue 13 Oct 10:00-11:00, as PREP - T-0033 Prepare for it'].join('\n')]);
});

test('preptime compares with the newest suggestion by agent alone: not an older one, another Comment, or the same text from anyone else', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-14 10:00')), 'T-0033', 10, 'PT1H');
  const text = task(preptime(d), 'T-0033').comment;
  comment(d, 'T-0033', text, 'email');
  assert.equal(task(preptime(d), 'T-0033').changed, true, 'the same text by someone else');
  comment(d, 'T-0033', text);
  comment(d, 'T-0033', 'Booked the room for it.');
  comment(d, 'T-0033', FIRST + '\nTue 13 Oct 15:00-16:00, as PREP - T-0033 Prepare for it', 'email');
  assert.equal(task(preptime(d), 'T-0033').changed, false, 'another Comment after it, by agent or anyone else');
  comment(d, 'T-0033', FIRST + '\nTue 13 Oct 15:00-16:00, as PREP - T-0033 Prepare for it');
  assert.equal(task(preptime(d), 'T-0033').changed, true, 'an older suggestion is the same');
});

test('preptime says when the calendar was last read, in local time, and whether that was today', () => {
  const d = prep(calendar(meetingAt(10, '2026-10-14 10:00')), 'T-0033', 10, 'PT1H');
  const feeds = path.join(d, 'FEEDS.md'), text = fs.readFileSync(feeds, 'utf8');
  const lastRun = iso => fs.writeFileSync(feeds, text.replace(/(## outlook-calendar[\s\S]*?- last-run-utc: )\S+/, `$1${iso}`));
  const read = r => [r.calendar_read, r.calendar_read_today];
  lastRun('2026-10-12T06:05:00Z');
  assert.deepEqual(read(preptime(d)), ['2026-10-12 07:05', true]);
  lastRun('2026-10-11T22:59:00Z');
  assert.deepEqual(read(preptime(d)), ['2026-10-11 23:59', false], 'the day before, in local time');
  fs.writeFileSync(feeds, text.replace(/(## outlook-calendar[\s\S]*?)- last-run-utc: \S+\r?\n/, '$1'));
  assert.deepEqual(read(preptime(d)), [null, false], 'never read');
});
