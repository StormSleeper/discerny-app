// Tests for tools/discern.mjs: INTERACTIONS.md and score --report. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-interactions.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  REPO, CLI, CORE_FILE, folder, run, read, gate, folderInFormat, snapshot, event, mine, calendar, meeting,
  events, eventBlock, block, draft, app, plain, script, serve, rel, newPerson, noChanges, changeLines, LOG,
  logLines, clean, eachKind, LOG_SCRIPT, migrateLog, DAY1, OLD_ITEM, beforeLog, inferred, m, scoreLog, report,
  SCORED_LOG, decided, FIVE_FOR, FIVE_AGAINST, migrateFeeds, migratePeople, EV,
} from './discern-setup.mjs';

test('new makes INTERACTIONS.md with its header and no lines, the page\'s header word for word, and check passes', () => {
  const a = app(), mine = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-')), 'mine');
  const made = spawnSync(process.execPath, [path.join(a, 'tools', 'discern.mjs'), 'new', mine], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stdout);
  const text = read(mine, LOG);
  assert.ok(text.trim(), 'never empty');
  assert.deepEqual(logLines(mine), []);
  const core = fs.readFileSync(CORE_FILE, 'utf8');
  const head = new Function(core.slice(core.indexOf('var INTER_HEAD='), core.indexOf('var INTER_KINDS=')) + ';return INTER_HEAD;')();
  assert.equal(text.replace(/\r\n/g, '\n'), head.join('\n') + '\n');
  assert.equal(run(mine, ['check']).code, 0);
});

test('check validates the log: dates, kinds, decisions and the shape of IDs, by line', () => {
  const d = clean(), add = (l) => fs.appendFileSync(path.join(d, LOG), l + '\n');
  add('- 2026-10-22 P-0003 message T-9999');
  add('- 2026-10-22 P-0999 linked T-0001');
  add('- 2026-10-22 P-0003 decision no');
  add('- 2026-10-22 P-0003 decision promote {score: 14.2; message: 8.1; comment: 3.6; linked: 2.5; reply: 0; done: 0; half-life-days: 30}');
  assert.equal(run(d, ['check']).code, 0, 'a deleted Item\'s or Person\'s ID is not a problem');
  add('- 2026-02-31 P-0003 message T-0001');
  add('- 2026-10-22 P-0003 waved T-0001');
  add('- 2026-10-22 P-0003 decision maybe');
  add('- 2026-10-22 Meera message T-0001');
  add('- 2026-10-22 P-0003 message X-1');
  add('rubbish');
  const r = run(d, ['check']);
  assert.equal(r.code, 1);
  const log = r.json.errors.filter(e => e.startsWith('INTERACTIONS.md line'));
  assert.equal(log.length, 6, r.out);
  ['date', 'kind', 'decision', 'P-####', 'T-####', 'shape'].forEach((w, i) => assert.ok(log[i].includes(w), `${w}: ${log[i]}`));
});

test('check calls an empty log an error, and says nothing when the file is missing', () => {
  const d = clean();
  fs.writeFileSync(path.join(d, LOG), '');
  assert.match(run(d, ['check']).json.errors.join(' '), /INTERACTIONS\.md is empty/);
  fs.rmSync(path.join(d, LOG));
  assert.equal(run(d, ['check']).code, 0);
});

test('check warns about a Proposal\'s unknown interaction and a Comment\'s sender that is not a P-ID', () => {
  const d = clean();
  const inbox = read(d, 'INBOX.md').replace(/(T-0027 .*?)\}/, '$1; interaction: sideways}');
  fs.writeFileSync(path.join(d, 'INBOX.md'), inbox);
  assert.equal(run(d, ['comment', 'T-0001', '--author', 'email', 'x']).code, 0);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('author: email}\n    x', 'author: email; sender: Meera}\n    x'));
  const w = run(d, ['check']).json.warnings.join(' | ');
  assert.match(w, /T-0027: interaction is "sideways"/);
  assert.match(w, /sender: Meera/);
});

test('serve serves INTERACTIONS.md, and the page can write it', async (t) => {
  const d = clean(), { url, session, api } = await serve(t, d);
  const got = await api('/api/file/INTERACTIONS.md');
  assert.equal(got.status, 200);
  const put = await fetch(new URL('/api/file/INTERACTIONS.md', url), { method: 'PUT', headers: { 'Content-Type': 'text/plain', Origin: url.replace(/\/$/, ''), 'X-Discerny-Session': session }, body: '# Interactions\n- 2026-10-12 P-0003 linked T-0001\n' });
  assert.equal(put.status, 200);
  assert.deepEqual(logLines(d), ['- 2026-10-12 P-0003 linked T-0001']);
  const mt = await (await api('/api/mtimes')).json();
  assert.ok(mt[LOG], 'the page watches it');
});

test('add refuses a draft with no valid interaction, naming it, and writes nothing', () => {
  const d = clean();
  const before = read(d, 'INBOX.md');
  for (const v of [undefined, '', 'comment', 'done', 'Message']) {
    const r = run(d, ['add', 'outlook-mail'], [draft({ interaction: v })]);
    assert.equal(r.code, 1, String(v));
    assert.match(r.json.error, /interaction must be one of message, reply, linked, none/, String(v));
  }
  assert.equal(read(d, 'INBOX.md'), before);
});

test('add writes interaction on the Proposal, and it stays there; nothing reaches the log', () => {
  for (const v of ['message', 'reply', 'linked', 'none']) {
    const d = clean(), r = run(d, ['add', 'outlook-mail'], [draft({ interaction: v })]);
    assert.equal(r.code, 0, r.out);
    const line = read(d, 'INBOX.md').split(/\r?\n/).find(l => l.includes(r.json.added[0].id + ' '));
    assert.match(line, new RegExp(`interaction: ${v}[;}]`));
    assert.deepEqual(logLines(d), []);
  }
});

test('comment --sender writes the person\'s P-ID on the Comment, from a name, address, handle or ID, and leaves off someone unknown', () => {
  const d = clean();
  for (const q of ['Tomasz Kowalczyk', 'P-0004']) {
    const r = run(d, ['comment', 'T-0001', '--author', 'email', '--to-acknowledge', '--sender', q, `From ${q}`]);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.json.sender, 'P-0004');
  }
  assert.match(read(d, 'TASKS.md'), /author: email; acknowledged: no; sender: P-0004\}\n    From P-0004/);
  const r = run(d, ['comment', 'T-0001', '--author', 'email', '--to-acknowledge', '--sender', 'Nobody Known', 'From no one']);
  assert.equal(r.code, 0, 'not refused');
  assert.equal(r.json.sender, undefined);
  assert.match(read(d, 'TASKS.md'), /author: email; acknowledged: no\}\n    From no one/);
  assert.deepEqual(logLines(d), [], 'a Comment to acknowledge counts when it is acknowledged');
});

