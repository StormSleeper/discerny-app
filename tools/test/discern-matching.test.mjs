// Tests for tools/discern.mjs: matching mail and calendar messages to Items. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-matching.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  folder, run, read, CLI, NOW, REPO, snapshot, event, calendar, tracked, meeting, events, NOTHING, eventBlock, focus, block,
  draft, m, EV, withSettings,
} from './discern-setup.mjs';

test('mail matching: short subjects, ambiguity, notices, waiting and replies (E1-E6)', () => {
  const d = folder();
  const r = run(d, ['match'], [
    { key: 'E1', scheme: 'mail', subject: 'Review', sender: 'rosa.kim@pennywhistle.example' },
    { key: 'E2', scheme: 'mail', subject: 'Re: Management review' },
    { key: 'E3', scheme: 'mail', subject: 'Cancelled: Weekly QA sync' },
    { key: 'E4', scheme: 'mail', subject: 'RE: Fable Range – retest of Owl and Dragon', sender: 'helena.sorensen@brightmark.example' },
    { key: 'E5', scheme: 'mail', pass: 'ask', subject: 'RE: SCAR-031 – colour variation in Russet felt, lot RF-2207', when: '2026-10-09T10:00:00Z' },
    { key: 'E6', scheme: 'mail', pass: 'ask', subject: 'RE: Load rig calibration certificate expiring 30 Sep', when: '2026-10-09T10:00:00Z' },
    { key: 'acc', scheme: 'mail', subject: 'Accepted: Imogen / Oliver 1:1' },
    { key: 'ign', scheme: 'mail', subject: "Puppeteers' Guild newsletter – September" },
    { key: 'self', scheme: 'mail', subject: 'Notes', sender: 'Imogen.Hartley@pennywhistle.example' },
    { key: 'askto', scheme: 'mail', pass: 'ask', subject: 'Samples for the Owl retest', sender: 'imogen.hartley@pennywhistle.example', recipient: 'helena.sorensen@brightmark.example' },
  ]);
  const by = Object.fromEntries(r.json.map(x => [x.key, x]));
  assert.equal(by.E1.outcome, 'new');
  assert.equal(by.E1.who, null);
  assert.equal(by.E2.outcome, 'ambiguous');
  assert.deepEqual(by.E2.ids.sort(), ['EV-0002', 'T-0030']);
  assert.equal(by.E3.outcome, 'drop');
  assert.equal(by.E4.outcome, 'waiting');
  assert.deepEqual(by.E4.ids, ['T-0022']);
  assert.equal(by.E4.who, 'Helena Sørensen');
  // News from the person an Item waits on is a Comment to acknowledge; what the user did is a Comment needing none.
  assert.match(by.E4.action, /^if it is from the person T-0022 waits on, comment: discern comment T-0022 --author email --to-acknowledge --sender 'Helena Sørensen' 'Helena replied on <d Mon>: <what they said, in a sentence>'/);
  assert.equal(by.E5.action, "comment: discern comment T-0007 --author email 'Chased <who> on 9 Oct.'");
  assert.equal(by.E6.action, "comment: discern comment T-0009 --author email 'You replied on 9 Oct.'");
  assert.equal(by.acc.outcome, 'drop');
  assert.equal(by.ign.outcome, 'ignored');
  assert.equal(by.self.from_user, true);
  assert.equal(by.self.outcome, 'drop');
  assert.equal(by.self.who, undefined);
  assert.equal(by.askto.from_user, undefined);
  assert.equal(by.askto.who, 'Helena Sørensen');
  assert.equal(by.askto.outcome, 'new');
});

test('a mail on a tracked Meeting\'s thread that asks for or promises work is a new Task related to the Meeting, not an update to it', () => {
  const r = run(folder(), ['match'], [{ key: 'm', scheme: 'mail', subject: 'Re: Management review – Q3 2026', sender: 'oliver.pemberton@pennywhistle.example' }]);
  const m = r.json[0];
  assert.equal(m.outcome, 'open');
  assert.deepEqual(m.ids, ['EV-0002']);
  assert.match(m.action, /ask, a commitment or a material change \(a new agenda, a pre-read\)[^;]*new Task related to EV-0002, due before it starts \(2026-10-22 10:00\)/);
  assert.match(m.action, /new place is a Comment to acknowledge on EV-0002; a new attendee is one of its people involved: discern change EV-0002 --author <your word> --field people-involved /);
  assert.match(m.action, /new time or a cancellation[^;]*nothing: the calendar keeps EV-0002 in step/);
  assert.doesNotMatch(m.action, /unless it adds an ask/);
});

