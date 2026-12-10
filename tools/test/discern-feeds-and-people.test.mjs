// Tests for tools/discern.mjs: the Feeds and people Migrations, and old names after them. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-feeds-and-people.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  committed, folder, run, read, snapshot, event, mine, calendar, block, draft, script, dismissed, m,
  FEEDS_SCRIPT, migrateFeeds, NEW_FEEDS, beforeFeeds, RENAMED_FEED_KEYS, PEOPLE_SCRIPT, migratePeople,
  OLD_PEOPLE, beforePeople, afterPeople, checked,
} from './discern-setup.mjs';

test('the Feeds Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(FEEDS_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the Feeds Migration previews and changes nothing; --write makes SOURCES.md FEEDS.md, renaming every key that holds a time or a duration; again, it changes nothing', () => {
  const d = beforeFeeds(), before = snapshot(d), p = migrateFeeds(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^Would change:\nSOURCES\.md\n  renamed FEEDS\.md\n/);
  assert.match(p.stdout, /watermark → read-till-utc/);
  assert.deepEqual(snapshot(d), before);
  const w = migrateFeeds(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.equal(fs.existsSync(path.join(d, 'SOURCES.md')), false);
  assert.deepEqual(read(d, 'FEEDS.md').split('\n'), NEW_FEEDS);
  const after = snapshot(d), again = migrateFeeds(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('the Feeds Migration renames source-key and source on waiting Proposals, change lines and Dismisses, and the files that name SOURCES.md; check passes after', () => {
  const d = beforeFeeds(), w = migrateFeeds(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const inbox = read(d, 'INBOX.md');
  assert.match(inbox, /^- \[ \] T-0900 .*; interaction: message; feed: outlook-mail\}$/m);
  assert.match(inbox, /^  - feed-key: mail\|Sampling plan$/m);
  assert.match(inbox, /^- Relate T-0900 and T-0007 \{kind: related; feed: outlook-mail; received-datetime: 2026-10-11 09:00\}$/m);
  assert.match(inbox, /^  - description: Mentions source: outlook-mail and FEEDS\.md in passing\.$/m, 'free text keeps its words but names the file as it now is');
  assert.match(inbox, /discern-\* feed skills/);
  assert.match(read(d, 'DISMISSED.md'), /^- mail\|Toy fair preview \{feed: outlook-mail; received-datetime: 2026-10-11 09:14; dismissed-date: 2026-10-11; reason: not actionable\}$/m);
  for (const f of ['TASKS.md', 'INBOX.md', 'DONE.md', 'DISMISSED.md', 'IGNORED.md', 'FEEDS.md']) {
    assert.doesNotMatch(read(d, f).split('\n').filter(l => !l.startsWith('  - description:')).join('\n'), /source|watermark|checked-through/i, f);
  }
  // check reads the app's Format, which the Migration after this one brings the folder up to
  migratePeople(d, '--write');
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
});

test('the Feeds Migration keeps each file\'s line endings', () => {
  const d = beforeFeeds('\r\n'), w = migrateFeeds(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  for (const f of ['FEEDS.md', 'INBOX.md', 'DISMISSED.md']) assert.doesNotMatch(read(d, f), /[^\r]\n/, f);
  assert.deepEqual(read(d, 'FEEDS.md').split('\r\n'), NEW_FEEDS);
});

test('the Feeds Migration refuses a folder with both SOURCES.md and FEEDS.md, and changes nothing', () => {
  const d = beforeFeeds();
  fs.writeFileSync(path.join(d, 'FEEDS.md'), NEW_FEEDS.join('\n'));
  const before = snapshot(d), r = migrateFeeds(d, '--write');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /both SOURCES\.md and FEEDS\.md/);
  assert.deepEqual(snapshot(d), before);
});

test('an Upgrade of the Example as committed leaves no SOURCES.md, source-key, source field or old FEEDS.md key, and check passes', () => {
  const d = folder();
  assert.equal(fs.existsSync(path.join(d, 'SOURCES.md')), false);
  assert.match(read(d, 'FEEDS.md'), /^- read-till-utc: /m);
  for (const f of fs.readdirSync(d).filter(f => f.endsWith('.md') && f !== 'README.md')) {
    assert.doesNotMatch(read(d, f), /^  - source-key:|[{;] ?source:|^- (watermark|waiting-checked-through|last-run|split|gap|overlap|lookahead|waiting-min-age|waiting-max-age):/m, f);
  }
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
});

test('commit refuses each old FEEDS.md key with exit 1, naming its new name, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  for (const [old, now] of RENAMED_FEED_KEYS) {
    const r = run(d, ['commit', 'outlook-mail', `${old}=2026-10-12T15:00:00Z`]);
    assert.equal(r.code, 1, `${old}: ${r.out}`);
    assert.match(r.json.error, new RegExp(`${old} is an old name, not read: write ${now}`), old);
  }
  assert.deepEqual(snapshot(d), before);
});

test('state reads a stream feed\'s Read-till only from read-till-utc: a block with only watermark has none', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'FEEDS.md'), read(d, 'FEEDS.md').replace(/^- read-till-utc:/m, '- watermark:'));
  const r = run(d, ['state', 'outlook-mail']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.json.next, /has no read-till-utc[^]*discern commit outlook-mail read-till-utc=<ISO time>/);
  assert.equal(r.json.feed, 'outlook-mail');
});