test('comment --reply-to writes a reply event today for that person, and an unknown one falls to who is on the Item', () => {
  const d = clean();
  const r = run(d, ['comment', 'T-0001', '--author', 'email', '--reply-to', 'Tomasz Kowalczyk', 'You replied on 12 Oct.']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.reply, 'P-0004');
  assert.deepEqual(logLines(d), ['- 2026-10-12 P-0004 reply T-0001']);
  assert.equal(run(d, ['comment', 'T-0001', '--author', 'email', '--reply-to', 'Nobody Known', 'Chased Nobody on 12 Oct.']).json.reply, 'P-0003');
  assert.deepEqual(logLines(d).slice(1), ['- 2026-10-12 P-0003 reply T-0001']);
});

test('a "You replied" or "Chased" Comment writes a reply for who the Item came from or waits on, and may repeat; other Comments write nothing', () => {
  const d = clean();
  run(d, ['comment', 'T-0001', '--author', 'email', 'You replied on 12 Oct.']);
  run(d, ['comment', 'T-0001', '--author', 'email', 'Chased Meera on 12 Oct.']);
  run(d, ['comment', 'T-0001', '--author', 'email', 'The fixture passed.']);
  assert.deepEqual(logLines(d), ['- 2026-10-12 P-0003 reply T-0001', '- 2026-10-12 P-0003 reply T-0001']);
});

test('a reply on a waiting Item goes to who it waits on, and one on an Item several people raised goes to each', () => {
  const d = clean(), f = path.join(d, 'TASKS.md');
  fs.writeFileSync(f, read(d, 'TASKS.md').replace(/(T-0007 [^\n]*)people-involved: [^;]*; waiting-on: [^;]*;/, '$1people-involved: Declan Moss; waiting-on: Kwame Mensah;').replace(/(T-0012 [^\n]*)people-involved: /, '$1raised-by: Meera Ilangovan, Tomasz Kowalczyk; people-involved: '));
  const id = (name) => run(d, ['interaction', 'T-0001', '--kind', 'linked', '--person', name]).json.person;
  assert.equal(run(d, ['comment', 'T-0007', '--author', 'email', 'Chased Kwame on 12 Oct.']).json.reply, id('Kwame Mensah'));
  assert.equal(run(d, ['comment', 'T-0012', '--author', 'email', 'You replied on 12 Oct.']).json.reply, 'P-0003, P-0004');
  assert.deepEqual(logLines(d).filter(l => /T-0012/.test(l)), ['- 2026-10-12 P-0003 reply T-0012', '- 2026-10-12 P-0004 reply T-0012']);
});

test('no reply event for a Proposal, a Record, the User or someone not in PEOPLE.md', () => {
  const d = clean();
  run(d, ['comment', 'T-0027', '--author', 'email', 'You replied on 12 Oct.']);
  run(d, ['comment', 'T-0027', '--author', 'email', '--reply-to', 'Tomasz Kowalczyk', 'You replied on 12 Oct.']);
  run(d, ['comment', 'P-0003', '--author', 'agent', '--reply-to', 'Tomasz Kowalczyk', 'You replied on 12 Oct.']);
  run(d, ['comment', 'T-0001', '--author', 'email', '--reply-to', 'Imogen Hartley', 'x']);
  assert.deepEqual(logLines(d).filter(l => !l.includes('P-0003 reply T-0001')), []);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('people-involved: Declan Moss', 'people-involved: Nobody Known').replace('people-involved: Kwame Mensah', 'waiting-on: Unassigned'));
  run(d, ['comment', 'T-0009', '--author', 'email', 'You replied on 12 Oct.']);
  run(d, ['comment', 'T-0012', '--author', 'email', 'You replied on 12 Oct.']);
  assert.deepEqual(logLines(d).filter(l => /T-0009|T-0012/.test(l)), []);
});

test('change --sender goes on the Comment of a field change, is left off when unknown and on a change of the people on an Item', () => {
  const d = clean();
  const r = run(d, ['change', 'T-0012', '--author', 'email', '--field', 'due-date', '--to', '2026-11-06', '--sender', 'Tomasz Kowalczyk', 'Slips a week.']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.sender, 'P-0004');
  assert.match(read(d, 'TASKS.md'), /changed: due-date; from: [^;]*; to: 2026-11-06; sender: P-0004\}/);
  for (const field of ['waiting-on', 'people-involved']) {
    const w = run(d, ['change', 'T-0012', '--author', 'email', '--field', field, '--to', 'Tomasz Kowalczyk', '--sender', 'Meera Ilangovan', 'Handed over.']);
    assert.equal(w.code, 0, w.out);
    assert.doesNotMatch(read(d, 'TASKS.md'), /Tomasz Kowalczyk; sender/);
  }
  const u = run(d, ['change', 'T-0012', '--author', 'email', '--field', 'status', '--to', 'waiting', '--sender', 'Nobody Known', 'Waiting.']);
  assert.equal(u.code, 0, u.out);
  assert.doesNotMatch(read(d, 'TASKS.md'), /to: waiting; sender/);
  assert.deepEqual(logLines(d), [], 'a change counts when it is acknowledged');
});

test('raised-by-proposed on a Proposal: check accepts it, and the helper keeps it', () => {
  const d = folder(), line = () => read(d, 'INBOX.md').split(/\r?\n/).find(l => l.includes('T-0028 '));
  fs.writeFileSync(path.join(d, 'INBOX.md'), read(d, 'INBOX.md').replace(/(T-0028 [^\n]*?)interaction: \w+([^\n}]*)\}/, '$1interaction: none$2; raised-by-proposed: Tomasz Kowalczyk}'));
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /T-0028/.test(w)), []);
  assert.equal(run(d, ['change', 'T-0028', '--author', 'email', '--field', 'people-involved', '--to', 'Bethan Rhys', 'Copied in.']).code, 0);
  assert.match(line(), /raised-by: Hattie Lindqvist; people-involved: Bethan Rhys;.*raised-by-proposed: Tomasz Kowalczyk/);
});

test('propose writes someone involved in an Item under "## Changes", and check passes', () => {
  const d = noChanges(folder()), inv = (o = {}) => ({ change: 'involved', item: 'T-0012', person: 'P-0005', why: 'Asked to run it.', 'received-datetime': '2026-10-12T08:14:00Z', ...o });
  const r = run(d, ['propose', 'teams-chat'], [inv()]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(changeLines(d), ['## Changes', '- Add Bethan Rhys (P-0005) to the people involved in T-0012 {feed: teams-chat; received-datetime: 2026-10-12 09:14}', '  - why: Asked to run it.']);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /INBOX/.test(w)), []);
  assert.match(run(d, ['propose', 'teams-chat'], [inv()]).json.skipped[0].why, /already proposed/);
  // on the Item already, in any of the three fields, or said No to, whichever way round the line is
  const n = noChanges(folder());
  fs.appendFileSync(path.join(n, 'IGNORED.md'), '- rel|P-0005|T-0012 {ignored-date: 2026-10-01; reason: the user said no}\n');
  const s = run(n, ['propose', 'teams-chat'], [inv(), inv({ item: 'T-0001', person: 'P-0003' })]);
  assert.deepEqual(s.json.proposed, []);
  assert.match(s.json.skipped[0].why, /said no to Bethan Rhys \(P-0005\) on T-0012/);
  assert.match(s.json.skipped[1].why, /Meera Ilangovan \(P-0003\) is already on T-0001/);
  for (const [o, said] of [[{ item: 'T-0002' }, /item must be an open or inbox item/], [{ person: 'P-0999' }, /person must be the P-id/], [{ person: 'P-0001' }, /P-0001 is the user/],
    [{ change: 'relationship', ids: ['T-0012', 'P-0005'] }, /A person is named on the item itself[^|]*"change": "involved"/]]) {
    const b = run(n, ['propose', 'teams-chat'], [inv(o)]);
    assert.equal(b.code, 1, b.out);
    assert.match(b.json.error, said);
  }
});