test('a message about a Meeting that is past, cancelled or archived is a new Task related to it, with nothing due before it starts and nothing to reopen', () => {
  const on = (n, start, status = 'scheduled') => tracked(n, `kind: meeting; start-datetime: ${start}; status: ${status}`, `feed-key: mail|Event ${n}`, `feed-key: cal|${start.slice(0, 10)}|event ${n}`, `feed-key: teams|chat${n}@thread.v2|*`);
  const d = calendar([...on(10, '2026-10-12 15:30'), ...on(11, '2026-10-12 17:00'), ...on(12, '2026-10-14 10:00', 'cancelled')], on(13, '2026-09-01 10:00'));
  const r = run(d, ['match'], [10, 11, 12, 13].map(n => ({ key: n, scheme: 'mail', subject: `Re: Event ${n}`, sender: 'oliver.pemberton@pennywhistle.example' })));
  assert.deepEqual(r.json.map(m => [m.outcome, ...m.ids]), [['open', 'EV-0010'], ['open', 'EV-0011'], ['open', 'EV-0012'], ['archived', 'EV-0013']]);
  r.json.forEach(m => assert.match(m.action, new RegExp(`a new Task related to ${m.ids[0]}([,;]|$)`)));
  assert.match(r.json[1].action, /due before it starts \(2026-10-12 17:00\)/);
  for (const n of [0, 2, 3]) assert.doesNotMatch(r.json[n].action, /before it starts/);
  assert.doesNotMatch(r.json[3].action, /reopen/);
  // a message in its chat, and what the user sent
  const [chat, old, ask] = run(d, ['match'], [{ scheme: 'teams', chat: '19:chat11@thread.v2', message: '1' }, { scheme: 'teams', chat: '19:chat13@thread.v2', message: '1' },
    { scheme: 'mail', pass: 'ask', subject: 'Event 13', when: '2026-10-09T10:00:00Z' }]).json;
  assert.deepEqual([chat.outcome, ...chat.ids], ['related', 'EV-0011']);
  assert.match(chat.action, /^same topic as EV-0011: .*a new Task related to EV-0011, due before it starts \(2026-10-12 17:00\)/);
  assert.doesNotMatch(chat.action, /--field <due-date|suggests done/);
  assert.equal(old.outcome, 'new', 'an archived Meeting\'s chat may be about anything by now');
  assert.equal(ask.action, 'drop');
});

test('a message about a Meeting whose start is no day in the calendar is a new Task related to it, with nothing due before it starts', () => {
  const on = (n, meta) => tracked(n, `kind: meeting; ${meta}; status: scheduled`, `feed-key: mail|Event ${n}`);
  const d = calendar([...on(10, 'start-datetime: 2027-02-31 10:00; end-datetime: 2027-03-03 11:00'), ...on(11, 'start-date: 2026-13-01'), ...on(12, 'start-datetime: 2026-10-22 10:00')]);
  const r = run(d, ['match'], [10, 11, 12].map(n => ({ key: n, scheme: 'mail', subject: `Re: Event ${n}`, sender: 'oliver.pemberton@pennywhistle.example' })));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.map(m => [m.outcome, ...m.ids]), [['open', 'EV-0010'], ['open', 'EV-0011'], ['open', 'EV-0012']]);
  for (const n of [0, 1]) {
    assert.match(r.json[n].action, new RegExp(`a new Task related to ${r.json[n].ids[0]}([,;]|$)`));
    assert.doesNotMatch(r.json[n].action, /before it starts/);
  }
  assert.match(r.json[2].action, /due before it starts \(2026-10-22 10:00\)/);
});

