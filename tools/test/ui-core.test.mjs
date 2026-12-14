// Tests for the pure functions in ui/core.js: the logic behind the UI's lists,
// search and quick add, loaded the same way tools/discern.mjs loads the parser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXAMPLE = path.resolve(process.env.DISCERNY_TEST_DATA || path.join(REPO, '..', 'discerny-example'));

function loadCore() {
  const names = ['parse', 'serialize', 'evParse', 'evSerItem', 'evSerialize', 'setNextId', 'evNextId', 'evStart', 'evEnd', 'evLastDay', 'evPast', 'evKind', 'FILES', 'WATCH', 'CAL_HEAD', 'CAL_ARCHIVE_HEAD', 'CHANGE_FIELDS', 'CALENDAR_FIELDS', 'pParse', 'pSerialize', 'eParse', 'eSerialize', 'changesOf', 'changeKey', 'setPriority', 'priorityIds', 'priorityStatus', 'workbench', 'itemMatch', 'quickItem', 'snooze', 'isOverdue',
    'REL_HEAD', 'ASK_HEAD', 'DIS_HEAD', 'descOf', 'setDesc', 'commentsOf', 'toAck', 'addComment', 'byTime', 'tzOf', 'stampIn', 'ITEM_RANK', 'PERSON_RANK',
    'serItem', 'canMerge', 'mergeItem', 'mergeRefs', 'fieldChange', 'changeUndo', 'priorityPaused', 'dueOf', 'setDue', 'receivedOf', 'dateNote', 'timeNote', 'stampNote',
    'aParse', 'aLine', 'logParse', 'rParse', 'relLine', 'ignoredOf', 'ignoredLine', 'addHistory', 'parseToml', 'readSettings',
    'INTER_HEAD', 'interactionsOf', 'checkInteractions', 'addInteractions', 'dropInteractions', 'removeInteractions', 'restoreInteractions', 'interactionScore', 'interactionScores', 'scoreExplanation', 'scoreable', 'reviewLists', 'decisionLine', 'creditByName', 'creditById', 'acceptEvents', 'raisedByUser', 'peopleOn', 'contactsOf', 'ackEvents', 'doneEvents', 'linkedEvents',
    'META_ORDER', 'EV_ORDER', 'isWorkday', 'workdaysFrom', 'repeatOf', 'prepAsked', 'prepBlockId', 'durationMs', 'durationOf', 'bookedOf', 'PREP_ESTIMATES', 'workingHours'];
  const ret = '{' + names.map(n => `${n}: typeof ${n} === 'undefined' ? undefined : ${n}`).join(', ') + '}';
  return new Function(`'use strict';\n${fs.readFileSync(path.join(REPO, 'ui', 'core.js'), 'utf8')}\n;return ${ret};`)();
}
const C = loadCore();

const items = text => C.parse('# Tasks\n' + text).items;
const ids = g => g.items.map(i => i.id);

test('the workbench groups by urgency in urgency order, with no urgency counting as Later', () => {
  const list = items([
    '- [ ] T-0001 Later one {urgency: later}',
    '- [ ] T-0002 No urgency',
    '- [ ] T-0003 Today one {urgency: today}',
    '- [ ] T-0004 FYI one {urgency: fyi}',
    '- [ ] T-0005 Soon one {urgency: soon}',
    '- [ ] T-0006 Week one {urgency: this week}',
  ].join('\n'));
  const groups = C.workbench(list, { group: 'urg', sort: 'urg' });
  assert.deepEqual(groups.map(g => g.label), ['Today', 'This week', 'Soon', 'Later', 'FYI']);
  assert.deepEqual(groups.map(ids), [['T-0003'], ['T-0006'], ['T-0005'], ['T-0001', 'T-0002'], ['T-0004']]);
});

test('grouped by tag, an item shows under each of its tags, biggest group first and untagged last', () => {
  const list = items([
    '- [ ] T-0001 Untagged',
    '- [ ] T-0002 Both {tags: Lab, Audit}',
    '- [ ] T-0003 Lab only {tags: Lab}',
  ].join('\n'));
  const groups = C.workbench(list, { group: 'tag', sort: 'urg' });
  assert.deepEqual(groups.map(g => g.label), ['Lab', 'Audit', 'Untagged']);
  assert.deepEqual(groups.map(ids), [['T-0002', 'T-0003'], ['T-0002'], ['T-0001']]);
});

test('grouped by type, groups follow task, process, document, fyi, with no type counting as a task', () => {
  const list = items([
    '- [ ] T-0001 Read the spec {type: document}',
    '- [ ] T-0002 Run the drill {type: process}',
    '- [ ] T-0003 No type',
  ].join('\n'));
  const groups = C.workbench(list, { group: 'type', sort: 'urg' });
  assert.deepEqual(groups.map(g => g.label), ['Tasks', 'Processes & SOPs', 'Documents to read']);
  assert.deepEqual(groups.map(ids), [['T-0003'], ['T-0002'], ['T-0001']]);
});

test('grouped by person, an item shows under everyone on it, and no one and Unassigned share the last group', () => {
  const list = items([
    '- [ ] T-0001 Nobody',
    '- [ ] T-0002 Ask Ana {raised-by: Ana Silva}',
    '- [ ] T-0003 Nobody known {waiting-on: Unassigned; status: waiting}',
    '- [ ] T-0004 Ask Ben {people-involved: Ana Silva, Ben Okoro}',
    '- [ ] T-0005 Ana again {raised-by: Ana Silva; people-involved: Ana Silva; waiting-on: Ana Silva; status: waiting}',
  ].join('\n'));
  const groups = C.workbench(list, { group: 'person', sort: 'id' });
  assert.deepEqual(groups.map(g => g.label), ['Ana Silva', 'Ben Okoro', 'Unassigned']);
  assert.deepEqual(groups.map(ids), [['T-0002', 'T-0004', 'T-0005'], ['T-0004'], ['T-0001', 'T-0003']]);
});

test('grouped by project, an item shows under each project, named by the caller, in name order and loose items last', () => {
  const list = items([
    '- [ ] T-0001 Loose',
    '- [ ] T-0002 Both {projects: PRJ-0002, PRJ-0001}',
    '- [ ] T-0003 Zeta only {projects: PRJ-0001}',
  ].join('\n'));
  const names = { 'PRJ-0001': 'Zeta rollout', 'PRJ-0002': 'Alpha › Pilot' };
  const groups = C.workbench(list, { group: 'project', sort: 'urg', prjName: id => names[id] });
  assert.deepEqual(groups.map(g => g.label), ['Alpha › Pilot', 'Zeta rollout', 'Not in a project']);
  assert.deepEqual(groups.map(g => g.key), ['PRJ-0002', 'PRJ-0001', '']);
  assert.deepEqual(groups.map(ids), [['T-0002'], ['T-0002', 'T-0003'], ['T-0001']]);
});

test('sorted by urgency: urgency, then due date, then priority, then ID', () => {
  const list = items([
    '- [ ] T-0001 Later {urgency: later}',
    '- [ ] T-0002 Week, low {urgency: this week; priority: low}',
    '- [ ] T-0003 Week, due {urgency: this week; due-date: 2026-10-21}',
    '- [ ] T-0004 Week, high {urgency: this week; priority: high}',
    '- [ ] T-0005 Today {urgency: today}',
  ].join('\n'));
  const [all] = C.workbench(list, { group: 'type', sort: 'urg' });
  assert.deepEqual(ids(all), ['T-0005', 'T-0003', 'T-0004', 'T-0002', 'T-0001']);
});

test('sorted by due date: earliest first, a time after a bare date, undated last by urgency', () => {
  const list = items([
    '- [ ] T-0001 Undated, today {urgency: today}',
    '- [ ] T-0002 Later date {urgency: today; due-date: 2026-11-02}',
    '- [ ] T-0003 Same day with time {due-date: 2026-10-21; due-time: 09:30}',
    '- [ ] T-0004 Same day {urgency: fyi; due-date: 2026-10-21}',
    '- [ ] T-0005 Undated, later {urgency: later}',
  ].join('\n'));
  const [all] = C.workbench(list, { group: 'type', sort: 'due' });
  assert.deepEqual(ids(all), ['T-0004', 'T-0003', 'T-0002', 'T-0001', 'T-0005']);
});

test('sorted by when received, newest or oldest first, a day alone before that day\'s times, and items never received last either way', () => {
  const list = items([
    '- [ ] T-0001 Never received',
    '- [ ] T-0002 October {received-datetime: 2026-10-02 12:00}',
    '- [ ] T-0003 September {received-datetime: 2026-09-30 08:15}',
    '- [ ] T-0004 October, later that day {received-datetime: 2026-10-02 16:40}',
    '- [ ] T-0005 October, the day only {received-date: 2026-10-02}',
  ].join('\n'));
  assert.deepEqual(ids(C.workbench(list, { group: 'type', sort: 'new' })[0]), ['T-0004', 'T-0002', 'T-0005', 'T-0003', 'T-0001']);
  assert.deepEqual(ids(C.workbench(list, { group: 'type', sort: 'old' })[0]), ['T-0003', 'T-0005', 'T-0002', 'T-0004', 'T-0001']);
});

test('sorted by when received, an Item received on a date that isn\'t in the calendar goes last with those never received', () => {
  const list = items([
    '- [ ] T-0001 Never received',
    '- [ ] T-0002 October {received-datetime: 2026-10-02 12:00}',
    '- [ ] T-0003 Month 13 {received-datetime: 2026-13-01 08:15}',
    '- [ ] T-0004 31 February {received-date: 2027-02-31}',
    '- [ ] T-0005 A leap day {received-date: 2024-02-29}',
  ].join('\n'));
  assert.deepEqual(ids(C.workbench(list, { group: 'type', sort: 'new' })[0]), ['T-0002', 'T-0005', 'T-0001', 'T-0003', 'T-0004']);
  assert.deepEqual(ids(C.workbench(list, { group: 'type', sort: 'old' })[0]), ['T-0005', 'T-0002', 'T-0001', 'T-0003', 'T-0004']);
});

test('a tag filter keeps only items carrying that exact tag', () => {
  const list = items([
    '- [ ] T-0001 Lab {tags: Lab}',
    '- [ ] T-0002 Lab work {tags: Lab work}',
    '- [ ] T-0003 Both {type: process; tags: Audit, Lab}',
    '- [ ] T-0004 None',
  ].join('\n'));
  const groups = C.workbench(list, { group: 'type', sort: 'urg', tag: 'Lab' });
  assert.deepEqual(groups.map(ids), [['T-0001'], ['T-0003']]);
});

test('with no grouping, every item is in one list, and an empty list has no group', () => {
  const list = items([
    '- [ ] T-0001 Lab {type: document; tags: Lab, Audit; projects: PRJ-0001, PRJ-0002}',
    '- [ ] T-0002 None {urgency: today}',
  ].join('\n'));
  const groups = C.workbench(list, { group: 'none', sort: 'id' });
  assert.deepEqual(groups.map(g => [g.label, ids(g)]), [['Open items', ['T-0001', 'T-0002']]]);
  assert.deepEqual(C.workbench([], { group: 'none', sort: 'id' }), []);
});

test('sorted by ID: lowest number first, past four digits too, whatever the urgency or due date', () => {
  const list = items([
    '- [ ] T-10000 Ten thousand {urgency: today}',
    '- [ ] T-0020 Twenty {due-date: 2026-10-01}',
    '- [ ] T-9999 Nearly {urgency: later}',
    '- [ ] T-0003 Three {priority: low}',
  ].join('\n'));
  assert.deepEqual(ids(C.workbench(list, { group: 'none', sort: 'id' })[0]), ['T-0003', 'T-0020', 'T-9999', 'T-10000']);
});

test('a project filter keeps items in any of its projects, alongside the tag filter, and groups by those projects only', () => {
  const list = items([
    '- [ ] T-0001 Parent {projects: PRJ-0001; tags: Lab}',
    '- [ ] T-0002 Child and other {projects: PRJ-0002, PRJ-0009}',
    '- [ ] T-0003 Other {projects: PRJ-0009; tags: Lab}',
    '- [ ] T-0004 None',
  ].join('\n'));
  const prjs = ['PRJ-0001', 'PRJ-0002'];
  assert.deepEqual(C.workbench(list, { group: 'none', sort: 'id', prjs }).map(ids), [['T-0001', 'T-0002']]);
  assert.deepEqual(C.workbench(list, { group: 'none', sort: 'id', prjs, tag: 'Lab' }).map(ids), [['T-0001']]);
  assert.deepEqual(C.workbench(list, { group: 'project', sort: 'id', prjs }).map(g => [g.key, ids(g)]), [['PRJ-0001', ['T-0001']], ['PRJ-0002', ['T-0002']]]);
});

test('search: every word must start a word somewhere in the item, and says where it matched', () => {
  const [it] = items([
    '- [ ] T-0042 Order reagents {raised-by: Ana Silva; tags: Lab; projects: PRJ-0003}',
    '  - origin: mail from Ben',
    '  - description: supplier is Fisher',
    '    usually in stock',
    '  - comment: {added-datetime: 2026-10-20 09:00; author: user}',
    '    check the cold room first',
    '  - [ ] get a quote',
  ].join('\n'));
  const prjName = id => ({ 'PRJ-0003': 'Pilot plant' })[id];
  const where = q => C.itemMatch(it, q, prjName);
  assert.equal(where('order rea'), '');
  assert.equal(where('t-0042'), '');
  assert.equal(where('ana lab'), '');
  assert.equal(where('pilot'), 'project');
  assert.equal(where('fisher'), 'the description');
  assert.equal(where('stock'), 'the description');
  assert.equal(where('cold'), 'comments');
  assert.equal(where('quote'), 'sub-tasks');
  assert.equal(where('ben'), 'the origin');
  assert.equal(where('order fisher'), 'the description');
  assert.equal(where('agents'), null);
  assert.equal(where('order zebra'), null);
});

test('a text filter on the workbench keeps every matching item, with no cap, alongside the tag filter', () => {
  const lines = [];
  for (let n = 1; n <= 12; n++) lines.push(`- [ ] T-${String(n).padStart(4, '0')} Call supplier ${n} {tags: ${n % 2 ? 'Lab' : 'Office'}}`);
  lines.push('- [ ] T-0013 Something else {tags: Lab}');
  const list = items(lines.join('\n'));
  const count = o => C.workbench(list, { group: 'type', sort: 'urg', ...o }).reduce((s, g) => s + g.items.length, 0);
  assert.equal(count({ q: 'supp' }), 12);
  assert.equal(count({ q: 'supp', tag: 'Lab' }), 6);
  assert.equal(count({ q: 'nothing like it' }), 0);
});

// what parseQuick hands to quick add, for a plain title with nothing else
const parsed = o => ({ title: 'Book the lab', ty: 'Task', people: [], prj: [], tags: [], p: '', date: '', time: '', ...o });
const at = { today: '2026-10-19', now: '2026-10-19 14:05' };

test('quick add: an Urgency the User picks wins over the one worked out from the due date', () => {
  const picked = C.quickItem(parsed({ date: '2026-10-20' }), { ...at, urg: 'later' });
  assert.equal(picked.meta.urgency, 'later');
  assert.equal(picked.meta['due-date'], '2026-10-20');
  assert.equal(picked.meta['due-time'], undefined);
  const fyi = C.quickItem(parsed({ ty: 'FYI' }), { ...at, urg: 'today' });
  assert.equal(fyi.meta.urgency, 'today');
});

test('quick add: the Description keeps its lines and blank lines, without the blank ones at either end', () => {
  const it = C.quickItem(parsed(), { ...at, description: '\n  Room 4 is free 9-12 on Tuesdays  \r\n\r\nAsk facilities for the key\n  ' });
  assert.equal(it.description, '  Room 4 is free 9-12 on Tuesdays\n\nAsk facilities for the key');
  assert.equal(C.quickItem(parsed(), { ...at, description: '  \n ' }).description, '');
  assert.equal(C.quickItem(parsed(), at).description, '');
});

const ITEM_TEXT = [
  '# Tasks',
  '<!-- next-id: 3 -->',
  '',
  '- [ ] T-0001 Close the CAPA {type: task}',
  '  - origin: Email from Meera',
  '  - description: Two returns reported.',
  '    Root cause found.',
  '    ',
  '    Effectiveness check left.',
  '  - feed-key: mail|CAPA',
  '  - comment: {author: agent}',
  '    From before the Migration.',
  '  - comment: {added-datetime: 2026-10-22 09:12; author: email; acknowledged: no}',
  '    Meera replied: the fixture passed.',
  '  - [ ] Close it in the log',
  '- [ ] T-0002 Nothing more {type: task}',
  '',
  '## Changes',
  '- Relate T-0001 and T-0002 {kind: related; feed: outlook-mail; received-datetime: 2026-10-22 09:14}',
  '    - why: indented like a text line, but past the heading',
  '',
].join('\n');

test('a Description and Comments carry on over the lines indented 4 spaces below them, and are written back as they were', () => {
  const m = C.parse(ITEM_TEXT), [a, b] = m.items;
  assert.equal(C.descOf(a), 'Two returns reported.\nRoot cause found.\n\nEffectiveness check left.');
  assert.deepEqual(C.commentsOf(a).map(c => [c.f, c.v]), [
    [{ author: 'agent' }, 'From before the Migration.'],
    [{ 'added-datetime': '2026-10-22 09:12', author: 'email', acknowledged: 'no' }, 'Meera replied: the fixture passed.'],
  ]);
  assert.deepEqual(C.commentsOf(a).map(C.toAck), [false, true]);
  assert.deepEqual(a.subs.map(s => s.k), ['origin', 'description', 'feed-key', 'comment', 'comment', 'sub']);
  assert.equal(C.descOf(b), '');
  assert.equal(m.post[2], '    - why: indented like a text line, but past the heading');
  assert.equal(C.serialize(m), ITEM_TEXT);
});

test('a truly empty line inside a Description stays in it when more of it follows, and is written back as an indented one', () => {
  const m = C.parse('# Tasks\n- [ ] T-0001 A\n  - description: one\n\n    two\n\n- [ ] T-0002 B\n');
  assert.equal(C.descOf(m.items[0]), 'one\n\ntwo');
  assert.equal(C.serialize(m), '# Tasks\n- [ ] T-0001 A\n  - description: one\n    \n    two\n\n- [ ] T-0002 B\n');
});

test('setting a Description puts it after origin, keeps it in place when it changes, and removes it when empty', () => {
  const [it] = C.parse('# T\n- [ ] T-0001 A\n  - link: [x](https://x)\n  - origin: mail\n  - [ ] sub\n').items;
  C.setDesc(it, '\n What it is \r\nmore\n\n', C.ITEM_RANK);
  assert.deepEqual(it.subs.map(s => s.k), ['link', 'origin', 'description', 'sub']);
  assert.equal(C.descOf(it), ' What it is\nmore');
  C.setDesc(it, 'Changed', C.ITEM_RANK);
  assert.deepEqual(it.subs.map(s => [s.k, s.v]).slice(1, 3), [['origin', 'mail'], ['description', 'Changed']]);
  C.setDesc(it, '  ', C.ITEM_RANK);
  assert.deepEqual(it.subs.map(s => s.k), ['link', 'origin', 'sub']);
});