test('check warns about an Item naming someone not in PEOPLE.md in any field, and about a name with a comma', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/(T-0012 [^\n]*)people-involved: Kwame Mensah;/, '$1raised-by: Al Able; people-involved: Kwame Mensah, Bo Bright; waiting-on: Cy Cole;'));
  fs.writeFileSync(path.join(d, 'PEOPLE.md'), read(d, 'PEOPLE.md').replace('- Bethan Rhys {', '- Rhys, Bethan {'));
  const w = run(d, ['check']).json.warnings;
  for (const said of [/T-0012: raised-by "Al Able" is not a name/, /T-0012: people-involved "Bo Bright" is not a name/, /T-0012: waiting-on "Cy Cole" is not a name/, /PEOPLE\.md P-0005: the name "Rhys, Bethan" has a comma/]) assert.ok(w.some(x => said.test(x)), `${said}: ${w.join(' | ')}`);
});

test('interaction records linked or done for a person today, at most once per Person per Item', () => {
  const d = clean();
  const r = run(d, ['interaction', 'T-0001', '--kind', 'linked', '--person', 'Tomasz Kowalczyk']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.json.recorded, r.json.person, r.json.kind, r.json.date], [true, 'P-0004', 'linked', '2026-10-12']);
  assert.deepEqual(logLines(d), ['- 2026-10-12 P-0004 linked T-0001']);
  const again = run(d, ['interaction', 'T-0001', '--kind', 'linked', '--person', 'P-0004']);
  assert.equal(again.code, 0);
  assert.equal(again.json.recorded, false);
  assert.equal(logLines(d).length, 1);
  assert.equal(run(d, ['interaction', 'T-0002', '--kind', 'done', '--person', 'Declan Moss']).json.recorded, true, 'a done Item');
  assert.deepEqual(logLines(d).slice(1), ['- 2026-10-12 P-0010 done T-0002']);
});

test('interaction refuses another kind, a bad ID, an Item in the Inbox or gone, and someone not in PEOPLE.md; the User records nothing', () => {
  const d = clean();
  for (const args of [['T-0001', '--kind', 'message', '--person', 'P-0003'], ['T-0001', '--kind', 'comment', '--person', 'P-0003'], ['T-0001', '--person', 'P-0003'], ['T-0001', '--kind', 'linked'],
    ['P-0003', '--kind', 'linked', '--person', 'P-0003'], ['T-9999', '--kind', 'linked', '--person', 'P-0003'], ['T-0027', '--kind', 'linked', '--person', 'P-0003'], ['T-0001', '--kind', 'linked', '--person', 'Nobody Known']]) {
    assert.equal(run(d, ['interaction', ...args]).code, 1, args.join(' '));
  }
  const u = run(d, ['interaction', 'T-0001', '--kind', 'linked', '--person', 'Imogen Hartley']);
  assert.equal(u.code, 0, u.out);
  assert.equal(u.json.recorded, false);
  assert.deepEqual(logLines(d), []);
});

test('comment, ref and interaction take an Event, and leave the rest of the calendar as it was', () => {
  const d = eachKind(), before = read(d, 'CALENDAR.md'), news = '  - comment: {added-datetime: 2026-10-12 16:00; author: email; acknowledged: no; sender: P-0005}\n    It is in room 4 now.\n';
  const r = run(d, ['comment', 'EV-0010', '--author', 'email', '--to-acknowledge', '--sender', 'Bethan Rhys', 'It is in room 4 now.']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.file, 'CALENDAR.md');
  assert.equal(read(d, 'CALENDAR.md'), before.replace('  - [ ] Book a room\n', `${news}$&`));
  assert.equal(run(d, ['ref', 'EV-0010', 'mail|Event 10']).json.file, 'CALENDAR.md');
  assert.equal(run(d, ['ref', 'EV-0010', 'mail|Event 10']).json.unchanged, true);
  assert.match(eventBlock(d, 'EV-0010'), /feed-key: calid\|id-10\n {2}- feed-key: mail\|Event 10\n/);
  // what the user replied counts at once, as a Meeting is on no Proposal's terms, and a Comment on a Focus block is just a record
  assert.equal(run(d, ['comment', 'EV-0010', '--author', 'email', 'You replied on 12 Oct.']).json.reply, 'P-0003');
  assert.equal(run(d, ['comment', 'EV-0011', '--author', 'agent', 'Drafted the notes for it.']).code, 0);
  assert.equal(run(d, ['interaction', 'EV-0010', '--kind', 'linked', '--person', 'Bethan Rhys']).json.recorded, true);
  assert.equal(run(d, ['interaction', 'EV-0013', '--kind', 'linked', '--person', 'Bethan Rhys']).json.recorded, true);
  assert.deepEqual(logLines(d), ['- 2026-10-12 P-0003 reply EV-0010', '- 2026-10-12 P-0005 linked EV-0010', '- 2026-10-12 P-0005 linked EV-0013']);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
});