test('a thread held by both a Meeting and an Item is news on the Item, and a Meeting is never offered a Due date, a status or being finished', () => {
  const d = calendar(tracked(10, 'kind: meeting; start-datetime: 2026-10-14 10:00; status: scheduled', 'feed-key: mail|Goods-in walkthrough'));
  // the Task an ask on the Meeting's thread makes has the thread's key too
  const r = run(d, ['add', 'outlook-mail'], [draft({ title: 'Book the bay', 'feed-keys': ['mail|Goods-in walkthrough'] })]);
  assert.equal(r.code, 0, r.out);
  assert.match(run(d, ['add', 'outlook-mail'], [draft({ title: 'Again', 'feed-keys': ['mail|Goods-in walkthrough'] })]).json.error, /duplicate/);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').trimEnd() + '\n' + read(d, 'INBOX.md').split(/\r?\n(?=- )/).find(x => /T-0034/.test(x)).trimEnd() + '\n');
  const m = run(d, ['match'], [{ scheme: 'mail', subject: 'RE: Goods-in walkthrough', sender: 'oliver.pemberton@pennywhistle.example' }]).json[0];
  assert.equal(m.outcome, 'open');
  assert.deepEqual(m.ids.sort(), ['EV-0010', 'T-0034']);
  assert.match(m.action, /discern change T-0034 --author email --sender 'Oliver Pemberton' --field <due-date/);
  assert.match(m.action, /about EV-0010 is assessed as a new Task related to EV-0010, due before it starts \(2026-10-14 10:00\)/);
  assert.doesNotMatch(m.action, /whichever/);
});

test('a Focus block or Personal Event is never matched, by its title or by a feed key', () => {
  const on = (n, kind) => tracked(n, `kind: ${kind}; start-datetime: 2026-10-14 10:00; status: scheduled`, `feed-key: mail|Event ${n}`, `feed-key: cal|2026-10-14|event ${n}`, `feed-key: teams|chat${n}@thread.v2|*`);
  const d = calendar([...on(10, 'personal'), ...on(11, 'focus')], on(12, 'personal'));
  const r = run(d, ['match'], [10, 11, 12].flatMap(n => [{ scheme: 'mail', subject: `Event ${n}`, 'meeting-date': '2026-10-14' }, { scheme: 'teams', chat: `19:chat${n}@thread.v2`, message: '1', subject: `Event ${n}`, 'meeting-date': '2026-10-14' }]));
  assert.deepEqual(r.json.map(m => [m.outcome, ...m.ids]), Array(6).fill(['new']));
});

test('an ask ambiguous between a Meeting and another Item may update the other Item, but about the Meeting it is a new Task related to it (E2)', () => {
  const r = run(folder(), ['match'], [{ key: 'E2', scheme: 'mail', subject: 'Re: Management review', sender: 'oliver.pemberton@pennywhistle.example' }]);
  const e2 = r.json[0];
  assert.equal(e2.outcome, 'ambiguous');
  assert.match(e2.action, /plainly continues T-0030, it is news on it: a new Due date, status or person with discern change T-0030 --author email --sender 'Oliver Pemberton' --field <due-date, due-time, status, waiting-on or people-involved>/);
  assert.match(e2.action, /about EV-0002 is assessed as a new Task related to EV-0002[^;]*name (EV-0002, T-0030|T-0030, EV-0002) in its description/);
  assert.doesNotMatch(e2.action, /one of (T|EV)-00\d\d, (T|EV)-00\d\d/);
});

test('an ask on the thread of a Meeting waiting in the Inbox as new is a new Task related to it, not an update to it', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), read(d, 'CALENDAR.md').replace(/^(- EV-0006 [^\n{]*\{)/m, '$1acknowledged: no; '));
  const r = run(d, ['match'], [{ key: 'm', scheme: 'mail', subject: 'RE: Mk4 FAI – Tue 20 Oct', sender: 'declan.moss@stageworks.example' }]);
  const m = r.json[0];
  assert.equal(m.outcome, 'open');
  assert.deepEqual(m.ids, ['EV-0006']);
  assert.match(m.action, /ask, a commitment or a material change[^;]*new Task related to EV-0006, due before it starts \(2026-10-20 10:30\)/);
  assert.doesNotMatch(m.action, /unless it adds an ask/);
});

test('a calendar candidate is never the user\'s own message, even when the user organises the event and is passed as its sender', () => {
  const r = run(folder(), ['match'], [
    { key: 'prep', scheme: 'cal', subject: 'Supplier quality day', date: '2026-10-28', suffix: 'prep', sender: 'imogen.hartley@pennywhistle.example' },
    { key: 'actions', scheme: 'cal', subject: 'Supplier quality day', date: '2026-10-28', suffix: 'actions', sender: 'imogen.hartley@pennywhistle.example' },
  ]);
  for (const x of r.json) {
    assert.equal(x.from_user, undefined, x.key);
    assert.equal(x.outcome, 'new', x.key);
    assert.doesNotMatch(x.action, /^drop/, x.key);
  }
  assert.equal(r.json[0].ref, 'cal|2026-10-28|supplier quality day|prep');
});

