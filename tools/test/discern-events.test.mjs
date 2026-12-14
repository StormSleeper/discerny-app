// Tests for tools/discern.mjs: events and the calendar files. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-events.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  NOW, folder, run, read, snapshot, event, USER_ADDRESS, london, mine, calendar, tracked, meeting, row, events,
  NOTHING, eventBlock, setTask, PREP_32, focus, block, booksLines, taskLine, bookedIn, draft, dismissed, rel,
  newPerson, clean, m, report, EV, CORE_FILE, withSettings,
} from './discern-setup.mjs';

test('events works out each one\'s kind from who is in it, and only a new Meeting waits', () => {
  const d = calendar();
  const r = events(d, [
    mine('Dinner', '2026-10-14T19:00', '2026-10-14T20:00', 'i1'),
    mine('PREP: audit', '2026-10-14T09:00', '2026-10-14T09:30', 'i2'),
    mine('Focus time', '2026-10-14T13:00', '2026-10-14T14:00', 'i3', { attendees: [USER_ADDRESS.toUpperCase()] }),
    mine('Prepare dinner', '2026-10-14T17:00', '2026-10-14T18:00', 'i4'),
    mine('Drinks', '2026-10-15T19:00', '2026-10-15T20:00', 'i5', { attendees: ['someone@home.example'] }),
    event({ subject: 'Focus on quality', 'event-id': 'i6' }),
  ]);
  assert.deepEqual(r.added.map(a => [a.id, a.kind]), [['EV-0051', 'focus'], ['EV-0052', 'focus'], ['EV-0054', 'meeting'], ['EV-0055', 'meeting']]);
  assert.deepEqual(r.personal, { added: 2, changed: 0, gone: 0 });
  assert.deepEqual(read(d, 'CALENDAR.md').split('\n').filter(l => /acknowledged: no/.test(l)).map(l => l.slice(2, 9)), ['EV-0054', 'EV-0055']);
  assert.match(eventBlock(d, 'EV-0050'), /^- EV-0050 Dinner \{kind: personal; start-datetime: 2026-10-14 19:00; end-datetime: 2026-10-14 20:00; status: scheduled; organiser-email: imogen\.hartley@pennywhistle\.example; feed: outlook-calendar\}\n  - origin: Calendar\n/);
  // the user organises Drinks, so has accepted it and isn't among the people of their own Meeting
  assert.match(eventBlock(d, 'EV-0054'), /^- EV-0054 Drinks \{[^}]*response: accepted; organiser-email: imogen\.hartley@pennywhistle\.example; acknowledged: no;/);
  assert.match(eventBlock(d, 'EV-0054'), /organised by Imogen Hartley/);
});

test('a second run of events with the same input writes nothing, whatever each one is', () => {
  const d = calendar([...meeting(10), ...meeting(11), ...meeting(12), ...meeting(13)]);
  const rows = [row(10, { start: london('2026-10-16T10:00'), end: london('2026-10-16T11:00') }), row(11, { subject: 'Canceled: Event 11', cancelled: true }), row(12, { subject: 'Renamed' }),
    event(), mine('Dinner', '2026-10-14T19:00', '2026-10-14T20:00', 'i1'), mine('Half term', '2026-10-19T00:00', '2026-10-24T00:00', 'i2', { 'all-day': true }),
    event({ subject: 'Away day', 'event-id': 'i3', 'show-as': 'free' }), event({ subject: 'Old news', 'event-id': 'i4', cancelled: true })];
  const first = events(d, rows, '--whole-window');
  assert.deepEqual([first.added.length, first.moved.length, first.cancelled.length, first.gone.length, first.changed, first.personal.added], [2, 1, 1, 1, 1, 2]);
  const before = snapshot(d);
  assert.deepEqual(events(d, rows, '--whole-window'), { ...NOTHING, to_read: first.to_read, unchanged: 5 });
  assert.deepEqual(snapshot(d), before);
});

test('events gives a moved Meeting its new time and title, with a Comment to acknowledge for its start', () => {
  const d = folder();
  const r = events(d, [event({ subject: 'Fable Range 2027 – go/no-go', start: london('2026-10-23T14:00'), end: london('2026-10-23T15:00'), 'event-id': 'AAMkAGI-fable-gonogo-1021' })]);
  assert.deepEqual(r.moved, [{ id: 'EV-0004', title: 'Fable Range 2027 – go/no-go', from: '2026-10-21 14:00', to: '2026-10-23 14:00' }]);
  assert.deepEqual(r.added, []);
  const b = eventBlock(d, 'EV-0004');
  assert.match(b, /^- EV-0004 Fable Range 2027 – go\/no-go \{kind: meeting; start-datetime: 2026-10-23 14:00; end-datetime: 2026-10-23 15:00; status: scheduled; people-involved: Hattie Lindqvist, Saoirse Gallagher; organiser-email: declan\.moss@pennywhistle\.example; projects: PRJ-0001; feed: outlook-calendar\}/);
  assert.match(b, /description: Decide whether wave 1/);
  assert.match(b, /feed-key: cal\|2026-10-21\|fable range/, 'its old key stays');
  assert.match(b, /feed-key: cal\|2026-10-23\|fable range/);
  assert.match(b, /\n  - comment: \{added-datetime: 2026-10-12 16:00; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-10-21 14:00; to: 2026-10-23 14:00\}\n    Moved in the calendar\./);
  assert.equal(b.match(/author: calendar/g).length, 1);
});

test('events gives a Meeting that turns all-day a Comment for each of start-datetime and start-date', () => {
  const d = calendar(meeting(10));
  events(d, [row(10, { start: london('2026-10-14T00:00'), end: london('2026-10-15T00:00'), 'all-day': true })]);
  const b = eventBlock(d, 'EV-0010');
  assert.match(b, /\{kind: meeting; start-date: 2026-10-14; status: scheduled;/);
  assert.match(b, /changed: start-datetime; from: 2026-10-14 10:00/);
  assert.match(b, /changed: start-date;.* to: 2026-10-14\}/);
});

test('events updates an end, a title or a response with no Comment, and keeps what is the user\'s', () => {
  const d = calendar([...meeting(10, '; people-involved: Meera Ilangovan'), '  - description: Mine', ...meeting(11)]);
  const r = events(d, [row(10, { end: london('2026-10-14T12:30') }), row(11, { subject: 'New {name}\nfor it', response: 'tentative' })]);
  assert.deepEqual(r, { ...NOTHING, changed: 2 });
  assert.match(eventBlock(d, 'EV-0010'), /end-datetime: 2026-10-14 12:30; .*people-involved: Meera Ilangovan;/);
  assert.match(eventBlock(d, 'EV-0010'), /description: Mine/);
  assert.match(eventBlock(d, 'EV-0011'), /^- EV-0011 New name for it \{.*response: tentative;/);
  ['event 11', 'new name for it'].forEach(t => assert.ok(eventBlock(d, 'EV-0011').includes(`feed-key: cal|2026-10-14|${t}`), t));
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /comment:/);
});

