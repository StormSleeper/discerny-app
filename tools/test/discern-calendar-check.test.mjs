// Tests for tools/discern.mjs: check on the calendar files, and what the docs and Skills name. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-calendar-check.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO, CLI, folder, run, read, event, calendar, tracked, meeting, events, focus, block, draft, rel, m,
  beforeCalendar, checkCalendar, EV, shipped,
} from './discern-setup.mjs';

test('check passes calendar files with every kind of Event and each field one can have', () => {
  const r = checkCalendar({
    events: [EV(1, 'response: not responded; show-as: free; people-involved: Cy Dunn; projects: PRJ-0001; acknowledged: no; feed: outlook-calendar'), '  - origin: Calendar', '  - description: Hush', '    more', '  - link: [Hush](https://x.example)',
      '  - feed-key: cal|2026-10-20|hush', '  - comment: {added-datetime: 2026-10-05 09:00; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-10-19 09:00; to: 2026-10-20 10:00}', '    Moved.',
      '- EV-0002 Hush {kind: personal; start-datetime: 2026-10-20 23:00; end-datetime: 2026-10-21 00:00; status: cancelled}', '- EV-0003 Hush {kind: focus; start-date: 2026-10-20; end-date: 2026-10-22; status: scheduled}'],
    archive: [EV(4, 'people-involved: Someone Gone')],
    rels: ['- T-0001 -> EV-0001 {kind: prepares}', '- EV-0002 ~ T-0001 {kind: related}', '- EV-0001 -> SYS-0001 {kind: concerns}', '- EV-0001 ~ EV-0004 {kind: related}'],
    changes: ['- Relate T-0001 and EV-0004 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: x', '- Add Ben Cole (P-0002) to the people involved in EV-0001 {feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: x'],
  });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.errors, r.warnings, r.json.events, r.json.items], [[], [], 4, 1]);
});

test('check names each thing wrong with an Event by its ID, and never quotes its title or its lines', () => {
  const C1 = 'CALENDAR.md EV-0001', has = (events, want, where = 'errors', more = {}) => {
    const r = checkCalendar({ events: [].concat(events), ...more });
    assert.ok(r[where].some(m => m.startsWith(want)), `wanted ${want}: ${r.out}`);
    assert.equal(r.code, where === 'errors' ? 1 : 0, r.out);
    assert.doesNotMatch(r.out, /hush/i);
  };
  has([EV(1), EV(1)], 'CALENDAR.md: EV-0001 is used twice');
  has(EV(1), 'EV-0001 is in both CALENDAR.md and CALENDAR-ARCHIVE.md', 'errors', { archive: [EV(1)] });
  has(EV(1), 'CALENDAR.md has no <!-- next-id', 'errors', { next: 0 });
  has(EV(1), 'CALENDAR.md next-id is 4 but EV-0007 exists: raise it to 8', 'errors', { next: 4, archive: [EV(7)] });
  has('- EV-0001 Hush {start-date: 2026-10-20; status: scheduled}', `${C1} has no kind`);
  has('- EV-0001 Hush {kind: focus; start-date: 2026-10-20}', `${C1} has no status`);
  has('- EV-0001 Hush {kind: focus; status: scheduled}', `${C1} has no start-datetime or start-date`);
  has(EV(1, 'start-date: 2026-10-20'), `${C1} has both start-datetime and start-date`);
  has('- EV-0001 Hush {kind: focus; start-date: 2026-02-30; status: scheduled}', `${C1} has start-date "2026-02-30", which is not a day in the calendar: write a real date as YYYY-MM-DD`);
  has(EV(1, 'end-datetime: 2026-13-20 10:00'), `${C1} has end-datetime "2026-13-20 10:00", which is not a day in the calendar: write a real date as YYYY-MM-DD HH:MM`);
  has('- EV-0001 Hush {kind: focus; start-date: 20 Oct; status: scheduled}', `${C1} has start-date "20 Oct": write YYYY-MM-DD`);
  has(EV(1, 'end-datetime: 2026-10-20 25:00'), `${C1} has end-datetime "2026-10-20 25:00": write YYYY-MM-DD HH:MM`);
  has(EV(1, 'projects: PRJ-0009'), `${C1}: projects names PRJ-0009`);
  has([EV(1), '  - feed-key: hush'], `${C1} has a feed key with no scheme`);
  has([EV(1), '  - comment: {added-datetime: 2026-10-05 09:00}', '    Hush'], `${C1}: a Comment (added 2026-10-05 09:00) has no author`);
  has(EV(1, '', 'party'), `${C1}: kind is "party"`, 'warnings');
  has(EV(1, 'response: maybe'), `${C1}: response is "maybe"`, 'warnings');
  has(EV(1, 'show-as: busy'), `${C1}: show-as is "busy"`, 'warnings');
  has(EV(1, 'acknowledged: yes'), `${C1}: acknowledged is "yes"`, 'warnings');
  has(EV(1).replace('status: scheduled', 'status: waiting'), `${C1}: status is "waiting"`, 'warnings');
  has(EV(1, 'people-involved: Nobody Known'), `${C1}: people-involved "Nobody Known"`, 'warnings');
  has(EV(1, 'end-date: 2026-10-20'), `${C1} has start-datetime with end-date`, 'warnings');
  has(EV(1, 'end-datetime: 2026-10-20 09:00'), `${C1} ends before it starts`, 'warnings');
  has([EV(1), '  - [ ] Hush'], `${C1}: unrecognised line`, 'warnings');
  has([EV(1), '  - comment: {author: email; suggests: done}', '    Hush'], `${C1}: a Comment (added with no time) has suggests`, 'warnings');
  has([EV(1), '  - comment: {author: calendar; changed: due-date; from: 2026-10-01; to: 2026-10-20}', '    Hush'], `${C1}: a Comment (added with no time) has changed: due-date`, 'warnings');
});