test('a decline for a Meeting with 4 people invited is a Task to reply to the sender, due a day after it was received', () => {
  const r = run(folder(), ['match'], [
    { key: 'dec', scheme: 'mail', subject: 'Declined: Goods-in walkthrough', sender: 'meera.ilangovan@pennywhistle.example',
      when: '2026-10-13T12:00:00Z', invited: 4, 'meeting-start': { dateTime: '2026-10-20T10:00:00', timeZone: 'Europe/London' } },
  ]);
  assert.equal(r.code, 0, r.out);
  const [dec] = r.json;
  assert.equal(dec.outcome, 'reply');
  assert.equal(dec.title, 'Reply to Meera Ilangovan: Goods-in walkthrough');
  assert.equal(dec.who, 'Meera Ilangovan');
  assert.equal(dec['due-date'], '2026-10-14');
  assert.equal(dec['due-time'], '13:00');
});

test('a decline for a Meeting with 5 people invited, and a cancellation, are dropped even when they match a tracked Item', () => {
  const r = run(folder(), ['match'], [
    { key: 'dec5', scheme: 'mail', subject: 'Declined: Weekly QA sync', sender: 'meera.ilangovan@pennywhistle.example', when: '2026-10-13T12:00:00Z', invited: 5 },
    { key: 'cxl', scheme: 'mail', subject: 'Cancelled: Weekly QA sync', sender: 'meera.ilangovan@pennywhistle.example', when: '2026-10-13T12:00:00Z' },
  ]);
  assert.equal(r.code, 0, r.out);
  const by = Object.fromEntries(r.json.map(x => [x.key, x]));
  assert.equal(by.dec5.outcome, 'drop');
  assert.equal(by.cxl.outcome, 'drop');
});

test('a decline whose event the agent could not find, a tentative proposing a new time and a reply that asks something are Tasks; an Accepted reply and an invitation are dropped', () => {
  const from = { sender: 'declan.moss@pennywhistle.example', when: '2026-10-13T12:00:00Z' };
  const r = run(folder(), ['match'], [
    { key: 'unknown', scheme: 'mail', subject: 'Declined: Rig design review', ...from },
    { key: 'newtime', scheme: 'mail', subject: 'Tentative: Rig design review', 'new-time': true, invited: 9, ...from },
    { key: 'tent', scheme: 'mail', subject: 'Tentative: Rig design review', invited: 9, ...from },
    { key: 'asks', scheme: 'mail', subject: 'Accepted: Rig design review', asks: true, invited: 9, ...from },
    { key: 'acc', scheme: 'mail', subject: 'Accepted: Rig design review', invited: 2, ...from },
    { key: 'plainasks', scheme: 'mail', subject: 'RE: Rig design review', invite: 'reply', asks: true, ...from },
    { key: 'req', scheme: 'mail', subject: 'Rig design review', invite: 'request', ...from },
    { key: 'upd', scheme: 'mail', subject: 'Updated: Rig design review', asks: true, ...from },
  ]);
  assert.equal(r.code, 0, r.out);
  const by = Object.fromEntries(r.json.map(x => [x.key, x]));
  for (const k of ['unknown', 'newtime', 'asks', 'plainasks']) {
    assert.equal(by[k].outcome, 'reply', k);
    assert.equal(by[k].title, 'Reply to Declan Moss: Rig design review', k);
    assert.equal(by[k].who, 'Declan Moss', k);
  }
  for (const k of ['tent', 'acc', 'req', 'upd']) assert.equal(by[k].outcome, 'drop', k);
});