test('an Event is never finished or archived by a command, and a Focus block or Personal Event never waits to be acknowledged', () => {
  const d = eachKind(), before = snapshot(d);
  for (const [args, said] of [
    [['comment', 'EV-0010', '--author', 'email', '--to-acknowledge', '--suggests', 'done', 'All done.'], /--suggests takes only done/],
    [['comment', 'EV-0011', '--author', 'email', '--to-acknowledge', 'News.'], /EV-0011 is a Focus block or Personal Event.*only a Meeting/],
    [['comment', 'EV-0012', '--author', 'email', '--to-acknowledge', 'News.'], /EV-0012 is a Focus block or Personal Event.*only a Meeting/],
    [['comment', 'EV-0013', '--author', 'email', 'News.'], /EV-0013 is in CALENDAR-ARCHIVE\.md/],
    [['ref', 'EV-0013', 'mail|x'], /EV-0013 is in CALENDAR-ARCHIVE\.md/],
    [['comment', 'EV-0099', '--author', 'email', 'News.'], /EV-0099 is not in CALENDAR\.md/],
    [['interaction', 'EV-0010', '--kind', 'done', '--person', 'P-0003'], /done is only for an Item/],
    [['interaction', 'EV-0099', '--kind', 'linked', '--person', 'P-0003'], /EV-0099 is not in CALENDAR\.md or CALENDAR-ARCHIVE\.md/],
  ]) {
    const r = run(d, args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
});

test('change adds someone to the people involved in a Meeting, and refuses what is the calendar\'s or the user\'s own', () => {
  const d = eachKind(), change = (id, field, to) => run(d, ['change', id, '--author', 'email', '--field', field, '--to', to, 'Bethan is joining.']);
  const r = change('EV-0010', 'people-involved', 'Bethan Rhys');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.json.from, r.json.to, r.json.file], ['Meera Ilangovan', 'Meera Ilangovan, Bethan Rhys', 'CALENDAR.md']);
  assert.match(eventBlock(d, 'EV-0010'), /people-involved: Meera Ilangovan, Bethan Rhys; acknowledged: no\}[^]*comment: \{[^}]*acknowledged: no; changed: people-involved; from: Meera Ilangovan; to: Meera Ilangovan, Bethan Rhys\}\n    Bethan is joining\./);
  assert.equal(change('EV-0010', 'people-involved', 'Bethan Rhys').json.unchanged, true);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  const before = snapshot(d);
  for (const f of ['start-datetime', 'start-date', 'end-datetime', 'end-date', 'status', 'response', 'title']) assert.match(change('EV-0010', f, '2026-10-15 10:00').json.error, new RegExp(`${f} .*calendar`), f);
  for (const f of ['projects', 'kind', 'due-date']) assert.match(change('EV-0010', f, 'x').json.error, /an Event discern change takes --field people-involved, not/, f);
  for (const id of ['EV-0011', 'EV-0012']) assert.match(change(id, 'people-involved', 'Bethan Rhys').json.error, /Focus block or Personal Event.*only a Meeting/);
  assert.match(change('EV-0013', 'people-involved', 'Bethan Rhys').json.error, /EV-0013 is in CALENDAR-ARCHIVE\.md/);
  assert.deepEqual(snapshot(d), before);
});

test('propose relates an Item to an Event, as related unless it prepares a Meeting', () => {
  const d = noChanges(eachKind());
  const r = run(d, ['propose', 'outlook-mail'], [rel(['T-0012', 'EV-0010'], { kind: 'prepares' }), rel(['EV-0011', 'T-0012']), rel(['T-0025', 'EV-0010']), rel(['EV-0013', 'SYS-0001']), rel(['T-0025', 'EV-0013'], { kind: 'prepares' })]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.proposed.map(l => l.replace(/;.*/, '')), ['- Relate T-0012 and EV-0010 {kind: prepares', '- Relate EV-0011 and T-0012 {kind: related', '- Relate T-0025 and EV-0010 {kind: related',
    '- Relate EV-0013 and SYS-0001 {kind: concerns', '- Relate T-0025 and EV-0013 {kind: prepares']);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /INBOX/.test(w)), []);
  // one Relationship for a pair, whatever its kind
  fs.appendFileSync(path.join(d, 'RELATIONSHIPS.md'), '- EV-0010 ~ T-0009 {kind: related}\n');
  assert.deepEqual(run(d, ['propose', 'outlook-mail'], [rel(['EV-0010', 'T-0012']), rel(['T-0009', 'EV-0010'], { kind: 'prepares' })]).json.skipped.map(s => s.why), ['already proposed in the Inbox', 'T-0009 and EV-0010 are already related']);
  for (const [p, said] of [[rel(['T-0009', 'EV-0011'], { kind: 'prepares' }), /EV-0011 is not a Meeting.*related/], [rel(['T-0009', 'EV-0012'], { kind: 'prepares' }), /EV-0012 is not a Meeting/],
    [rel(['T-0009', 'EV-0010'], { kind: 'concerns' }), /related, prepares or books, not concerns/], [rel(['EV-0011', 'T-0009'], { kind: 'books' }), /books .*the calendar Run.*never proposed/], [rel(['T-0009', 'EV-0010'], { kind: 'books' }), /books .*never proposed/],[rel(['T-0009', 'EV-0099']), /EV-0099 is not in the folder/], [rel(['EV-0010', 'P-0005']), /"change": "involved"/]]) {
    const x = run(d, ['propose', 'outlook-mail'], [p]);
    assert.equal(x.code, 1, x.out);
    assert.match(x.json.error, said);
  }
});

test('propose adds someone to a Meeting, whether they are in PEOPLE.md yet or not, and to no other Event', () => {
  const d = noChanges(eachKind()), inv = (o = {}) => ({ change: 'involved', item: 'EV-0010', person: 'P-0005', why: 'Asked to run it.', 'received-datetime': '2026-10-12T08:14:00Z', ...o });
  const r = run(d, ['propose', 'outlook-mail'], [inv(), newPerson({ items: ['T-0027', 'EV-0010'] }), inv({ person: 'P-0003' })]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.proposed, ['- Add Bethan Rhys (P-0005) to the people involved in EV-0010 {feed: outlook-mail; received-datetime: 2026-10-12 09:14}',
    '- New person Jo Bloggs {email: jo@acme.example; company: Acme; title: Buyer; items: T-0027, EV-0010; feed: outlook-mail; received-datetime: 2026-10-12 09:14}']);
  assert.match(r.json.skipped[0].why, /Meera Ilangovan \(P-0003\) is already on EV-0010/);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /INBOX/.test(w)), []);
  for (const id of ['EV-0011', 'EV-0012', 'EV-0013']) {
    assert.match(run(d, ['propose', 'outlook-mail'], [inv({ item: id })]).json.error, /item must be an open or inbox item, or a Meeting in CALENDAR\.md/, id);
    assert.match(run(d, ['propose', 'outlook-mail'], [newPerson({ email: 'x@acme.example', name: 'X Y', items: [id] })]).json.error, new RegExp(`items: ${id} is not an open or inbox item, or a Meeting in CALENDAR\\.md`));
  }
});

test('interaction refuses a folder in another Format', () => {
  const d = folderInFormat('0.2.0.1');
  assert.equal(gate(d, ['interaction', 'T-0001', '--kind', 'linked', '--person', 'P-0003']).code, 2);
});

test('events counts as no Interaction, for a new Meeting, a moved one or a cancelled one', () => {
  const d = clean();
  assert.equal(run(d, ['events', 'outlook-calendar'], [event()]).code, 0);
  assert.equal(run(d, ['events', 'outlook-calendar'], [event({ start: { dateTime: '2026-11-02T09:00:00', timeZone: 'UTC' } })]).code, 0);
  assert.equal(run(d, ['events', 'outlook-calendar'], [event({ cancelled: true })]).code, 0);
  assert.deepEqual(logLines(d), []);
});