test('check finds a Relationship an Event can\'t have, a second one between a pair, and an Event that isn\'t there', () => {
  const events = [EV(1), EV(2, '', 'focus')], rel = (want, ...rels) => {
    const r = checkCalendar({ events, rels, tasks: ['- [ ] T-0001 Write it {type: task}', '- [ ] T-0002 Read it {type: task}'] });
    assert.equal(r.code, 1);
    assert.equal(r.errors.length, 1, r.out);
    assert.match(r.errors[0], want);
  };
  rel(/EV-0009 does not exist/, '- EV-0009 ~ T-0001 {kind: related}');
  rel(/EV-0002 is not a meeting/, '- T-0001 -> EV-0002 {kind: prepares}');
  rel(/T-#### -> EV-####/, '- EV-0001 -> T-0001 {kind: prepares}');
  rel(/T-#### -> EV-####/, '- T-0001 -> T-0002 {kind: prepares}');
  rel(/People involved/, '- EV-0001 ~ P-0002 {kind: related}');
  rel(/Project field/, '- EV-0001 ~ PRJ-0001 {kind: related}');
  rel(/duplicate - T-0001 -> EV-0001/, '- EV-0001 ~ T-0001 {kind: related}', '- T-0001 -> EV-0001 {kind: prepares}');
  const c = checkCalendar({ events, changes: ['- Relate T-0001 and EV-0002 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '- Relate T-0001 and EV-0009 {kind: related; feed: outlook-calendar; event-date: 2026-10-20}',
    '- Add Ben Cole (P-0002) to the people involved in EV-0009 {feed: outlook-mail; received-datetime: 2026-10-11 09:00}'] });
  assert.equal(c.code, 0, c.out);
  assert.equal(c.warnings.length, 3, c.out);
  [/EV-0002 is not a meeting/, /names EV-0009/, /names EV-0009/].forEach((re, i) => assert.match(c.warnings[i], re));
});

test('check passes the prep fields and books lines where they belong, an archived block and a done Task among them', () => {
  const r = checkCalendar({
    events: [EV(1, 'organiser-email: cy@acme.example; prep: no'), EV(2, 'organiser-email: Ada@Acme.example', 'focus'), EV(3, 'organiser-email: ada@acme.example', 'personal')],
    archive: [EV(4, '', 'focus'), EV(5, '', 'focus')],
    tasks: ['- [ ] T-0001 Prepare {type: task; prep-estimate-duration: PT2H; prep-booked-duration: PT1H30M}', '- [ ] T-0002 Read it {type: task; prep-estimate-duration: PT7H30M}'],
    done: ['- [x] T-0003 Prepared {type: task; prep-estimate-duration: PT30M; prep-booked-duration: PT30M; done-date: 2026-10-01}'],
    rels: ['- T-0001 -> EV-0001 {kind: prepares}', '- EV-0002 -> T-0001 {kind: books}', '- EV-0004 -> T-0001 {kind: books}', '- EV-0005 -> T-0003 {kind: books}'],
  });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.errors, r.warnings], [[], []]);
});