test('a new Comment goes after the others and before sub-tasks; on a Person after their history lines', () => {
  const m = C.parse(ITEM_TEXT), [a, b] = m.items;
  C.addComment(a, { at: '2026-10-24 10:00', author: 'user', text: 'Done:\nlogged it' }, C.ITEM_RANK);
  assert.deepEqual(a.subs.map(s => s.k), ['origin', 'description', 'feed-key', 'comment', 'comment', 'comment', 'sub']);
  C.addComment(b, { at: '2026-10-24 10:01', author: 'email', ack: true, text: 'News' }, C.ITEM_RANK);
  assert.match(C.serialize(m), /    Meera replied: the fixture passed\.\n  - comment: \{added-datetime: 2026-10-24 10:00; author: user\}\n    Done:\n    logged it\n  - \[ \] Close it in the log\n- \[ \] T-0002 Nothing more \{type: task\}\n  - comment: \{added-datetime: 2026-10-24 10:01; author: email; acknowledged: no\}\n    News\n/);
  const P = C.pParse('# People\n\n## G\n- Ann {id: P-0001}\n  - description: me\n  - history: {changed-date: 2026-01-01; changed: title}\n    a → b\n');
  C.addComment(P.people[0], { at: '2026-10-24 10:00', author: 'agent', text: 'Moved team' }, C.PERSON_RANK);
  assert.deepEqual(P.people[0].subs.map(s => s.k), ['description', 'history', 'comment']);
});

test('Comments in time order put the undated ones first, keeping the order they were written in', () => {
  const c = (at, v) => ({ k: 'comment', f: at ? { 'added-datetime': at } : {}, v });
  assert.deepEqual(C.byTime([c('2026-10-22 09:00', 'b'), c('', 'a1'), c('2026-10-21 09:00', 'x'), c('', 'a2')]).map(x => x.v), ['a1', 'a2', 'x', 'b']);
});