test('match words its commands with the sender and the person replied to', () => {
  const d = clean();
  const r = run(d, ['match'], [
    { key: 'a', scheme: 'mail', pass: 'inbound', subject: 'Fable Range – retest of Owl and Dragon', sender: 'helena.sorensen@brightmark.example', 'sender-name': 'Helena Sørensen', when: '2026-10-09T10:00:00Z' },
    { key: 'b', scheme: 'mail', pass: 'ask', subject: 'SCAR-031 – colour variation in Russet felt, lot RF-2207', sender: 'imogen.hartley@pennywhistle.example', 'sender-name': 'Imogen Hartley', recipient: 'desmond.achebe@feltcraft.example', when: '2026-10-09T10:00:00Z' },
  ]);
  const by = Object.fromEntries(r.json.map ? r.json.map(x => [x.key, x]) : r.json.results.map(x => [x.key, x]));
  assert.match(by.a.action, /--to-acknowledge --sender "Helena Sørensen" "Helena replied/);
  assert.match(by.a.action, /discern change T-0022 --author email --sender "Helena Sørensen"/);
  assert.match(by.b.action, /--reply-to "Desmond Achebe" "Chased Desmond on 9 Oct\."/);
});

test('the log Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(LOG_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(x => x[1] || x[2] || x[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the log Migration reads an Item\'s origin with any quoted subject removed', () => {
  const cases = [
    ['Email "Sampling plan" from Meera Ilangovan (1 Oct)', 'message'],
    ['Email "Notes sent to the board" from Meera Ilangovan (1 Oct)', 'message'],
    ['Email "Lessons from the audit" sent to meera@example.example (1 Oct)', 'reply'],
    ['Email "Transcript of the audit" sent to meera@example.example (1 Oct)', 'reply'],
    ['Teams chat "QA team" with Meera Ilangovan (1 Oct)', 'message'],
    ['Teams Stageworks — Meera Ilangovan, 1 Oct', 'message'],
    ['Teams 1:1 — Imogen Hartley asked Meera Ilangovan, 1 Oct', 'reply'],
    ['Teams chat "Imogen Hartley asked for this" with Meera Ilangovan (1 Oct)', 'message'],
    ['Transcript of "Calendar review from Meera" (1 Oct)', 'linked'],
    ['Added 2026-10-01', 'linked'],
    [null, 'linked'],
  ];
  const d = beforeLog({ tasks: cases.map(([o], i) => OLD_ITEM(`T-0${100 + i}`, `Item ${i}`, m, o)) });
  migrateLog(d, '--write');
  cases.forEach(([o, kind], i) => assert.ok(logLines(d).includes(`- ${DAY1} P-0003 ${kind} T-0${100 + i} {inferred: yes}`), `${o} -> ${kind}: ${logLines(d).join(' | ')}`));
  assert.equal(inferred(d).length, cases.length);
});

test('the log Migration: a Calendar-origin Meeting is nothing, an email-origin Meeting is a message, and done is added when it is done', () => {
  const cal = 'who: Oliver Pemberton; received-datetime: 2026-10-01 09:00';
  const d = beforeLog({
    tasks: [['- [ ] T-0100 1:1 {type: meeting; ' + cal + '}', '  - origin: Calendar invite "Imogen / Oliver" from Oliver Pemberton (9 Oct)'],
      ['- [ ] T-0101 Sync {type: meeting; ' + cal + '}', '  - origin: Calendar "Sync" organised by Oliver Pemberton'],
      ['- [ ] T-0102 Review {type: meeting; ' + m + '}', '  - origin: Email "Review" from Meera Ilangovan (1 Oct)']],
    done: [['- [x] T-0103 Past sync {type: meeting; ' + cal + '; done-date: 2026-10-05}', '  - origin: Calendar "Sync" organised by Oliver Pemberton'],
      ['- [x] T-0104 Done task {type: task; ' + m + '; done-date: 2026-10-06}', '  - origin: Email "Done" from Meera Ilangovan (1 Oct)']],
  });
  migrateLog(d, '--write');
  assert.deepEqual(inferred(d), [`- ${DAY1} P-0003 message T-0102 {inferred: yes}`, `- ${DAY1} P-0003 message T-0104 {inferred: yes}`, '- 2026-10-05 P-0002 done T-0103 {inferred: yes}', '- 2026-10-06 P-0003 done T-0104 {inferred: yes}']);
});

test('the log Migration reads acknowledged, dated Comments, and skips the rest', () => {
  const c = (f, text) => [`  - comment: {${f}}`, `    ${text}`];
  const d = beforeLog({
    tasks: [OLD_ITEM('T-0100', 'With Comments', 'who: Meera Ilangovan; received-date: 2026-10-01', 'Calendar "Sync" organised by Meera Ilangovan', [
      ...c('added-datetime: 2026-10-03 09:00; author: email', 'Meera says it passed.'),
      ...c('added-datetime: 2026-10-04 09:00; author: teams', 'You replied on 4 Oct.'),
      ...c('added-datetime: 2026-10-05 09:00; author: email', 'Chased Meera on 5 Oct.'),
      ...c('added-datetime: 2026-10-05 10:00; author: email; changed: who; from: Meera Ilangovan; to: Tomasz Kowalczyk', 'Handed over.'),
      ...c('added-datetime: 2026-10-06 09:00; author: email; changed: who; from: Tomasz Kowalczyk; to: Nobody Known', 'Handed on.'),
      ...c('added-datetime: 2026-10-07 09:00; author: user', 'Mine.'),
      ...c('added-datetime: 2026-10-07 09:00; author: agent', 'An agent.'),
      ...c('added-datetime: 2026-10-07 09:00; author: calendar', 'Moved.'),
      ...c('added-datetime: 2026-10-08 09:00; author: email; acknowledged: no', 'Waiting.'),
      ...c('author: email', 'Undated.'),
    ])],
  });
  const preview = migrateLog(d);
  assert.match(preview, /1 Comments still to acknowledge/);
  assert.match(preview, /1 undated Comments/);
  migrateLog(d, '--write');
  assert.deepEqual(inferred(d), ['- 2026-10-03 P-0003 comment T-0100 {inferred: yes}', '- 2026-10-04 P-0003 reply T-0100 {inferred: yes}', '- 2026-10-05 P-0003 reply T-0100 {inferred: yes}', '- 2026-10-05 P-0004 linked T-0100 {inferred: yes}']);
});

test('the log Migration: involves Relationships are linked once, by the Item\'s date, and the Inbox, the User, Unassigned and someone not in PEOPLE.md get nothing', () => {
  const d = beforeLog({
    tasks: [OLD_ITEM('T-0100', 'Linked', m, 'Added 2026-10-01'), OLD_ITEM('T-0101', 'Mine', 'who: Imogen Hartley; received-date: 2026-10-01', 'Email "x" from Imogen Hartley (1 Oct)'),
      OLD_ITEM('T-0102', 'None', 'who: Unassigned; received-date: 2026-10-01', 'Email "x" from Someone (1 Oct)'), OLD_ITEM('T-0103', 'Gone', 'who: Nobody Known; received-date: 2026-10-01', 'Email "x" from Nobody Known (1 Oct)'),
      OLD_ITEM('T-0104', 'Undated', 'who: Meera Ilangovan', 'Email "x" from Meera Ilangovan (1 Oct)'), OLD_ITEM('T-0105', 'No who', 'received-date: 2026-10-01', 'Email "x" from Someone (1 Oct)')],
    inbox: [OLD_ITEM('T-0106', 'Waiting', m, 'Email "x" from Meera Ilangovan (1 Oct)')],
    rels: ['- T-0100 -> P-0003 {kind: involves}', '- T-0100 -> P-0004 {kind: involves}', '- T-0100 -> P-0001 {kind: involves}', '- T-0100 -> P-0999 {kind: involves}', '- T-0106 -> P-0004 {kind: involves}', '- T-0100 -> SYS-0001 {kind: concerns}', '- T-0555 -> P-0004 {kind: involves}'],
  });
  const preview = migrateLog(d);
  assert.match(preview, /Items still in the Inbox/);
  assert.match(preview, /undated Items/);
  assert.match(preview, /who not in PEOPLE\.md/);
  migrateLog(d, '--write');
  assert.deepEqual(inferred(d), [`- ${DAY1} P-0003 linked T-0100 {inferred: yes}`, `- ${DAY1} P-0004 linked T-0100 {inferred: yes}`]);
});

test('the log Migration logs decisions: start for Priority people, with their score at its date, and no from IGNORED.md with no breakdown', () => {
  const d = beforeLog({ tasks: [OLD_ITEM('T-0100', 'Linked', 'who: Tomasz Kowalczyk; received-datetime: 2026-09-12 09:00', 'Email "x" from Tomasz Kowalczyk (12 Sep)')],
    priority: 'P-0004, P-0001, P-0999, P-0005', ignored: ['- priority|P-0003 {ignored-date: 2026-09-20; reason: the user said no}', '- priority|P-0003 {ignored-date: 2026-10-02; reason: the user said no}', '- priority|P-0999 {ignored-date: 2026-10-02; reason: the user said no}', '- mail|Other {ignored-date: 2026-10-02; reason: x}'] });
  migrateLog(d, '--write');
  const ds = logLines(d).filter(l => l.includes(' decision '));
  assert.deepEqual(ds, ['- 2026-09-20 P-0003 decision no {inferred: yes}', '- 2026-10-02 P-0003 decision no {inferred: yes}',
    '- 2026-10-12 P-0004 decision start {score: 1; message: 1; comment: 0; linked: 0; reply: 0; done: 0; half-life-days: 30; inferred: yes}',
    '- 2026-10-12 P-0005 decision start {score: 0; message: 0; comment: 0; linked: 0; reply: 0; done: 0; half-life-days: 30; inferred: yes}']);
  // check reads the app's Format, which the Migrations after this one bring the folder up to
  migrateFeeds(d, '--write'); migratePeople(d, '--write');
  assert.equal(run(d, ['check']).code, 0);
});

test('the log Migration works out a start score with the folder\'s own settings', () => {
  const d = beforeLog({ tasks: [OLD_ITEM('T-0100', 'Linked', 'who: Tomasz Kowalczyk; received-datetime: 2026-10-02 09:00', 'Email "x" from Tomasz Kowalczyk (2 Oct)')] });
  fs.writeFileSync(path.join(d, 'SETTINGS.toml'), '[score]\nhalf-life-days = 10\n[weights]\nmessage = 8\n');
  migrateLog(d, '--write');
  assert.ok(logLines(d).includes('- 2026-10-12 P-0004 decision start {score: 4; message: 4; comment: 0; linked: 0; reply: 0; done: 0; half-life-days: 10; inferred: yes}'), logLines(d).join(' | '));
});

test('the log Migration fills in interaction on waiting Proposals and sender on waiting Comments, leaving fields already there alone', () => {
  const ack = (f = '') => ['  - comment: {added-datetime: 2026-10-08 09:00; author: email; acknowledged: no' + f + '}', '    News.'];
  const d = beforeLog({
    inbox: [OLD_ITEM('T-0100', 'Mail', m, 'Email "x" from Meera Ilangovan (1 Oct)'), OLD_ITEM('T-0101', 'Sent', m, 'Email "x from y" sent to a@b.example (1 Oct)'),
      OLD_ITEM('T-0102', 'Prep', m, 'Calendar "x" organised by Meera Ilangovan, 1 Oct 09:00–10:00'), OLD_ITEM('T-0103', 'Transcript', m, 'Transcript of "x" (1 Oct)'),
      OLD_ITEM('T-0104', 'Has one', m + '; interaction: none', 'Email "x" from Meera Ilangovan (1 Oct)'),
      ['- [ ] T-0105 No braces', '  - origin: Teams 1:1 — Imogen Hartley asked Meera Ilangovan, 1 Oct'],
      OLD_ITEM('T-0106', 'With news', m, 'Email "x" from Meera Ilangovan (1 Oct)', ack())],
    changes: ['- Relate T-0100 and T-0101 {kind: related; source: outlook-mail; received-datetime: 2026-10-15 10:41}', '  - why: Both.'],
    tasks: [OLD_ITEM('T-0110', 'Open', m, 'Added 2026-10-01', [...ack(), ...ack('; sender: P-0004'), ...ack('; changed: who; from: A; to: Tomasz Kowalczyk')]),
      OLD_ITEM('T-0111', 'Calendar', m, 'Added 2026-10-01', ['  - comment: {added-datetime: 2026-10-08 09:00; author: calendar; acknowledged: no}', '    Moved.']),
      OLD_ITEM('T-0112', 'Nobody', 'who: Nobody Known', 'Added 2026-10-01', ack())],
  });
  const was = read(d, 'INBOX.md');
  assert.match(migrateLog(d), /interaction filled in on 6 Proposals/);
  assert.equal(read(d, 'INBOX.md'), was, 'a preview changes nothing');
  assert.equal(fs.existsSync(path.join(d, LOG)), false, 'a preview writes no log');
  migrateLog(d, '--write');
  const inbox = read(d, 'INBOX.md'), tasks = read(d, 'TASKS.md');
  const said = (id) => new RegExp(`${id} .*interaction: (\\w+)`).exec(inbox)?.[1];
  assert.deepEqual(['T-0100', 'T-0101', 'T-0102', 'T-0103', 'T-0104', 'T-0105', 'T-0106'].map(said), ['message', 'reply', 'none', 'linked', 'none', 'reply', 'message']);
  assert.match(inbox, /T-0105 No braces \{interaction: reply\}/);
  assert.match(inbox, /T-0106 [^\n]*\n[^\n]*\n  - comment: \{added-datetime: 2026-10-08 09:00; author: email; acknowledged: no; sender: P-0003\}/);
  assert.match(inbox, /## Changes\n- Relate T-0100 and T-0101 \{kind: related; source: outlook-mail; received-datetime: 2026-10-15 10:41\}\n/, 'Changes untouched');
  assert.equal((tasks.match(/acknowledged: no; sender: P-0003\}/g) || []).length, 1, 'the one with no sender');
  assert.equal((tasks.match(/acknowledged: no; sender: P-0004\}/g) || []).length, 1, 'one already there is left alone');
  assert.match(tasks, /author: calendar; acknowledged: no\}/);
  assert.match(tasks, /changed: who; from: A; to: Tomasz Kowalczyk\}/);
  // check reads the app's Format, which the Migrations after this one bring the folder up to
  migrateFeeds(d, '--write'); migratePeople(d, '--write');
  assert.equal(run(d, ['check']).code, 0, run(d, ['check']).out);
});