test('events marks a cancelled Meeting cancelled with a Comment to acknowledge, puts it back when it is on again, and adds no untracked cancelled one', () => {
  const d = calendar([...meeting(10), ...tracked(11, 'kind: focus; start-datetime: 2026-10-14 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-11')]);
  const r = events(d, [row(10, { subject: 'Canceled: Event 10', cancelled: true, 'show-as': 'free', attendees: [] }),
    mine('Event 11', '2026-10-14T10:00', '2026-10-14T11:00', 'id-11', { cancelled: true }), event({ cancelled: true })]);
  assert.deepEqual(r, { ...NOTHING, cancelled: [{ id: 'EV-0010', title: 'Event 10' }, { id: 'EV-0011', title: 'Event 11' }] });
  assert.match(eventBlock(d, 'EV-0010'), /^- EV-0010 Event 10 \{.*status: cancelled;[^]*author: calendar; acknowledged: no\}\n    Found cancelled\./);
  assert.match(eventBlock(d, 'EV-0011'), /status: cancelled/);
  assert.doesNotMatch(eventBlock(d, 'EV-0011'), /comment/);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /Calibration/);
  assert.deepEqual(events(d, [row(10)]).back, [{ id: 'EV-0010', title: 'Event 10' }]);
  assert.match(eventBlock(d, 'EV-0010'), /status: scheduled;[^]*author: calendar; acknowledged: no\}\n    Back in your calendar\./);
});

test('events takes an Event of its feed that the whole window no longer has as cancelled, and no other', () => {
  const at = (n, start, o = '; feed: outlook-calendar', kind = 'meeting') => tracked(n, `kind: ${kind}; ${start}; status: scheduled${o}`, `feed-key: calid|id-${n}`);
  const SOON = 'start-datetime: 2026-10-14 10:00';
  // the window is 2026-10-08 21:18Z to 2026-10-26 15:00Z
  const d = calendar([...at(10, SOON), ...at(11, 'start-datetime: 2026-10-09 10:00'), ...at(12, 'start-date: 2026-10-20'), ...at(13, 'start-datetime: 2026-10-08 10:00'), ...at(14, 'start-datetime: 2026-10-27 10:00'),
    ...at(15, SOON, '; feed: google-calendar'), ...at(16, SOON, ''), ...at(17, SOON, undefined, 'personal'), ...at(18, SOON, undefined, 'focus'), ...at(19, SOON)]);
  const before = read(d, 'CALENDAR.md');
  // a part of the window says nothing of the rest of it
  assert.deepEqual(events(d, [{ 'event-id': 'id-19' }]).gone, []);
  assert.equal(read(d, 'CALENDAR.md'), before);
  // id-19 was sent in an earlier call, so its ID alone says it is still there
  const r = events(d, [{ 'event-id': 'id-19' }], '--whole-window');
  assert.deepEqual(r.gone.map(g => g.id), ['EV-0010', 'EV-0011', 'EV-0012', 'EV-0018']);
  assert.deepEqual(r.personal, { added: 0, changed: 0, gone: 1 });
  assert.match(eventBlock(d, 'EV-0010'), /status: cancelled;[^]*author: calendar; acknowledged: no\}\n    No longer in your calendar\./);
  assert.equal(read(d, 'CALENDAR.md').match(/status: cancelled/g).length, 5);
  assert.equal(read(d, 'CALENDAR.md').match(/No longer in your calendar/g).length, 3, 'only a Meeting has a Comment');
});

test('events gives the event-id of a Meeting that is gone, and of no Focus block', () => {
  const d = calendar([...meeting(10), ...tracked(11, 'kind: focus; start-datetime: 2026-10-14 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-11')]);
  assert.deepEqual(events(d, [], '--whole-window').gone, [{ id: 'EV-0010', title: 'Event 10', 'event-id': 'id-10' }, { id: 'EV-0011', title: 'Event 11' }]);
});

test('a Meeting moved past the end of the window is gone in one call and, sent back in the next, only moved', () => {
  const d = calendar(meeting(10)), later = row(10, { start: london('2026-11-04T10:00'), end: london('2026-11-04T11:00') });
  assert.deepEqual(events(d, [], '--whole-window').gone.map(g => g.id), ['EV-0010']);
  const r = events(d, [later]);
  assert.deepEqual(r, { ...NOTHING, moved: [{ id: 'EV-0010', title: 'Event 10', from: '2026-10-14 10:00', to: '2026-11-04 10:00' }] });
  const now = eventBlock(d, 'EV-0010');
  assert.match(now, /start-datetime: 2026-11-04 10:00; .*status: scheduled/);
  assert.equal(now.match(/- comment:/g).length, 1, now);
  assert.match(now, /acknowledged: no; changed: start-datetime; from: 2026-10-14 10:00; to: 2026-11-04 10:00\}\n    Moved in the calendar\./);
  // the next Run's window doesn't reach it
  assert.deepEqual(events(d, [], '--whole-window'), NOTHING);
  assert.equal(eventBlock(d, 'EV-0010'), now);
});

test('a Meeting taken as gone and found at its old time has nothing to say of it, unless the user has acknowledged that it was gone', () => {
  const d = calendar(meeting(10));
  events(d, [], '--whole-window');
  assert.deepEqual(events(d, [row(10)]), { ...NOTHING, changed: 1 });
  assert.doesNotMatch(eventBlock(d, 'EV-0010'), /comment/);
  assert.match(eventBlock(d, 'EV-0010'), /status: scheduled/);
  events(d, [], '--whole-window');
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), read(d, 'CALENDAR.md').replace('author: calendar; acknowledged: no}', 'author: calendar}'));
  assert.deepEqual(events(d, [row(10)]).back.map(b => b.id), ['EV-0010']);
  assert.match(eventBlock(d, 'EV-0010'), /No longer in your calendar\.[^]*acknowledged: no\}\n    Back in your calendar\./);
});

test('events adds a declined Meeting and a free one without either waiting, and later news of a free one needs no acknowledging', () => {
  const d = calendar(), free = event({ subject: 'Town hall', 'event-id': 'i1', 'show-as': 'free' }), moved = { ...free, start: london('2026-10-15T10:00') };
  assert.deepEqual(events(d, [free, event({ response: 'declined' })]).added.map(a => a.title), ['Town hall', 'Calibration review']);
  assert.match(eventBlock(d, 'EV-0050'), /show-as: free/);
  assert.match(eventBlock(d, 'EV-0051'), /response: declined/);
  events(d, [moved]);
  events(d, [{ ...moved, cancelled: true }]);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /acknowledged: no/);
  events(d, [moved]);
  assert.match(eventBlock(d, 'EV-0050'), /Moved in the calendar\.[^]*Found cancelled\.[^]*Back in your calendar\./);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /acknowledged: no/);
  // turning busy doesn't make it new
  assert.deepEqual(events(d, [{ ...moved, 'show-as': 'busy' }]).added, []);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /acknowledged: no|show-as/);
});