// A decline for a small Meeting, received at `when`: a reply Task. 2026-10-15 is a Thursday, and the Example's time zone is an hour ahead of UTC.
const decline = when => ({ key: when, scheme: 'mail', subject: 'Declined: Goods-in walkthrough', sender: 'meera.ilangovan@pennywhistle.example', when, invited: 3 });
const dues = r => r.json.map(x => `${x['due-date']} ${x['due-time']}`);
const NO_FRIDAY = '[working-hours]\nmonday = "09:00-17:30"\ntuesday = "09:00-17:30"\nwednesday = "09:00-17:30"\nthursday = "09:00-17:30"\n';
const MON_SAT = '[working-hours]\nmonday = "09:00-17:30"\ntuesday = "09:00-17:30"\nwednesday = "09:00-17:30"\nthursday = "09:00-17:30"\nfriday = "09:00-17:30"\nsaturday = "09:00-17:30"\n';

test('a reply Task is due the next working day by [working-hours], at the same time: with none set, Monday to Friday', () => {
  const r = run(folder(), ['match'], [decline('2026-10-15T12:00:00Z'), decline('2026-10-16T12:00:00Z'), decline('2026-10-17T08:30:00Z')]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(dues(r), ['2026-10-16 13:00', '2026-10-19 13:00', '2026-10-19 09:30']);
});

test('a reply Task for a User whose Friday is off is due on the Monday, not the Friday', () => {
  const r = run(withSettings(folder(), NO_FRIDAY), ['match'], [decline('2026-10-14T12:00:00Z'), decline('2026-10-15T12:00:00Z')]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(dues(r), ['2026-10-15 13:00', '2026-10-19 13:00']);
});

test('a reply Task for a User who works Saturdays can be due on a Saturday, and their Sunday is still off', () => {
  const r = run(withSettings(folder(), MON_SAT), ['match'], [decline('2026-10-16T12:00:00Z'), decline('2026-10-17T08:30:00Z')]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(dues(r), ['2026-10-17 13:00', '2026-10-19 09:30']);
});

test('a reply Task for a User whose Friday is off is still due at the Meeting\'s start when that comes first', () => {
  const r = run(withSettings(folder(), NO_FRIDAY), ['match'], [
    { ...decline('2026-10-15T12:00:00Z'), 'meeting-start': { dateTime: '2026-10-16T08:00:00', timeZone: 'UTC' } },
  ]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(dues(r), ['2026-10-16 09:00']);
});

test('a reply Task is due at the Meeting\'s start when the Meeting starts before the day is up', () => {
  const r = run(folder(), ['match'], [
    { key: 'soon', scheme: 'mail', subject: 'Declined: Goods-in walkthrough', sender: 'meera.ilangovan@pennywhistle.example',
      when: '2026-10-16T12:00:00Z', invited: 3, 'meeting-start': { dateTime: '2026-10-19T08:00:00', timeZone: 'UTC' } },
  ]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.json[0]['due-date'], r.json[0]['due-time']], ['2026-10-19', '09:00']);
});

test('a two-part teams feed key in IGNORED.md, as discern ignore wrote one for a whole chat, still ignores the chat', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'IGNORED.md'), read(d, 'IGNORED.md').replace(/\s*$/, '\n- teams|19:ab12cd {ignored-date: 2026-10-18; reason: personal}\n'));
  const r = run(d, ['match'], [
    { key: 'chat', scheme: 'teams', chat: '19:ab12cd34@thread.v2', message: '1' },
    { key: 'other', scheme: 'teams', chat: '19:ab99ff@thread.v2', message: '1' },
  ]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.map(x => [x.key, x.outcome]), [['chat', 'ignored'], ['other', 'new']]);
});

test('teams matching: message and whole-chat refs, containers by prefix (E19)', () => {
  const d = folder();
  const r = run(d, ['match'], [
    { key: 'related', scheme: 'teams', chat: '19:b77d02f3a9@thread.v2', message: '1760000000001' },
    { key: 'exact', scheme: 'teams', chat: '19:c40e9a77@thread.v2', message: '1758532500211' },
    { key: 'ignored', scheme: 'teams', chat: '19:c40e9a77@thread.v2', message: '1758962400456' },
    { key: 'new', scheme: 'teams', chat: '19:ffff@unq.gbl.spaces', message: '1' },
  ]);
  const by = Object.fromEntries(r.json.map(x => [x.key, x]));
  assert.equal(by.related.outcome, 'related');
  assert.deepEqual(by.related.ids, ['T-0021']);
  assert.equal(by.related.ref, 'teams|b77d02f3a9@thread.v2|1760000000001');
  assert.equal(by.exact.outcome, 'open');
  assert.equal(by.ignored.outcome, 'ignored');
  assert.equal(by.new.outcome, 'new');
});