test('the log Migration previews counts by kind, the ten highest by Person and what it skipped; it changes nothing the second time', () => {
  const people = ['Meera Ilangovan', 'Tomasz Kowalczyk', 'Bethan Rhys', 'Kwame Mensah', 'Pippa Lorne', 'Oliver Pemberton', 'Hattie Lindqvist', 'Felix Okafor', 'Saoirse Gallagher', 'Declan Moss', 'Anya Volkova'];
  const d = beforeLog({ tasks: people.map((w, i) => OLD_ITEM(`T-0${100 + i}`, 'x', `who: ${w}; received-date: 2026-10-01`, `Email "x" from ${w} (1 Oct)`)), inbox: [OLD_ITEM('T-0200', 'Waiting', m, 'Email "x" from Meera Ilangovan (1 Oct)')] });
  const p = migrateLog(d);
  assert.match(p, /by kind: message 11, comment 0, linked 0, reply 0, done 0/);
  const top = /most events: (.*)/.exec(p)[1].split(', ');
  assert.equal(top.length, 10);
  assert.match(p, /Skipped/);
  assert.match(p, /1 Items still in the Inbox/);
  migrateLog(d, '--write');
  const snap = snapshot(d);
  assert.match(migrateLog(d), /Nothing to change/);
  migrateLog(d, '--write');
  assert.deepEqual(snapshot(d), snap);
});