test('times are stamped in the timezone setting, like the helper\'s', () => {
  const feeds = '# Feeds\n## outlook-mail\n- timezone: Asia/Tokyo\n\n## defaults\n- timezone: Europe/London\n- page-cap: 10\n';
  assert.equal(C.tzOf(feeds), 'Europe/London');
  assert.equal(C.tzOf('# Feeds\n'), '');
  assert.equal(C.stampIn('Europe/London', Date.parse('2026-10-24T09:05:00Z')), '2026-10-24 10:05');
  assert.equal(C.stampIn('Europe/London', Date.parse('2026-10-26T09:05:00Z')), '2026-10-26 09:05');
  assert.match(C.stampIn('Not/A_Zone', Date.parse('2026-10-26T09:05:00Z')), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test('quick add: with no Urgency picked, a due date sets it, no date means this week, and an FYI is fyi', () => {
  const urg = (q, o = {}) => C.quickItem(parsed(q), { ...at, ...o }).meta.urgency;
  assert.equal(urg({ date: '2026-10-19', time: '15:00' }), 'today');
  assert.equal(urg({ date: '2026-10-15' }), 'today');
  assert.equal(urg({ date: '2026-10-26' }), 'this week');
  assert.equal(urg({ date: '2026-11-02' }), 'soon');
  assert.equal(urg({ date: '2026-11-03' }), 'later');
  assert.equal(urg({}), 'this week');
  assert.equal(urg({ ty: 'FYI', date: '2026-10-20' }), 'fyi');
  assert.equal(urg({ date: '2026-10-26' }, { urg: '' }), 'this week');
});

test('quick add keeps its shortcuts: person, projects, tags, priority, due date and time, and when it was received', () => {
  const it = C.quickItem(parsed({ ty: 'Document', people: ['Ana Silva', 'Ben Okoro'], prj: ['PRJ-0003'], tags: ['Lab', 'Audit'], p: '1', date: '2026-10-21', time: '09:30' }), at);
  assert.deepEqual(it.meta, { type: 'document', 'people-involved': 'Ana Silva, Ben Okoro', projects: 'PRJ-0003', tags: 'Lab, Audit', urgency: 'this week', priority: 'high',
    'due-date': '2026-10-21', 'due-time': '09:30', 'received-datetime': '2026-10-19 14:05' });
  assert.equal(it.title, 'Book the lab');
  assert.deepEqual(C.quickItem(parsed(), at).meta, { type: 'task', urgency: 'this week', priority: 'medium', 'received-datetime': '2026-10-19 14:05' });
  assert.equal(C.quickItem(parsed({ p: 'low' }), at).meta.priority, 'low');
  assert.equal(C.serItem({ id: 'T-0001', done: false, title: it.title, meta: it.meta, subs: [] }),
    '- [ ] T-0001 Book the lab {type: document; people-involved: Ana Silva, Ben Okoro; projects: PRJ-0003; tags: Lab, Audit; urgency: this week; priority: high; due-date: 2026-10-21; due-time: 09:30; received-datetime: 2026-10-19 14:05}');
});

test('a Relationships, Dismissed or Agent queue file the page creates starts with the starter file\'s header', () => {
  const header = file => {
    const lines = fs.readFileSync(path.join(REPO, 'new_discerny_repo', file), 'utf8').split(/\r?\n/);
    return lines.slice(0, lines.indexOf('') + 1);
  };
  assert.deepEqual(C.REL_HEAD, header('RELATIONSHIPS.md'));
  assert.deepEqual(C.ASK_HEAD, header('ASK-AGENT.md'));
  assert.deepEqual(C.DIS_HEAD, fs.readFileSync(path.join(REPO, 'new_discerny_repo', 'DISMISSED.md'), 'utf8').split(/\r?\n/));
});

// 2026-10-20 is a Tuesday.
test('snooze counts its step from today, not from the old due date, and keeps the time of day', () => {
  assert.equal(C.snooze('2026-10-15 14:30', 1, '2026-10-20'), '2026-10-21 14:30');
});

test('a snooze that lands on a day off by [working-hours] moves to the next working day; with no hours, Monday to Friday', () => {
  assert.equal(C.snooze('2026-10-20 09:00', 3, '2026-10-22'), '2026-10-26 09:00'); // Thursday + 3 = Sunday
  assert.equal(C.snooze('2026-10-20 09:00', 1, '2026-10-23'), '2026-10-26 09:00'); // Friday + 1 = Saturday
  const monFri = C.workingHours(C.readSettings('').values);
  assert.equal(C.snooze('2026-10-20 09:00', 1, '2026-10-23', monFri), '2026-10-26 09:00');
});

test('a snooze from a day off counts from that day, and a due date with no time stays without one', () => {
  assert.equal(C.snooze('2026-10-20 09:00', 1, '2026-10-24'), '2026-10-26 09:00'); // Saturday + 1 = Sunday
  assert.equal(C.snooze('2026-10-20', 7, '2026-10-25'), '2026-11-02'); // Sunday + 1 week = Sunday
  assert.equal(C.snooze('2026-10-20', 28, '2026-10-24'), '2026-11-23'); // Saturday + 4 weeks = Saturday, across the clock change
});

const MON_THU_TOML = '[working-hours]\nmonday = "09:00-17:30"\ntuesday = "09:00-17:30"\nwednesday = "09:00-17:30"\nthursday = "09:00-17:30"\n';

test('a snooze for a User whose Friday is off skips the Friday and lands on the Monday', () => {
  const hours = C.workingHours(C.readSettings(MON_THU_TOML).values);
  assert.equal(C.snooze('2026-10-20 14:30', 1, '2026-10-22', hours), '2026-10-26 14:30'); // Thursday + 1 = Friday
  assert.equal(C.snooze('2026-10-20 14:30', 1, '2026-10-21', hours), '2026-10-22 14:30'); // Wednesday + 1 = Thursday
});

test('a snooze for a User who works Saturdays can land on a Saturday, and keeps the time of day', () => {
  const hours = C.workingHours(C.readSettings(MON_THU_TOML + 'friday = "09:00-17:30"\nsaturday = "10:00-13:00"\n').values);
  assert.equal(C.snooze('2026-10-20 14:30', 1, '2026-10-23', hours), '2026-10-24 14:30'); // Friday + 1 = Saturday
  assert.equal(C.snooze('2026-10-20', 3, '2026-10-22', hours), '2026-10-26'); // Thursday + 3 = Sunday, still off
});

test('a snooze with [working-hours] naming no working day uses Monday to Friday', () => {
  const hours = C.workingHours(C.readSettings('[working-hours]\n').values);
  assert.equal(C.snooze('2026-10-20', 1, '2026-10-23', hours), '2026-10-26'); // Friday + 1 = Saturday
});

test('due-date and due-time read and write as one due value, the time only beside a date', () => {
  const m = {};
  C.setDue(m, '2026-10-21 09:30');
  assert.deepEqual(m, { 'due-date': '2026-10-21', 'due-time': '09:30' });
  assert.equal(C.dueOf(m), '2026-10-21 09:30');
  C.setDue(m, '2026-10-22');
  assert.deepEqual(m, { 'due-date': '2026-10-22' });
  assert.equal(C.dueOf({ 'due-time': '09:30' }), '', 'a time alone is no due date');
  C.setDue(m, '');
  assert.deepEqual(m, {});
  assert.equal(C.receivedOf({ 'received-date': '2026-10-02' }), '2026-10-02');
  assert.equal(C.receivedOf({ 'received-datetime': '2026-10-02 09:00', 'received-date': '2026-10-01' }), '2026-10-02 09:00');
});

test('an Item is overdue from the day after it is due, not from its due time', () => {
  const [m] = items('- [ ] T-0001 Order the widgets {type: task; due-date: 2026-10-20; due-time: 09:00}');
  assert.equal(C.isOverdue(m, '2026-10-20'), false);
  assert.equal(C.isOverdue(m, '2026-10-21'), true);
});

test('an Item stays overdue until it is marked done, and one with no due date is never overdue', () => {
  const [open, done, undated] = items([
    '- [ ] T-0001 Order the widgets {type: task; due-date: 2026-10-01; due-time: 09:00}',
    '- [x] T-0002 Order the widgets {type: task; due-date: 2026-10-01; due-time: 09:00; done-date: 2026-10-02}',
    '- [ ] T-0003 Someday',
  ].join('\n'));
  assert.equal(C.isOverdue(open, '2026-10-20'), true);
  assert.equal(C.isOverdue(done, '2026-10-20'), false);
  assert.equal(C.isOverdue(undated, '2026-10-20'), false);
});

// month 13, day 45, 31 February, and 29 February in a year that has none
const NOT_A_DAY = ['2026-13-01', '2026-12-45', '2027-02-31', '2027-02-29'];

test('an Item due on a date that isn\'t in the calendar is never overdue, and one due on 29 February of a leap year can be', () => {
  for (const d of NOT_A_DAY) {
    const [it] = items(`- [ ] T-0001 Order the widgets {type: task; due-date: ${d}; due-time: 09:00}`);
    assert.equal(C.isOverdue(it, '2030-01-01'), false, d);
  }
  const [leap] = items('- [ ] T-0001 Order the widgets {type: task; due-date: 2028-02-29}');
  assert.equal(C.isOverdue(leap, '2030-01-01'), true);
});

test('sorted by due date, an Item due on a date that isn\'t in the calendar goes with the undated', () => {
  const list = items([
    '- [ ] T-0001 Undated {urgency: today}',
    '- [ ] T-0002 Month 13 {urgency: today; due-date: 2026-13-01}',
    '- [ ] T-0003 End of the year {urgency: later; due-date: 2026-12-31}',
    '- [ ] T-0004 Day 45 {urgency: later; due-date: 2026-12-45}',
    '- [ ] T-0005 31 February {urgency: soon; due-date: 2027-02-31}',
    '- [ ] T-0006 29 February, no leap year {urgency: soon; due-date: 2027-02-29}',
    '- [ ] T-0007 29 February, leap year {urgency: later; due-date: 2028-02-29}',
  ].join('\n'));
  const [all] = C.workbench(list, { group: 'type', sort: 'due' });
  assert.deepEqual(ids(all), ['T-0003', 'T-0007', 'T-0001', 'T-0002', 'T-0005', 'T-0006', 'T-0004']);
});

test('the short field names of older Formats are unknown fields: kept as written, read as nothing', () => {
  const text = '# Tasks\n- [ ] T-0001 Old {ty:Task; urg:week; p:1; due:2026-10-01; st:Waiting; asg:2026-09-30 09:00}\n  - src: mail\n  - ref: mail|old\n';
  const [it] = C.parse(text).items;
  assert.deepEqual([it.meta.type, it.meta.urgency, it.meta.priority, C.dueOf(it.meta), it.meta.status, C.receivedOf(it.meta)], [undefined, undefined, undefined, '', undefined, '']);
  assert.equal(C.isOverdue(it, '2026-10-20'), false);
  assert.deepEqual(it.subs.map(s => s.k), ['raw', 'raw']);
  assert.equal(C.serialize(C.parse(text)), text.replace('{ty:Task; urg:week; p:1; due:2026-10-01; st:Waiting; asg:2026-09-30 09:00}', '{ty: Task; urg: week; p: 1; due: 2026-10-01; st: Waiting; asg: 2026-09-30 09:00}'));
  const [old] = C.workbench([it], { group: 'urg', sort: 'urg' });
  assert.equal(old.key, 'later', 'no urgency it can read');
});

test('an Item\'s braces keep the fields they don\'t know, after the ones they do, and read the old key:value spacing', () => {
  const [it] = items('- [ ] T-0001 A {colour: red; type: task; feed: outlook-mail; priority:low}');
  assert.equal(it.meta.priority, 'low');
  assert.equal(C.serItem(it), '- [ ] T-0001 A {type: task; priority: low; colour: red; feed: outlook-mail}');
});

const INBOX = [
  '# Inbox',
  '<!-- header -->',
  '',
  '- [ ] T-0050 Review the plan {type: task; urgency: this week; priority: medium}',
  '  - origin: Email "Plan"',
  '',
  '## Changes',
  '- Relate T-0007 and T-0032 {kind: related; feed: outlook-mail; received-datetime: 2026-10-22 09:14}',
  '  - why: Both chase the SCAR-031 8D report.',
  '- New person Jo Bloggs {email: jo@acme.com; company: Acme; title: Buyer; items: T-0050, T-0051; feed: outlook-mail; received-datetime: 2026-10-22 09:14}',
  '  - why: Signs the mail as buyer at Acme.',
  '- Add email jo.b@acme.com to Jo Bloggs (P-0012) {feed:outlook-mail; received-datetime:2026-10-22 09:14}',
  '  - why: Writes from a second address.',
  '',
].join('\n');

test('the Inbox\'s "## Changes" lines are kept apart from its Items, and written back as they were', () => {
  const m = C.parse(INBOX);
  assert.deepEqual(m.items.map(i => i.id), ['T-0050']);
  assert.deepEqual(m.items[0].subs.map(s => s.k), ['origin'], 'the blank line and the Changes are not lines of the last Item');
  assert.equal(m.post[0], '## Changes');
  assert.equal(C.serialize(m), INBOX);
  const none = C.parse('# Inbox\n<!-- header -->\n\n## Changes\n- Relate T-0001 and T-0002 {kind: related}\n  - why: x\n');
  assert.deepEqual(none.items, []);
  assert.equal(C.serialize(none), '# Inbox\n<!-- header -->\n\n## Changes\n- Relate T-0001 and T-0002 {kind: related}\n  - why: x\n');
  assert.equal(C.serialize(C.parse('# Tasks\n- [ ] T-0001 A\n')), '# Tasks\n- [ ] T-0001 A\n', 'a file with no Changes is as before');
});

test('changesOf reads each kind of change Proposal, its fields, either spacing, and its why', () => {
  const cs = C.changesOf(C.parse(INBOX).post);
  assert.deepEqual(cs.map(c => c.type), ['relationship', 'person', 'email']);
  assert.deepEqual([cs[0].a, cs[0].b, cs[0].fields.kind, cs[0].why], ['T-0007', 'T-0032', 'related', 'Both chase the SCAR-031 8D report.']);
  assert.deepEqual([cs[1].name, cs[1].email, cs[1].fields.items, cs[1].fields.company], ['Jo Bloggs', 'jo@acme.com', 'T-0050, T-0051', 'Acme']);
  assert.deepEqual([cs[2].email, cs[2].name, cs[2].id, cs[2].fields.feed], ['jo.b@acme.com', 'Jo Bloggs', 'P-0012', 'outlook-mail']);
  assert.deepEqual(cs.map(c => c.lines.length), [2, 2, 2]);
  assert.deepEqual(cs.map(C.changeKey), ['rel|T-0007|T-0032', 'person|jo@acme.com', 'person|jo.b@acme.com']);
  assert.equal(C.changesOf(['## Changes', '- Rename T-0001 {feed: x}'])[0].type, '');
});

test('changesOf reads adding a Person to the people involved in an Item, whose No is kept under both IDs', () => {
  const [c] = C.changesOf(['## Changes', '- Add Sara Lind (QA) (P-0004) to the people involved in T-0012 {feed: teams; received-datetime: 2026-10-22 09:14}', '  - why: Asked to review it.']);
  assert.deepEqual([c.type, c.name, c.id, c.item, c.why, c.fields.feed], ['involved', 'Sara Lind (QA)', 'P-0004', 'T-0012', 'Asked to review it.', 'teams']);
  assert.equal(C.changeKey(c), 'rel|T-0012|P-0004');
});

test('priorityIds reads priority-people from "## defaults", on one line or as a list, and from nowhere else', () => {
  assert.deepEqual(C.priorityIds('## defaults\n- timezone: Europe/London\n- priority-people: P-0007, P-0010\n- page-cap: 10\n\n## outlook-mail\n- priority-people: P-0099\n'), ['P-0007', 'P-0010']);
  assert.deepEqual(C.priorityIds('## defaults\r\n- priority-people:\r\n  - P-0007\r\n  - P-0012\r\n- page-cap: 10\r\n'), ['P-0007', 'P-0012']);
  assert.deepEqual(C.priorityIds('## defaults\n- priority-people:\n- page-cap: 10\n'), []);
  assert.deepEqual(C.priorityIds('## outlook-mail\n- priority-people: P-0099\n'), []);
  assert.deepEqual(C.priorityIds(''), []);
  const src = '## defaults\n- priority-people: P-0007\n';
  assert.deepEqual(C.priorityIds(C.setPriority(src, 'P-0012', true)), ['P-0007', 'P-0012']);
  assert.deepEqual(C.priorityIds(C.setPriority(src, 'P-0007', false)), []);
});

test('priorityStatus says who is the User, who is their manager and always counts, and who else is on or off', () => {
  const people = C.pParse('# People\n## G\n- Una User {id: P-0001; manager: Mia Manager}\n- Mia Manager {id: P-0002}\n- Pat Priority {id: P-0003}\n- Nat Normal {id: P-0004}\n').people;
  const of = id => people.find(p => p.meta.id === id);
  assert.equal(C.priorityStatus(people, ['P-0003'], of('P-0001')), 'user');
  assert.equal(C.priorityStatus(people, ['P-0003'], of('P-0002')), 'manager');
  assert.equal(C.priorityStatus(people, ['P-0002'], of('P-0002')), 'manager', 'listed or not, the manager is locked');
  assert.equal(C.priorityStatus(people, ['P-0003'], of('P-0003')), 'on');
  assert.equal(C.priorityStatus(people, ['P-0003'], of('P-0004')), 'off');
  assert.equal(C.priorityStatus(people, ['P-0001'], of('P-0001')), 'user', 'the User is never a Priority person');
  const noBoss = C.pParse('# People\n## G\n- Una User {id: P-0001}\n- Nat Normal {id: P-0004}\n').people;
  assert.equal(C.priorityStatus(noBoss, [], noBoss[1]), 'off');
});

test('setPriority adds a Person to priority-people in "## defaults" and takes them out, leaving every other line as it was', () => {
  const src = '# Feeds\n<!-- h -->\n\n## defaults\n- timezone: Europe/London\n- priority-people: P-0007, P-0010\n- page-cap: 10\n\n## outlook-mail\n- priority-people: P-0099\n';
  const on = C.setPriority(src, 'P-0012', true);
  assert.equal(on, src.replace('P-0007, P-0010', 'P-0007, P-0010, P-0012'));
  assert.equal(C.setPriority(on, 'P-0012', true), on, 'once only');
  assert.equal(C.setPriority(on, 'P-0012', false), src);
  const none = '## defaults\n- timezone: Europe/London\n\n## outlook-mail\n- read-till-utc: x\n';
  assert.equal(C.setPriority(none, 'P-0012', true), '## defaults\n- timezone: Europe/London\n- priority-people: P-0012\n\n## outlook-mail\n- read-till-utc: x\n');
  const list = '## defaults\r\n- priority-people:\r\n  - P-0007\r\n- page-cap: 10\r\n';
  assert.equal(C.setPriority(list, 'P-0012', true), '## defaults\r\n- priority-people:\r\n  - P-0007\r\n  - P-0012\r\n- page-cap: 10\r\n');
  assert.equal(C.setPriority(C.setPriority(list, 'P-0012', true), 'P-0012', false), list);
  assert.equal(C.setPriority('# Feeds\n\n## outlook-mail\n- read-till-utc: x\n', 'P-0012', true), '# Feeds\n\n## defaults\n- priority-people: P-0012\n\n## outlook-mail\n- read-till-utc: x\n');
  const old = '## defaults\n- priority_people: P-0007\n';
  assert.equal(C.setPriority(old, 'P-0012', true), '## defaults\n- priority_people: P-0007\n- priority-people: P-0012\n', 'the old key is not read');
});

// Merge: the duplicate folded into the Item it duplicates
const one = text => C.parse('# Tasks\n' + text + '\n').items[0];

test('a Merge keeps the higher priority, the sooner urgency and the earlier due date, and the survivor\'s title and type', () => {
  const s = one('- [ ] T-0001 Survivor {type: task; urgency: later; priority: low; due-date: 2026-11-10}');
  const d = one('- [ ] T-0002 Duplicate {type: document; urgency: this week; priority: high; due-date: 2026-11-03; due-time: 09:00; received-datetime: 2026-10-01 12:00}');
  C.mergeItem(s, d, '2026-10-24 10:00');
  assert.equal(s.id, 'T-0001');
  assert.equal(s.title, 'Survivor');
  assert.deepEqual([s.meta.type, s.meta.urgency, s.meta.priority, s.meta['due-date'], s.meta['due-time'], s.meta['received-datetime']],
    ['task', 'this week', 'high', '2026-11-03', '09:00', '2026-10-01 12:00']);
  const t = one('- [ ] T-0003 No one {due-date: 2026-11-03}');
  C.mergeItem(t, one('- [ ] T-0004 Someone {due-date: 2026-11-03; due-time: 14:00; received-date: 2026-10-02}'), '2026-10-24 10:00');
  assert.deepEqual([C.dueOf(t.meta), C.receivedOf(t.meta)], ['2026-11-03 14:00', '2026-10-02'], 'on the same day, a time is the earlier');
});

test('a Merge joins who raised them and who is involved, naming no one twice, and keeps who the survivor is waiting on', () => {
  const merged = (a, b) => { const s = one(`- [ ] T-0001 S {${a}}`); C.mergeItem(s, one(`- [ ] T-0002 D {${b}}`), '2026-10-24 10:00'); return s.meta; };
  const m = merged('raised-by: Ann Lee; people-involved: Bo Chan; waiting-on: Bo Chan; status: waiting', 'raised-by: Ann Lee, Cy Dunn; people-involved: Ann Lee, Di Eze; waiting-on: Cy Dunn; status: waiting');
  assert.deepEqual([m['raised-by'], m['people-involved'], m['waiting-on']], ['Ann Lee, Cy Dunn', 'Bo Chan, Di Eze', 'Bo Chan']);
  const n = merged('type: task', 'raised-by: Ann Lee; people-involved: Bo Chan; waiting-on: Bo Chan; status: waiting');
  assert.deepEqual([n['raised-by'], n['people-involved'], n['waiting-on'], n.status], ['Ann Lee', 'Bo Chan', 'Bo Chan', 'waiting']);
  assert.equal(merged('status: waiting; waiting-on: Unassigned', 'waiting-on: Bo Chan; status: waiting')['waiting-on'], 'Bo Chan', 'anyone real over Unassigned');
  assert.equal(merged('waiting-on: Ann Lee', 'waiting-on: Bo Chan; status: waiting')['waiting-on'], 'Bo Chan', 'the one whose waiting status it takes');
  assert.deepEqual(Object.keys(merged('type: task', 'type: task')), ['type'], 'no empty fields');
});

test('a Merge combines Projects, tags, Dependencies, URLs, Feed keys and sub-tasks without repeats', () => {
  const s = one([
    '- [ ] T-0001 S {projects: PRJ-0001; tags: Lab; dependencies: T-0009, T-0002}',
    '  - origin: mail',
    '  - link: [Spec](https://a.example)',
    '  - feed-key: mail|spec',
    '  - [ ] Draft',
    '  - [ ] Send'].join('\n'));
  const d = one([
    '- [ ] T-0002 D {projects: PRJ-0001, PRJ-0002; tags: Lab, Audit; dependencies: T-0009, T-0001, T-0008}',
    '  - origin: teams',
    '  - link: [Spec](https://a.example)',
    '  - link: [Notes](https://b.example)',
    '  - feed-key: teams|chat|42',
    '  - feed-key: mail|spec',
    '  - [x] Draft',
    '  - [ ] Review'].join('\n'));
  C.mergeItem(s, d, '2026-10-24 10:00');
  assert.deepEqual([s.meta.projects, s.meta.tags, s.meta.dependencies], ['PRJ-0001, PRJ-0002', 'Lab, Audit', 'T-0009, T-0008']);
  const subs = k => s.subs.filter(b => b.k === k).map(b => k === 'sub' ? (b.x ? 'x ' : '  ') + b.v : b.v);
  assert.deepEqual(subs('origin'), ['mail', 'teams']);
  assert.deepEqual(subs('link'), ['[Spec](https://a.example)', '[Notes](https://b.example)']);
  assert.deepEqual(subs('feed-key'), ['mail|spec', 'teams|chat|42']);
  assert.deepEqual(subs('sub'), ['x Draft', '  Send', '  Review']);
  assert.deepEqual(s.subs.map(b => b.k), ['origin', 'origin', 'link', 'link', 'feed-key', 'feed-key', 'comment', 'sub', 'sub', 'sub'], 'sub-lines stay in their order');
});

test('a Merge adds the duplicate\'s Description under "From <id>:", combines the Comments in time order and says so in a Comment', () => {
  const s = one([
    '- [ ] T-0001 S',
    '  - description: What it is.',
    '  - comment: {added-datetime: 2026-10-20 09:00; author: user}',
    '    Later one',
    '  - comment: {author: agent}',
    '    Undated on S'].join('\n'));
  const d = one([
    '- [ ] T-0002 D',
    '  - description: The other view.',
    '    Second line.',
    '  - comment: {author: user}',
    '    Undated on D',
    '  - comment: {added-datetime: 2026-10-18 15:30; author: email; acknowledged: no}',
    '    Reply came'].join('\n'));
  C.mergeItem(s, d, '2026-10-24 10:00');
  assert.equal(C.descOf(s), 'What it is.\n\nFrom T-0002:\nThe other view.\nSecond line.');
  const cs = C.commentsOf(s);
  assert.deepEqual(cs.map(c => c.v), ['Undated on S', 'Undated on D', 'Reply came', 'Later one', 'Merged T-0002 into this.']);
  assert.ok(C.toAck(cs[2]), 'a Comment still to acknowledge stays so');
  assert.deepEqual(cs[4].f, { 'added-datetime': '2026-10-24 10:00', author: 'user' });
  assert.match(C.serItem(s), /\n  - comment: \{added-datetime: 2026-10-24 10:00; author: user\}\n    Merged T-0002 into this\.$/);
  const bare = one('- [ ] T-0003 Bare');
  C.mergeItem(bare, one('- [ ] T-0004 D\n  - description: Only here.'), '2026-10-24 10:00');
  assert.equal(C.descOf(bare), 'From T-0004:\nOnly here.');
});

test('a Merge sets the status and Done as the rules say', () => {
  const st = (a, b) => { const s = one(a), d = one(b); C.mergeItem(s, d, '2026-10-24 10:00'); return [s.done, s.meta.status || '', s.meta['done-date'] || '']; };
  assert.deepEqual(st('- [ ] T-0001 S', '- [ ] T-0002 D {status: waiting}'), [false, 'waiting', '']);
  assert.deepEqual(st('- [ ] T-0001 S {status: in progress}', '- [ ] T-0002 D {status: waiting}'), [false, 'in progress', ''], 'both set: the survivor\'s');
  assert.deepEqual(st('- [ ] T-0001 S {status: waiting}', '- [x] T-0002 D {done-date: 2026-10-01}'), [false, 'in progress', ''], 'one done: open and in progress');
  assert.deepEqual(st('- [x] T-0001 S {done-date: 2026-10-02}', '- [ ] T-0002 D'), [false, 'in progress', '']);
  assert.deepEqual(st('- [x] T-0001 S {done-date: 2026-10-02}', '- [x] T-0002 D {done-date: 2026-10-01}'), [true, '', '2026-10-02'], 'both done: stays done');
});

test('any two Items can merge, and nothing merges with itself', () => {
  const t = one('- [ ] T-0001 A');
  assert.equal(C.canMerge(t, t), false);
  assert.equal(C.canMerge(t, one('- [x] T-0003 C {type: fyi}')), true);
});

test('mergeRefs moves Relationships to the survivor, dropping repeats and any to itself', () => {
  const r = C.mergeRefs('rels', [
    '# Relationships',
    '- T-0001 ~ T-0009 {kind: related}',
    '- T-0002 ~ T-0009 {kind: related}',
    '- T-0001 ~ T-0002 {kind: related}',
    '- T-0002 -> SYS-0001 {kind: concerns}',
    '- T-0002 ~ T-0010 {kind: related}',
    '- T-0003 ~ T-0004 {kind: related}'], 'T-0010', 'T-0002');
  assert.deepEqual(r.lines, ['# Relationships', '- T-0001 ~ T-0009 {kind: related}', '- T-0002 ~ T-0009 {kind: related}', '- T-0001 ~ T-0002 {kind: related}', '- T-0002 -> SYS-0001 {kind: concerns}', '- T-0003 ~ T-0004 {kind: related}']);
  const m = C.mergeRefs('rels', ['- T-0001 ~ T-0009 {kind: related}', '- T-0002 ~ T-0009 {kind: related}', '- T-0001 ~ T-0002 {kind: related}', '- T-0002 -> SYS-0001 {kind: concerns}'], 'T-0001', 'T-0005');
  assert.deepEqual(m.lines, ['- T-0005 ~ T-0009 {kind: related}', '- T-0002 ~ T-0009 {kind: related}', '- T-0002 ~ T-0005 {kind: related}', '- T-0002 -> SYS-0001 {kind: concerns}'], 'each line keeps its place, the ends of ~ in order');
  const x = C.mergeRefs('rels', ['- T-0001 ~ T-0009 {kind: related}', '- T-0002 ~ T-0009 {kind: related}', '- T-0001 ~ T-0002 {kind: related}'], 'T-0002', 'T-0001');
  assert.deepEqual(x.lines, ['- T-0001 ~ T-0009 {kind: related}']);
  assert.deepEqual(x.swaps, [['- T-0002 ~ T-0009 {kind: related}', null, 1], ['- T-0001 ~ T-0002 {kind: related}', null, 2]]);
});

test('mergeRefs moves agent requests, the log and Noes to Relationships, and leaves other lines alone', () => {
  const A = C.aParse('# Ask\n- T-0002 {requested-datetime: 2026-10-08 18:02}\n    ask about T-0002\n    and more\n- T-0020 {requested-datetime: 2026-10-08 18:03}\n    other\n');
  assert.deepEqual(C.mergeRefs('asks', A.lines, 'T-0002', 'T-0001').lines,
    ['# Ask', '- T-0001 {requested-datetime: 2026-10-08 18:02}\n    ask about T-0002\n    and more', '- T-0020 {requested-datetime: 2026-10-08 18:03}\n    other']);
  const log = ['- T-0002 {requested-datetime: 2026-10-05 17:15; actioned-datetime: 2026-10-06 08:41}', '  - request: about T-0002', '  - result: b',
    '- T-0021 {requested-datetime: 2026-10-05 17:15; actioned-datetime: 2026-10-06 08:41}', '  - request: e', '  - result: f'];
  assert.deepEqual(C.mergeRefs('log', log, 'T-0002', 'T-0001').lines, ['- T-0001 {requested-datetime: 2026-10-05 17:15; actioned-datetime: 2026-10-06 08:41}', ...log.slice(1)]);
  assert.deepEqual(C.mergeRefs('ignored', [
    '- mail|T-0002 thread {ignored-date: 2026-09-10; reason: newsletter}',
    '- rel|T-0002|T-0009 {ignored-date: 2026-10-01; reason: the user said no}',
    '- rel|T-0009|T-0001 {ignored-date: 2026-10-01; reason: the user said no}',
    '- rel|T-0001|T-0002 {ignored-date: 2026-10-01; reason: the user said no}',
    '- rel|T-0002|T-0007 {ignored-date: 2026-10-01; reason: the user said no}'], 'T-0002', 'T-0001').lines,
    ['- mail|T-0002 thread {ignored-date: 2026-09-10; reason: newsletter}', '- rel|T-0009|T-0001 {ignored-date: 2026-10-01; reason: the user said no}', '- rel|T-0001|T-0007 {ignored-date: 2026-10-01; reason: the user said no}']);
});

const changed = (at, from, to, ack = true) => `  - comment: {added-datetime: ${at}; author: email${ack ? '; acknowledged: no' : ''}; changed: due-date; from: ${from}; to: ${to}}\n    moved`;

test('a field change Comment keeps an empty from or to as it is written, and reads back as the change', () => {
  const it = items('- [ ] T-0001 A {due-date: 2026-11-06}\n' + changed('2026-10-25 09:14', '', '2026-11-06'))[0];
  const c = C.commentsOf(it)[0];
  assert.deepEqual(C.fieldChange(c), { field: 'due-date', from: '', to: '2026-11-06' });
  assert.equal(C.serItem(it).split('\n')[1], '  - comment: {added-datetime: 2026-10-25 09:14; author: email; acknowledged: no; changed: due-date; from: ; to: 2026-11-06}');
  assert.equal(C.fieldChange(C.commentsOf(items('- [ ] T-0001 A\n  - comment: {added-datetime: 2026-10-25 09:14; author: email}\n    x')[0])[0]), null);
});

test('Undo is on the latest unacknowledged change to a field only, back to the value from before the first, acknowledging them all', () => {
  const it = items(['- [ ] T-0001 A {due-date: 2026-11-20}',
    changed('2026-10-20 09:00', '2026-10-01', '2026-10-30', false),
    changed('2026-10-25 09:00', '2026-11-06', '2026-11-20'),
    changed('2026-10-22 09:00', '2026-10-30', '2026-11-06'),
  ].join('\n'))[0];
  const [old, last, first] = C.commentsOf(it);
  assert.equal(C.changeUndo(it, old), null, 'an acknowledged change has none');
  assert.equal(C.changeUndo(it, first), null, 'an earlier change has none');
  assert.deepEqual(C.changeUndo(it, last), { field: 'due-date', value: '2026-10-30', which: [[2, 'moved'], [1, 'moved']] });
});

test('a Priority person Proposal parses with its P-id, and a No to one pauses them for 28 days from its ignored-date', () => {
  const [c] = C.changesOf(['## Changes', '- Make Jo Bloggs (P-0012) a Priority person {feed: teams; received-datetime: 2026-10-22 09:14}', '  - why: Sent four actionable messages this week.']);
  assert.deepEqual([c.type, c.name, c.id, c.why], ['priority', 'Jo Bloggs', 'P-0012', 'Sent four actionable messages this week.']);
  assert.equal(C.changeKey(c), 'priority|P-0012');
  const ign = '- mail|x {ignored-date: 2026-10-01; reason: newsletter}\n' + C.ignoredLine('priority|P-0012', '2026-10-01', 'the user said no') + '\n';
  assert.equal(C.priorityPaused(ign, 'P-0012', '2026-10-28'), true);
  assert.equal(C.priorityPaused(ign, 'P-0012', '2026-10-29'), false);
  assert.equal(C.priorityPaused(ign, 'P-0013', '2026-10-02'), false);
  assert.equal(C.priorityPaused('priority|P-0012 | 2026-10-01 | the user said no\n', 'P-0012', '2026-10-02'), false, 'the old shape is not read');
});

// ---------------------------------------------------------------- the line shapes of the other files
test('IGNORED.md lines read their feed key and fields from the final " {", and are written back that way', () => {
  const text = ['# Ignored', '<!-- header -->', '',
    '- mail|Re: {braces} and | pipes {ignored-date: 2026-10-25; reason: not actionable}',
    '- teams|19:c40e9a|* {ignored-date: 2026-10-02}',
    '- person|jo@acme.example {ignored-date: 2026-10-03; reason: the user said no; by: user}', ''].join('\n');
  const got = C.ignoredOf(text);
  assert.deepEqual(got.map(g => [g.key, g.fields]), [
    ['mail|Re: {braces} and | pipes', { 'ignored-date': '2026-10-25', reason: 'not actionable' }],
    ['teams|19:c40e9a|*', { 'ignored-date': '2026-10-02' }],
    ['person|jo@acme.example', { 'ignored-date': '2026-10-03', reason: 'the user said no', by: 'user' }]]);
  assert.deepEqual(got.map(g => g.at), [3, 4, 5]);
  assert.equal(C.ignoredLine('mail|Re: {braces} and | pipes', '2026-10-25', 'not actionable'), text.split('\n')[3]);
  assert.equal(C.ignoredLine('teams|19:c40e9a|*', '2026-10-02', ''), text.split('\n')[4]);
  assert.equal(C.ignoredLine('mail|x', '2026-10-25', 'deleted; by {user}'), '- mail|x {ignored-date: 2026-10-25; reason: deleted, by ,user,}');
  assert.deepEqual(C.ignoredOf('mail|old | 2026-10-01 | newsletter\n- notakey\n'), [], 'the old shape and a line with no scheme are not feed keys');
});

test('RELATIONSHIPS.md lines read A, B and the kind from their braces, and relLine writes each kind that way', () => {
  const text = ['# Relationships', '<!-- header -->', '', '- T-0007 ~ T-0017 {kind: related}', '- T-0001 -> SYS-0002 {kind: concerns}', '- P-0003 -> SYS-0001 {feed: user; kind: owns}', '- T-0002 ~ T-0003 | related', ''].join('\n');
  const R = C.rParse(text);
  assert.deepEqual(R.rels.map(r => [r.a, r.op, r.b, r.type]), [['T-0007', '~', 'T-0017', 'related'], ['T-0001', '->', 'SYS-0002', 'concerns'], ['P-0003', '->', 'SYS-0001', 'owns']]);
  assert.equal(R.lines.join('\n') + '\n', text, 'every line kept');
  assert.deepEqual(C.relLine('T-0017', 'T-0007'), { line: '- T-0007 ~ T-0017 {kind: related}' });
  assert.deepEqual(C.relLine('SYS-0002', 'T-0001'), { line: '- T-0001 -> SYS-0002 {kind: concerns}' });
  for (const [a, b] of [['T-0001', 'P-0003'], ['P-0003', 'T-0001']]) assert.match(C.relLine(a, b).err, /People involved/, 'a Person is named on the Item');
  assert.deepEqual(C.relLine('PRJ-0001', 'SYS-0001'), { line: '- PRJ-0001 -> SYS-0001 {kind: uses}' });
  for (const l of ['T-0007 ~ T-0017', 'T-0001 -> SYS-0002', 'PRJ-0001 -> SYS-0001'].map(p => C.relLine(...p.split(/ ~ | -> /)).line))
    assert.equal(C.rParse(l).rels.length, 1, l);
});

test('a Person\'s history line is laid out like a Comment, read and written back as it was', () => {
  const text = ['# People', '<!-- header -->', '', '## QA',
    '- Meera Ilangovan {id: P-0003; company: Central Functions; department: Quality Assurance; title: QA Manager; manager: Imogen Hartley; external: no; checked-date: 2026-10-07; emails: meera@x.example, m.i@x.example; handles: milangovan}',
    '  - description: Leads EN 71 testing.',
    '  - history: {changed-date: 2026-07-08; changed: title}',
    '    Senior Quality Engineer → QA Manager',
    '  - history: {}',
    '    Joined from Feltcraft',
    '  - comment: {added-datetime: 2026-10-07 09:00; author: agent}',
    '    Checked.', ''].join('\n');
  const P = C.pParse(text), [p] = P.people;
  assert.deepEqual([p.meta.company, p.meta.department, p.meta.manager, p.meta.external, p.meta['checked-date'], p.meta.emails, p.meta.handles],
    ['Central Functions', 'Quality Assurance', 'Imogen Hartley', 'no', '2026-10-07', 'meera@x.example, m.i@x.example', 'milangovan']);
  assert.deepEqual(p.subs.map(s => [s.k, s.f, s.v]), [
    ['description', undefined, 'Leads EN 71 testing.'],
    ['history', { 'changed-date': '2026-07-08', changed: 'title' }, 'Senior Quality Engineer → QA Manager'],
    ['history', {}, 'Joined from Feltcraft'],
    ['comment', { 'added-datetime': '2026-10-07 09:00', author: 'agent' }, 'Checked.']]);
  assert.equal(C.pSerialize(P), text);
  C.addHistory(p, '2026-10-25', 'manager', 'Imogen Hartley', 'Oliver Pemberton');
  C.addHistory(p, '2026-10-25', 'emails', '', 'meera@x.example');
  assert.match(C.pSerialize(P), /    Joined from Feltcraft\n  - history: \{changed-date: 2026-10-25; changed: manager\}\n    Imogen Hartley → Oliver Pemberton\n  - history: \{changed-date: 2026-10-25; changed: emails\}\n    \(none\) → meera@x\.example\n  - comment:/);
  assert.equal(C.pParse('# People\n\n## G\n- Ann {id: P-0001}\n  - hist: 2026-01-01 | Job title: a → b\n').people[0].subs[0].k, 'raw', 'the old hist: line is not a history line');
});

test('Projects and Systems keep their fields, status among them, in order, and the fields they don\'t know', () => {
  const text = ['# Systems', '<!-- next-id: 3 -->', '', '- QualiTrack {id: SYS-0001; type: platform; owner: Imogen Hartley; status: in build; vendor: Acme}', '- Loomwise {id: SYS-0002; type: application; part-of: SYS-0001; status: live}', ''].join('\n');
  const E = C.eParse(text);
  assert.deepEqual(E.ents.map(e => [e.meta.type, e.meta.status]), [['platform', 'in build'], ['application', 'live']]);
  assert.equal(C.eSerialize(E), text);
});

test('the Agent queue reads each request with the lines below it, and aLine writes one that reads back the same', () => {
  const text = ['# Ask agent queue', '<!-- The agent queue. One entry per agent request:', '     `- <ID> {requested-datetime: YYYY-MM-DD HH:MM}`, then the request below it. -->', '',
    '- T-0025 {requested-datetime: 2026-10-15 18:02}', '    Draft an acknowledgement.', '    ', '    Under 150 words.',
    '- P-0001 {requested-date: 2026-10-11}', '    Ask me for my name.',
    '- T-0011 {requested-datetime: 2026-10-15 18:10}', ''].join('\n');
  const A = C.aParse(text);
  assert.deepEqual(A.notes.map(n => [n.id, n.ts, n.text]), [['T-0025', '2026-10-15 18:02', 'Draft an acknowledgement.\n\nUnder 150 words.'], ['P-0001', '2026-10-11', 'Ask me for my name.'], ['T-0011', '2026-10-15 18:10', '']]);
  assert.equal(A.lines.join('\n') + '\n', text, 'every line kept');
  assert.equal(A.notes[0].raw, A.lines[4], 'an entry is one element of lines, its raw');
  const line = C.aLine('T-0025', '2026-10-15 18:02', '\nDraft an acknowledgement.  \r\n\r\nUnder 150 words.\n\n');
  assert.equal(line, A.notes[0].raw);
  assert.equal(C.aLine('P-0001', '2026-10-11', 'Ask me for my name.'), A.notes[1].raw);
  assert.deepEqual(C.aParse('# Ask\n- T-0001 | 2026-10-11 09:00 | old shape\n').notes, [], 'the old shape is not read');
});

test('the Agent log reads each entry\'s ID, its times, the request and the result, each going on over lines indented 4 spaces', () => {
  const text = ['# Ask agent log', '<!-- header -->', '',
    '- T-0013 {requested-datetime: 2026-10-05 17:15; actioned-datetime: 2026-10-06 08:41}', '  - request: Add sub-tasks', '    for the KPI pack', '  - result: Added 2 sub-tasks to T-0013',
    '- P-0001 {requested-date: 2026-10-01; actioned-datetime: 2026-10-02 09:00}', '  - request: Ask me my name', '  - result: Asked', '    and updated the record', '- 2026-10-06 08:41 | T-0002 | queued x | a | b', ''].join('\n');
  const L = C.logParse(text);
  assert.deepEqual(L.map(l => [l.id, l.queued, l.at, l.note, l.did]), [
    ['T-0013', '2026-10-05 17:15', '2026-10-06 08:41', 'Add sub-tasks\nfor the KPI pack', 'Added 2 sub-tasks to T-0013'],
    ['P-0001', '2026-10-01', '2026-10-02 09:00', 'Ask me my name', 'Asked\nand updated the record']]);
  assert.equal(L[0].raw, text.split('\n').slice(3, 7).join('\n'));
});

// ---------------------------------------------------------------- SETTINGS.toml and the parser it shares with config.toml
const DEFAULTS = { priority: { 'pause-days': 28 }, score: { 'half-life-days': 30, 'high-percent': 20, 'min-people': 10 }, weights: { message: 2, comment: 2, linked: 2, reply: 1, done: 1 }, lists: { 'project-types': [], 'system-types': [] },
  'working-hours': { monday: '09:00-17:30', tuesday: '09:00-17:30', wednesday: '09:00-17:30', thursday: '09:00-17:30', friday: '09:00-17:30', saturday: null, sunday: null } };

test('the TOML parser in the core reads its subset: comments, tables, strings, whole numbers and booleans', () => {
  const t = C.parseToml(`# a comment\r\ntop = 'C:\\x' # after\r\n\r\n[one]\r\nn = -1_000\r\nyes = true\r\ns = "a\\tb"\r\n`, 'any.toml');
  assert.equal(t.top.top.value, 'C:\\x');
  assert.deepEqual([t.tables.one.n.value, t.tables.one.yes.value, t.tables.one.s.value], [-1000, true, 'a\tb']);
  assert.equal(t.tables.one.n.line, 4);
  assert.equal(t.eol, '\r\n');
  assert.equal(t.firstTable, 3);
});

test('the TOML parser\'s errors name the file they are about, and the line', () => {
  for (const file of ['config.toml', 'SETTINGS.toml']) {
    for (const [bad, line] of [['x = 1.5', 2], ['x = [1, 2]', 2], ['a.b = 1', 2], ['just words', 2], ['[t]\n[t]', 3], ['k = 1\nk = 2', 3], ['k = 1 junk', 2]]) {
      assert.throws(() => C.parseToml(`# first\n${bad}\n`, file), new RegExp(`^Error: ${file.replace('.', '\\.')} line ${line}\\b`), bad);
    }
  }
});

test('a key named like something every object has is only a key', () => {
  assert.equal(C.parseToml('constructor = 1\n[toString]\nvalueOf = 2\n', 'any.toml').tables.toString.valueOf.value, 2);
  assert.deepEqual(C.readSettings('constructor = 1\n').errors, []);
  assert.equal(C.readSettings('[constructor]\nname = 1\n').warnings.length, 1);
});

test('readSettings: no file, an empty one, or a missing key gives the built-in defaults with nothing to report', () => {
  for (const text of ['', '# only a comment\n', '[priority]\n', '[score]\nmin-people = 10\n']) {
    const s = C.readSettings(text);
    assert.deepEqual(s.values, DEFAULTS, JSON.stringify(text));
    assert.deepEqual([s.errors, s.warnings], [[], []], JSON.stringify(text));
  }
});

test('readSettings: every setting can be changed, and a weight may be 0', () => {
  const s = C.readSettings('[priority]\npause-days = 14\n[score]\nhalf-life-days = 7\nhigh-percent = 99\nmin-people = 1\n[weights]\nmessage = 0\ncomment = 3\nlinked = 4\nreply = 5\ndone = 6\n[lists]\nproject-types = "programme"\nsystem-types = "database"\n');
  assert.deepEqual(s.values, { priority: { 'pause-days': 14 }, score: { 'half-life-days': 7, 'high-percent': 99, 'min-people': 1 }, weights: { message: 0, comment: 3, linked: 4, reply: 5, done: 6 }, lists: { 'project-types': ['programme'], 'system-types': ['database'] }, 'working-hours': DEFAULTS['working-hours'] });
  assert.deepEqual(s.errors, []);
});

test('readSettings: an invalid value uses that default, names its line and setting, and leaves the other settings alone', () => {
  const cases = [
    ['priority', 'pause-days', '0', 'at least 1'], ['priority', 'pause-days', '-3', 'at least 1'],
    ['score', 'half-life-days', '0', 'at least 1'], ['score', 'min-people', '0', 'at least 1'],
    ['score', 'high-percent', '0', 'from 1 to 99'], ['score', 'high-percent', '100', 'from 1 to 99'],
    ['weights', 'done', '-1', 'at least 0'],
    ['priority', 'pause-days', '"ten"', 'whole number'], ['priority', 'pause-days', 'true', 'whole number'],
    ['priority', 'pause-days', '1.5', 'whole number'], ['weights', 'reply', '0.5', 'whole number'], ['priority', 'pause-days', '[1]', 'whole number'],
  ];
  for (const [table, key, value, says] of cases) {
    const s = C.readSettings(`# first\n[${table}]\n${key} = ${value} # why\n[weights]\nlinked = 9\n`.replace('[weights]\nlinked', table === 'weights' ? 'linked' : '[weights]\nlinked'));
    assert.equal(s.values[table][key], DEFAULTS[table][key], `${key} = ${value}`);
    assert.equal(s.values.weights.linked, 9, `${key} = ${value}`);
    assert.equal(s.errors.length, 1, `${key} = ${value}: ${JSON.stringify(s.errors)}`);
    assert.equal(s.errors[0].line, 3);
    assert.match(s.errors[0].message, new RegExp(`^SETTINGS\\.toml line 3: ${key} must be .*${says}.*, so it uses the default, ${DEFAULTS[table][key]}`), s.errors[0].message);
    assert.ok(s.errors[0].message.includes(value), s.errors[0].message);
  }
});

test('readSettings: a list is one quoted string of names with commas between, and an empty one adds none', () => {
  const list = (v) => { const s = C.readSettings('[lists]\nproject-types = ' + v + ' # mine\n'); assert.deepEqual([s.errors, s.warnings], [[], []], v); return s.values.lists['project-types']; };
  assert.deepEqual(list('"programme, case study"'), ['programme', 'case study']);
  assert.deepEqual(list("'programme,study,'"), ['programme', 'study']);
  assert.deepEqual(list('"study, Study, study"'), ['study'], 'the same name once');
  assert.deepEqual(list('""'), []);
});

test('readSettings: an invalid list adds none, names its line, and leaves the other list alone', () => {
  for (const value of ['7', 'true', '["programme"]', 'programme', '"study; status: done"', '"{study}"', '"stu\\ndy"']) {
    const s = C.readSettings('[lists]\nproject-types = ' + value + '\nsystem-types = "database"\n');
    assert.deepEqual(s.values.lists, { 'project-types': [], 'system-types': ['database'] }, value);
    assert.deepEqual(s.errors.map(e => e.line), [2], value);
    assert.match(s.errors[0].message, /^SETTINGS\.toml line 2: project-types must be names in quotes with commas between, such as "one, two".*, so it adds none$/, value);
    assert.doesNotMatch(s.errors[0].message, /\n/);
  }
});

test('readSettings: a line it can\'t read is an error naming the line, and the lines after it still count', () => {
  const s = C.readSettings('[priority]\njust words\npause-days = 14\n');
  assert.equal(s.values.priority['pause-days'], 14);
  assert.deepEqual(s.errors.map(e => e.line), [2]);
  assert.match(s.errors[0].message, /^SETTINGS\.toml line 2: /);
});

test('readSettings: a key it doesn\'t know is a warning naming the line, wherever it is, and nothing is ignored by it', () => {
  const s = C.readSettings('stray = 1\n[priority]\npause-dayz = 3\n[wieghts]\nmessage = 1\n[weights]\nodd = 1.5\ndone = 4\n');
  assert.deepEqual(s.errors, []);
  assert.deepEqual(s.warnings.map(w => w.line), [1, 3, 5, 7]);
  assert.match(s.warnings[1].message, /^SETTINGS\.toml line 3: .*pause-dayz/);
  assert.equal(s.values.weights.done, 4);
  assert.deepEqual(s.values.priority, DEFAULTS.priority);
});

// working hours, Sunday first as Date.getDay() counts, each {start, end} or null for a day off
const OFFICE = { start: '09:00', end: '17:30' };
const MON_FRI = [null, OFFICE, OFFICE, OFFICE, OFFICE, OFFICE, null];

test('workingHours: no [working-hours] table is Monday to Friday, 09:00-17:30', () => {
  for (const text of ['', '[priority]\npause-days = 14\n']) {
    const s = C.readSettings(text);
    assert.deepEqual(s.values['working-hours'], DEFAULTS['working-hours']);
    assert.deepEqual(C.workingHours(s.values), MON_FRI);
  }
  assert.deepEqual(C.workingHours({}), MON_FRI, 'values with no working hours at all');
  assert.deepEqual(C.workingHours(undefined), MON_FRI);
});

test('workingHours: with the table there, only the days it names are working days, each with its own range', () => {
  const s = C.readSettings('[working-hours]\nmonday = "09:00-17:30"\nfriday = \'08:15-16:00\' # short Friday\nsaturday = "00:00-24:00"\n');
  assert.deepEqual([s.errors, s.warnings], [[], []]);
  assert.deepEqual(s.values['working-hours'], { monday: '09:00-17:30', tuesday: null, wednesday: null, thursday: null, friday: '08:15-16:00', saturday: '00:00-24:00', sunday: null });
  assert.deepEqual(C.workingHours(s.values), [null, OFFICE, null, null, null, { start: '08:15', end: '16:00' }, { start: '00:00', end: '24:00' }]);
});

test('workingHours: an invalid range uses that day\'s default, names its line and day, and leaves the other days alone', () => {
  for (const value of ['"9-5"', '"17:30-09:00"', '"09:00-09:00"', '"25:00-26:00"', '"09:00-24:30"', '"09:60-17:00"', '9', 'true', '"09:00-12:00, 13:00-17:30"', '"9:00-17:30"', '""']) {
    const s = C.readSettings('# mine\n[working-hours]\nmonday = "10:00-16:00"\nfriday = ' + value + ' # why\n');
    assert.deepEqual(C.workingHours(s.values), [null, { start: '10:00', end: '16:00' }, null, null, null, OFFICE, null], value);
    assert.deepEqual(s.errors.map(e => e.line), [4], value);
    assert.match(s.errors[0].message, /^SETTINGS\.toml line 4: friday must be a range of hours in quotes, such as "09:00-17:30", .*, so it uses the default, 09:00-17:30$/, value);
    assert.ok(s.errors[0].message.includes(value.replace(/'/g, '"')), s.errors[0].message);
    assert.doesNotMatch(s.errors[0].message, /\n/);
  }
  const weekend = C.readSettings('[working-hours]\nmonday = "09:00-17:30"\nsunday = "noon"\n');
  assert.deepEqual(C.workingHours(weekend.values), [null, OFFICE, null, null, null, null, null]);
  assert.match(weekend.errors[0].message, /^SETTINGS\.toml line 3: sunday must be .*, so it uses the default, not a working day$/);
});

test('workingHours: a range with no quotes says only that its quotes are missing', () => {
  for (const [value, line] of [['09:00-17:30', 'friday = 09:00-17:30 # why'], ['10:00-16:00', 'friday = 10:00-16:00']]) {
    const s = C.readSettings('# mine\n[working-hours]\nmonday = "10:00-16:00"\n' + line + '\n');
    assert.deepEqual(C.workingHours(s.values), [null, { start: '10:00', end: '16:00' }, null, null, null, OFFICE, null], value);
    assert.deepEqual(s.errors.map(e => e.message), [`SETTINGS.toml line 4: friday is missing its quotes: write friday = "${value}". Until it has them, it uses the default, 09:00-17:30`], value);
  }
});

test('workingHours: a key that is not a day is a warning, and changes no day', () => {
  const s = C.readSettings('[working-hours]\nmonday = "09:00-17:30"\nlunch = "12:00-13:00"\n');
  assert.deepEqual(s.errors, []);
  assert.deepEqual(s.warnings.map(w => w.line), [3]);
  assert.match(s.warnings[0].message, /^SETTINGS\.toml line 3: \[working-hours\] lunch is not a setting/);
  assert.deepEqual(C.workingHours(s.values), [null, OFFICE, null, null, null, null, null]);
});

test('workingHours: a table that leaves no working day uses the whole default, and says so on the table\'s line', () => {
  for (const [text, lines] of [['# mine\n[working-hours]\n', [2]], ['# mine\n[working-hours]\n# none yet\n', [2]], ['# mine\n[working-hours]\nsaturday = "x"\n', [2, 3]], ]) {
    const s = C.readSettings(text);
    assert.deepEqual(C.workingHours(s.values), MON_FRI, text);
    assert.deepEqual(s.values['working-hours'], DEFAULTS['working-hours'], text);
    assert.deepEqual(s.errors.map(e => e.line), lines, text);
    assert.match(s.errors.find(e => e.line === lines[0]).message, new RegExp(`^SETTINGS\\.toml line ${lines[0]}: \\[working-hours\\] names no working day, so it uses the default, Monday to Friday 09:00-17:30$`), text);
  }
});

test('workingHours: a table that names its days other than in full and in lower case says how to name them', () => {
  const s = C.readSettings('[working-hours]\nMonday = "09:00-17:30"\nmon = "09:00-17:30"\nTuesday = 9\n');
  assert.deepEqual(C.workingHours(s.values), MON_FRI);
  assert.deepEqual(s.errors.map(e => e.message), ['SETTINGS.toml line 1: [working-hours] names no working day, so it uses the default, Monday to Friday 09:00-17:30. Name the days in full in lower case, monday to sunday, not as Monday, mon, Tuesday']);
  assert.deepEqual(s.warnings.map(w => w.line), [2, 3, 4]);
  const holiday = C.readSettings('[working-hours]\nholiday = "09:00-17:30"\n');
  assert.deepEqual(holiday.errors.map(e => e.message), ['SETTINGS.toml line 1: [working-hours] names no working day, so it uses the default, Monday to Friday 09:00-17:30. Name the days in full in lower case, monday to sunday, not as holiday']);
});

test('priorityPaused uses the days it is given, and 28 when given none', () => {
  const ign = '- priority|P-0012 {ignored-date: 2026-10-01; reason: the user said no}\n';
  assert.equal(C.priorityPaused(ign, 'P-0012', '2026-10-14', 14), true);
  assert.equal(C.priorityPaused(ign, 'P-0012', '2026-10-15', 14), false);
  assert.equal(C.priorityPaused(ign, 'P-0012', '2026-10-28', 40), true);
  assert.equal(C.priorityPaused(ign, 'P-0012', '2026-10-28'), true);
  assert.equal(C.priorityPaused(ign, 'P-0012', '2026-10-29'), false);
});

test('the Priority pause has no constant of its own: its default is the setting\'s', () => {
  for (const f of ['discerny.html', ...fs.readdirSync(path.join(REPO, 'ui')).map(n => path.join('ui', n))])
    assert.doesNotMatch(fs.readFileSync(path.join(REPO, f), 'utf8'), /PRIORITY_PAUSE/, f);
});

// ---------------------------------------------------------------- The Interaction log
const logOf = (...lines) => C.INTER_HEAD.join('\n') + '\n' + lines.map(l => l + '\n').join('');
const PEOPLE_MD = C.pParse(['## Team', '- Imogen Hartley {id: P-0001; manager: Oliver Pemberton}', '- Oliver Pemberton {id: P-0002}', '- Meera Ilangovan {id: P-0003}', '- Tomasz Kowalczyk {id: P-0004}'].join('\n')).people;
const oneItem = (meta, subs = '') => C.parse(`# Tasks\n- [ ] T-0041 A thing {${meta}}\n${subs}`).items[0];

test('interactionsOf reads events and decisions, keeping their lines, and skips the header', () => {
  const log = logOf('- 2026-10-22 P-0012 message T-0041', '- 2026-08-03 P-0012 linked T-0017 {inferred: yes}',
    '- 2026-10-22 P-0012 decision promote {score: 14.2; message: 8.1; comment: 3.6; linked: 2.5; reply: 0; done: 0; half-life-days: 30}');
  const ev = C.interactionsOf(log);
  assert.equal(ev.length, 3);
  assert.deepEqual([ev[0].date, ev[0].person, ev[0].kind, ev[0].item], ['2026-10-22', 'P-0012', 'message', 'T-0041']);
  assert.equal(ev[1].fields.inferred, 'yes');
  assert.equal(ev[2].kind, 'decision');
  assert.equal(ev[2].decision, 'promote');
  assert.equal(ev[2].fields.score, '14.2');
  assert.equal(ev[0].line, '- 2026-10-22 P-0012 message T-0041');
});

test('checkInteractions passes a good log and names the line of a bad date, kind, decision or ID, not a deleted Item', () => {
  assert.deepEqual(C.checkInteractions(logOf('- 2026-10-22 P-0012 message T-9999', '- 2026-10-22 P-0999 decision no')), []);
  const head = C.INTER_HEAD.length + 1;
  const bad = [['- 2026-13-40 P-0012 message T-0041', /date/], ['- 22/10/2026 P-0012 message T-0041', /date/], ['- 2026-10-22 P-0012 waved T-0041', /kind/],
    ['- 2026-10-22 P-0012 decision maybe', /decision/], ['- 2026-10-22 Meera message T-0041', /P-/], ['- 2026-10-22 P-0012 message PRJ-0041', /T-/], ['- 2026-10-22 P-0012 message', /line|shape/], ['nonsense', /line|shape/]];
  bad.forEach(([line, re]) => {
    const e = C.checkInteractions(logOf(line));
    assert.equal(e.length, 1, line);
    assert.match(e[0].message, re, line);
    assert.equal(e[0].line, head, line);
    assert.match(e[0].message, new RegExp(`INTERACTIONS.md line ${head}`), line);
  });
});

test('addInteractions keeps one message, linked and done per Person per Item, repeats comment and reply, and starts a blank file with the header', () => {
  const ev = (kind, person = 'P-0003', item = 'T-0041', date = '2026-10-22') => ({ date, person, kind, item });
  let r = C.addInteractions('', [ev('message')]);
  assert.ok(r.text.startsWith(C.INTER_HEAD[0]));
  assert.deepEqual(r.added, ['- 2026-10-22 P-0003 message T-0041']);
  ['message', 'linked', 'done'].forEach(k => {
    const a = C.addInteractions(logOf(`- 2026-01-01 P-0003 ${k} T-0041 {inferred: yes}`), [ev(k)]);
    assert.deepEqual(a.added, [], k);
    assert.equal(C.addInteractions(logOf(`- 2026-01-01 P-0003 ${k} T-0041`), [ev(k, 'P-0004')]).added.length, 1, 'another Person');
    assert.equal(C.addInteractions(logOf(`- 2026-01-01 P-0003 ${k} T-0041`), [ev(k, 'P-0003', 'T-0042')]).added.length, 1, 'another Item');
    assert.equal(C.addInteractions('', [ev(k), ev(k)]).added.length, 1, 'twice in one go');
  });
  ['comment', 'reply'].forEach(k => {
    const a = C.addInteractions(logOf(`- 2026-10-22 P-0003 ${k} T-0041`), [ev(k), ev(k)]);
    assert.equal(a.added.length, 2, k);
    assert.equal(a.text.split('\n').filter(l => l === `- 2026-10-22 P-0003 ${k} T-0041`).length, 3, k);
  });
});

test('dropInteractions takes out one line for each named, even when two are identical', () => {
  const line = '- 2026-10-22 P-0003 comment T-0041';
  const log = logOf(line, '- 2026-10-23 P-0003 reply T-0041', line);
  const now = C.dropInteractions(log, [line]);
  assert.equal(now.split('\n').filter(l => l === line).length, 1);
  assert.equal(C.dropInteractions(now, [line]).split('\n').filter(l => l === line).length, 0);
  assert.ok(C.dropInteractions(logOf(line), [line]).startsWith(C.INTER_HEAD[0]), 'the header stays');
});

test('removeInteractions and restoreInteractions take a Person out and put every line back where it was', () => {
  const log = logOf('- 2026-10-20 P-0003 message T-0041', '- 2026-10-21 P-0004 message T-0041', '- 2026-10-22 P-0003 decision no', '- 2026-10-23 P-0004 done T-0041');
  const r = C.removeInteractions(log, e => e.person === 'P-0003');
  assert.equal(r.removed.length, 2);
  assert.equal(C.interactionsOf(r.text).length, 2);
  assert.equal(C.restoreInteractions(r.text, r.removed), log);
});

test('the score decays by half-life, uses each kind\'s weight, and adds up to its shares', () => {
  const v = C.readSettings('').values, log = logOf('- 2026-10-22 P-0003 message T-0001', '- 2026-09-22 P-0003 comment T-0002', '- 2026-10-22 P-0003 reply T-0003', '- 2026-10-22 P-0004 linked T-0004');
  const s = C.interactionScore(log, 'P-0003', v, '2026-10-22');
  assert.equal(s.shares.message, 2);
  assert.equal(s.shares.comment, 1, 'a half-life old');
  assert.equal(s.shares.reply, 1);
  assert.equal(s.shares.linked, 0);
  assert.equal(s.shares.done, 0);
  assert.equal(s.total, 4);
  assert.equal(C.interactionScore(log, 'P-0099', v, '2026-10-22').total, 0);
});

test('the score counts a future date as age 0, counts inferred events the same, and ignores decisions and bad dates', () => {
  const v = C.readSettings('').values;
  assert.equal(C.interactionScore(logOf('- 2027-01-01 P-0003 message T-0001'), 'P-0003', v, '2026-10-22').total, 2);
  assert.equal(C.interactionScore(logOf('- 2026-10-22 P-0003 message T-0001 {inferred: yes}'), 'P-0003', v, '2026-10-22').total, 2);
  assert.equal(C.interactionScore(logOf('- 2026-10-22 P-0003 decision yes {score: 99}', 'junk', '- nope P-0003 message T-0001'), 'P-0003', v, '2026-10-22').total, 0);
});

test('the score uses the settings it is given, and the defaults for any it is missing', () => {
  const log = logOf('- 2026-10-12 P-0003 message T-0001', '- 2026-10-22 P-0003 done T-0001');
  const set = C.readSettings('[score]\nhalf-life-days = 10\n[weights]\nmessage = 8\ndone = 0\n').values;
  const s = C.interactionScore(log, 'P-0003', set, '2026-10-22');
  assert.equal(s.shares.message, 4);
  assert.equal(s.shares.done, 0);
  assert.equal(C.interactionScore(log, 'P-0003', undefined, '2026-10-22').shares.done, 1, 'no settings at all');
  assert.equal(C.interactionScore(log, 'P-0003', { weights: { done: 3 } }, '2026-10-22').shares.done, 3, 'a partial one');
  assert.equal(C.interactionScore(log, 'P-0003', { weights: { done: 3 } }, '2026-10-22').shares.message, 2 * Math.pow(0.5, 10 / 30));
});

test('interactionScores gives every Person in the log their score', () => {
  const all = C.interactionScores(logOf('- 2026-10-22 P-0003 message T-0001', '- 2026-10-22 P-0004 reply T-0001'), C.readSettings('').values, '2026-10-22');
  assert.equal(all['P-0003'].total, 2);
  assert.equal(all['P-0004'].total, 1);
});

test('scoreExplanation counts each kind, in order of how much it adds, and says when most of the score comes from', () => {
  const v = C.readSettings('').values, day = '2026-10-22';
  const log = logOf(
    '- 2026-10-20 P-0003 message T-0001', '- 2026-10-10 P-0003 message T-0002', '- 2026-10-05 P-0003 message T-0003', '- 2026-10-01 P-0003 message T-0004',
    '- 2026-10-12 P-0003 comment T-0001', '- 2026-10-02 P-0003 comment T-0002', '- 2026-09-30 P-0003 linked T-0005', '- 2026-10-22 P-0004 reply T-0009');
  assert.equal(C.scoreExplanation(log, 'P-0003', v, day), '4 messages, 2 comments, 1 linked, mostly this month');
});

test('scoreExplanation orders by what a kind adds rather than by how many there are', () => {
  const v = C.readSettings('').values, day = '2026-10-22';
  const log = logOf('- 2026-10-22 P-0003 comment T-0001', '- 2026-06-01 P-0003 message T-0002', '- 2026-06-02 P-0003 message T-0003', '- 2026-06-03 P-0003 message T-0004');
  assert.match(C.scoreExplanation(log, 'P-0003', v, day), /^1 comment, 3 messages, /);
  const heavy = C.readSettings('[weights]\nreply = 9\n').values, replies = logOf('- 2026-10-22 P-0003 message T-0001', '- 2026-10-22 P-0003 reply T-0002', '- 2026-10-21 P-0003 reply T-0003');
  assert.match(C.scoreExplanation(replies, 'P-0003', heavy, day), /^2 replies, 1 message, /);
});

test('scoreExplanation words the time by where most of the score comes from, and a single event says just when', () => {
  const v = C.readSettings('').values, day = '2026-10-22', say = (...lines) => C.scoreExplanation(logOf(...lines), 'P-0003', v, day);
  assert.equal(say('- 2026-10-20 P-0003 message T-0001', '- 2026-10-21 P-0003 linked T-0002'), '1 linked, 1 message, mostly this week');
  assert.equal(say('- 2026-08-20 P-0003 message T-0001', '- 2026-08-21 P-0003 done T-0001'), '1 message, 1 done, mostly the last three months');
  assert.equal(say('- 2026-03-20 P-0003 message T-0001', '- 2026-03-21 P-0003 message T-0002'), '2 messages, mostly longer ago');
  assert.equal(say('- 2026-10-01 P-0003 reply T-0001'), '1 reply, this month');
  assert.equal(say('- 2027-01-01 P-0003 message T-0001', '- 2027-01-02 P-0003 message T-0002'), '2 messages, mostly this week', 'a future date is age 0');
});

test('scoreExplanation has words for no Interactions, and leaves out what a weight of 0 adds nothing for', () => {
  const v = C.readSettings('').values, day = '2026-10-22';
  assert.equal(C.scoreExplanation(logOf('- 2026-10-22 P-0004 message T-0001', '- 2026-10-22 P-0003 decision promote'), 'P-0003', v, day), 'No Interactions yet');
  const noReply = C.readSettings('[weights]\nreply = 0\n').values;
  assert.equal(C.scoreExplanation(logOf('- 2026-10-22 P-0003 reply T-0001', '- 2026-10-21 P-0003 message T-0002'), 'P-0003', noReply, day), '1 message, this week');
  const none = C.readSettings('[weights]\nmessage = 0\n').values;
  assert.equal(C.scoreExplanation(logOf('- 2026-10-22 P-0003 message T-0001', '- 2026-10-21 P-0003 message T-0002'), 'P-0003', none, day), '2 Interactions, none of them counting under your weights');
});

// ---- the review filters. P-0001 is the User, and P-0002 their manager.
const staff = (n, extra = {}) => Array.from({ length: n }, (_, i) => {
  const id = 'P-' + String(i + 2).padStart(4, '0');
  return { name: 'Person ' + id, meta: { id, ...(extra[id] || {}) } };
});
const team = (n, extra) => [{ name: 'Me', meta: { id: 'P-0001', manager: 'Person P-0002' } }, ...staff(n, extra)];
// each of ids gets a total: the first the highest
const totals = (ids) => Object.fromEntries(ids.map((id, i) => [id, { total: ids.length - i, shares: {} }]));
const tenIds = ['P-0003', 'P-0004', 'P-0005', 'P-0006', 'P-0007', 'P-0008', 'P-0009', 'P-0010', 'P-0011', 'P-0012'];

test('scoreable leaves out the User, anyone who has left and anyone with no ID', () => {
  assert.equal(C.scoreable({ name: 'Me', meta: { id: 'P-0001' } }), false);
  assert.equal(C.scoreable({ name: 'Gone', meta: { id: 'P-0009', status: 'left' } }), false);
  assert.equal(C.scoreable({ name: 'No ID', meta: {} }), false);
  assert.equal(C.scoreable({ name: 'Here', meta: { id: 'P-0009' } }), true);
});

test('High score, not Priority is the top high-percent of scored people, rounded up, leaving out Priority people', () => {
  const v = C.readSettings('').values, r = C.reviewLists(team(12), ['P-0003'], totals(tenIds), v);
  assert.equal(r.scored, 10);
  assert.equal(r.enough, true);
  assert.deepEqual(r.high, ['P-0004'], 'the top 2 of 10, less the Priority person');
  const pct = C.readSettings('[score]\nhigh-percent = 21\n').values;
  assert.deepEqual(C.reviewLists(team(12), [], totals(tenIds), pct).high, ['P-0003', 'P-0004', 'P-0005'], '2.1 people rounds up');
  assert.ok(!C.reviewLists(team(12), [], totals(['P-0002', ...tenIds.slice(1)]), v).high.includes('P-0002'), 'the manager always counts as Priority');
});

test('High score takes in everyone tied with the last place', () => {
  const v = C.readSettings('').values, s = totals(tenIds);
  s['P-0005'] = { total: s['P-0004'].total, shares: {} };
  assert.deepEqual(C.reviewLists(team(12), [], s, v).high, ['P-0003', 'P-0004', 'P-0005']);
});

test('Priority, low score is a Priority person below the median, with no Interactions counting, and never the manager', () => {
  const v = C.readSettings('').values, s = totals(tenIds);
  const r = C.reviewLists(team(13), ['P-0003', 'P-0011', 'P-0014', 'P-0002'], s, v);
  assert.deepEqual(r.low, ['P-0011', 'P-0014'], 'below the median, and one with no Interactions; not the manager, listed or not');
  const managerLow = totals([...tenIds.slice(1), 'P-0002']);
  assert.ok(!C.reviewLists(team(13), ['P-0002'], managerLow, v).low.includes('P-0002'), 'the lowest score, but the manager');
  const nine = C.readSettings('[score]\nmin-people = 9\n').values;
  assert.deepEqual(C.reviewLists(team(13), ['P-0007', 'P-0008'], totals(tenIds.slice(0, 9)), nine).low, ['P-0008'], 'exactly on the median is not below it');
  const allZero = Object.fromEntries(tenIds.map(id => [id, { total: 0, shares: {} }]));
  assert.deepEqual(C.reviewLists(team(13), ['P-0014'], allZero, v).low, ['P-0014'], 'no Interactions counts even when the median is 0');
});

test('the User and anyone who has left are not scored or listed, and someone in the log but not in People is no one', () => {
  const v = C.readSettings('[score]\nmin-people = 1\n').values, ids = [...tenIds, 'P-0013', 'P-0001', 'P-0099'];
  const r = C.reviewLists(team(12, { 'P-0003': { status: 'left' }, 'P-0012': { status: 'left' } }), ['P-0003', 'P-0012'], totals(ids), v);
  assert.equal(r.scored, 9, 'the ten and P-0013, less the two who have left');
  assert.deepEqual(r.high, ['P-0004', 'P-0005'], 'the top 2 of the nine, with neither those who have left, the User nor someone not in People');
  assert.ok(!r.low.includes('P-0012'), 'left, and listed in priority-people');
});

test('fewer than min-people scored means both lists are empty and not enough', () => {
  const v = C.readSettings('').values, s = totals(tenIds.slice(0, 9));
  const r = C.reviewLists(team(13), ['P-0011', 'P-0014'], s, v);
  assert.deepEqual([r.scored, r.needs, r.enough, r.high, r.low], [9, 10, false, [], []]);
  const fewer = C.readSettings('[score]\nmin-people = 9\n').values;
  assert.equal(C.reviewLists(team(13), [], s, fewer).enough, true);
});

test('the Example has at least 10 scored people, and someone in each review filter', { skip: !fs.existsSync(EXAMPLE) && 'no Example beside the app' }, () => {
  const read = f => fs.readFileSync(path.join(EXAMPLE, f), 'utf8');
  const people = C.pParse(read('PEOPLE.md')).people, v = C.readSettings(read('SETTINGS.toml')).values;
  // The Example is upgraded to a new Format only when the build that brings it lands, so it may still have the older name.
  const feeds = fs.existsSync(path.join(EXAMPLE, 'FEEDS.md')) ? 'FEEDS.md' : 'SOURCES.md';
  // Its dates are moved on from time to time, so the scores are worked out for the day its README says they are as of.
  const asOf = /^\*\*As of:\*\* \w+ (\d{1,2} \w+ \d{4})/m.exec(read('README.md'));
  assert.ok(asOf, 'the README says what day the Example is as of');
  const today = new Date(`${asOf[1]} UTC`).toISOString().slice(0, 10);
  const r = C.reviewLists(people, C.priorityIds(read(feeds)),C.interactionScores(read('INTERACTIONS.md'), v, today), v);
  assert.ok(r.scored >= 10, `${r.scored} scored`);
  assert.ok(r.high.length, 'someone under High score, not Priority');
  assert.ok(r.low.length, 'someone under Priority, low score');
});

test('decisionLine writes the score and each share to one decimal, with the half-life; no score is no braces', () => {
  const v = C.readSettings('').values, score = C.interactionScore(logOf('- 2026-10-22 P-0003 message T-0001', '- 2026-09-30 P-0003 comment T-0002'), 'P-0003', v, '2026-10-22');
  assert.equal(C.decisionLine('2026-10-22', 'P-0003', 'promote', score, 30), '- 2026-10-22 P-0003 decision promote {score: 3.2; message: 2; comment: 1.2; linked: 0; reply: 0; done: 0; half-life-days: 30}');
  assert.equal(C.decisionLine('2026-10-22', 'P-0003', 'no'), '- 2026-10-22 P-0003 decision no');
});

test('only someone in PEOPLE.md other than the User gets credit, by name or ID', () => {
  assert.equal(C.creditByName(PEOPLE_MD, 'Meera Ilangovan'), 'P-0003');
  ['Imogen Hartley', 'Unassigned', 'Nobody Known', '', undefined].forEach(w => assert.equal(C.creditByName(PEOPLE_MD, w), '', String(w)));
  assert.equal(C.creditById(PEOPLE_MD, 'P-0003'), 'P-0003');
  ['P-0001', 'P-0999', '', undefined].forEach(w => assert.equal(C.creditById(PEOPLE_MD, w), '', String(w)));
});

test('acceptEvents credits the Proposal\'s interaction to everyone in raised-by as it is now, dated when received', () => {
  ['message', 'reply', 'linked'].forEach(k => {
    const ev = C.acceptEvents(oneItem(`raised-by: Meera Ilangovan, Tomasz Kowalczyk; received-datetime: 2026-10-01 09:00; interaction: ${k}`), PEOPLE_MD, '2026-10-22');
    assert.deepEqual(ev, [{ date: '2026-10-01', person: 'P-0003', kind: k, item: 'T-0041' }, { date: '2026-10-01', person: 'P-0004', kind: k, item: 'T-0041' }], k);
  });
  assert.equal(C.acceptEvents(oneItem('raised-by: Meera Ilangovan; received-date: 2026-10-02; interaction: message'), PEOPLE_MD, '2026-10-22')[0].date, '2026-10-02');
  assert.equal(C.acceptEvents(oneItem('raised-by: Meera Ilangovan; interaction: message'), PEOPLE_MD, '2026-10-22')[0].date, '2026-10-22', 'undated: today');
  ['interaction: none', '', 'interaction: sideways'].forEach(m => assert.deepEqual(C.acceptEvents(oneItem(`raised-by: Meera Ilangovan; received-date: 2026-10-02; ${m}`), PEOPLE_MD, '2026-10-22'), [], m));
  ['Imogen Hartley', 'Unassigned', 'Nobody Known'].forEach(w => assert.deepEqual(C.acceptEvents(oneItem(`raised-by: ${w}; interaction: message`), PEOPLE_MD, '2026-10-22'), [], w));
});

test('acceptEvents dates the interaction today when the Proposal came in on a date that isn\'t in the calendar', () => {
  for (const got of ['received-datetime: 2027-02-31 09:00', 'received-datetime: 2026-13-01 09:00', 'received-date: 2026-12-45', 'received-date: 2027-02-29']) {
    assert.equal(C.acceptEvents(oneItem(`raised-by: Meera Ilangovan; ${got}; interaction: message`), PEOPLE_MD, '2026-10-22')[0].date, '2026-10-22', got);
  }
  assert.equal(C.acceptEvents(oneItem('raised-by: Meera Ilangovan; received-date: 2024-02-29; interaction: message'), PEOPLE_MD, '2026-10-22')[0].date, '2024-02-29', 'a leap day is a day');
});

test('a Proposal no one raised credits its interaction to who it waits on, else who is involved', () => {
  const ev = meta => C.acceptEvents(oneItem(`received-date: 2026-10-02; interaction: reply; ${meta}`), PEOPLE_MD, '2026-10-22').map(e => `${e.date} ${e.person} ${e.kind}`);
  assert.deepEqual(ev('people-involved: Meera Ilangovan; waiting-on: Meera Ilangovan; status: waiting'), ['2026-10-02 P-0003 reply'], 'an ask the User sent');
  assert.deepEqual(ev('people-involved: Meera Ilangovan, Tomasz Kowalczyk'), ['2026-10-02 P-0003 reply', '2026-10-02 P-0004 reply']);
});

test('accepting a Proposal is linked, today, for each Person involved or waited on that its interaction doesn\'t credit', () => {
  const ev = meta => C.acceptEvents(oneItem(`received-date: 2026-10-02; ${meta}`), PEOPLE_MD, '2026-10-22').map(e => `${e.date} ${e.person} ${e.kind}`);
  assert.deepEqual(ev('raised-by: Meera Ilangovan; people-involved: Tomasz Kowalczyk, Meera Ilangovan; waiting-on: Tomasz Kowalczyk; interaction: message'), ['2026-10-02 P-0003 message', '2026-10-22 P-0004 linked']);
  assert.deepEqual(ev('raised-by: Meera Ilangovan; people-involved: Tomasz Kowalczyk; interaction: none'), ['2026-10-22 P-0004 linked'], 'none is for who raised it');
  assert.deepEqual(ev('people-involved: Tomasz Kowalczyk'), [], 'no interaction, nothing');
});


test('on a none Proposal, only those the User added to raised-by in the Inbox are linked, today', () => {
  const today = '2026-10-22', accepted = meta => C.acceptEvents(oneItem(`received-date: 2026-10-02; interaction: none; ${meta}`), PEOPLE_MD, today);
  const linked = [{ date: today, person: 'P-0003', kind: 'linked', item: 'T-0041' }];
  assert.deepEqual(accepted('raised-by: Meera Ilangovan; raised-by-proposed: Tomasz Kowalczyk'), linked);
  assert.deepEqual(accepted('raised-by: Tomasz Kowalczyk, Meera Ilangovan; raised-by-proposed: Tomasz Kowalczyk'), linked, 'not the one the Skill named');
  assert.deepEqual(accepted('raised-by: Meera Ilangovan; raised-by-proposed: -'), linked, 'the Skill named no one');
  assert.deepEqual(accepted('raised-by: Meera Ilangovan'), [], 'the one the Skill named');
  assert.deepEqual(accepted('raised-by-proposed: Meera Ilangovan'), [], 'cleared');
  ['Imogen Hartley', 'Unassigned', 'Nobody Known'].forEach(w => assert.deepEqual(accepted(`raised-by: ${w}; raised-by-proposed: Meera Ilangovan`), [], w));
  const message = C.acceptEvents(oneItem('raised-by: Meera Ilangovan; received-date: 2026-10-02; interaction: message; raised-by-proposed: Tomasz Kowalczyk'), PEOPLE_MD, today);
  assert.deepEqual(message, [{ date: '2026-10-02', person: 'P-0003', kind: 'message', item: 'T-0041' }], 'another interaction is as it was');
});

test('raisedByUser keeps who the Skill named on a none Proposal, from the User\'s first change until they change it back', () => {
  const set = (it, who) => { const was = it.meta['raised-by'] || ''; if (who) it.meta['raised-by'] = who; else delete it.meta['raised-by']; C.raisedByUser(it, was); return it.meta['raised-by-proposed']; };
  const prep = oneItem('raised-by: Tomasz Kowalczyk, Declan Moss; interaction: none');
  assert.equal(set(prep, 'Meera Ilangovan'), 'Tomasz Kowalczyk, Declan Moss');
  assert.equal(set(prep, 'Declan Moss'), 'Tomasz Kowalczyk, Declan Moss', 'a second change keeps the first');
  assert.equal(set(prep, ''), 'Tomasz Kowalczyk, Declan Moss', 'and so does clearing it');
  assert.equal(set(prep, 'Declan Moss, Tomasz Kowalczyk'), undefined, 'the same People again leave no trace, in any order');
  const invite = oneItem('interaction: none');
  assert.equal(set(invite, 'Meera Ilangovan'), '-', 'the Skill named no one');
  assert.equal(set(invite, ''), undefined);
  assert.equal(set(oneItem('raised-by: Tomasz Kowalczyk; interaction: message'), 'Meera Ilangovan'), undefined, 'only a none Proposal needs it');
  assert.equal(set(oneItem('raised-by: Tomasz Kowalczyk'), 'Meera Ilangovan'), undefined);
});

test('an Item\'s three People fields are written after its type, and raised-by-proposed is kept', () => {
  const line = '- [ ] T-0041 A thing {type: task; raised-by: Meera Ilangovan; people-involved: Declan Moss, Ana Silva; waiting-on: Declan Moss; status: waiting; interaction: none; raised-by-proposed: -}';
  assert.equal(C.serItem(C.parse(`# Tasks\n${line}\n`).items[0]), line);
  assert.equal(C.serItem(C.parse('# Tasks\n- [ ] T-0041 A thing {waiting-on: A; status: waiting; people-involved: B; raised-by: C; type: task}\n').items[0]), '- [ ] T-0041 A thing {type: task; raised-by: C; people-involved: B; waiting-on: A; status: waiting}');
});

test('ackEvents: news is a comment for its sender, else who raised the item; someone added is linked; calendar, user and agent are nothing', () => {
  const cm = (fields) => `  - comment: {added-datetime: 2026-10-05 10:00; ${fields}}\n    News.`;
  const ack = (fields, meta = 'raised-by: Meera Ilangovan') => { const it = oneItem(meta, cm(fields)); return C.ackEvents(it, C.commentsOf(it)[0], PEOPLE_MD, '2026-10-22'); };
  assert.deepEqual(ack('author: email; acknowledged: no'), [{ date: '2026-10-05', person: 'P-0003', kind: 'comment', item: 'T-0041' }]);
  assert.deepEqual(ack('author: email; acknowledged: no', 'raised-by: Meera Ilangovan, Tomasz Kowalczyk').map(e => e.person), ['P-0003', 'P-0004']);
  assert.deepEqual(ack('author: email; acknowledged: no', 'people-involved: Meera Ilangovan; waiting-on: Tomasz Kowalczyk; status: waiting').map(e => e.person), ['P-0004'], 'no one raised it: who it waits on');
  assert.equal(ack('author: email; acknowledged: no; sender: P-0004')[0].person, 'P-0004');
  assert.deepEqual(ack('author: email; acknowledged: no; sender: P-0001'), [], 'the User as sender');
  assert.deepEqual(ack('author: email; acknowledged: no; sender: P-0999'), [], 'a sender no longer in People');
  assert.equal(ack('author: email; acknowledged: no; changed: due-date; from: 2026-10-30; to: 2026-11-06; sender: P-0004')[0].kind, 'comment');
  const linked = [{ date: '2026-10-05', person: 'P-0004', kind: 'linked', item: 'T-0041' }];
  assert.deepEqual(ack('author: email; acknowledged: no; changed: waiting-on; from: Meera Ilangovan; to: Tomasz Kowalczyk', 'waiting-on: Tomasz Kowalczyk; status: waiting'), linked);
  assert.deepEqual(ack('author: email; acknowledged: no; changed: waiting-on; from: Meera Ilangovan; to: Nobody Known'), [], 'to someone not in People');
  assert.deepEqual(ack('author: email; acknowledged: no; changed: waiting-on; from: Meera Ilangovan; to: Imogen Hartley'), [], 'to the User');
  const added = 'author: email; acknowledged: no; changed: people-involved; from: Meera Ilangovan; to: Meera Ilangovan, Tomasz Kowalczyk';
  assert.deepEqual(ack(added, 'people-involved: Meera Ilangovan, Tomasz Kowalczyk'), linked, 'only the one it added');
  assert.deepEqual(ack(added, 'people-involved: Meera Ilangovan'), [], 'the User has taken them out since');
  ['calendar', 'user', 'agent'].forEach(a => assert.deepEqual(ack(`author: ${a}; acknowledged: no`), [], a));
  assert.deepEqual(ack('author: email; acknowledged: no', 'raised-by: Nobody Known'), [], 'no sender, and no one in People');
  const undated = oneItem('raised-by: Meera Ilangovan', '  - comment: {author: email; acknowledged: no}\n    News.');
  assert.equal(C.ackEvents(undated, C.commentsOf(undated)[0], PEOPLE_MD, '2026-10-22')[0].date, '2026-10-22');
});

test('Undo of added People takes out only those the changes added, and keeps anyone the User added since', () => {
  const cm = (at, from, to) => `  - comment: {added-datetime: 2026-10-0${at} 10:00; author: email; acknowledged: no; changed: people-involved; from: ${from}; to: ${to}}\n    added`;
  const it = oneItem('people-involved: Ana, Ben, Cy, Di', cm(1, 'Ana', 'Ana, Ben') + '\n' + cm(2, 'Ana, Ben', 'Ana, Ben, Cy'));
  const [first, last] = C.commentsOf(it);
  assert.equal(C.changeUndo(it, first), null);
  assert.deepEqual(C.changeUndo(it, last), { field: 'people-involved', value: 'Ana, Di', which: [[0, 'added'], [1, 'added']] });
});

test('a Comment keeps its sender through being parsed and written', () => {
  const it = oneItem('raised-by: Meera Ilangovan', '  - comment: {added-datetime: 2026-10-05 10:00; author: email; acknowledged: no; sender: P-0004}\n    News.');
  assert.match(C.serItem(it), /author: email; acknowledged: no; sender: P-0004\}/);
});

test('doneEvents credits everyone on the Item once each, and linkedEvents one Person, if they can get credit', () => {
  const done = p => ({ date: '2026-10-22', person: p, kind: 'done', item: 'T-0041' });
  assert.deepEqual(C.doneEvents(oneItem('raised-by: Meera Ilangovan, Imogen Hartley; people-involved: Meera Ilangovan, Tomasz Kowalczyk; waiting-on: Tomasz Kowalczyk'), PEOPLE_MD, '2026-10-22'), [done('P-0003'), done('P-0004')]);
  assert.deepEqual(C.doneEvents(oneItem('waiting-on: Unassigned'), PEOPLE_MD, '2026-10-22'), []);
  assert.deepEqual(C.doneEvents(oneItem('type: task'), PEOPLE_MD, '2026-10-22'), []);
  assert.deepEqual(C.linkedEvents('P-0003', 'T-0041', '2026-10-22'), [{ date: '2026-10-22', person: 'P-0003', kind: 'linked', item: 'T-0041' }]);
  assert.deepEqual(C.linkedEvents('', 'T-0041', '2026-10-22'), []);
});

test('mergeRefs moves a duplicate\'s events to the survivor, collapses one-per-Item kinds, keeps repeats, and leaves others alone', () => {
  const lines = ['# Interactions', '- 2026-10-01 P-0003 message T-0001', '- 2026-10-02 P-0003 message T-0002', '- 2026-10-02 P-0004 linked T-0002', '- 2026-10-03 P-0003 comment T-0001', '- 2026-10-03 P-0003 comment T-0002', '- 2026-10-03 P-0003 decision no', '- 2026-10-04 P-0003 done T-0003'];
  const r = C.mergeRefs('interactions', lines, 'T-0002', 'T-0001');
  assert.deepEqual(r.lines, ['# Interactions', '- 2026-10-01 P-0003 message T-0001', '- 2026-10-02 P-0004 linked T-0001', '- 2026-10-03 P-0003 comment T-0001', '- 2026-10-03 P-0003 comment T-0001', '- 2026-10-03 P-0003 decision no', '- 2026-10-04 P-0003 done T-0003']);
  assert.equal(r.swaps.filter(s => s[1] === null).length, 1);
  assert.deepEqual(r.swaps.find(s => s[1] === null).slice(0, 2), ['- 2026-10-02 P-0003 message T-0002', null]);
});

// ---- Events, in CALENDAR.md and CALENDAR-ARCHIVE.md
const CALENDAR = [
  '# Calendar',
  '<!-- header -->',
  '<!-- next-id: 4 -->',
  '',
  '- EV-0001 QA quarterly review {kind: meeting; start-datetime: 2026-11-12 10:00; end-datetime: 2026-11-12 11:30; status: scheduled; response: accepted; show-as: free; people-involved: Oliver Pemberton, Meera Ilangovan; projects: PRJ-0002; acknowledged: no; feed: outlook-calendar; room: Lab 2}',
  '  - origin: Calendar "QA quarterly review" organised by Oliver Pemberton',
  '  - description: Bring the KPI pack.',
  '    ',
  '    And the audit notes.',
  '  - link: [Outlook event](https://outlook.example/calendar/item/abc)',
  '  - feed-key: cal|2026-11-12|qa quarterly review',
  '  - feed-key: calid|AAMkAGI-qa-quarterly-1112',
  '  - comment: {added-datetime: 2026-11-02 09:00; author: agent}',
  '    Was T-0013.',
  '  - comment: {added-datetime: 2026-11-03 08:10; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-11-11 10:00; to: 2026-11-12 10:00}',
  '    Moved in the calendar.',
  '  - colour: green',
  '- EV-0002 PREP - KPI pack {v2} {kind: focus; start-datetime: 2026-11-13 14:00; end-datetime: 2026-11-13 15:00; status: scheduled}',
  '- EV-0003 Half term {kind: personal; start-date: 2026-10-26; end-date: 2026-10-30; status: scheduled}',
  '',
].join('\n');

test('a calendar file is read as Events and written back as it was, with the fields and lines it doesn\'t know, whatever its line endings', () => {
  const m = C.evParse(CALENDAR);
  assert.deepEqual(m.events.map(e => [e.id, e.title, e.meta.kind]), [['EV-0001', 'QA quarterly review', 'meeting'], ['EV-0002', 'PREP - KPI pack {v2}', 'focus'], ['EV-0003', 'Half term', 'personal']]);
  const [ev] = m.events;
  assert.equal(C.descOf(ev), 'Bring the KPI pack.\n\nAnd the audit notes.');
  assert.deepEqual(C.commentsOf(ev).map(c => [c.v, C.toAck(c)]), [['Was T-0013.', false], ['Moved in the calendar.', true]]);
  assert.deepEqual(C.peopleOn(ev), ['Oliver Pemberton', 'Meera Ilangovan']);
  assert.equal(C.itemMatch(ev, 'kpi audit'), 'the description', 'the search reads an Event as it does an Item');
  assert.equal(C.evSerialize(m), CALENDAR);
  assert.deepEqual(C.evParse(CALENDAR.replace(/\n/g, '\r\n')), m);
});

test('an Event\'s fields are written in their own order, and a new Description goes after its origin', () => {
  const [ev] = C.evParse('- EV-0007 Stand-up {feed: outlook-calendar; room: Lab 2; acknowledged: no; projects: PRJ-0001; people-involved: Ana; show-as: free; response: tentative; status: cancelled; end-date: 2026-11-14; start-date: 2026-11-13; kind: meeting}\n  - origin: Calendar\n  - feed-key: calid|x').events;
  C.setDesc(ev, 'Every day.', C.ITEM_RANK);
  assert.equal(C.evSerItem(ev), '- EV-0007 Stand-up {kind: meeting; start-date: 2026-11-13; end-date: 2026-11-14; status: cancelled; response: tentative; show-as: free; people-involved: Ana; projects: PRJ-0001; acknowledged: no; feed: outlook-calendar; room: Lab 2}\n  - origin: Calendar\n  - description: Every day.\n  - feed-key: calid|x');
});

test('a calendar file holds no Items, sub-tasks or Changes: their lines are kept as they were', () => {
  const text = '# Calendar\n- [ ] T-0001 An item {type: task}\n- EV-0001 A {kind: meeting}\n  - [ ] a sub-task\n\n## Changes\n- EV-0002 B {kind: focus}\n';
  const m = C.evParse(text);
  assert.deepEqual(m.events.map(e => [e.id, e.subs.map(s => s.k)]), [['EV-0001', ['raw', 'raw', 'raw']], ['EV-0002', []]]);
  assert.equal(C.evSerialize(m), text);
  assert.deepEqual(C.parse('# Tasks\n- EV-0001 A {kind: meeting}\n').items, [], 'nor is an Event an Item');
});

test('the next Event ID is above CALENDAR.md\'s counter and above every ID in both calendar files', () => {
  const cal = (n, ...ids) => C.evParse(`# Calendar\n${n ? `<!-- next-id: ${n} -->\n` : ''}\n${ids.map(i => `- ${i} A {kind: focus}\n`).join('')}`);
  assert.equal(C.evNextId(cal(7, 'EV-0003'), cal(0, 'EV-0005')), 7);
  assert.equal(C.evNextId(cal(4, 'EV-0006'), cal(0, 'EV-0002')), 7);
  assert.equal(C.evNextId(cal(4, 'EV-0003'), cal(0, 'EV-0012')), 13);
  assert.equal(C.evNextId(C.evParse(''), C.evParse('')), 1, 'neither file there yet');
  const m = cal(4);
  C.setNextId(m, 13);
  assert.match(C.evSerialize(m), /^<!-- next-id: 13 -->$/m);
});

const event = fields => C.evParse(`- EV-0001 A {${fields}}`).events[0];

test('an Event starts and ends at a time, or on a day when it is all day or its end isn\'t known', () => {
  const of = f => { const e = event(f); return [C.evStart(e), C.evEnd(e), C.evLastDay(e)]; };
  assert.deepEqual(of('start-datetime: 2026-11-12 10:00; end-datetime: 2026-11-12 11:30'), ['2026-11-12 10:00', '2026-11-12 11:30', '2026-11-12']);
  assert.deepEqual(of('start-datetime: 2026-11-12 10:00'), ['2026-11-12 10:00', '2026-11-12', '2026-11-12']);
  assert.deepEqual(of('start-date: 2026-10-26; end-date: 2026-10-30'), ['2026-10-26', '2026-10-30', '2026-10-30']);
  assert.deepEqual(of('start-date: 2026-10-26'), ['2026-10-26', '2026-10-26', '2026-10-26']);
  assert.deepEqual(of('start-datetime: 2026-10-31 20:00; end-datetime: 2026-11-01 00:00'), ['2026-10-31 20:00', '2026-11-01 00:00', '2026-10-31'], 'one ending at midnight is over the day before');
  assert.deepEqual(of('kind: focus'), ['', '', '']);
});

test('an Event is past once its end is over, or once its last day is when it has no end time', () => {
  const past = (f, now) => C.evPast(event(f), now);
  const timed = 'start-datetime: 2026-11-12 10:00; end-datetime: 2026-11-12 11:30';
  assert.deepEqual(['2026-11-12 09:00', '2026-11-12 11:29', '2026-11-12 11:30', '2026-11-13 08:00'].map(n => past(timed, n)), [false, false, true, true]);
  assert.deepEqual(['2026-11-12 23:59', '2026-11-13 00:00'].map(n => past('start-datetime: 2026-11-12 10:00', n)), [false, true]);
  assert.deepEqual(['2026-10-30 23:59', '2026-10-31 00:00'].map(n => past('start-date: 2026-10-26; end-date: 2026-10-30', n)), [false, true]);
  assert.equal(past('kind: focus', '2026-11-12 09:00'), false);
});

test('an Event whose start is no day in the calendar is never past, even after its real end', () => {
  const past = f => C.evPast(event(f), '2027-06-01 09:00');
  assert.equal(past('start-date: 2027-02-31; end-date: 2027-03-03'), false);
  assert.equal(past('start-datetime: 2026-13-01 10:00; end-datetime: 2026-12-01 11:00'), false);
  assert.equal(past('start-date: 2027-02-29; end-date: 2027-03-01'), false);
  assert.equal(past('start-date: 2027-02-28; end-date: 2027-03-01'), true, 'a real start still goes by its end');
  assert.equal(past('start-datetime: 2027-02-28 25:00; end-datetime: 2027-03-01 11:00'), false, 'nor one on a real day at no time of day');
  assert.equal(past('start-datetime: 2027-02-28 24:00; end-datetime: 2027-03-01 11:00'), false);
  assert.equal(past('start-datetime: 2027-02-28 10:60; end-datetime: 2027-03-01 11:00'), false);
});

test('an Event whose end is no real date and time has no end, so it is past and booked by its start alone, and one whose start time isn\'t real books nothing', () => {
  const of = f => { const e = event(f); return [C.evEnd(e), C.evLastDay(e)]; };
  assert.deepEqual(of('start-datetime: 2027-02-28 10:00; end-datetime: 2027-02-31 11:00'), ['2027-02-28', '2027-02-28'], 'not 3 March');
  assert.deepEqual(of('start-datetime: 2027-02-28 10:00; end-datetime: 2027-02-28 25:00'), ['2027-02-28', '2027-02-28']);
  assert.deepEqual(of('start-datetime: 2027-02-28 10:00; end-datetime: 2027-02-28 24:00'), ['2027-02-28', '2027-02-28']);
  assert.deepEqual(of('start-datetime: 2027-02-28 10:00; end-datetime: 2027-02-28 11:60'), ['2027-02-28', '2027-02-28']);
  assert.deepEqual(of('start-date: 2027-02-27; end-date: 2027-02-31'), ['2027-02-27', '2027-02-27']);
  assert.deepEqual(of('start-date: 2027-02-27; end-date: soon'), ['2027-02-27', '2027-02-27']);
  assert.equal(C.evPast(event('start-datetime: 2027-02-28 10:00; end-datetime: 2027-02-31 11:00'), '2027-03-01 09:00'), true, 'over once its day is');
  assert.equal(C.evPast(event('start-date: 2027-02-27; end-date: 2027-02-31'), '2027-02-28 09:00'), true);
  const task = C.parse('# Tasks\n\n- [ ] T-0032 Prepare {received-datetime: 2027-02-01 12:00; prep-estimate-duration: PT4H}\n').items[0];
  const block = f => C.bookedOf(task, C.evParse(`- EV-0009 PREP T-0032 {kind: focus; ${f}}`).events);
  assert.equal(block('start-datetime: 2027-02-28 10:00; end-datetime: 2027-02-31 11:00'), 'PT0M', 'not three days');
  assert.equal(block('start-datetime: 2027-02-26 10:00; end-datetime: 2027-02-26 25:00'), 'PT0M');
  assert.equal(block('start-date: 2027-02-25; end-date: 2027-02-31'), 'PT7H30M', 'an all-day one is its first day, not Thursday and Friday');
  assert.equal(block('start-datetime: 2027-02-26 25:00; end-datetime: 2027-02-26 23:00'), 'PT0M', 'nor one whose start is no real time');
});

test('an Event\'s kind: a Meeting with anyone else in it, a Focus block by its title, else a Personal Event', () => {
  const ME = ['Me@acme.com', 'me@acme.co.uk'];
  const kind = (subject, o = {}) => C.evKind({ subject, organizer: 'me@acme.com', 'is-organizer': true, attendees: [], ...o }, ME);
  assert.equal(kind('Dentist'), 'personal');
  assert.equal(kind('Dentist', { attendees: ['ME@acme.com', 'me@acme.co.uk'] }), 'personal', 'the User alone, under any of their addresses');
  for (const t of ['FOCUS', 'Focus time', 'focus: the 8D', 'PREP - KPI pack', ' Prep']) assert.equal(kind(t), 'focus', t);
  for (const t of ['Prepare the pack', 'Focused work', 'Time to focus', '']) assert.equal(kind(t), 'personal', t);
  assert.equal(kind('Supper', { attendees: ['me@acme.com', 'friend@home.com'] }), 'meeting');
  assert.equal(kind('PREP with Jo', { attendees: ['jo@acme.com'] }), 'meeting', 'however it is titled');
  assert.equal(kind('FOCUS week', { organizer: 'boss@acme.com', 'is-organizer': false }), 'meeting', 'someone else organises it');
  assert.equal(kind('All hands', { organizer: 'boss@acme.com', 'is-organizer': undefined, attendees: ['me@acme.com'] }), 'meeting');
  assert.equal(kind('Mine', { 'is-organizer': undefined, organizer: 'me@acme.co.uk' }), 'personal');
  assert.equal(kind('Mine', { organizer: 'alias@acme.com', attendees: ['ALIAS@acme.com'] }), 'personal', 'the organiser is the User under an address they haven\'t listed');
  assert.equal(C.evKind({ subject: 'Walk' }, []), 'personal', 'no one named at all');
});

test('relLine relates an Event: prepares when asked for, else related, and concerns to a System', () => {
  for (const [a, b] of [['T-0050', 'EV-0001'], ['EV-0001', 'T-0050']]) {
    assert.deepEqual(C.relLine(a, b, 'prepares'), { line: '- T-0050 -> EV-0001 {kind: prepares}' });
    assert.deepEqual(C.relLine(a, b, 'related'), { line: '- EV-0001 ~ T-0050 {kind: related}' });
    assert.deepEqual(C.relLine(a, b), { line: '- EV-0001 ~ T-0050 {kind: related}' }, 'no kind is related');
    assert.match(C.relLine(a, b, 'concerns').err, /concerns/);
  }
  assert.deepEqual(C.relLine('EV-0002', 'EV-0001'), { line: '- EV-0001 ~ EV-0002 {kind: related}' });
  assert.deepEqual(C.relLine('SYS-0001', 'EV-0001'), { line: '- EV-0001 -> SYS-0001 {kind: concerns}' });
  assert.match(C.relLine('EV-0001', 'P-0003').err, /People involved/);
  assert.match(C.relLine('PRJ-0001', 'EV-0001').err, /project/i);
  for (const [a, b] of [['EV-0001', 'EV-0002'], ['T-0001', 'T-0002'], ['T-0001', 'SYS-0001']]) assert.match(C.relLine(a, b, 'prepares').err, /prepares/, 'only an Item prepares, and only for an Event');
  assert.deepEqual(C.relLine('T-0001', 'SYS-0001', 'concerns'), { line: '- T-0001 -> SYS-0001 {kind: concerns}' });
});

test('an Event\'s ID reads wherever an Item\'s does: Relationships, agent requests, the log, Proposals and Interactions', () => {
  const r = C.rParse('- T-0050 -> EV-0001 {kind: prepares}\n- EV-0001 ~ EV-0002 {kind: related}\n');
  assert.deepEqual(r.rels.map(x => [x.a, x.op, x.b, x.type]), [['T-0050', '->', 'EV-0001', 'prepares'], ['EV-0001', '~', 'EV-0002', 'related']]);
  assert.deepEqual(C.aParse('- EV-0001 {requested-datetime: 2026-11-03 09:00}\n    Draft the agenda\n').notes.map(n => [n.id, n.text]), [['EV-0001', 'Draft the agenda']]);
  assert.equal(C.logParse('- EV-0001 {requested-datetime: 2026-11-03 09:00; actioned-datetime: 2026-11-03 10:00}\n  - result: Done\n')[0].id, 'EV-0001');
  const [rel, who] = C.changesOf(['## Changes', '- Relate T-0050 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-11-12}',
    '- Add Meera Ilangovan (P-0004) to the people involved in EV-0001 {feed: teams; received-datetime: 2026-10-22 09:14}']);
  assert.deepEqual([rel.type, rel.a, rel.b, rel.fields.kind], ['relationship', 'T-0050', 'EV-0001', 'prepares']);
  assert.deepEqual([who.type, who.id, who.item], ['involved', 'P-0004', 'EV-0001']);
  assert.deepEqual(C.checkInteractions(logOf('- 2026-11-02 P-0004 comment EV-0001')), []);
  assert.match(C.checkInteractions(logOf('- 2026-11-02 P-0004 comment SYS-0001'))[0].message, /EV-####/);
});

test('mergeRefs moves an Event\'s lines to the survivor, and keeps the one that prepares when both Items have the Event', () => {
  const to = lines => C.mergeRefs('rels', lines, 'T-0002', 'T-0001');
  assert.deepEqual(to(['- T-0002 -> EV-0001 {kind: prepares}', '- EV-0002 ~ T-0002 {kind: related}']).lines, ['- T-0001 -> EV-0001 {kind: prepares}', '- EV-0002 ~ T-0001 {kind: related}']);
  assert.deepEqual(to(['- T-0001 -> EV-0001 {kind: prepares}', '- EV-0001 ~ T-0002 {kind: related}']).lines, ['- T-0001 -> EV-0001 {kind: prepares}']);
  const r = to(['- EV-0001 ~ T-0001 {kind: related}', '- T-0003 ~ T-0004 {kind: related}', '- T-0002 -> EV-0001 {kind: prepares}']);
  assert.deepEqual(r.lines, ['- T-0003 ~ T-0004 {kind: related}', '- T-0001 -> EV-0001 {kind: prepares}']);
  assert.deepEqual(r.swaps, [['- EV-0001 ~ T-0001 {kind: related}', null, 0], ['- T-0002 -> EV-0001 {kind: prepares}', '- T-0001 -> EV-0001 {kind: prepares}', 2]], 'an undo puts both back');
  assert.deepEqual(C.mergeRefs('ignored', ['- rel|EV-0001|T-0002 {ignored-date: 2026-10-01; reason: no}'], 'T-0002', 'T-0001').lines, ['- rel|EV-0001|T-0001 {ignored-date: 2026-10-01; reason: no}']);
});

test('a Skill may change only an Event\'s people; its time is the calendar\'s, and has no Undo', () => {
  assert.deepEqual(C.CHANGE_FIELDS.EV.filter(f => !C.CALENDAR_FIELDS.includes(f)), ['people-involved']);
  const ev = C.evParse(`- EV-0001 A {kind: meeting; start-datetime: 2026-11-12 10:00; people-involved: Meera Ilangovan}
  - comment: {added-datetime: 2026-11-03 08:10; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-11-11 10:00; to: 2026-11-12 10:00}
    Moved in the calendar.
  - comment: {added-datetime: 2026-11-03 09:10; author: email; sender: P-0003; acknowledged: no; changed: people-involved; from: ; to: Meera Ilangovan}
    Meera is coming.
`).events[0];
  const [moved, people] = C.commentsOf(ev);
  assert.equal(C.changeUndo(ev, moved), null);
  assert.equal(C.changeUndo(ev, people).value, '');
  assert.deepEqual(C.ackEvents(ev, moved, PEOPLE_MD, '2026-11-04'), [], 'the calendar\'s news counts for no one');
  assert.deepEqual(C.ackEvents(ev, { k: 'comment', v: 'Agenda', f: { 'added-datetime': '2026-11-03 10:00', author: 'email', sender: 'P-0003' } }, PEOPLE_MD, '2026-11-04').map(e => [e.date, e.person, e.kind, e.item]),
    [['2026-11-03', 'P-0003', 'comment', 'EV-0001']]);
});

test('the calendar files are the page\'s to read and write, and each header reads back as a file with no Events', () => {
  assert.equal(C.FILES.calendar, 'CALENDAR.md');
  assert.equal(C.FILES.calarchive, 'CALENDAR-ARCHIVE.md');
  for (const f of ['CALENDAR.md', 'CALENDAR-ARCHIVE.md']) assert.ok(C.WATCH.includes(f), f);
  const cal = C.evParse(C.CAL_HEAD.join('\n') + '\n'), archive = C.evParse(C.CAL_ARCHIVE_HEAD.join('\n') + '\n');
  assert.deepEqual([cal.events, archive.events], [[], []]);
  assert.equal(C.evNextId(cal, archive), 1);
  assert.equal(C.evSerialize(cal), C.CAL_HEAD.join('\n') + '\n');
  assert.equal(C.CAL_HEAD.filter(l => /next-id:/.test(l)).length, 1);
  assert.ok(!C.CAL_ARCHIVE_HEAD.some(l => /next-id:/.test(l)), 'the archive has no counter');
});

// ---- Prep tasks. 2026-11-20 is a Friday.
const evs = (...lines) => C.evParse(lines.join('\n') + '\n').events;
const mtg = (id, title, start, extra = '') => `- ${id} ${title} {kind: meeting; start-datetime: ${start}; end-datetime: ${start.slice(0, 11)}23:00; organiser-email: jo@acme.com${extra}}`;

test('an Event\'s organiser and its prep answer are written in their place, and a Prep task\'s fields after its due date', () => {
  const ev = C.evParse('- EV-0001 Review {prep: no; organiser-email: jo@acme.com; acknowledged: no; people-involved: Jo Bloggs; kind: meeting; feed: outlook-calendar}').events[0];
  assert.equal(C.evSerItem(ev), '- EV-0001 Review {kind: meeting; people-involved: Jo Bloggs; organiser-email: jo@acme.com; acknowledged: no; prep: no; feed: outlook-calendar}');
  assert.ok(C.CALENDAR_FIELDS.includes('organiser-email'), 'the calendar owns the organiser');
  assert.ok(!C.CALENDAR_FIELDS.includes('prep'), 'the answer is the User\'s');
  const it = items('- [ ] T-0001 Prepare for Review {prep-booked-duration: PT1H; status: in progress; prep-estimate-duration: PT2H; due-time: 10:00; due-date: 2026-11-20; type: task}')[0];
  assert.equal(C.serItem(it), '- [ ] T-0001 Prepare for Review {type: task; due-date: 2026-11-20; due-time: 10:00; prep-estimate-duration: PT2H; prep-booked-duration: PT1H; status: in progress}');
});

test('working days are Monday to Friday, and a step of them skips the weekend either way', () => {
  assert.deepEqual(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'].map(C.isWorkday), [true, false, false, true]);
  assert.equal(C.workdaysFrom('2026-11-20', 1), '2026-11-23');
  assert.equal(C.workdaysFrom('2026-11-23', -1), '2026-11-20');
  assert.equal(C.workdaysFrom('2026-11-20', -3), '2026-11-17');
  assert.equal(C.workdaysFrom('2026-11-21', 1), '2026-11-23', 'from a Saturday');
  assert.equal(C.workdaysFrom('2026-11-20', 0), '2026-11-20');
});

test('a Meeting repeats daily or weekly when another Event has its title and organiser a working day or a week away', () => {
  const at = (start, title = 'Stand-up', extra = '') => mtg('EV-0002', title, start, extra);
  const me = mtg('EV-0001', 'Stand-up', '2026-11-20 09:00'), it = (...others) => C.repeatOf(evs(me, ...others)[0], evs(me, ...others));
  assert.equal(it(), '', 'alone');
  assert.equal(it(at('2026-11-19 09:00')), 'daily', 'the day before');
  assert.equal(it(at('2026-11-23 09:00')), 'daily', 'the next working day, over the weekend');
  assert.equal(it(at('2026-11-13 09:00')), 'weekly');
  assert.equal(it(at('2026-11-27 16:00')), 'weekly', 'whatever its time');
  assert.equal(it(at('2026-11-18 09:00')), '', 'two days away');
  assert.equal(it(at('2026-11-20 13:00')), '', 'the same day');
  assert.equal(it(at('2026-11-13 09:00'), at('2026-11-19 09:00').replace('EV-0002', 'EV-0003')), 'daily', 'daily before weekly');
  assert.equal(it(at('2026-11-13 09:00', '  STAND-UP ')), 'weekly', 'titles match trimmed and in any case');
  assert.equal(it(at('2026-11-13 09:00', 'Stand-up', '; status: cancelled')), 'weekly', 'a cancelled one counts');
  assert.equal(it(at('2026-11-13 09:00', 'Stand-up 2')), '', 'another title');
  assert.equal(it(at('2026-11-13 09:00').replace('jo@acme.com', 'sam@acme.com')), '', 'another organiser');
  assert.equal(it(at('2026-11-13 09:00').replace('jo@acme.com', 'JO@acme.com ')), 'weekly', 'the address in any case');
  const none = me.replace('; organiser-email: jo@acme.com', ''), both = [none, at('2026-11-13 09:00').replace('; organiser-email: jo@acme.com', '')];
  assert.equal(C.repeatOf(evs(...both)[0], evs(...both)), '', 'no organiser recorded is a one-off');
  assert.equal(C.repeatOf(evs(none, at('2026-11-13 09:00'))[0], evs(none, at('2026-11-13 09:00'))), '');
  for (const t of ['FOCUS', 'Focus time', 'focus: the 8D', 'PREP T-0032', 'prep']) {
    const ls = [mtg('EV-0001', t, '2026-11-20 09:00'), at('2026-11-13 09:00', t)];
    assert.equal(C.repeatOf(evs(...ls)[0], evs(...ls)), '', t);
  }
  const ls = [mtg('EV-0001', 'Focused review', '2026-11-20 09:00'), at('2026-11-13 09:00', 'Focused review')];
  assert.equal(C.repeatOf(evs(...ls)[0], evs(...ls)), 'weekly', 'only the reserved words');
});

test('the Inbox asks about prep two weeks before a one-off Meeting, from three working days before a weekly one, and never for a daily one', () => {
  const asked = (lines, now, rels = []) => { const e = evs(...lines); return C.prepAsked(e[0], e, rels, now); };
  const one = [mtg('EV-0001', 'Supplier review', '2026-11-20 15:00')];
  assert.equal(asked(one, '2026-11-06 14:59'), false);
  assert.equal(asked(one, '2026-11-06 15:00'), true, 'two weeks before, to the minute');
  assert.equal(asked(one, '2026-11-20 14:59'), true);
  assert.equal(asked(one, '2026-11-20 15:00'), false, 'once it has started');
  const weekly = [mtg('EV-0001', 'Weekly', '2026-11-20 15:00'), mtg('EV-0002', 'Weekly', '2026-11-13 15:00')];
  assert.equal(asked(weekly, '2026-11-16 15:00'), false, 'not on the Monday');
  assert.equal(asked(weekly, '2026-11-17 14:59'), false);
  assert.equal(asked(weekly, '2026-11-17 15:00'), true, 'Friday 15:00 from Tuesday 15:00');
  const monday = [mtg('EV-0001', 'Weekly', '2026-11-23 10:00'), mtg('EV-0002', 'Weekly', '2026-11-30 10:00')];
  assert.equal(asked(monday, '2026-11-18 09:59'), false);
  assert.equal(asked(monday, '2026-11-18 10:00'), true, 'Monday 10:00 from the Wednesday before, across the weekend');
  const daily = [mtg('EV-0001', 'Stand-up', '2026-11-20 09:00'), mtg('EV-0002', 'Stand-up', '2026-11-19 09:00')];
  assert.equal(asked(daily, '2026-11-20 08:00'), false);
  const allDay = ['- EV-0001 Audit {kind: meeting; start-date: 2026-11-20; organiser-email: jo@acme.com}'];
  assert.deepEqual(['2026-11-05 23:59', '2026-11-06 00:00', '2026-11-19 23:59', '2026-11-20 00:00'].map(n => asked(allDay, n)), [false, true, true, false]);
});

test('the Inbox never asks about prep for a Meeting whose start is no day in the calendar', () => {
  const e = evs(mtg('EV-0001', 'Supplier review', '2027-02-31 10:00'));
  assert.equal(C.prepAsked(e[0], e, [], '2027-02-20 09:00'), false);
  for (const at of ['2027-02-28 25:00', '2027-02-28 24:00', '2027-02-28 10:60']) { const odd = evs(mtg('EV-0001', 'Supplier review', at)); assert.equal(C.prepAsked(odd[0], odd, [], '2027-02-20 09:00'), false, at); }
  const real = evs(mtg('EV-0001', 'Supplier review', '2027-02-28 10:00'));
  assert.equal(C.prepAsked(real[0], real, [], '2027-02-20 09:00'), true);
});

test('the Inbox never asks about prep for a Focus block, a Personal Event, or a free, cancelled, declined, past, answered or prepared Meeting', () => {
  const asked = (fields, rels = [], now = '2026-11-18 09:00') => {
    const e = C.evParse(`- EV-0001 Supplier review {start-datetime: 2026-11-20 15:00; end-datetime: 2026-11-20 16:00; organiser-email: jo@acme.com; ${fields}}\n`).events;
    return C.prepAsked(e[0], e, rels, now);
  };
  assert.equal(asked('kind: meeting'), true);
  assert.equal(asked('kind: meeting; response: accepted'), true);
  assert.equal(asked('kind: meeting; response: tentative'), true);
  for (const f of ['kind: focus', 'kind: personal', 'kind: meeting; show-as: free', 'kind: meeting; status: cancelled', 'kind: meeting; response: declined', 'kind: meeting; prep: no', 'kind: meeting; prep: No'])
    assert.equal(asked(f), false, f);
  assert.equal(asked('kind: meeting', [], '2026-11-21 09:00'), false, 'past');
  assert.equal(asked('kind: meeting', C.rParse('- T-0032 -> EV-0001 {kind: prepares}\n').rels), false, 'already prepared');
  assert.equal(asked('kind: meeting', C.rParse('- EV-0001 ~ T-0032 {kind: related}\n- T-0032 -> EV-0002 {kind: prepares}\n').rels), true, 'only prepares, and only for this one');
  const prepared = C.rParse('- T-0032 -> EV-0001 {kind: prepares}\n').rels;
  const e = C.evParse('- EV-0001 Supplier review {kind: meeting; start-datetime: 2026-11-20 15:00; organiser-email: jo@acme.com}\n').events;
  assert.equal(C.prepAsked(e[0], e, prepared, '2026-11-18 09:00', id => id === 'T-0033'), true, 'a prepares line whose Task no longer exists counts for nothing');
  assert.equal(C.prepAsked(e[0], e, prepared, '2026-11-18 09:00', id => id === 'T-0032'), false, 'one whose Task exists still counts');
});

test('a PREP Focus block names the Task it books by ID, in any case, with any separator and anything after it', () => {
  const cases = { 'PREP T-0032': 'T-0032', 'prep t-0032': 'T-0032', 'Prep: T0032': 'T-0032', 'PREP_T_32': 'T-0032', 'PREP - T-0032 slides for Jo': 'T-0032',
    '  PREP T-0032': 'T-0032', 'PREP/T-12345': 'T-12345', 'PREP T-0032: deck': 'T-0032', 'PREP': '', 'PREP - KPI pack': '', 'PREP for the review': '', 'Prepare T-0032': '',
    'Focus T-0032': '', 'Review T-0032': '', 'PREP T-': '', 'PREP T-0032x': '' };
  for (const [title, id] of Object.entries(cases)) assert.equal(C.prepBlockId(title), id, title);
});

test('a prep duration reads and writes as ISO 8601, and the estimates are the five offered', () => {
  assert.deepEqual(['PT30M', 'PT1H', 'PT2H', 'PT4H', 'PT7H30M', 'PT0M', 'P1D', 'PT90S'].map(C.durationMs), [30, 60, 120, 240, 450, 0, 1440, 1.5].map(m => m * 6e4));
  for (const s of ['', '30m', 'PT', 'P', 'PT1.5H', 'T1H', null]) assert.equal(C.durationMs(s), null, String(s));
  assert.deepEqual([30, 60, 90, 450, 0, 1830].map(m => C.durationOf(m * 6e4)), ['PT30M', 'PT1H', 'PT1H30M', 'PT7H30M', 'PT0M', 'PT30H30M']);
  assert.deepEqual(C.PREP_ESTIMATES.map(e => [e.value, e.label]), [['PT30M', '30m'], ['PT1H', '1hr'], ['PT2H', '2hr'], ['PT4H', '4hr'], ['PT7H30M', '1 day']]);
});

test('a Prep task\'s booked time sums the PREP blocks that name it from its creation on, past and archived ones too, but not cancelled ones', () => {
  const task = items('- [ ] T-0032 Prepare for review {received-datetime: 2026-11-10 12:00; prep-estimate-duration: PT4H}')[0];
  const blocks = evs(
    '- EV-0001 PREP T-0032 {kind: focus; start-datetime: 2026-11-11 09:00; end-datetime: 2026-11-11 10:30}',
    '- EV-0002 prep t32 slides {kind: focus; start-datetime: 2026-11-12 14:00; end-datetime: 2026-11-12 15:00}',
    '- EV-0003 PREP T-0032 {kind: focus; status: cancelled; start-datetime: 2026-11-13 09:00; end-datetime: 2026-11-13 12:00}',
    '- EV-0004 PREP T-0032 {kind: focus; start-datetime: 2026-11-10 11:00; end-datetime: 2026-11-10 12:00}',
    '- EV-0005 PREP T-0033 {kind: focus; start-datetime: 2026-11-11 09:00; end-datetime: 2026-11-11 10:00}',
    '- EV-0006 PREP T-0032 with Jo {kind: meeting; start-datetime: 2026-11-11 13:00; end-datetime: 2026-11-11 14:00}',
    '- EV-0007 PREP T-0032 {kind: focus; start-datetime: 2026-11-10 12:00; end-datetime: 2026-11-10 12:30}');
  assert.equal(C.bookedOf(task, blocks), 'PT3H', 'from creation on (EV-0007 at the minute it was made), not cancelled, not another Task\'s, not a Meeting');
  const archive = evs('- EV-0008 PREP T-0032 {kind: focus; start-datetime: 2026-11-11 16:00; end-datetime: 2026-11-11 16:30}');
  assert.equal(C.bookedOf(task, blocks.concat(archive)), 'PT3H30M', 'one in the archive counts');
  assert.equal(C.bookedOf(task, blocks.filter(b => b.id !== 'EV-0001')), 'PT1H30M', 'one deleted drops out');
  assert.equal(C.bookedOf({ ...task, meta: { 'prep-estimate-duration': 'PT4H' } }, blocks), 'PT4H', 'a Task with no creation time counts every block');
  assert.equal(C.bookedOf({ ...task, meta: { 'received-date': '2026-11-11' } }, blocks), 'PT2H30M', 'or from its day');
  assert.equal(C.bookedOf(task, []), 'PT0M');
  assert.equal(C.bookedOf(task, evs('- EV-0009 PREP T-0032 {kind: focus; start-date: 2026-11-16; end-date: 2026-11-17}')), 'PT15H', 'an all-day block books a day each day');
  assert.equal(C.bookedOf(task, evs('- EV-0009 PREP T-0032 {kind: focus; start-date: 2026-11-13; end-date: 2026-11-16}')), 'PT15H', 'working days only: Friday and Monday, not the weekend');
  assert.equal(C.bookedOf(task, evs('- EV-0009 PREP T-0032 {kind: focus; start-date: 2026-11-14; end-date: 2026-11-15}')), 'PT0M', 'a weekend books nothing');
  assert.equal(C.bookedOf(task, evs('- EV-0009 PREP T-0032 {kind: focus; start-date: 2026-11-10}')), 'PT7H30M', 'an all-day block on the day the Task was made counts');
  assert.equal(C.bookedOf(task, evs('- EV-0009 PREP T-0032 {kind: focus; start-date: 2026-11-09}')), 'PT0M', 'one the day before does not');
});

test('a PREP block whose start is no day in the calendar books nothing', () => {
  const task = items('- [ ] T-0032 Prepare for review {received-datetime: 2026-11-10 12:00; prep-estimate-duration: PT4H}')[0];
  assert.equal(C.bookedOf(task, evs('- EV-0009 PREP T-0032 {kind: focus; start-datetime: 2027-02-31 10:00; end-datetime: 2027-03-01 11:00}')), 'PT0M');
  assert.equal(C.bookedOf(task, evs('- EV-0009 PREP T-0032 {kind: focus; start-date: 2027-02-31; end-date: 2027-03-02}')), 'PT0M');
});

// [working-hours] in SETTINGS.toml says which days are working days, for the page and the helper alike
const hoursIn = text => C.workingHours(C.readSettings(text).values);
const MON_THU = hoursIn('[working-hours]\nmonday = "09:00-17:30"\ntuesday = "09:00-17:30"\nwednesday = "09:00-17:30"\nthursday = "09:00-17:30"\n');
const MON_SAT = hoursIn('[working-hours]\nmonday = "09:00-17:30"\ntuesday = "09:00-17:30"\nwednesday = "09:00-17:30"\nthursday = "09:00-17:30"\nfriday = "09:00-17:30"\nsaturday = "10:00-13:00"\n');

test('working days are the days [working-hours] names, and a step of them skips the others either way', () => {
  const days = ['2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23'];
  assert.deepEqual(days.map(d => C.isWorkday(d, MON_THU)), [true, false, false, false, true], 'no Friday');
  assert.deepEqual(days.map(d => C.isWorkday(d, MON_SAT)), [true, true, true, false, true], 'Saturday too');
  assert.deepEqual(days.map(d => C.isWorkday(d, hoursIn(''))), [true, true, false, false, true], 'no table is Monday to Friday');
  assert.equal(C.workdaysFrom('2026-11-19', 1, MON_THU), '2026-11-23', 'Thursday to Monday');
  assert.equal(C.workdaysFrom('2026-11-23', -1, MON_THU), '2026-11-19');
  assert.equal(C.workdaysFrom('2026-11-23', -3, MON_THU), '2026-11-17');
  assert.equal(C.workdaysFrom('2026-11-20', 1, MON_SAT), '2026-11-21', 'Friday to Saturday');
  assert.equal(C.workdaysFrom('2026-11-21', 1, MON_SAT), '2026-11-23');
  assert.equal(C.workdaysFrom('2026-11-20', 1, [null, null, null, null, null, null, null]), '2026-11-23', 'no working day at all is the default, so it never loops');
});

test('a Meeting repeats daily across days off that [working-hours] leaves out', () => {
  const pair = (a, b, hours) => { const e = evs(mtg('EV-0001', 'Stand-up', a), mtg('EV-0002', 'Stand-up', b)); return C.repeatOf(e[0], e, hours); };
  assert.equal(pair('2026-11-19 09:00', '2026-11-23 09:00', MON_THU), 'daily', 'Thursday and Monday, with no Friday');
  assert.equal(pair('2026-11-19 09:00', '2026-11-23 09:00'), '', 'four days apart by default');
  assert.equal(pair('2026-11-20 09:00', '2026-11-21 09:00', MON_SAT), 'daily', 'Friday and Saturday');
  assert.equal(pair('2026-11-20 09:00', '2026-11-21 09:00'), '', 'Saturday is no working day by default');
  const SAT = hoursIn('[working-hours]\nsaturday = "09:00-17:30"\n');
  assert.equal(pair('2026-11-21 09:00', '2026-11-28 09:00', SAT), 'weekly', 'one working day a week: the next is 7 days away, so weekly, not daily');
  const sats = evs(mtg('EV-0001', 'Stand-up', '2026-11-21 09:00'), mtg('EV-0002', 'Stand-up', '2026-11-28 09:00'));
  assert.equal(C.prepAsked(sats[1], sats, [], '2026-11-22 09:00', undefined, SAT), true, 'so the Inbox asks about its prep');
});

test('the Inbox asks about a weekly Meeting from three of the setting\'s working days before it', () => {
  const e = evs(mtg('EV-0001', 'Weekly', '2026-11-23 10:00'), mtg('EV-0002', 'Weekly', '2026-11-30 10:00'));
  const asked = (now, hours) => C.prepAsked(e[0], e, [], now, undefined, hours);
  assert.deepEqual(['2026-11-17 09:59', '2026-11-17 10:00'].map(n => asked(n, MON_THU)), [false, true], 'Monday 10:00 from Tuesday 10:00, with no Friday');
  assert.deepEqual(['2026-11-17 10:00', '2026-11-18 10:00'].map(n => asked(n)), [false, true], 'from Wednesday by default');
  assert.deepEqual(['2026-11-19 09:59', '2026-11-19 10:00'].map(n => asked(n, MON_SAT)), [false, true], 'from Thursday, with Saturday');
  const daily = evs(mtg('EV-0001', 'Stand-up', '2026-11-23 09:00'), mtg('EV-0002', 'Stand-up', '2026-11-19 09:00'));
  assert.equal(C.prepAsked(daily[0], daily, [], '2026-11-20 09:00', undefined, MON_THU), false, 'daily by the setting, so never asked');
  assert.equal(C.prepAsked(daily[0], daily, [], '2026-11-20 09:00'), true, 'a one-off by default, asked two weeks before');
});

test('an all-day PREP block books a day of prep for each of the setting\'s working days, whatever that day\'s hours', () => {
  const task = items('- [ ] T-0032 Prepare for review {received-datetime: 2026-11-10 12:00; prep-estimate-duration: PT4H}')[0];
  const fri = evs('- EV-0009 PREP T-0032 {kind: focus; start-date: 2026-11-13; end-date: 2026-11-16}');
  assert.equal(C.bookedOf(task, fri), 'PT15H', 'Friday and Monday by default');
  assert.equal(C.bookedOf(task, fri, MON_THU), 'PT7H30M', 'Monday only, with no Friday');
  assert.equal(C.bookedOf(task, fri, MON_SAT), 'PT22H30M', 'Friday, Saturday and Monday, the short Saturday a whole day');
  const short = hoursIn('[working-hours]\nmonday = "09:00-17:30"\nfriday = "09:00-12:00"\n');
  assert.equal(C.bookedOf(task, fri, short), 'PT15H', 'a short Friday is still a day');
  const timed = evs('- EV-0001 PREP T-0032 {kind: focus; start-datetime: 2026-11-14 09:00; end-datetime: 2026-11-14 10:30}');
  assert.equal(C.bookedOf(task, timed, MON_THU), 'PT1H30M', 'a timed block counts on any day');
});

test('a Focus block books a Task only when that is asked for, and the line runs from the block', () => {
  for (const [a, b] of [['EV-0010', 'T-0032'], ['T-0032', 'EV-0010']]) {
    assert.deepEqual(C.relLine(a, b, 'books'), { line: '- EV-0010 -> T-0032 {kind: books}' });
    assert.deepEqual(C.relLine(a, b, 'prepares'), { line: '- T-0032 -> EV-0010 {kind: prepares}' });
    assert.deepEqual(C.relLine(a, b), { line: '- EV-0010 ~ T-0032 {kind: related}' });
    assert.match(C.relLine(a, b, 'concerns').err, /related, prepares or books/);
  }
  for (const [a, b] of [['EV-0001', 'EV-0002'], ['T-0001', 'T-0002'], ['EV-0001', 'SYS-0001']]) assert.match(C.relLine(a, b, 'books').err, /books/, 'only an Event books, and only a Task');
  assert.deepEqual(C.rParse('- EV-0010 -> T-0032 {kind: books}\n').rels.map(r => [r.a, r.op, r.b, r.type]), [['EV-0010', '->', 'T-0032', 'books']]);
  assert.match(C.REL_HEAD.join('\n'), /\(concerns, owns, uses, prepares, books\)/);
});

test('mergeRefs moves the blocks that book a duplicate to the survivor, and keeps a booking over a related line', () => {
  const to = lines => C.mergeRefs('rels', lines, 'T-0002', 'T-0001').lines;
  assert.deepEqual(to(['- EV-0010 -> T-0002 {kind: books}']), ['- EV-0010 -> T-0001 {kind: books}']);
  assert.deepEqual(to(['- EV-0010 ~ T-0001 {kind: related}', '- EV-0010 -> T-0002 {kind: books}']), ['- EV-0010 -> T-0001 {kind: books}']);
  assert.deepEqual(to(['- EV-0010 -> T-0001 {kind: books}', '- EV-0010 ~ T-0002 {kind: related}']), ['- EV-0010 -> T-0001 {kind: books}']);
});

test('a date or time field the page can\'t read is shown as its text with a note, and an empty or real one has no note', () => {
  assert.equal(C.dateNote('2026-02-30'), 'not a date: 2026-02-30');
  assert.equal(C.dateNote('next week'), 'not a date: next week');
  assert.equal(C.dateNote('2026-02-28'), '');
  assert.equal(C.dateNote(''), '');
  assert.equal(C.dateNote(undefined), '');
  assert.equal(C.timeNote('25:00'), 'not a time: 25:00');
  assert.equal(C.timeNote('9am'), 'not a time: 9am');
  assert.equal(C.timeNote('23:59'), '');
  assert.equal(C.timeNote(''), '');
  // a date with a time: the date is checked first, then the time
  assert.equal(C.stampNote('2026-02-30 10:00'), 'not a date: 2026-02-30 10:00');
  assert.equal(C.stampNote('2026-03-01 25:00'), 'not a time: 2026-03-01 25:00');
  assert.equal(C.stampNote('2026-03-01T10:00'), 'not a time: 2026-03-01T10:00');
  assert.equal(C.stampNote('2026-02-30'), 'not a date: 2026-02-30');
  assert.equal(C.stampNote('2026-03-01 10:00'), '');
  assert.equal(C.stampNote('2026-03-01'), '');
  assert.equal(C.stampNote(''), '');
});