test('events lists the Meetings of the next 3 days to read, takes the response a second call brings, and keeps it when a run didn\'t read it', () => {
  const d = calendar(), at = (subject, id, start) => event({ subject, 'event-id': id, start: london(start) });
  const sooner = at('Sooner', 'i3', '2026-10-13T09:00');
  const r = events(d, [event(), at('Later', 'i2', '2026-10-16T09:00'), sooner, at('Past', 'i4', '2026-10-12T09:00')]);
  assert.deepEqual(r.to_read.map(x => x['event-id']), ['i3', 'AAMkAGI-calibration-1014']);
  assert.deepEqual(events(d, [{ 'event-id': 'i3', response: 'declined' }, event({ response: 'tentative' })]), { ...NOTHING, changed: 2 });
  assert.match(eventBlock(d, 'EV-0052'), /response: declined; people-involved: Declan Moss; organiser-email: declan\.moss@pennywhistle\.example; feed/, 'declined, so it no longer waits');
  assert.match(eventBlock(d, 'EV-0050'), /response: tentative; people-involved: Declan Moss; organiser-email: declan\.moss@pennywhistle\.example; acknowledged: no/);
  assert.equal(events(d, [event(), sooner]).unchanged, 2);
  assert.match(eventBlock(d, 'EV-0052'), /response: declined/);
});

test('events makes a Personal Event a Meeting that waits once others are in it, and the other way round once they have left', () => {
  const d = calendar([...tracked(10, 'kind: personal; start-datetime: 2026-10-14 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-10'),
    ...meeting(11, '; acknowledged: no'), '  - comment: {added-datetime: 2026-10-11 09:00; author: calendar; acknowledged: no}', '    Back in your calendar.']);
  const r = events(d, [mine('Event 10', '2026-10-14T11:00', '2026-10-14T12:00', 'id-10', { attendees: ['a@b.example'] }), mine('Event 11', '2026-10-14T10:00', '2026-10-14T11:00', 'id-11')]);
  assert.deepEqual(r, { ...NOTHING, added: [{ id: 'EV-0010', title: 'Event 10', kind: 'meeting', start: '2026-10-14 11:00' }], personal: { added: 0, changed: 1, gone: 0 } });
  assert.match(eventBlock(d, 'EV-0010'), /kind: meeting; .*acknowledged: no/);
  assert.equal(eventBlock(d, 'EV-0010').match(/acknowledged: no/g).length, 1, 'it waits once, as new');
  assert.match(eventBlock(d, 'EV-0011'), /kind: personal/);
  assert.doesNotMatch(eventBlock(d, 'EV-0011'), /acknowledged|response/);
  // a row that says nothing of who is in it changes no kind
  events(d, [{ subject: 'Event 10', start: london('2026-10-14T11:00'), 'event-id': 'id-10' }]);
  assert.match(eventBlock(d, 'EV-0010'), /kind: meeting/);
});

test('events keeps two of one title on one day apart, and finds one with no calid by its date and title', () => {
  const d = folder(), a = mine('Lunch', '2026-10-14T12:00', '2026-10-14T13:00', 'l1'), b = mine('Lunch', '2026-10-14T14:00', '2026-10-14T15:00', 'l2');
  assert.equal(events(d, [a, b]).personal.added, 2);
  assert.deepEqual(events(d, [b, a]).personal, { added: 0, changed: 0, gone: 0 });
  const r = events(d, [event({ subject: 'Imogen / Oliver 1:1', start: london('2026-10-13T16:00'), 'event-id': 'AAMk-1to1', organizer: 'oliver.pemberton@pennywhistle.example' })]);
  assert.deepEqual([r.added, r.changed], [[], 1]);
  assert.match(eventBlock(d, 'EV-0003'), /^- EV-0003 Imogen \/ Oliver 1:1 \{.*feed: outlook-calendar\}/);
  assert.match(eventBlock(d, 'EV-0003'), /feed-key: calid\|AAMk-1to1/);
  assert.match(eventBlock(d, 'EV-0003'), /Make the case for a second goods-in inspector/);
});

test('events leaves out what exclude-subject, an Ignore or a Dismiss keeps out, and takes none of it as gone', () => {
  const d = calendar([], tracked(10, 'kind: meeting; start-datetime: 2026-08-03 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-10'));
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'cal|2026-10-14|calibration review', reason: 'not mine' }]).code, 0);
  dismissed(d, '- calid|i5 {feed: outlook-calendar; event-date: 2026-10-14; dismissed-date: 2026-10-10; reason: not actionable}');
  fs.writeFileSync(path.join(d, 'FEEDS.md'), read(d, 'FEEDS.md').replace('  - (?i)fellowship', '  - (?i)fellowship\n  - ^coffee'));
  const before = read(d, 'CALENDAR.md');
  // one in the archive is no longer kept in step, so it doesn't come back
  const r = events(d, [row(10, { subject: 'FELLOWSHIP lunch' }), event({ subject: 'Coffee run', 'event-id': 'i3' }), event(), event({ subject: 'Dismissed', 'event-id': 'i5' })], '--whole-window');
  assert.deepEqual(r, { ...NOTHING, excluded: 4 });
  assert.equal(read(d, 'CALENDAR.md'), before);
});

test('events keeps one it already holds in step, though exclude-subject now matches its title', () => {
  const d = calendar([...meeting(10), ...meeting(11), ...meeting(12)]), titled = (n, o) => row(n, { subject: `Fellowship ${n}`, ...o });
  const rows = [titled(10, { start: london('2026-10-15T10:00'), end: london('2026-10-15T11:00') }), titled(11, { cancelled: true }), titled(12, { response: 'tentative' }), titled(13)];
  const r = events(d, rows, '--whole-window');
  assert.deepEqual(r, { ...NOTHING, moved: [{ id: 'EV-0010', title: 'Fellowship 10', from: '2026-10-14 10:00', to: '2026-10-15 10:00' }], cancelled: [{ id: 'EV-0011', title: 'Event 11' }], changed: 1, excluded: 1 });
  assert.match(eventBlock(d, 'EV-0010'), /start-datetime: 2026-10-15 10:00; [^]*Moved in the calendar\./);
  assert.match(eventBlock(d, 'EV-0011'), /status: cancelled; [^]*Found cancelled\./);
  assert.match(eventBlock(d, 'EV-0012'), /^- EV-0012 Fellowship 12 \{.*response: tentative/);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /Fellowship 13/);
  const before = snapshot(d);
  assert.deepEqual(events(d, rows, '--whole-window'), { ...NOTHING, unchanged: 3, excluded: 1 });
  assert.deepEqual(snapshot(d), before);
});