test('check reports each old FEEDS.md key, SOURCES.md, a source-key line and a source field as an error, naming the new name', () => {
  for (const [old, now] of RENAMED_FEED_KEYS) {
    const d = folder();
    fs.appendFileSync(path.join(d, 'FEEDS.md'), `- ${old}: x\n`);
    const c = run(d, ['check']);
    assert.equal(c.code, 1, old);
    assert.ok(c.json.errors.some(e => e.includes(`${old} is the name an older Format gave ${now}`)), `${old}: ${c.json.errors}`);
  }
  const planted = [
    [d => fs.copyFileSync(path.join(d, 'FEEDS.md'), path.join(d, 'SOURCES.md')), /^SOURCES\.md is the name an older Format gave FEEDS\.md/],
    [d => fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('  - feed-key: ', '  - source-key: ')), /TASKS\.md T-\d+: a source-key: line is the name an older Format gave feed-key/],
    [d => fs.writeFileSync(path.join(d, 'INBOX.md'), read(d, 'INBOX.md').replace(/^(- \[ \] T-\d+ .*)\}$/m, '$1; source: outlook-mail}')), /INBOX\.md T-\d+: source is the name an older Format gave feed/],
    [d => fs.writeFileSync(path.join(d, 'INBOX.md'), read(d, 'INBOX.md').replace(/^(- Relate .*)feed: /m, '$1source: ')), /INBOX\.md ## Changes: "Relate [^"]*" has source:, the name an older Format gave feed/],
    [d => fs.appendFileSync(path.join(d, 'DISMISSED.md'), '- mail|Old one {source: outlook-mail; dismissed-date: 2026-10-12; reason: not mine}\n'), /DISMISSED\.md: "mail\|Old one" has source:, the name an older Format gave feed/],
  ];
  for (const [plant, said] of planted) {
    const d = folder();
    plant(d);
    const c = run(d, ['check']);
    assert.equal(c.code, 1, String(said));
    assert.ok(c.json.errors.some(e => said.test(e)), `${said}: ${c.json.errors}`);
  }
});

test('add writes feed on each Proposal and propose on each change line, and commit names the feed it wrote', () => {
  const d = folder();
  const a = run(d, ['add', 'outlook-mail'], [draft()]);
  assert.equal(a.code, 0, a.out);
  assert.match(read(d, 'INBOX.md'), new RegExp(`^- \\[ \\] ${a.json.added[0].id} .*; feed: outlook-mail\\}$`, 'm'));
  const c = run(d, ['commit', 'outlook-mail', 'last-result=fetched 0']);
  assert.equal(c.code, 0, c.out);
  assert.equal(c.json.feed, 'outlook-mail');
});