test('calendar matching: only what comes from an event is matched, by its feed key with a suffix, and the events themselves go to discern events (E20, E21, E26)', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/^(- \[ \] T-0032 [^\n]*\n(?: {2}[^\n]*\n)*)/m, '$1  - feed-key: cal|2026-10-20|mk4 fai – tue 20 oct|minutes\n'));
  const r = run(d, ['match'], [
    { key: 'had', scheme: 'cal', subject: 'Mk4 FAI – Tue 20 Oct', start: { dateTime: '2026-10-20T10:30:00', timeZone: 'Europe/London' }, suffix: 'minutes' },
    { key: 'new', scheme: 'cal', subject: 'Mk4 FAI – Tue 20 Oct', date: '2026-10-20', suffix: 'transcript-1' },
  ]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.map(x => [x.key, x.outcome, ...x.ids]), [['had', 'open', 'T-0032'], ['new', 'new']]);
  assert.deepEqual(r.json[1].refs, ['cal|2026-10-20|mk4 fai – tue 20 oct|transcript-1']);
  // the event itself, however it stands
  for (const o of [{}, { 'event-id': 'AAMkAGI-fable-gonogo-1021' }, { cancelled: true }, { free: true }]) {
    const x = run(d, ['match'], [{ key: 'E20', scheme: 'cal', subject: 'Mk4 FAI – Tue 20 Oct', date: '2026-10-20', ...o }]);
    assert.equal(x.code, 1, x.out);
    assert.match(x.json.error, /item E20: .*suffix.*discern events <feed>/);
    assert.doesNotMatch(x.json.error, /FAI/);
  }
});

test('events puts a new Meeting in CALENDAR.md, waiting to be acknowledged, at its local start', () => {
  const d = folder(), before = snapshot(d);
  const r = events(d, [event({ end: { dateTime: '2026-10-14T10:00:00', timeZone: 'UTC' }, 'web-link': 'https://outlook.example/1' })]);
  assert.deepEqual(r, { ...NOTHING, added: [{ id: 'EV-0012', title: 'Calibration review', kind: 'meeting', start: '2026-10-14 10:00' }],
    to_read: [{ id: 'EV-0012', 'event-id': 'AAMkAGI-calibration-1014', start: '2026-10-14 10:00' }, { id: 'EV-0008', 'event-id': 'AAMkAGI-brightmark-retest-1104', start: '2026-10-14 11:00' }] });
  assert.equal(eventBlock(d, 'EV-0012'), ['- EV-0012 Calibration review {kind: meeting; start-datetime: 2026-10-14 10:00; end-datetime: 2026-10-14 11:00; status: scheduled; people-involved: Declan Moss; organiser-email: declan.moss@pennywhistle.example; acknowledged: no; feed: outlook-calendar}',
    '  - origin: Calendar "Calibration review" organised by Declan Moss', '  - link: [Outlook event](https://outlook.example/1)',
    '  - feed-key: cal|2026-10-14|calibration review', '  - feed-key: calid|AAMkAGI-calibration-1014'].join('\n'));
  assert.match(read(d, 'CALENDAR.md'), /<!-- next-id: 13 -->/);
  const after = snapshot(d);
  assert.deepEqual(Object.keys(after).filter(f => JSON.stringify(after[f]) !== JSON.stringify(before[f])), ['CALENDAR.md']);
});

test('transcript items share an event but not a calid ref', () => {
  const d = folder();
  const m = run(d, ['match'], [{ scheme: 'cal', subject: 'QA weekly', date: '2026-10-12', 'event-id': 'ev1', suffix: 'transcript-1' }]).json[0];
  assert.deepEqual(m.refs, ['cal|2026-10-12|qa weekly|transcript-1']);
  const t = (n) => draft({ title: `Action ${n}`, 'received-datetime': undefined, derived: true, 'feed-keys': [`cal|2026-10-12|qa weekly|transcript-${n}`, 'calid|ev1'] });
  assert.equal(run(d, ['add', 'outlook-mail'], [t(1), t(2)]).code, 0);
});