test('check finds a prep field in the wrong place or shape, and a books line the calendar Run would not write', () => {
  const events = [EV(1), EV(2, '', 'focus'), EV(3, '', 'personal')], tasks = ['- [ ] T-0001 Write it {type: task}', '- [ ] T-0002 Read it {type: task}'];
  const has = (want, where, more) => {
    const r = checkCalendar({ events, tasks, ...more });
    assert.equal(r.code, where === 'errors' ? 1 : 0, r.out);
    assert.deepEqual([r.errors.length + r.warnings.length, r[where].length], [1, 1], r.out);
    assert.match(r[where][0], want);
    assert.doesNotMatch(r.out, /hush/i);
  };
  const ev = (...e) => ({ events: e }), task = meta => ({ tasks: [`- [ ] T-0001 Write it {type: task; ${meta}}`, tasks[1]] }), rels = (...l) => ({ rels: l });
  // on an Event
  has(/^CALENDAR\.md EV-0001: organiser-email is not an email address$/, 'warnings', ev(EV(1, 'organiser-email: Cy Dunn')));
  has(/^CALENDAR\.md EV-0001: prep is "yes", not one of no$/, 'warnings', ev(EV(1, 'prep: yes')));
  has(/^CALENDAR\.md EV-0002: prep goes only on a Meeting/, 'warnings', ev(EV(2, 'prep: no', 'focus')));
  has(/^CALENDAR-ARCHIVE\.md EV-0003: prep goes only on a Meeting/, 'warnings', { events: [], archive: [EV(3, 'prep: no', 'personal')] });
  has(/^CALENDAR\.md EV-0001: prep-estimate-duration goes only on an Item/, 'warnings', ev(EV(1, 'prep-estimate-duration: PT1H')));
  // on an Item
  has(/^TASKS\.md T-0001: organiser-email goes only on an Event/, 'warnings', task('organiser-email: cy@acme.example'));
  has(/^TASKS\.md T-0001: prep goes only on a Meeting/, 'warnings', task('prep: no'));
  has(/^TASKS\.md T-0001: prep-estimate-duration "2h" is not an ISO 8601 duration: write one such as PT30M, PT2H or PT7H30M$/, 'errors', task('prep-estimate-duration: 2h'));
  has(/^TASKS\.md T-0001: prep-booked-duration "P" is not an ISO 8601 duration/, 'errors', task('prep-estimate-duration: PT1H; prep-booked-duration: P'));
  has(/^TASKS\.md T-0001: prep-booked-duration without a prep-estimate-duration/, 'warnings', task('prep-booked-duration: PT1H'));
  // books
  const books = /books goes from a Focus block to a task, EV-#### -> T-####/;
  has(books, 'errors', rels('- T-0001 -> EV-0002 {kind: books}'));
  has(books, 'errors', rels('- EV-0002 ~ T-0001 {kind: books}'));
  has(books, 'errors', rels('- T-0001 -> T-0002 {kind: books}'));
  has(/EV-0001 is not a Focus block, and only a Focus block books time/, 'errors', rels('- EV-0001 -> T-0001 {kind: books}'));
  has(/EV-0003 is not a Focus block/, 'errors', rels('- EV-0003 -> T-0001 {kind: books}'));
  has(/T-0009 does not exist/, 'errors', rels('- EV-0002 -> T-0009 {kind: books}'));
  has(/T-0050 is in INBOX\.md: only a task in TASKS\.md or DONE\.md is booked/, 'errors', { rels: ['- EV-0002 -> T-0050 {kind: books}'], inbox: ['- [ ] T-0050 Proposed {type: task}'] });
  has(/is related, not books/, 'errors', rels('- EV-0002 -> EV-0001 {kind: books}'));
  has(/EV-0002 books more than one task/, 'errors', rels('- EV-0002 -> T-0001 {kind: books}', '- EV-0002 -> T-0002 {kind: books}'));
  has(/^INBOX\.md: "Relate EV-0002 and T-0001" can't be accepted: books is written by the calendar Run, never proposed$/, 'warnings', { changes: ['- Relate EV-0002 and T-0001 {kind: books; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: x'] });
});

test('check calls an empty calendar file and an Item still kept as a meeting errors, and a folder with no calendar files fine', () => {
  const d = beforeCalendar({ tasks: ['- [ ] T-0001 Sync {type: meeting; due-date: 2026-10-20}'] });
  let r = run(d, ['check']);
  assert.equal(r.json.errors.length, 1, r.out);
  assert.match(r.json.errors[0], /TASKS\.md T-0001: type: meeting .*run discern upgrade/);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('type: meeting', 'type: task'));
  assert.equal(run(d, ['check']).code, 0);
  ['CALENDAR.md', 'CALENDAR-ARCHIVE.md'].forEach(f => fs.writeFileSync(path.join(d, f), ''));
  r = run(d, ['check']);
  ['CALENDAR.md is empty', 'CALENDAR-ARCHIVE.md is empty'].forEach(m => assert.ok(r.json.errors.includes(m), r.out));
});

test('the docs, Skills, starter folder, evals and code have no Meeting type of Item, nor the settings and fields that went with it', () => {
  const files = shipped();
  ['AGENTS.md', 'FEED-SKILLS.md', 'README.md', 'tools/discern.mjs', 'tools/evals/README.md', 'new_discerny_repo/TASKS.md', '.claude/skills/discern-outlook-calendar/SKILL.md', 'ui/core.js']
    .forEach(f => assert.ok(files.includes(f), f));
  const found = files.flatMap(f => fs.readFileSync(path.join(REPO, f), 'utf8').split(/\r?\n/)
    // The helper names the old type and the old command only to refuse them.
    .filter(l => !(f === 'tools/discern.mjs' && /errors\.push\(.*an older Format kept a meeting|^CMD\.meetings = \(\) => fail\(/.test(l)))
    .filter(l => /\btype: "?meeting\b|"type": "meeting"|\bdiscern(\.mjs)? meetings\b|meeting-subject|surface-only-if-tracked/i.test(l)).map(l => `${f}: ${l.trim().slice(0, 120)}`));
  assert.deepEqual(found, []);
});

test('the docs, Skill and evals leave prep to the page: no prep proposal, prep feed key or "no prep needed" ignore, and books never proposed', () => {
  const files = shipped().filter(f => /\.(md|json)$/.test(f) && !/^tools\/evals\/fixtures\//.test(f));
  ['AGENTS.md', 'FEED-SKILLS.md', 'README.md', '.claude/skills/discern-outlook-calendar/SKILL.md', 'tools/evals/README.md', 'tools/evals/outlook-calendar.basic.expected.json']
    .forEach(f => assert.ok(files.includes(f), f));
  const old = /suffix: "prep"|such as `prep`|Decide pass A|\*\*A, prep|Passes E, A|proposes prep|prep tasks and unanswered|prep (task )?proposals? (for|due)|one prep task proposal|\ba prep (item|draft)\b|no prep needed|"kind": "prepares"` for a prep|\*\*Prep:\*\*/i;
  const found = files.flatMap(f => fs.readFileSync(path.join(REPO, f), 'utf8').split(/\r?\n/).filter(l => old.test(l)).map(l => `${f}: ${l.trim().slice(0, 120)}`));
  assert.deepEqual(found, []);
  const doc = f => fs.readFileSync(path.join(REPO, f), 'utf8');
  // What a Run reports about prep, and what fills the organiser, are named where the Skill reads them.
  ['booked', 'prep_due', 'prep_unmatched', 'organiser-email'].forEach(k => assert.ok(doc('FEED-SKILLS.md').includes('`' + k + '`'), k));
  ['prep-estimate-duration', 'prep-booked-duration', 'organiser-email', 'prep: no', '{kind: books}'].forEach(k => assert.ok(doc('AGENTS.md').includes(k), k));
  assert.ok(/PREP T-####/.test(doc('.claude/skills/discern-outlook-calendar/SKILL.md')));
});

test('every helper command the docs and Skills name is one the helper has', () => {
  const known = [...fs.readFileSync(CLI, 'utf8').matchAll(/^CMD(?:\.(\w+)|\['([\w-]+)'\]) = /gm)].map(m => m[1] || m[2]).filter(c => c !== 'meetings');
  assert.ok(known.includes('events') && known.length > 15, known.join(', '));
  const named = shipped().filter(f => f.endsWith('.md')).flatMap(f => [...fs.readFileSync(path.join(REPO, f), 'utf8')
    .matchAll(/`(?:node tools\/discern\.mjs|discern) ([a-z][a-z-]*)/g)].map(m => [f, m[1]]));
  assert.ok(named.length > 50);
  assert.deepEqual(named.filter(([, c]) => !known.includes(c)), []);
});

test('discern-preptime reads only the files, never the calendar, passes each Comment as one quoted argument, and has an eval with a fixture', () => {
  const doc = f => fs.readFileSync(path.join(REPO, f), 'utf8');
  const skill = doc('.claude/skills/discern-preptime/SKILL.md');
  assert.match(skill, /^---\r?\nname: discern-preptime\r?\ndescription: .+\r?\n---/);
  // It calls no connector: no tool name at all, so none that could write to a calendar.
  assert.deepEqual(skill.match(/\b(outlook|gcal|graph)_\w+|\b\w+_(events?|calendar)\b|\bmcp__\w+/gi) || [], []);
  assert.match(skill, /read-only/i);
  assert.match(skill, /never .*Outlook/i);
  ['`discern preptime`', '`calendar_read`', '`calendar_read_today`', '`changed`', '`comment`', '--author agent', '`CALENDAR.md`'].forEach(k => assert.ok(skill.includes(k), k));
  // The Comment goes in as one argument the shell leaves alone; the helper offers no ready-made command to paste.
  assert.ok(skill.includes("`'\\''`"), 'POSIX single quotes');
  assert.match(skill, /here-string/);
  assert.doesNotMatch(skill, /`command`/);
  // Only on request: no refresh runs it.
  assert.doesNotMatch(doc('.claude/skills/discern-refresh/SKILL.md'), /preptime/);
  assert.ok(JSON.parse(doc('tools/evals/fixtures/preptime/basic/scenario.json')).now);
  const expected = JSON.parse(doc('tools/evals/preptime.basic.expected.json'));
  assert.equal(expected.scenario, 'fixtures/preptime/basic');
  const ids = [...new Set(expected.expect.map(e => e.eval).filter(e => e !== '-'))];
  assert.ok(ids.length >= 3, ids.join());
  ids.forEach(id => assert.match(doc('tools/evals/README.md'), new RegExp(`\\| ${id} \\| \`fixtures/preptime/basic\``), id));
  assert.match(doc('README.md'), /\| `discern-preptime` \|/);
});