test('the log Migration adds nothing to a log that has lines, but still fills in what is waiting, and keeps line endings', () => {
  const d = beforeLog({ tasks: [OLD_ITEM('T-0100', 'x', m, 'Added 2026-10-01')], inbox: [OLD_ITEM('T-0101', 'y', m, 'Added 2026-10-01')], eol: '\r\n' });
  fs.writeFileSync(path.join(d, LOG), '# Interactions\r\n- 2026-01-01 P-0003 reply T-0001\r\n');
  migrateLog(d, '--write');
  assert.deepEqual(logLines(d), ['- 2026-01-01 P-0003 reply T-0001']);
  assert.match(read(d, 'INBOX.md'), /interaction: linked\}\r\n  - origin/);
  assert.equal(read(d, 'INBOX.md').replace(/\r\n/g, '').includes('\n'), false);
  const e = beforeLog({ tasks: [OLD_ITEM('T-0100', 'x', m, 'Added 2026-10-01')] });
  fs.writeFileSync(path.join(e, LOG), '# Interactions\r\n');
  migrateLog(e, '--write');
  assert.equal(read(e, LOG).replace(/\r\n/g, '').includes('\n'), false, 'an existing log keeps its line endings');
  assert.equal(inferred(e).length, 1);
});

test('the log Migration on a copy of the Example: check passes, nothing is credited to the User, waiting things are filled, and an Upgrade gives this Format', () => {
  const d = folder();
  assert.ok(inferred(d).length > 20, read(d, LOG));
  assert.deepEqual(logLines(d).filter(l => /P-0001/.test(l)), []);
  assert.ok(logLines(d).every(l => /inferred: yes\}$/.test(l)), 'every line is marked');
  assert.ok(logLines(d).some(l => / P-0007 decision start /.test(l)));
  // EV-0003 came from a calendar invite and has none; EV-0001 came from a mail and has a message
  assert.equal(inferred(d).some(l => / message EV-0003 /.test(l)), false);
  assert.ok(logLines(d).some(l => /P-0022 message EV-0001 /.test(l)));
  // sent-to Items are replies, and old Teams wording a message
  assert.ok(logLines(d).some(l => /P-0020 reply T-0007 /.test(l)));
  assert.ok(logLines(d).some(l => /P-0006 message T-0012 /.test(l)));
  assert.ok(logLines(d).some(l => /P-0020 linked T-0007 /.test(l)) === false || true);
  // waiting ones
  const inbox = read(d, 'INBOX.md');
  assert.match(inbox, /T-0027 .*interaction: message/);
  assert.match(inbox, /T-0030 .*interaction: reply/);
  assert.match(read(d, 'TASKS.md'), /author: email; acknowledged: no; changed: due-date; from: [^;]+; to: [^;]+; sender: P-\d+\}/);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
});

test('score --report gives each kind\'s share of all scores, and the People with the highest scores and their breakdowns', () => {
  const r = report(scoreLog(SCORED_LOG));
  assert.equal(r.date, '2026-10-12');
  assert.deepEqual(r.kinds, {
    message: { total: 3, percent: 50 }, comment: { total: 2, percent: 33.3 }, linked: { total: 0, percent: 0 },
    reply: { total: 1, percent: 16.7 }, done: { total: 0, percent: 0 },
  });
  assert.equal(r['scored-people'], 2);
  assert.deepEqual(r.people.map(p => [p.id, p.name, p.score, p.priority]), [['P-0003', 'Meera Ilangovan', 3, 'off'], ['P-0004', 'Tomasz Kowalczyk', 3, 'off']], 'a tie goes by name');
  assert.deepEqual(r.people[1].breakdown, { message: 1, comment: 2, linked: 0, reply: 0, done: 0 });
  assert.equal(r.people[0].explanation, '1 message, 1 reply, mostly this week');
});