// A person whose name holds a ' and who has written about T-0009, and the match on their mail.
function obrien() {
  const d = folder();
  const people = read(d, 'PEOPLE.md').replace(/<!-- next-id: (\d+) -->/, (x, n) => '<!-- next-id: ' + (+n + 1) + ' -->');
  const id = 'P-00' + /<!-- next-id: (\d+) -->/.exec(read(d, 'PEOPLE.md'))[1];
  fs.writeFileSync(path.join(d, 'PEOPLE.md'), people.trimEnd() + '\n- Niamh O\'Brien {id: ' + id + '; company: Rigwell; external: yes; emails: niamh.obrien@rigwell.example}\n');
  const r = run(d, ['match'], [{ key: 'n', scheme: 'mail', subject: 'RE: Load rig calibration certificate expiring 30 Sep', sender: 'niamh.obrien@rigwell.example' }]);
  assert.equal(r.code, 0, r.out);
  return { d, id, m: r.json[0] };
}
// The discern commands an action gives, each up to the ; or ( that ends it.
const commands = action => action.match(/discern (comment|change) [^;(]*/g) || [];

test('every discern comment and change command that match gives has its name and text in single quotes', () => {
  const d = folder();
  const r = run(d, ['match'], [
    { key: 'wait', scheme: 'mail', subject: 'RE: Fable Range – retest of Owl and Dragon', sender: 'helena.sorensen@brightmark.example' },
    { key: 'chase', scheme: 'mail', pass: 'ask', subject: 'RE: SCAR-031 – colour variation in Russet felt, lot RF-2207', when: '2026-10-09T10:00:00Z' },
    { key: 'amb', scheme: 'mail', subject: 'Re: Management review', sender: 'oliver.pemberton@pennywhistle.example' },
    { key: 'mtg', scheme: 'mail', subject: 'Re: Management review – Q3 2026', sender: 'oliver.pemberton@pennywhistle.example' },
    { key: 'teams', scheme: 'teams', chat: '19:c40e9a', message: '1758532500211', sender: 'kwame.mensah@pennywhistle.example' },
  ]);
  const cmds = r.json.flatMap(x => commands(x.action));
  assert.ok(cmds.length >= 8, r.out);
  for (const c of cmds) assert.doesNotMatch(c, /"/, c); // the Example has no name with a '
  const by = Object.fromEntries(r.json.map(x => [x.key, x]));
  assert.match(by.mtg.action, /discern change EV-0002 --author <your word> --field people-involved --to '<their name>' '<why, in a sentence>'/);
  assert.match(by.teams.action, /--to '<the new value>' '<why, in a sentence>'/);
  assert.match(by.teams.action, /--suggests done --sender 'Kwame Mensah' '<the news, in a sentence>'/);
  // a name with a ' and none of $ ` " \ goes in double quotes, which bash and PowerShell both read as written
  const { m } = obrien();
  assert.equal(m.outcome, 'open', JSON.stringify(m));
  assert.match(m.action, /--sender "Niamh O'Brien" '<the news, in a sentence>'/);
  // the commands that discern change's refusals give are quoted the same way
  const fail = run(d, ['change', 'PRJ-0001', '--author', 'email', '--field', 'status', '--to', 'x', 'why']);
  assert.match(fail.out + JSON.stringify(fail.json), /--to-acknowledge '<the news>'/);
  const raised = run(d, ['change', 'T-0009', '--author', 'email', '--field', 'raised-by', '--to', 'x', 'why']);
  assert.match(raised.out + JSON.stringify(raised.json), /--to '<their name>' '<why>'/);
});

// The shell a feed Skill's agent pastes commands into: sh, or on Windows Git's bash.
function posix() {
  if (process.platform !== 'win32') return '/bin/sh';
  const git = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  const root = path.resolve(git, '..', '..', '..');
  return [path.join(root, 'bin', 'bash.exe'), path.join(root, 'usr', 'bin', 'bash.exe')].find(p => fs.existsSync(p));
}
// PowerShell 7, or null when it isn't installed.
function pwsh() {
  const r = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
  return r.status === 0 ? 'pwsh' : null;
}
const TEXT = 'Niamh\'s rig: $(echo x) and `echo y` are "fine", and the file is in C:\\rigs\\';

// Fills O'Brien's match comment command in with TEXT, keeping the placeholder's quotes and writing its ' as the shell
// needs (esc), runs it, and checks the Comment holds TEXT as written and names her as its sender.
function runFilled(shell, esc, quote, prefix, start) {
  const { d, id, m } = obrien();
  const cmd = commands(m.action).find(c => /--to-acknowledge --sender/.test(c) && !/--suggests/.test(c)).trim();
  const filled = prefix + cmd.replace('<the news, in a sentence>', () => TEXT.replace(/'/g, esc))
    .replace(/^discern /, () => quote(process.execPath.replace(/\\/g, '/')) + ' ' + quote(CLI.replace(/\\/g, '/')) + ' ') + ' --dir ' + quote(d) + ' --now ' + quote(NOW);
  const r = start(filled);
  assert.equal(r.status, 0, filled + '\n' + r.stdout + r.stderr);
  const tasks = read(d, 'TASKS.md');
  const at = tasks.indexOf('sender: ' + id + '}');
  assert.ok(at > 0, filled + '\n' + tasks);
  assert.equal(tasks.slice(at).split(/\r?\n/)[1], '    ' + TEXT);
}

test('a match comment command run in a POSIX shell writes its text as written, $(...), backticks, quotes and a trailing \\ included', () => {
  const sh = posix();
  assert.ok(sh, 'no POSIX shell found');
  const quote = s => "'" + s.replace(/'/g, "'\\''") + "'";
  runFilled(sh, "'\\''", quote, '', c => spawnSync(sh, ['-c', c], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' } }));
});

test('the same command runs as given in PowerShell 7, its \' written as \'\'', { skip: !pwsh() && 'pwsh not found' }, () => {
  const quote = s => "'" + s.replace(/'/g, "''") + "'";
  // the command goes to pwsh encoded, so nothing between here and it changes its quotes
  runFilled('pwsh', "''", quote, '& ', c => spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(c + '; exit $LASTEXITCODE', 'utf16le').toString('base64')], { encoding: 'utf8' }));
});

test('FEED-SKILLS.md says a \' in a here-string stays as it is, and caps a call by items and by characters', () => {
  const t = fs.readFileSync(path.join(REPO, 'FEED-SKILLS.md'), 'utf8'), lines = t.split(/\r?\n/);
  const input = lines.find(l => l.includes('Write the input out in full as the value of `--input`'));
  assert.match(input, /a `'` inside (it|a here-string) stays as it is/i);
  assert.match(input, /at most 10 items or about 6,000 characters/);
  const fill = lines.find(l => l.startsWith('4. **Match.**'));
  assert.match(fill, /never in a here-string/);
  assert.match(lines.find(l => l.startsWith('**The last call.**')), /at most 10 to a call/);
  assert.doesNotMatch(t, /at most 20/);
});

test('each calendar eval keeps one file per event and per transcript, so reading one loads no other', () => {
  for (const scenario of ['basic', 'free']) {
    const dir = path.join(REPO, 'tools/evals/fixtures/outlook-calendar', scenario), files = fs.readdirSync(path.join(dir, 'resources'));
    assert.ok(!fs.existsSync(path.join(dir, 'resources.json')), scenario);
    const events = files.filter(f => f.endsWith('.json')).map(f => [f, JSON.parse(fs.readFileSync(path.join(dir, 'resources', f), 'utf8'))]);
    assert.ok(events.length, scenario);
    events.forEach(([f, e]) => assert.equal(f, e.id + '.json'));
    assert.deepEqual(files.filter(f => !f.endsWith('.json')).sort(), events.filter(([, e]) => e.meetingTranscriptUrl).map(([, e]) => e.id + '.transcript.txt').sort());
  }
});

test('FEED-SKILLS.md and each feed Skill say to keep the single quotes when filling a placeholder in, and how to write a \' in the text', () => {
  const doc = f => fs.readFileSync(path.join(REPO, f), 'utf8');
  for (const f of ['FEED-SKILLS.md', ...['outlook-mail', 'outlook-calendar', 'teams', 'preptime'].map(s => `.claude/skills/discern-${s}/SKILL.md`)]) {
    const t = doc(f);
    assert.match(t, /keep the single quotes/i, f);
    assert.ok(t.includes("`'\\''`"), f + ': how to write a \'');
  }
  // the commands FEED-SKILLS.md gives put the text in single quotes too
  assert.doesNotMatch(doc('FEED-SKILLS.md'), /discern (comment|change) [^`]*"</);
});