test('the people Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(PEOPLE_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the people Migration gives who to waiting-on and people-involved on a waiting Item, to raised-by on a message, and to people-involved otherwise', () => {
  const r = afterPeople({
    tasks: ['- [ ] T-0001 Plain {type: task; who: Ben Cole; tags: A; urgency: soon}', '- [ ] T-0002 Waits {type: task; who: Ben Cole; urgency: soon; status: waiting}', '- [ ] T-0003 No one {type: task; urgency: soon}',
      '- [ ] T-0004 Nobody yet {type: task; who: Unassigned; urgency: soon}', '- [ ] T-0005 Waits for nobody yet {type: task; who: Unassigned; status: waiting}', '- [ ] T-0006 Two {who: Ben Cole, Cy Dunn}'],
    inbox: ['- [ ] T-0010 Asked {type: task; who: Ben Cole; interaction: message; feed: teams-chat}', '- [ ] T-0011 Sent {type: task; who: Cy Dunn; status: waiting; interaction: reply; feed: outlook-mail}',
      '- [ ] T-0012 Transcript {type: task; who: Di Eves; interaction: linked; feed: teams-transcripts}', '- [ ] T-0013 Prep {type: task; who: Di Eves; interaction: none; feed: outlook-calendar}'],
    done: ['- [x] T-0020 Was {type: task; who: Cy Dunn; urgency: soon; done-date: 2026-10-01}'],
  });
  assert.deepEqual(r.tasks, ['- [ ] T-0001 Plain {type: task; people-involved: Ben Cole; tags: A; urgency: soon}', '- [ ] T-0002 Waits {type: task; people-involved: Ben Cole; waiting-on: Ben Cole; urgency: soon; status: waiting}',
    '- [ ] T-0003 No one {type: task; urgency: soon}', '- [ ] T-0004 Nobody yet {type: task; urgency: soon}', '- [ ] T-0005 Waits for nobody yet {type: task; waiting-on: Unassigned; status: waiting}', '- [ ] T-0006 Two {people-involved: Ben Cole, Cy Dunn}']);
  assert.deepEqual(r.inbox, ['- [ ] T-0010 Asked {type: task; raised-by: Ben Cole; interaction: message; feed: teams-chat}',
    '- [ ] T-0011 Sent {type: task; people-involved: Cy Dunn; waiting-on: Cy Dunn; status: waiting; interaction: reply; feed: outlook-mail}',
    '- [ ] T-0012 Transcript {type: task; people-involved: Di Eves; interaction: linked; feed: teams-transcripts}', '- [ ] T-0013 Prep {type: task; raised-by: Di Eves; interaction: none; feed: outlook-calendar}']);
  assert.deepEqual(r.done, ['- [x] T-0020 Was {type: task; people-involved: Cy Dunn; urgency: soon; done-date: 2026-10-01}']);
});

test('the people Migration makes who-proposed the baseline of raised-by, so a who the user changed in the Inbox still counts', () => {
  const r = afterPeople({ inbox: ['- [ ] T-0010 Changed {type: task; who: Cy Dunn; who-proposed: Ben Cole; interaction: none}', '- [ ] T-0011 Named {type: task; who: Cy Dunn; who-proposed: -; interaction: none}',
    '- [ ] T-0012 Cleared {type: task; who-proposed: Ben Cole; interaction: none}', '- [ ] T-0013 Waits {type: task; who: Cy Dunn; who-proposed: Ben Cole; status: waiting; interaction: none}'] });
  assert.deepEqual(r.inbox, ['- [ ] T-0010 Changed {type: task; raised-by: Cy Dunn; raised-by-proposed: Ben Cole; interaction: none}', '- [ ] T-0011 Named {type: task; raised-by: Cy Dunn; raised-by-proposed: -; interaction: none}',
    '- [ ] T-0012 Cleared {type: task; raised-by-proposed: Ben Cole; interaction: none}', '- [ ] T-0013 Waits {type: task; raised-by: Cy Dunn; waiting-on: Cy Dunn; raised-by-proposed: Ben Cole; status: waiting; interaction: none}']);
});