test('events clears every Comment waiting on a Meeting that turns free, whoever wrote it, and no news of a free one waits', () => {
  const news = a => [`  - comment: {added-datetime: 2026-10-11 09:00; author: ${a}; acknowledged: no}`, `    News by ${a}.`];
  const d = calendar([...meeting(10, '; people-involved: Meera Ilangovan; acknowledged: no'), ...news('email'), ...news('teams'), ...news('calendar'), ...meeting(11)]);
  assert.equal(events(d, [row(10, { 'show-as': 'free' })]).changed, 1);
  const b = eventBlock(d, 'EV-0010');
  assert.equal(b.match(/ {4}News by/g).length, 3);
  assert.doesNotMatch(b, /acknowledged/);
  const c = run(d, ['comment', 'EV-0010', '--author', 'email', '--to-acknowledge', '--sender', 'Bethan Rhys', 'It is in room 4 now.']);
  assert.deepEqual([c.code, c.json.acknowledge], [0, false], c.out);
  const g = run(d, ['change', 'EV-0010', '--author', 'teams', '--field', 'people-involved', '--to', 'Bethan Rhys', 'Bethan is joining.']);
  assert.deepEqual([g.code, g.json.acknowledge], [0, false], g.out);
  assert.match(eventBlock(d, 'EV-0010'), /people-involved: Meera Ilangovan, Bethan Rhys; [^]*author: email; sender: P-0005\}\n {4}It is in room 4 now\.[^]*author: teams; changed: people-involved; from: Meera Ilangovan; to: Meera Ilangovan, Bethan Rhys\}\n {4}Bethan is joining\./);
  assert.doesNotMatch(eventBlock(d, 'EV-0010'), /acknowledged/);
  assert.equal(run(d, ['check']).code, 0);
  // on one that takes the user's time, both wait
  assert.equal(run(d, ['comment', 'EV-0011', '--author', 'email', '--to-acknowledge', 'News.']).json.acknowledge, true);
  assert.equal('acknowledge' in run(d, ['change', 'EV-0011', '--author', 'teams', '--field', 'people-involved', '--to', 'Bethan Rhys', 'Joining.']).json, false);
  assert.equal(eventBlock(d, 'EV-0011').match(/acknowledged: no/g).length, 2);
});

test('news that a Meeting the user declined has moved waits, as they may now want to go', () => {
  const d = calendar(tracked(10, 'kind: meeting; start-datetime: 2026-10-14 10:00; end-datetime: 2026-10-14 11:00; status: scheduled; response: declined; feed: outlook-calendar', 'feed-key: calid|id-10'));
  events(d, [row(10, { start: london('2026-10-15T10:00'), end: london('2026-10-15T11:00') })]);
  assert.match(eventBlock(d, 'EV-0010'), /response: declined; organiser-email: declan\.moss@pennywhistle\.example; feed[^]*acknowledged: no; changed: start-datetime;/);
});

test('events lists a Meeting recorded not responded to read again, after every one with no response, and the same answer changes nothing', () => {
  const at = (n, start, o = '') => tracked(n, `kind: meeting; start-datetime: ${start}; status: scheduled${o}; feed: outlook-calendar`, `feed-key: calid|id-${n}`), UNANSWERED = '; response: not responded';
  const d = calendar([...at(10, '2026-10-13 09:00', UNANSWERED), ...at(11, '2026-10-14 09:00'), ...at(12, '2026-10-12 18:00', UNANSWERED), ...at(13, '2026-10-13 11:00'), ...at(14, '2026-10-13 12:00', '; response: accepted'),
    ...at(15, '2026-10-16 09:00', UNANSWERED), ...at(16, '2026-10-12 09:00', UNANSWERED)]);
  const order = r => r.to_read.map(x => x['event-id']), before = snapshot(d);
  assert.deepEqual(order(events(d, [])), ['id-13', 'id-11', 'id-12', 'id-10']);
  const r = events(d, [{ 'event-id': 'id-12', response: 'not responded' }, { 'event-id': 'id-10', response: 'not responded' }]);
  assert.deepEqual([r.changed, r.unchanged], [0, 2]);
  assert.deepEqual(snapshot(d), before);
  events(d, [{ 'event-id': 'id-12', response: 'declined' }, { 'event-id': 'id-11', response: 'not responded' }]);
  assert.match(eventBlock(d, 'EV-0012'), /response: declined/);
  assert.deepEqual(order(events(d, [])), ['id-13', 'id-10', 'id-11']);
});

test('events refuses an exclude-subject that is not a regular expression, naming it', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'FEEDS.md'), read(d, 'FEEDS.md').replace('(?i)fellowship', '(?i)fellow(ship'));
  const before = snapshot(d), r = run(d, ['events', 'outlook-calendar'], [event()]);
  assert.equal(r.code, 1);
  assert.ok(r.json.error.includes('"(?i)fellow(ship"'), r.json.error);
  assert.deepEqual(snapshot(d), before);
});