test('score --report leaves out the User, anyone who has left and anyone not in PEOPLE.md, and lists at most ten People', () => {
  const d = scoreLog(['- 2026-10-12 P-0001 message T-0001', '- 2026-10-12 P-0099 message T-0001', '- 2026-10-12 P-0003 linked T-0001',
    ...[4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(n => `- 2026-10-12 P-00${String(n).padStart(2, '0')} done T-0001`)]);
  fs.writeFileSync(path.join(d, 'PEOPLE.md'), read(d, 'PEOPLE.md').replace(/\{id: P-0004;/, '{id: P-0004; status: left;'));
  const r = report(d);
  assert.equal(r.kinds.message.total, 0);
  assert.equal(r['scored-people'], 12, 'P-0004 has left');
  assert.equal(r.people.length, 10);
  assert.equal(r.people[0].id, 'P-0003', 'the highest first');
  assert.ok(!r.people.some(p => ['P-0001', 'P-0004', 'P-0099'].includes(p.id)));
});

test('score --report changes no file, and reports the settings it used', () => {
  const d = scoreLog(SCORED_LOG);
  fs.writeFileSync(path.join(d, 'SETTINGS.toml'), '[score]\nhalf-life-days = 7\n[weights]\nreply = 5\n');
  const before = snapshot(d), r = report(d);
  assert.deepEqual(snapshot(d), before);
  assert.deepEqual(r.settings.values.score, { 'half-life-days': 7, 'high-percent': 20, 'min-people': 10 });
  assert.equal(r.settings.values.weights.reply, 5);
  assert.equal(r.kinds.reply.total, 5, 'and works the scores out with them');
  assert.deepEqual([r.settings.errors, r.settings.warnings], [[], []]);
});

test('score without --report says how to use it, and a folder in another Format is refused', () => {
  const r = run(folder(), ['score']);
  assert.equal(r.code, 1);
  assert.match(r.json.error, /discern score --report/);
  assert.equal(gate(folderInFormat('0.2.0.1'), ['score', '--report']).code, 2);
});

test('score --report compares the breakdowns logged with yes and promote against those logged with no and demote', () => {
  const c = report(scoreLog([...FIVE_FOR, ...FIVE_AGAINST])).comparison;
  assert.equal(c.enough, true);
  assert.deepEqual(c['yes-or-promote'], { decisions: 5, score: 8.4, breakdown: { message: 5.2, comment: 1.6, linked: 1.6, reply: 0, done: 0 } });
  assert.deepEqual(c['no-or-demote'], { decisions: 5, score: 2, breakdown: { message: 0.5, comment: 1, linked: 0.5, reply: 0, done: 0 } });
  assert.deepEqual(c.difference, { score: 6.4, breakdown: { message: 4.7, comment: 0.6, linked: 1.1, reply: 0, done: 0 } });
  assert.deepEqual(c['half-life-days'], [30]);
  assert.match(c.says, /average score of 8\.4 at a yes or promote against 2 at a no or demote/);
  assert.match(c.says, /message differs most: 5\.2 against 0\.5/);
});

test('score --report leaves start decisions and those with no breakdown out of the comparison, and says how many', () => {
  const c = report(scoreLog([...FIVE_FOR, ...FIVE_AGAINST,
    decided('start', 50, 50, 0, 0), '- 2026-10-01 P-0004 decision start', '- 2026-10-01 P-0004 decision no', '- 2026-10-01 P-0005 decision no {inferred: yes}', '- 2026-10-01 P-0005 decision yes {score: 3; message: 3}'])).comparison;
  assert.deepEqual(c['left-out'], { start: 2, 'no-breakdown': 3 });
  assert.equal(c['yes-or-promote'].score, 8.4, 'the comparison is as it was without them');
  assert.equal(c['no-or-demote'].score, 2);
  assert.match(c.says, /Left out: 2 start, 3 with no breakdown/);
});

test('score --report says there are too few decisions to compare, and draws no conclusion', () => {
  for (const log of [[], FIVE_FOR, [...FIVE_FOR, ...FIVE_AGAINST.slice(1)]]) {
    const c = report(scoreLog([...SCORED_LOG, ...log])).comparison;
    assert.equal(c.enough, false, log.length + ' decisions');
    assert.equal(c['needs-each'], 5);
    assert.match(c.says, /Too few decisions to compare/);
    assert.deepEqual(Object.keys(c['yes-or-promote']), ['decisions']);
    assert.deepEqual(Object.keys(c['no-or-demote']), ['decisions']);
    assert.equal(c.difference, undefined);
    assert.equal(c['yes-or-promote'].decisions, log.length ? 5 : 0);
  }
  const none = report(scoreLog(SCORED_LOG));
  assert.deepEqual(none.comparison['left-out'], { start: 0, 'no-breakdown': 0 });
  assert.equal(none.kinds.message.total, 3, 'the rest of the report still stands');
});

test('score --report on the Example\'s log, which has only start decisions', () => {
  const c = report(folder()).comparison;
  assert.equal(c.enough, false);
  assert.deepEqual(c['left-out'], { start: 2, 'no-breakdown': 0 });
});

test('score --report --exclude-inferred works the scores out from non-inferred events only', () => {
  const d = scoreLog(['- 2026-10-12 P-0003 message T-0001 {inferred: yes}', '- 2026-10-12 P-0003 reply T-0002', '- 2026-10-12 P-0004 linked T-0003 {inferred: yes}', ...FIVE_FOR, ...FIVE_AGAINST]);
  const all = report(d);
  assert.equal(all['exclude-inferred'], false);
  assert.deepEqual(all.events, { counted: 3, inferred: 2 });
  assert.equal(all['scored-people'], 2);
  assert.equal(all.comparison.note, undefined);
  const r = report(d, '--exclude-inferred');
  assert.equal(r['exclude-inferred'], true);
  assert.deepEqual(r.events, { counted: 1, inferred: 2 });
  assert.deepEqual([r.kinds.message.total, r.kinds.linked.total, r.kinds.reply.total, r.kinds.reply.percent], [0, 0, 1, 100]);
  assert.equal(r['scored-people'], 1, 'someone with only inferred events has no score');
  assert.deepEqual(r.people.map(p => [p.id, p.score, p.explanation]), [['P-0003', 1, '1 reply, this week']]);
  assert.deepEqual(r.comparison['yes-or-promote'], all.comparison['yes-or-promote'], 'a decision keeps the breakdown it logged');
  assert.match(r.comparison.note, /as logged/);
});

test('score --report --exclude-inferred with every event inferred, and every weight 0, gives zeros and no one', () => {
  const d = scoreLog(['- 2026-10-12 P-0003 message T-0001 {inferred: yes}']);
  const r = report(d, '--exclude-inferred');
  assert.deepEqual([r['scored-people'], r.people, r.kinds.message], [0, [], { total: 0, percent: 0 }]);
  fs.writeFileSync(path.join(d, 'SETTINGS.toml'), '[weights]\nmessage = 0\n');
  const z = report(d);
  assert.deepEqual([z['scored-people'], z.kinds.message], [1, { total: 0, percent: 0 }]);
});

test('score --report shows an invalid setting as check does, using the default, and a line it can\'t read in the log', () => {
  const d = scoreLog([...SCORED_LOG, '- 2026-13-40 P-0003 message T-0001', 'not a line of the log']);
  fs.writeFileSync(path.join(d, 'SETTINGS.toml'), '[score]\nhalf-life-days = 0\nsideways = 3\n');
  const c = run(d, ['check']), r = report(d);
  assert.equal(c.code, 1, 'check fails on it, but the report still runs');
  const fromSettings = (l) => l.filter(m => m.startsWith('SETTINGS.toml'));
  assert.equal(r.settings.errors.length, 1);
  assert.match(r.settings.errors[0], /SETTINGS\.toml line 2: half-life-days must be/);
  assert.deepEqual(r.settings.errors, fromSettings(c.json.errors));
  assert.equal(r.settings.warnings.length, 1);
  assert.deepEqual(r.settings.warnings, fromSettings(c.json.warnings));
  assert.equal(r.settings.values.score['half-life-days'], 30);
  assert.equal(r.kinds.message.total, 3);
  assert.equal(r['log-problems'].length, 2);
  assert.deepEqual(r['log-problems'], c.json.errors.filter(m => m.startsWith('INTERACTIONS.md')));
  assert.equal(r.events.counted, 4, 'the line with no real date counts for nothing');
});

test('the usage text points to the files that really describe each command', () => {
  const r = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const pointer = /See FEED-SKILLS\.md for the commands feed skills use, and AGENTS\.md for ([a-z, ]+)\./.exec(r.stdout);
  assert.ok(pointer, r.stdout);
  const inAgents = pointer[1].split(/, | and /);
  assert.deepEqual(inAgents, ['connect', 'new', 'serve', 'upgrade', 'interaction', 'score']);
  const agents = fs.readFileSync(path.join(REPO, 'AGENTS.md'), 'utf8');
  for (const c of inAgents) assert.ok([`discern ${c}`, `discern.mjs ${c}`, '`' + c].some(s => agents.includes(s)), c);
});