test('the people Migration moves involves lines into people-involved, and a change waiting to relate a Person becomes one to add them', () => {
  const r = afterPeople({
    tasks: ['- [ ] T-0001 Plain {type: task; who: Ben Cole; urgency: soon}', '- [ ] T-0002 No one {type: task; urgency: soon; status: in progress}', '- [ ] T-0003 Bare'],
    inbox: ['- [ ] T-0010 Asked {type: task; who: Ben Cole; interaction: message}'],
    rels: ['- T-0001 -> P-0003 {kind: involves}', '- T-0001 -> P-0002 {kind: involves}', '- T-0002 -> P-0004 {kind: involves}', '- T-0003 -> P-0004 {kind: involves}', '- T-0010 -> P-0002 {kind: involves}', '- T-0010 -> P-0004 {kind: involves}',
      '- T-0001 ~ T-0002 {kind: related}', '- T-0077 -> P-0002 {kind: involves}'],
    changes: ['- Relate T-0002 and P-0002 {kind: involves; feed: teams-chat; received-datetime: 2026-10-11 09:00}', '  - why: Named in the thread.', '- Relate P-0003 and T-0010 {kind: involves; feed: teams-chat; event-date: 2026-10-11}', '  - why: There too.',
      '- Relate T-0001 and T-0003 {kind: related; feed: teams-chat; received-datetime: 2026-10-11 09:00}', '  - why: Same.', '- New person Eli Fox {email: e@x.example; items: T-0002; feed: teams-chat; received-datetime: 2026-10-11 09:00}', '  - why: Wrote.'],
  });
  assert.deepEqual(r.tasks, ['- [ ] T-0001 Plain {type: task; people-involved: Ben Cole, Cy Dunn; urgency: soon}', '- [ ] T-0002 No one {type: task; people-involved: Di Eves; urgency: soon; status: in progress}', '- [ ] T-0003 Bare {people-involved: Di Eves}']);
  assert.deepEqual(r.inbox, ['- [ ] T-0010 Asked {type: task; raised-by: Ben Cole; people-involved: Di Eves; interaction: message}',
    '- Add Ben Cole (P-0002) to the people involved in T-0002 {feed: teams-chat; received-datetime: 2026-10-11 09:00}', '- Add Cy Dunn (P-0003) to the people involved in T-0010 {feed: teams-chat; event-date: 2026-10-11}',
    '- Relate T-0001 and T-0003 {kind: related; feed: teams-chat; received-datetime: 2026-10-11 09:00}', '- New person Eli Fox {email: e@x.example; items: T-0002; feed: teams-chat; received-datetime: 2026-10-11 09:00}']);
  assert.deepEqual(r.rels, ['- T-0001 ~ T-0002 {kind: related}', '- T-0077 -> P-0002 {kind: involves}']);
  assert.match(r.out, /For you to put right:\n {2}RELATIONSHIPS\.md relates T-0077 and P-0002, but T-0077 isn't in the folder/);
});

test('the people Migration renames the field a Comment changed; one still to acknowledge reads as a Skill would now make it, so its Undo takes back only who it added', () => {
  const c = (from, to, ack) => `  - comment: {added-datetime: 2026-10-11 09:00; author: discern-teams; changed: who;${from ? ` from: ${from};` : ''} to: ${to}; acknowledged: ${ack}}`;
  const r = afterPeople({ tasks: ['- [ ] T-0001 Moved on {type: task; who: Cy Dunn; urgency: soon}', c('Ben Cole', 'Cy Dunn', 'no'), '    Cy has it now.', '- [ ] T-0002 Waits {type: task; who: Cy Dunn; status: waiting}', c('Ben Cole', 'Cy Dunn', 'no'), '    Cy has it now.',
    '- [ ] T-0003 Settled {type: task; who: Cy Dunn}', c('Ben Cole', 'Cy Dunn', '2026-10-12 10:00'), '    Cy has it now.', '- [ ] T-0004 Changed since {type: task; who: Di Eves}', c('Ben Cole', 'Cy Dunn', 'no'), '    Cy has it now.',
    '- [ ] T-0005 From no one {type: task; who: Cy Dunn}', c('', 'Cy Dunn', 'no'), '    Cy has it now.'] });
  const n = (field, from, to, ack) => `  - comment: {added-datetime: 2026-10-11 09:00; author: discern-teams; changed: ${field};${from ? ` from: ${from};` : ''} to: ${to}; acknowledged: ${ack}}`;
  assert.deepEqual(r.tasks, ['- [ ] T-0001 Moved on {type: task; people-involved: Ben Cole, Cy Dunn; urgency: soon}', n('people-involved', 'Ben Cole', 'Ben Cole, Cy Dunn', 'no'),
    '- [ ] T-0002 Waits {type: task; people-involved: Ben Cole; waiting-on: Cy Dunn; status: waiting}', n('waiting-on', 'Ben Cole', 'Cy Dunn', 'no'),
    '- [ ] T-0003 Settled {type: task; people-involved: Cy Dunn}', n('people-involved', 'Ben Cole', 'Cy Dunn', '2026-10-12 10:00'),
    '- [ ] T-0004 Changed since {type: task; people-involved: Di Eves}', n('people-involved', 'Di Eves', 'Di Eves, Cy Dunn', 'no'),
    '- [ ] T-0005 From no one {type: task; people-involved: Cy Dunn}', n('people-involved', '', 'Cy Dunn', 'no')]);
});

test('the people Migration previews and changes nothing; --write rewords the headers and keeps line endings; again, it changes nothing and still reports what is left', () => {
  const x = { tasks: ['- [ ] T-0001 Waits for someone {type: task; status: waiting}', '- [ ] T-0002 Plain {type: task; who: Ben Cole}'], rels: ['- T-0002 -> P-0003 {kind: involves}'], eol: '\r\n' };
  const d = beforePeople(x), before = snapshot(d), p = migratePeople(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^Would change:\nTASKS\.md\n/);
  assert.deepEqual(snapshot(d), before);
  const w = migratePeople(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  for (const f of fs.readdirSync(d)) assert.doesNotMatch(read(d, f), /[^\r]\n/, f);
  assert.match(read(d, 'INBOX.md').replace(/\r/g, ''), / {5}Relationship, someone involved in an Item, a new person, a new email address or a Priority person,\n {5}which the user answers Yes or No\. -->/);
  assert.match(read(d, 'PEOPLE.md'), /must match `raised-by`, `people-involved` and `waiting-on` on Items, and has no comma\. -->/);
  assert.match(read(d, 'RELATIONSHIPS.md'), /\(concerns, owns, uses\)/);
  const after = snapshot(d), again = migratePeople(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Nothing to change/);
  assert.match(again.stdout, /T-0001 in TASKS\.md is waiting but names no one: set its waiting-on/);
  assert.deepEqual(snapshot(d), after);
});

test('the people Migration refuses a Person whose name has a comma, saying which, and changes nothing', () => {
  const people = OLD_PEOPLE.map(l => l.replace('Ben Cole', 'Cole, Ben'));
  for (const x of [{ tasks: ['- [ ] T-0001 Plain {type: task; who: Cole, Ben}'] }, { tasks: ['- [ ] T-0001 Plain {type: task}'], rels: ['- T-0001 -> P-0002 {kind: involves}'] }]) {
    const d = beforePeople({ ...x, people }), before = snapshot(d), r = migratePeople(d, '--write');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /"Cole, Ben"/);
    assert.deepEqual(snapshot(d), before);
  }
  assert.equal(migratePeople(beforePeople({ tasks: ['- [ ] T-0001 Plain {type: task; who: Cy Dunn}'], people }), '--write').status, 0, 'a name no Item uses is left for check to warn about');
});

test('an Upgrade of the Example as committed leaves no who and no involves Relationship, and check passes', () => {
  const d = folder();
  for (const f of ['TASKS.md', 'INBOX.md', 'DONE.md', 'RELATIONSHIPS.md']) assert.doesNotMatch(read(d, f), /[{;] ?who(-proposed)?:|kind: involves|\(involves/, f);
  assert.match(read(d, 'TASKS.md'), /^- \[ \] T-0007 .*; people-involved: Desmond Achebe, Tomasz Kowalczyk; waiting-on: Desmond Achebe; /m);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
});