test('events takes the dates of an all-day event as written, its end being the midnight after its last day', () => {
  const d = calendar();
  fs.writeFileSync(path.join(d, 'FEEDS.md'), read(d, 'FEEDS.md').replace(/timezone: .*/, 'timezone: America/New_York'));
  const day = (subject, start, end, id) => ({ ...mine(subject, start, end, id), start: { dateTime: `${start}T00:00:00.0000000`, timeZone: 'UTC' }, end: { dateTime: `${end}T00:00:00.0000000`, timeZone: 'UTC' }, 'all-day': true });
  const rows = [day('One day', '2026-10-14', '2026-10-15', 'd1'), day('Half term', '2026-10-26', '2026-10-31', 'd2')];
  events(d, rows);
  assert.match(eventBlock(d, 'EV-0050'), /\{kind: personal; start-date: 2026-10-14; status: scheduled;/);
  assert.match(eventBlock(d, 'EV-0051'), /\{kind: personal; start-date: 2026-10-26; end-date: 2026-10-30; status: scheduled;/);
  assert.deepEqual(events(d, rows), NOTHING);
});

test('events brings an archived Event back under its ID once it has moved to a later date', () => {
  const d = calendar([], [...tracked(10, 'kind: meeting; start-datetime: 2026-08-03 10:00; status: scheduled; response: accepted; feed: outlook-calendar', 'feed-key: calid|id-10'),
    '- EV-0011 Other {kind: personal; start-date: 2026-08-04; status: scheduled}']);
  const before = snapshot(d);
  assert.equal(events(d, [row(10, { start: london('2026-08-04T10:00'), end: london('2026-08-04T11:00') })]).unchanged, 1);
  assert.deepEqual(snapshot(d), before, 'one still in the past is left there');
  assert.deepEqual(events(d, [row(10)]).moved, [{ id: 'EV-0010', title: 'Event 10', from: '2026-08-03 10:00', to: '2026-10-14 10:00' }]);
  assert.match(eventBlock(d, 'EV-0010'), /start-datetime: 2026-10-14 10:00/);
  assert.equal(eventBlock(d, 'EV-0010', 'CALENDAR-ARCHIVE.md'), '');
  assert.match(read(d, 'CALENDAR-ARCHIVE.md'), /EV-0011/);
  assert.match(read(d, 'CALENDAR.md'), /next-id: 50 /);
});

test('events counts IDs from above every one in both calendar files, makes a missing CALENDAR.md, and keeps CRLF and each line it doesn\'t change', () => {
  const d = calendar([], ['- EV-0070 Old {kind: personal; start-date: 2026-08-04; status: scheduled}']);
  fs.rmSync(path.join(d, 'CALENDAR.md'));
  assert.equal(events(d, [event()]).added[0].id, 'EV-0071');
  assert.match(read(d, 'CALENDAR.md'), /^# Calendar\n<!-- What is in your calendar[^]*<!-- next-id: 72 -->\n\n- EV-0071 /);
  // fields in another order, and a line that is no Event's
  const e = calendar([...meeting(10, '; organiser-email: declan.moss@pennywhistle.example'), '', 'A note of mine']);
  fs.writeFileSync(path.join(e, 'CALENDAR.md'), read(e, 'CALENDAR.md').replace('kind: meeting; start-datetime: 2026-10-14 10:00;', 'start-datetime: 2026-10-14 10:00; kind: meeting;').replace(/\n/g, '\r\n'));
  const was = read(e, 'CALENDAR.md').split('\r\n');
  events(e, [row(10), event()]);
  const now = read(e, 'CALENDAR.md').split('\r\n');
  assert.deepEqual(now.slice(2, was.length - 1), was.slice(2, -1));
  assert.match(now[was.length - 1], /^- EV-0050 Calibration review/);
  assert.ok(!now.some(l => l.includes('\n')), 'every line ends in CRLF');
});

test('events refuses what it can\'t use, naming an event by its place, and meetings names the command in its place', () => {
  const d = folder(), before = snapshot(d), CAL = ['events', 'outlook-calendar'];
  for (const [args, input, said] of [
    [['events'], [event()], /usage: discern events <feed>/],
    [['events', 'gmail'], [event()], /no "## gmail" block/],
    [['events', 'outlook-mail'], [event()], /not a horizon feed/],
    [CAL, [event(), event({ 'event-id': undefined })], /^event 1: .*event-id/],
    [CAL, [event({ start: undefined })], /^event 0: start/],
    [CAL, [event({ start: { dateTime: 'tomorrow', timeZone: 'UTC' } })], /^event 0: start/],
    [CAL, [event({ end: '2026-10-14T10:00:00' })], /^event 0: end needs a time and its time zone/],
    [CAL, [event({ response: 'yes' })], /^event 0: response must be one of accepted, tentative, not responded, declined/],
    [CAL, [event({ attendees: 'a@b.example' })], /^event 0: attendees/],
    [CAL, ['x'], /^event 0: expected an object/],
    [['meetings'], [event()], /discern events <feed>/],
  ]) {
    const r = run(d, args, input);
    assert.equal(r.code, 1, r.out);
    assert.match(r.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
});

test('events writes the organiser\'s address on each Event whose row names one, lower-cased, the user\'s own when they organise it, and leaves it alone when the row has none', () => {
  const d = calendar([...meeting(10), ...meeting(11, '; organiser-email: kept@pennywhistle.example')]);
  events(d, [row(10, { organizer: ' Declan.Moss@Pennywhistle.EXAMPLE ' }), row(11, { organizer: undefined, 'organizer-name': undefined }), event({ subject: 'New one', 'event-id': 'n1' }),
    mine('Focus time', '2026-10-15T09:00', '2026-10-15T10:00', 'n2'), mine('Board', '2026-10-15T11:00', '2026-10-15T12:00', 'n3', { organizer: undefined, attendees: ['jo@elsewhere.example'] })]);
  const org = id => (/organiser-email: ([^;}]*)/.exec(eventBlock(d, id)) || [])[1];
  assert.deepEqual(['EV-0010', 'EV-0011', 'EV-0050', 'EV-0051', 'EV-0052'].map(org), ['declan.moss@pennywhistle.example', 'kept@pennywhistle.example', 'declan.moss@pennywhistle.example', USER_ADDRESS, USER_ADDRESS]);
  assert.match(eventBlock(d, 'EV-0050'), /people-involved: Declan Moss; organiser-email: declan\.moss@pennywhistle\.example; acknowledged: no; feed: outlook-calendar\}/);
});

test('events books each PREP block\'s time to its Prep task, live, past and archived, from the Task\'s creation on, with a books line and no Comment', () => {
  const d = calendar([...focus(10, 'PREP T-0032', '2026-10-13 09:00', '2026-10-13 10:00'), ...focus(11, 'prep: t32 slides', '2026-10-05 09:00', '2026-10-05 09:30'),
    ...focus(12, 'PREP T-0032 extra', '2026-10-14 09:00', '2026-10-14 11:00', 'cancelled'), ...meeting(13)],
  [...focus(20, 'Prep_T-0032', '2026-08-20 14:00', '2026-08-20 15:00'), ...focus(21, 'PREP T-0032', '2026-07-20 14:00', '2026-07-20 18:00')]);
  // a Meeting with the title is no Focus block, and a block before the Task was made doesn't count
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), read(d, 'CALENDAR.md').replace('EV-0013 Event 13', 'EV-0013 PREP T-0032 with Jo'));
  setTask(d, 'T-0032', PREP_32);
  const others = ['INBOX.md', 'DONE.md', 'CALENDAR-ARCHIVE.md'].map(f => read(d, f));
  const rows = [block(10, 'PREP T-0032', '2026-10-13T09:00', '2026-10-13T10:00'), block(11, 'prep: t32 slides', '2026-10-05T09:00', '2026-10-05T09:30')];
  const r = events(d, rows);
  assert.deepEqual(r.booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT2H30M' }]);
  assert.deepEqual(r.prep_unmatched, []);
  assert.equal(taskLine(d, 'T-0032'), `- [ ] T-0032 Prepare for it {type: task; priority: high; due-date: 2026-10-20; due-time: 10:00; prep-estimate-duration: PT4H; prep-booked-duration: PT2H30M; received-datetime: 2026-08-01 09:00}`);
  assert.deepEqual(booksLines(d), ['- EV-0010 -> T-0032 {kind: books}', '- EV-0011 -> T-0032 {kind: books}', '- EV-0020 -> T-0032 {kind: books}']);
  assert.deepEqual(['INBOX.md', 'DONE.md', 'CALENDAR-ARCHIVE.md'].map(f => read(d, f)), others);
  assert.doesNotMatch(read(d, 'CALENDAR.md') + read(d, 'TASKS.md').split(/\r?\n/).filter(l => l.startsWith('- [ ] T-0032')).join('\n'), /author: calendar/);
  // the same rows again change nothing
  const before = snapshot(d);
  const again = events(d, rows);
  assert.deepEqual([again.booked, again.prep_unmatched, again.prep_due], [[], [], []]);
  assert.deepEqual(snapshot(d), before);
});

test('events books nothing to a Prep task from a PREP block whose start is no day in the calendar, live or archived, and writes no books line for it', () => {
  const d = calendar([...focus(10, 'PREP T-0032', '2026-10-13 09:00', '2026-10-13 10:00'), ...focus(11, 'PREP T-0032', '2027-02-31 09:00', '2027-02-31 10:00')],
    focus(20, 'PREP T-0032', '2026-08-32 14:00', '2026-09-01 15:00'));
  setTask(d, 'T-0032', PREP_32);
  // check reports the impossible starts, so this runs events without the shared helper's check
  const r = run(d, ['events', 'outlook-calendar'], [block(10, 'PREP T-0032', '2026-10-13T09:00', '2026-10-13T10:00')]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT1H' }]);
  assert.deepEqual(booksLines(d), ['- EV-0010 -> T-0032 {kind: books}']);
});

test('events runs past an Event whose start or end is no real date and time, and books nothing from a PREP block whose start or end isn\'t one', () => {
  const d = calendar([...focus(10, 'PREP T-0032', '2026-10-13 09:00', '2026-10-13 10:00'), ...focus(11, 'PREP T-0032', '2026-10-13 11:00', '2027-02-31 12:00'),
    ...focus(12, 'PREP T-0032', '2026-10-13 25:00', '2026-10-13 23:00'), ...focus(13, 'PREP T-0032', '2026-10-13 14:00', '2026-10-13 24:00')]);
  setTask(d, 'T-0032', PREP_32);
  // check reports the impossible times, so this runs events without the shared helper's check
  const r = run(d, ['events', 'outlook-calendar'], [block(10, 'PREP T-0032', '2026-10-13T09:00', '2026-10-13T10:00')]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT1H' }]);
  assert.match(taskLine(d, 'T-0032'), /prep-booked-duration: PT1H;/);
  // a run that read the whole window doesn't take one that starts at 25:00 for gone from it
  const e = calendar([...meeting(14).map(l => l.replace(/start-datetime: [^;]+/, 'start-datetime: 2026-10-14 25:00')), ...meeting(15).map(l => l.replace(/end-datetime: [^;]+/, 'end-datetime: 2026-10-14 24:00'))]);
  const w = run(e, ['events', 'outlook-calendar', '--whole-window'], []);
  assert.equal(w.code, 0, w.out);
  assert.deepEqual(w.json.gone.map(g => g.id), ['EV-0015'], 'one with a real start that wasn\'t read is gone, whatever its end');
});

test('events books an all-day PREP block for the working days SETTINGS.toml names, as the page counts them from the same text', () => {
  const NO_FRIDAY = '[working-hours]\nmonday = "09:00-17:30"\ntuesday = "09:00-17:30"\nwednesday = "09:00-17:30"\nthursday = "09:00-17:30"\n';
  const C = new Function(`${fs.readFileSync(CORE_FILE, 'utf8')};return {evParse, parse, readSettings, workingHours, bookedOf};`)();
  const day = { start: { dateTime: '2026-10-15T00:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2026-10-17T00:00:00.0000000', timeZone: 'UTC' }, 'all-day': true };
  const booked = (settings) => {
    const d = calendar();
    if (settings !== undefined) withSettings(d, settings);
    setTask(d, 'T-0032', PREP_32);
    const r = events(d, [{ ...block(50, 'PREP T-0032', '2026-10-15T00:00', '2026-10-17T00:00'), ...day }]);
    const page = C.bookedOf(C.parse(read(d, 'TASKS.md')).items.find(i => i.id === 'T-0032'), C.evParse(read(d, 'CALENDAR.md')).events,
      C.workingHours(C.readSettings(settings || '').values));
    return [r.booked, bookedIn(d, 'T-0032'), page];
  };
  assert.deepEqual(booked(NO_FRIDAY), [[{ id: 'T-0032', from: 'PT0M', to: 'PT7H30M' }], 'PT7H30M', 'PT7H30M'], 'Thursday only, with Friday off');
  assert.deepEqual(booked(), [[{ id: 'T-0032', from: 'PT0M', to: 'PT15H' }], 'PT15H', 'PT15H'], 'Thursday and Friday by default');
  assert.deepEqual(booked(NO_FRIDAY.replace('thursday = "09:00-17:30"', 'thursday = "09:00-12:00"\nfriday = "13:00-15:00"')).slice(1), ['PT15H', 'PT15H'], 'short days are whole days');
});

test('events drops a deleted, cancelled or renamed PREP block from the booked time and its books line on the next Run, and puts back a books line the user deleted', () => {
  const d = calendar([...focus(10, 'PREP T-0032', '2026-10-13 09:00', '2026-10-13 10:00'), ...focus(11, 'PREP T-0032', '2026-10-14 09:00', '2026-10-14 09:30'),
    ...focus(12, 'PREP T-0032', '2026-10-15 09:00', '2026-10-15 11:00'), ...focus(14, 'PREP T-0032', '2026-10-16 09:00', '2026-10-16 09:15')]);
  setTask(d, 'T-0032', PREP_32);
  const all = [block(10, 'PREP T-0032', '2026-10-13T09:00', '2026-10-13T10:00'), block(11, 'PREP T-0032', '2026-10-14T09:00', '2026-10-14T09:30'),
    block(12, 'PREP T-0032', '2026-10-15T09:00', '2026-10-15T11:00'), block(14, 'PREP T-0032', '2026-10-16T09:00', '2026-10-16T09:15')];
  assert.deepEqual(events(d, all, '--whole-window').booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT3H45M' }]);
  fs.writeFileSync(path.join(d, 'RELATIONSHIPS.md'), read(d, 'RELATIONSHIPS.md').replace(/^- EV-0014 -> T-0032 \{kind: books\}\r?\n/m, ''));
  // 10 deleted from the calendar, 11 cancelled, 12 renamed
  const r = events(d, [all[1], all[2], all[3]].map((x, i) => i === 0 ? { ...x, cancelled: true } : i === 1 ? { ...x, subject: 'Focus: slides' } : x), '--whole-window');
  assert.deepEqual(r.booked, [{ id: 'T-0032', from: 'PT3H45M', to: 'PT15M' }]);
  assert.equal(bookedIn(d, 'T-0032'), 'PT15M');
  assert.deepEqual(booksLines(d), ['- EV-0014 -> T-0032 {kind: books}']);
});

test('events matches a PREP block in any case and with any separator and text after the ID, and reports one it leaves alone', () => {
  const d = calendar();
  setTask(d, 'T-0032', PREP_32);
  setTask(d, 'T-0033', 'type: task; priority: high; due-date: 2026-11-12');
  const doneBefore = read(d, 'DONE.md');
  const r = events(d, [block(50, 'prep t-32 deck', '2026-10-13T09:00', '2026-10-13T10:00'), block(51, 'PREP:T0033', '2026-10-13T11:00', '2026-10-13T12:00'),
    block(52, 'Prep T-0002', '2026-10-13T13:00', '2026-10-13T14:00'), block(53, 'PREP T-0999 slides', '2026-10-14T09:00', '2026-10-14T10:00'),
    block(54, 'PREP T-0027', '2026-10-14T11:00', '2026-10-14T12:00'), block(55, 'Prep time', '2026-10-14T13:00', '2026-10-14T14:00'),
    block(56, 'PREPARE T-0032', '2026-10-14T15:00', '2026-10-14T16:00'), block(57, 'PREP T-0032x', '2026-10-14T16:00', '2026-10-14T17:00')]);
  assert.deepEqual(r.booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT1H' }]);
  assert.deepEqual(r.prep_unmatched, [{ event: 'EV-0051', title: 'PREP:T0033', why: 'no estimate' }, { event: 'EV-0052', title: 'Prep T-0002', why: 'done' },
    { event: 'EV-0053', title: 'PREP T-0999 slides', why: 'unknown' }, { event: 'EV-0054', title: 'PREP T-0027', why: 'unknown' }]);
  assert.deepEqual(booksLines(d), ['- EV-0050 -> T-0032 {kind: books}']);
  assert.equal(taskLine(d, 'T-0033'), '- [ ] T-0033 Prepare for it {type: task; priority: high; due-date: 2026-11-12}');
  assert.equal(read(d, 'DONE.md'), doneBefore, 'a done Task is left alone');
});

test('events keeps the books lines of a Prep task once it is done, and adds none', () => {
  const d = clean();
  const line = taskLine(d, 'T-0032');
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(line + '\n', '').replace(line + '\r\n', ''));
  fs.appendFileSync(path.join(d, 'DONE.md'), line.replace('- [ ]', '- [x]').replace('}', '; done-date: 2026-11-05}') + '\n');
  const doneBefore = read(d, 'DONE.md');
  assert.deepEqual(booksLines(d), ['- EV-0010 -> T-0032 {kind: books}']);
  const r = events(d, [mine('PREP T-0032', '2026-11-04T14:00', '2026-11-04T16:00', 'AAMkAGI-focus-1104'), mine('PREP T-0032 more', '2026-11-05T14:00', '2026-11-05T15:00', 'more-1105')]);
  assert.deepEqual(r.booked, []);
  assert.deepEqual(r.prep_unmatched.map(u => [u.title, u.why]), [['PREP T-0032', 'done'], ['PREP T-0032 more', 'done']]);
  assert.deepEqual(booksLines(d), ['- EV-0010 -> T-0032 {kind: books}']);
  assert.equal(read(d, 'DONE.md'), doneBefore, 'its booked time is left alone');
});

test('events moves a Prep task\'s due with its Meeting while it is still the Meeting\'s old start, and not once the user has changed it', () => {
  const d = calendar([...meeting(10), ...meeting(11), ...meeting(12)]);
  setTask(d, 'T-0032', 'type: task; priority: high; due-date: 2026-10-14; due-time: 10:00; prep-estimate-duration: PT1H');
  setTask(d, 'T-0033', 'type: task; priority: high; due-date: 2026-10-13; prep-estimate-duration: PT1H');
  setTask(d, 'T-0012', 'type: task; priority: high; due-date: 2026-10-14; due-time: 10:00', 'Not a Prep task');
  fs.appendFileSync(path.join(d, 'RELATIONSHIPS.md'), '- T-0032 -> EV-0010 {kind: prepares}\n- T-0033 -> EV-0011 {kind: prepares}\n- T-0012 -> EV-0012 {kind: prepares}\n');
  const later = { start: london('2026-10-16T10:00'), end: london('2026-10-16T11:00') };
  const r = events(d, [row(10, later), row(11, later), row(12, later)]);
  assert.deepEqual(r.prep_due, [{ id: 'T-0032', event: 'EV-0010', from: '2026-10-14 10:00', to: '2026-10-16 10:00' }]);
  assert.match(taskLine(d, 'T-0032'), /due-date: 2026-10-16; due-time: 10:00;/);
  assert.match(taskLine(d, 'T-0033'), /due-date: 2026-10-13;/);
  assert.match(taskLine(d, 'T-0012'), /due-date: 2026-10-14; due-time: 10:00\}/);
});

test('what a Personal Event is called is in no output of any command, and in no file but the calendar\'s own', () => {
  const d = folder(), WORD = 'Zyzzyva', LATER = '2026-12-01T09:00:00Z', seen = [], CAL = ['events', 'outlook-calendar'];
  const say = (args, input, now) => { const r = run(d, args, input, now); seen.push([args.join(' '), r.out]); return r; };
  const at = (o) => ({ ...mine(`${WORD} clinic`, '2026-10-14T19:00', '2026-10-14T20:00', 'z1'), ...o });
  // new, the same, moved, renamed, cancelled, back, gone
  for (const rows of [[at()], [at()], [at({ start: london('2026-10-15T19:00'), end: london('2026-10-15T20:00') })], [at({ subject: `${WORD} check-up` })], [at({ cancelled: true })], [at()], []]) {
    assert.equal(say([...CAL, '--whole-window'], rows).code, 0);
  }
  for (const o of [{ start: undefined }, { start: WORD }, { end: { dateTime: WORD } }, { 'event-id': '' }, { response: WORD }, { attendees: WORD }, { event_id: 'x' }]) assert.equal(say(CAL, [at(o)]).code, 1);
  for (const broken of [`[{"subject": "${WORD}" "start"`, WORD]) assert.equal(say(CAL, broken).code, 1);
  say(['check']); say(['preptime']); say(['state', 'outlook-calendar']); say(['comment', 'EV-0012', '--author', 'calendar'], 'Text'); say(['ref', 'EV-0012', 'cal|2026-10-14|x']);
  say(['match'], [{ key: 'a', scheme: 'mail', subject: 'Clinic' }, { key: 'b', scheme: 'mail', subject: 'Clinic times', conversation: 'c' }]);
  // EV-0012 is the Personal Event: each command that takes an ID is given it, whether it does what it is asked or refuses
  const id = 'EV-0012', mail = 'outlook-mail';
  for (const args of [['comment', id, '--author', 'email', 'Text.'], ['comment', id, '--author', 'email', '--to-acknowledge', 'Text.'], ['comment', id, '--author', 'email', '--suggests', 'done', 'Text.'],
    ...['people-involved', 'start-datetime', 'status', 'title'].map(f => ['change', id, '--author', 'email', '--field', f, '--to', 'Declan Moss', 'Text.']),
    ['interaction', id, '--kind', 'linked', '--person', 'Declan Moss'], ['interaction', id, '--kind', 'done', '--person', 'Declan Moss'],
    ['who', 'Declan Moss'], ['score'], ['score', '--report'], ['state', mail]]) say(args);
  say(['propose', mail], [rel([id, 'T-0012'])]);
  say(['propose', mail], [rel(['T-0012', id], { kind: 'prepares' })]);
  say(['propose', mail], [rel([id, 'SYS-0001'], { kind: 'concerns' })]);
  say(['propose', mail], [newPerson({ items: [id] })]);
  say(['propose', mail], [{ change: 'involved', item: id, person: 'P-0003', 'received-datetime': '2026-10-12T08:14:00Z', why: 'Text.' }]);
  say(['add', mail], [draft({ description: `For ${id}.` })]);
  say(['add', mail], [draft({ title: 'Meet', type: 'meeting' })]);
  say(['ignore'], [{ 'feed-key': 'mail|clinic', reason: 'not mine' }]);
  say(['match'], [{ key: 'c', scheme: 'cal', subject: 'Clinic', date: '2026-10-14', suffix: 'transcript-1' }, { key: 'd', scheme: 'mail', subject: 'Clinic', 'meeting-date': '2026-10-14' }, { key: 'e', scheme: 'mail', pass: 'ask', subject: 'Clinic', when: '2026-10-09T10:00:00Z' }]);
  say(['log'], 'A Run.');
  assert.match(eventBlock(d, id), new RegExp(`^- ${id} ${WORD} clinic \{kind: personal`));
  assert.ok(say(['commit', 'outlook-calendar', `last-run-utc=${LATER}`], undefined, LATER).json.archived > 0);
  say(['check'], undefined, LATER); say(['upgrade']);
  assert.match(read(d, 'CALENDAR-ARCHIVE.md'), new RegExp(WORD));
  seen.forEach(([what, o]) => assert.doesNotMatch(o, new RegExp(WORD, 'i'), what));
  const named = fs.readdirSync(d).filter(f => f.endsWith('.md') && read(d, f).toLowerCase().includes(WORD.toLowerCase()));
  assert.deepEqual(named, ['CALENDAR-ARCHIVE.md']);
});

test('a calendar commit moves each Event whose last day is over 30 days ago to the archive, whatever its kind or status', () => {
  const gone = [...tracked(10, 'kind: meeting; start-datetime: 2026-09-11 10:00; status: scheduled; acknowledged: no', 'description: Kept as it is'), ...tracked(11, 'kind: personal; start-date: 2026-09-01; end-date: 2026-09-11; status: cancelled'),
    ...tracked(12, 'kind: focus; start-datetime: 2026-09-11 22:00; end-datetime: 2026-09-12 00:00; status: scheduled')];
  const kept = [...tracked(13, 'kind: meeting; start-datetime: 2026-09-12 10:00; status: scheduled'), ...tracked(14, 'kind: personal; start-date: 2026-09-01; end-date: 2026-09-12; status: scheduled')];
  const d = calendar([...gone, ...kept]), start = read(d, 'CALENDAR.md');
  // another feed's commit, and one that records no run, leave the calendar be
  for (const a of [['outlook-mail', 'last-result=x'], ['outlook-calendar', 'last-result=x']]) assert.equal(run(d, ['commit', ...a]).json.archived, undefined);
  assert.equal(read(d, 'CALENDAR.md'), start);
  const c = run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]);
  assert.equal(c.code, 0, c.out);
  assert.equal(c.json.archived, 3);
  assert.equal(read(d, 'CALENDAR.md'), ['# Calendar', '<!-- next-id: 50 -->', '', ...kept, ''].join('\n'));
  const archive = ['# Calendar archive', '', ...gone, ''].join('\n');
  assert.equal(read(d, 'CALENDAR-ARCHIVE.md'), archive);
  assert.equal(run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]).json.archived, 0);
  assert.equal(read(d, 'CALENDAR-ARCHIVE.md'), archive);
  assert.equal(run(d, ['check']).code, 0);
});

test('a calendar commit leaves an Event whose start is no day in the calendar where it is, whenever its end was', () => {
  const undated = [...tracked(15, 'kind: meeting; start-date: 2026-02-31; end-date: 2026-09-01; status: scheduled'),
    ...tracked(16, 'kind: focus; start-datetime: 2026-08-32 10:00; end-datetime: 2026-09-01 11:00; status: scheduled')];
  const gone = tracked(10, 'kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled');
  const d = calendar([...gone, ...undated]);
  const c = run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]);
  assert.equal(c.code, 0, c.out);
  assert.equal(c.json.archived, 1);
  assert.equal(read(d, 'CALENDAR.md'), ['# Calendar', '<!-- next-id: 50 -->', '', ...undated, ''].join('\n'));
  assert.equal(read(d, 'CALENDAR-ARCHIVE.md'), ['# Calendar archive', '', ...gone, ''].join('\n'));
});

test('a calendar commit clears up a move cut short, and leaves a different archived Event that has the same ID for check to report', () => {
  const commit = d => assert.equal(run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]).code, 0);
  const old = 'kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled', later = 'kind: meeting; start-datetime: 2026-10-14 10:00; status: scheduled', ids = [...'ab'].map(c => `feed-key: calid|${c}`);
  // the same Event: its lines are the same, or they share the calendar's own ID
  for (const [here, there] of [[tracked(10, old), tracked(10, old)], [tracked(10, old, ids[0]), tracked(10, old, ids[0])], [tracked(10, later, 'description: Back', ids[0], ids[1]), tracked(10, old, ids[1])]]) {
    const d = calendar(here, there);
    commit(d);
    const both = read(d, 'CALENDAR.md') + read(d, 'CALENDAR-ARCHIVE.md');
    assert.equal(both.split(here.join('\n')).length, 2);
    assert.equal(both.match(/^- EV-0010 /gm).length, 1);
    assert.equal(run(d, ['check']).code, 0);
  }
  // another Event, by its calendar ID or with none to go by
  for (const there of [tracked(10, old, 'description: Another', ids[1]), tracked(10, old, 'description: Another')]) for (const [when, said] of [[later, /EV-0010 is in both CALENDAR\.md and CALENDAR-ARCHIVE\.md/], [old, /CALENDAR-ARCHIVE\.md: EV-0010 is used twice/]]) {
    const here = tracked(10, when, 'description: This', ids[0]), d = calendar(here, there);
    commit(d); commit(d);
    const both = read(d, 'CALENDAR.md') + read(d, 'CALENDAR-ARCHIVE.md');
    for (const e of [here, there]) assert.equal(both.split(e.join('\n')).length, 2, both);
    const c = run(d, ['check']);
    assert.equal(c.code, 1);
    assert.match(c.out, said);
  }
});

test('a calendar commit clears up an Event that a move cut short left in both files, keeping CALENDAR.md\'s copy', () => {
  const old = (n, t) => `- EV-00${n} ${t} {kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled}\n  - feed-key: calid|id-${n}`;
  const live = '- EV-0011 Live {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled}\n  - feed-key: calid|id-11';
  const d = calendar([old(10, 'Newer copy'), live], [old(10, 'Older copy'), old(11, 'Before it moved'), old(12, 'Other')]);
  assert.equal(run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]).code, 0);
  const entries = (f) => read(d, f).match(/^- .*\n {2}- .*$/gm);
  assert.deepEqual(entries('CALENDAR.md'), [live]);
  assert.deepEqual(entries('CALENDAR-ARCHIVE.md'), [old(12, 'Other'), old(10, 'Newer copy')]);
  assert.equal(run(d, ['check']).code, 0);
});

