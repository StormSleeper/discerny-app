// Tests for tools/discern.mjs: Dismisses, change Proposals, field changes and Priority person Proposals. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-inbox.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO, folder, run, read, snapshot, event, mine, calendar, tracked, block, draft, app, script, migrate, raw,
  dismissed, dismissedKeys, withHead, DISMISS_SCRIPT, OLD_HEADS, dismissesIgnored, migrateDismiss, rel,
  newPerson, newEmail, noChanges, changeLines, CHANGES_SCRIPT, OLD_HEADS_2, NEW_HEADS_2, migrateChanges,
  DESCRIPTIONS_SCRIPT, migrateNotes, notesFolder, prio, PRIORITY_SCRIPT, migratePriority, LOG, m, report,
  checked, EV,
} from './discern-setup.mjs';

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

test('the Dismiss Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(DISMISS_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the Dismiss Migration previews and changes nothing; --write removes past Dismisses, creates DISMISSED.md and rewords the headers; again, it changes nothing', () => {
  const d = folder(), keep = dismissesIgnored(d), before = snapshot(d);
  const p = migrateDismiss(d);
  assert.equal(p.status, 0, p.stderr);
  assert.deepEqual(snapshot(d), before);
  for (const said of ['IGNORED.md', 'removes the Dismiss mail|Toy Industry Weekly', 'not mine (T-0011)', 'duplicate (T-0012)', 'already handled (T-0013)', 'dismissed (T-0014)', 'INBOX.md', 'SOURCES.md', 'DISMISSED.md'])
    assert.ok(p.stdout.includes(said), `preview lacks "${said}":\n${p.stdout}`);
  assert.doesNotMatch(p.stdout, /Weekly digest|Bake-off|deleted by user/);
  const w = migrateDismiss(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  // The starter's headers have changed since, so these are the ones the Migration writes.
  const ignoredHead = '<!-- One line per source key never to be proposed again, ignored by a source skill or deleted by the user: ref | YYYY-MM-DD | reason. Parse from the right (the source key may contain " | "). A Proposal the user dismisses goes in DISMISSED.md instead. -->';
  assert.deepEqual(read(d, 'IGNORED.md').split('\n'), ['# Ignored', ignoredHead, '', ...keep, '']);
  assert.match(read(d, 'DISMISSED.md'), /^# Dismissed\n<!-- One line per source key of a Proposal the user dismissed, kept until its source can no longer read the message again: [^\n]* -->\n$/);
  assert.equal(read(d, 'SOURCES.md').split('\n')[1], OLD_HEADS['SOURCES.md'].replace('Times are UTC (ISO 8601); durations are ISO 8601 (PT2H, P1D).',
    'Times here are UTC (ISO 8601, `2026-10-15T15:05:41Z`), unlike the other files, which use local time in `timezone` (`YYYY-MM-DD HH:MM`). Durations are ISO 8601 (PT2H, P1D).'));
  assert.match(read(d, 'INBOX.md'), /Dismiss remembers its message in DISMISSED\.md\. -->\r\n/);
  assert.doesNotMatch(read(d, 'INBOX.md'), /[^\r]\n/);
  const after = snapshot(d), again = migrateDismiss(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), after);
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

test('check warns about a line under "## Changes" it cannot read, or a Relationship naming an ID that is gone', () => {
  const d = folder();
  fs.appendFileSync(path.join(d, 'INBOX.md'), '\n## Changes\n- Rename T-0012 {feed: outlook-mail}\n- Relate T-0012 and T-0999 {kind: related; feed: outlook-mail}\n  - why: x\n');
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.ok(c.json.warnings.some(w => /unrecognised line "- Rename T-0012/.test(w)), c.out);
  assert.ok(c.json.warnings.some(w => /names T-0999, which does not exist/.test(w)), c.out);
  assert.ok(!c.json.warnings.some(w => /T-0030: unrecognised/.test(w)), 'the Changes are not taken for lines of the last Item');
});

test('the change Proposals Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(CHANGES_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the change Proposals Migration previews and changes nothing; --write rewords the INBOX.md and IGNORED.md headers, keeping line endings; again, it changes nothing', () => {
  const d = folder();
  for (const f of Object.keys(OLD_HEADS_2)) fs.writeFileSync(path.join(d, f), withHead(read(d, f).replace(/\r\n/g, '\n'), OLD_HEADS_2[f]).replace(/\n/g, f === 'INBOX.md' ? '\r\n' : '\n'));
  const before = snapshot(d), p = migrateChanges(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /Would change:\nINBOX\.md\n  header comment reworded\nIGNORED\.md\n  header comment reworded/);
  assert.deepEqual(snapshot(d), before);
  const w = migrateChanges(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  for (const f of Object.keys(OLD_HEADS_2)) assert.equal(read(d, f).replace(/\r\n/g, '\n').split('\n')[1], NEW_HEADS_2[f]);
  assert.doesNotMatch(read(d, 'INBOX.md'), /[^\r]\n/);
  assert.doesNotMatch(read(d, 'IGNORED.md'), /\r/);
  const after = snapshot(d), again = migrateChanges(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('the Descriptions Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(DESCRIPTIONS_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the Descriptions Migration previews and changes nothing; --write makes notes a Description and Comments, keeping line endings; again, nothing', () => {
  const d = notesFolder(), before = snapshot(d), p = migrateNotes(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^The user is P-0001, Imogen Hartley \(found by the note saying so\)\.\nWould change:/);
  assert.match(p.stdout, /T-0001: the first note becomes the Description; 1 more note becomes a Comment by agent; 2 runs of my: lines become Comments by user/);
  assert.match(p.stdout, /T-0002: the note of when the calendar found it cancelled becomes a Comment by calendar/);
  assert.match(p.stdout, /PRJ-0001 Fable Range: 2 notes become the Description/);
  assert.match(p.stdout, /apply_task_updates goes/);
  assert.deepEqual(snapshot(d), before);
  const w = migrateNotes(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.equal(read(d, 'TASKS.md'), ['# Tasks', '<!-- next-id: 4 -->', '',
    '- [ ] T-0001 Close the CAPA {ty:Task; who:Meera Ilangovan; urg:week; p:1}',
    '  - src: Email "CAPA" from Meera (10 Aug)',
    '  - description: Two returns reported.',
    '  - link: [CAPA log](https://example.test/capa)',
    '  - ref: mail|CAPA',
    '  - comment: {author: agent}', '    The effectiveness check is left.',
    '  - comment: {author: user}', '    Ask Meera about the fixture.', '    And the new jaw.',
    '  - comment: {author: user}', '    Then tell Lena.',
    '  - [x] Root cause signed off',
    '- [ ] T-0002 Cancelled: Weekly QA sync {ty:Meeting; urg:week; p:2; due:2026-10-15 09:00}',
    '  - src: Calendar "Weekly QA sync" organised by Meera',
    '  - ref: cal|2026-10-15|weekly qa sync',
    '  - comment: {added-datetime: 2026-10-12 17:00; author: calendar}', '    Found cancelled.',
    '- [ ] T-0003 Ask P-0001 and P-0004 about it {ty:Task; urg:later; p:3}',
    '  - src: Teams',
    ''].join('\r\n'));
  assert.match(read(d, 'PEOPLE.md'), /- Imogen Hartley \{id:P-0001; title:Head of QA\}\n  - description: Head of QA\.\n- Meera Ilangovan \{id:P-0003; mgr:Imogen Hartley\}\n  - description: Leads EN 71 testing\.\n    Owns the app\.\n  - hist: 2026-07-08/);
  assert.match(read(d, 'PROJECTS.md'), /\{id:PRJ-0001; type:Project; st:Active\}\n  - description: Eleven puppets\.\n    Go\/no-go 28 Oct\.\n  - link: \[Site\]/);
  assert.doesNotMatch(read(d, 'SOURCES.md'), /apply_task_updates/);
  assert.match(read(d, 'RELATIONSHIPS.md'), /- P-0004 -> SYS-0001 \| owns/);
  const after = snapshot(d), again = migrateNotes(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('the Descriptions Migration makes the user P-0001 by swapping IDs in every file, free text included', () => {
  const d = notesFolder('P-0004'), w = migrateNotes(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.match(w.stdout, /The user is P-0004, Tomasz Kowalczyk \(found by the note saying so\): P-0004 and P-0001 swap IDs/);
  const people = read(d, 'PEOPLE.md');
  assert.match(people, /- Imogen Hartley \{id:P-0004; title:Head of QA\}\n  - description: Supplier quality\./);
  assert.match(people, /- Tomasz Kowalczyk \{id:P-0001; mgr:Imogen Hartley\}\n  - description: Head of QA\./);
  assert.match(people, /<!-- next-id: 5 -->/);
  assert.match(read(d, 'RELATIONSHIPS.md'), /- P-0001 -> SYS-0001 \| owns\n- T-0003 -> P-0004 \| involves/);
  assert.match(read(d, 'SOURCES.md'), /- priority_people: P-0001, P-0003/);
  assert.match(read(d, 'ASK-AGENT.md'), /- P-0001 \| 2026-10-11 09:00 \| Ask P-0004 whether this is me/);
  assert.match(read(d, 'TASKS.md'), /T-0003 Ask P-0004 and P-0001 about it/);
  assert.match(read(d, 'drafts/T-0003-ask.md'), /Hi P-0001 \(not P-00041\),/);
  // The sentence is gone, so a second run finds no one, says so, and swaps nothing back.
  const after = snapshot(d), again = migrateNotes(d, '--write');
  assert.match(again.stdout, /No Person's note says they are the user of Discerny, so the user stays as P-0001 \(Tomasz Kowalczyk\)/);
  assert.deepEqual(snapshot(d), after);
});

test('with no Person saying so, the Descriptions Migration leaves the IDs alone; --user and --new-user then make the user P-0001', () => {
  const d = notesFolder('none'), w = migrateNotes(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.match(w.stdout, /No Person's note says they are the user of Discerny, so the user stays as P-0001 \(Imogen Hartley\): INSTRUCTIONS\.md asks/);
  assert.match(read(d, 'PEOPLE.md'), /- Imogen Hartley \{id:P-0001; title:Head of QA\}/);
  assert.equal(migrateNotes(d, '--user', 'P-0099').status, 1);
  const u = migrateNotes(d, '--user', 'P-0003', '--write');
  assert.equal(u.status, 0, u.stderr);
  assert.match(read(d, 'PEOPLE.md'), /- Meera Ilangovan \{id:P-0001; mgr:Imogen Hartley\}/);
  assert.match(read(d, 'SOURCES.md'), /- priority_people: P-0004, P-0001/);

  const n = notesFolder('none'), before = snapshot(n), p = migrateNotes(n, '--new-user', 'Sam Ng');
  assert.match(p.stdout, /The user is P-0005, Sam Ng \(made with --new-user\): P-0005 and P-0001 swap IDs/);
  assert.deepEqual(snapshot(n), before);
  assert.equal(migrateNotes(n, '--new-user', 'Sam Ng', '--write').status, 0);
  const people = read(n, 'PEOPLE.md');
  assert.match(people, /<!-- next-id: 6 -->\n\n## Me\n- Sam Ng \{id:P-0001\}\n\n## QA\n- Imogen Hartley \{id:P-0005; title:Head of QA\}/);
  assert.match(read(n, 'RELATIONSHIPS.md'), /- T-0003 -> P-0005 \| involves/);
  assert.equal(migrateNotes(n, '--new-user', 'sam ng', '--write').status, 1);
});

test('upgrade stops at the Descriptions Migration\'s instructions, which are required, and --done records it', () => {
  const d = notesFolder();
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), '# Discerny data folder\n\n<!-- format: 0.3.0.2 -->\n');
  const pending = run(d, ['upgrade']).json.pending, me = pending.find(m => path.join(REPO, 'migrations', m.version, 'migrate.mjs') === DESCRIPTIONS_SCRIPT);
  assert.equal(me.instructions, 'required');
  let w = run(d, ['upgrade', '--write']);
  while (w.code === 2 && w.json.stopped !== me.version) { run(d, ['upgrade', '--done', w.json.stopped]); w = run(d, ['upgrade', '--write']); }
  assert.equal(w.code, 2, w.out);
  assert.match(w.json.next, /INSTRUCTIONS\.md with the user, then run: discern upgrade --done/);
  assert.match(read(d, 'TASKS.md'), /  - description: Two returns reported\./);
  assert.equal(run(d, ['upgrade', '--done', me.version]).code, 0);
  fs.readdirSync(path.dirname(d)).filter(n => n.startsWith(path.basename(d) + '.backup-')).forEach(n => fs.rmSync(path.join(path.dirname(d), n), { recursive: true, force: true }));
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
  assert.match(m.action, /discern change T-0012 --author teams --sender "Kwame Mensah" --field <due-date, due-time, status, waiting-on or people-involved> --to "<the new value>"/);
  assert.match(m.action, /discern comment T-0012 --author teams --to-acknowledge --suggests done --sender "Kwame Mensah"/);
  assert.doesNotMatch(m.action, /in the report/);
});

test('check warns about a Comment that changed a field no Skill changes, or suggests anything but done', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/(T-0012 [^\n]*\n)/, '$1  - comment: {added-datetime: 2026-10-12 09:00; author: email; acknowledged: no; changed: urgency; from: soon; to: today}\n    x\n  - comment: {added-datetime: 2026-10-12 09:01; author: email; suggests: closed}\n    y\n'));
  const c = run(d, ['check']);
  assert.ok(c.json.warnings.some(w => /changed: urgency, a field no Skill changes/.test(w)), c.out);
  assert.ok(c.json.warnings.some(w => /suggests: closed/.test(w)), c.out);
});

test('check passes on the Example as the Migration leaves it, and reports any old field name or line shape planted afterwards as an error', () => {
  const d = folder();
  assert.equal(run(d, ['check']).code, 0);
  const plant = (f, from, to) => fs.writeFileSync(path.join(d, f), read(d, f).replace(from, to));
  const pristine = snapshot(d);
  for (const [f, from, to, said] of [
    ['TASKS.md', /(T-0012 [^\n]*); urgency: soon;/, '$1; urg: soon;', /TASKS\.md T-0012: urg is the name an older Format gave urgency/],
    ['TASKS.md', /(T-0012 [^\n]*); people-involved: /, '$1; who: ', /TASKS\.md T-0012: who is the name an older Format gave raised-by, people-involved and waiting-on/],
    ['TASKS.md', /(T-0007 [^\n]*); waiting-on: [^;]*;/, '$1;', /TASKS\.md T-0007: it is waiting but has no waiting-on/],
    ['RELATIONSHIPS.md', /\s*$/, '\n- T-0012 -> P-0003 {kind: involves}\n', /RELATIONSHIPS\.md: "- T-0012 -> P-0003 \{kind: involves\}" is a kind of an older Format/],
    ['INBOX.md', /\n- Relate T-0030 and EV-0002 \{kind: related;/, '\n- Relate T-0030 and P-0013 {kind: involves;', /INBOX\.md ## Changes: "Relate T-0030 and P-0013" proposes a kind of an older Format/],
    ['TASKS.md', /(T-0012 [^\n]*)\}/, '$1; asg: 2026-09-29 10:15}', /TASKS\.md T-0012: asg is the name an older Format gave received-datetime/],
    ['TASKS.md', /\n  - origin: /, '\n  - src: ', /a src: line is the name an older Format gave origin/],
    ['DONE.md', /\n  - feed-key: /, '\n  - ref: ', /DONE\.md T-\d+: a ref: line is the name an older Format gave feed-key/],
    ['TASKS.md', /changed: due-date;/, 'changed: due;', /changed: due, the name an older Format gave due-date/],
    ['PEOPLE.md', /(P-0005); company: /, '$1; co: ', /PEOPLE\.md P-0005: co is the name an older Format gave company/],
    ['PEOPLE.md', /\n  - history: \{changed-date: (\d{4}-\d\d-\d\d); changed: title\}\n    /, '\n  - hist: $1 | Job title: ', /PEOPLE\.md P-\d+: a hist: line is the name an older Format gave history/],
    ['SYSTEMS.md', /(SYS-0001[^}]*); status: /, '$1; st: ', /SYSTEMS\.md SYS-0001: st is the name an older Format gave status/],
    ['FEEDS.md', /- page-cap:/, '- page_cap:', /FEEDS\.md ## defaults: page_cap is the name an older Format gave it/],
    ['RELATIONSHIPS.md', /^(- T-\d+ ~ T-\d+) \{kind: related\}$/m, '$1 | related', /RELATIONSHIPS\.md: "- T-\d+ ~ T-\d+ \| related" is in the shape of an older Format/],
    ['IGNORED.md', /\n- (mail\|[^\n{]*) \{ignored-date: (\d{4}-\d\d-\d\d); reason: ([^}]*)\}/, '\n$1 | $2 | $3', /IGNORED\.md: "mail\|[^"]*" is in the shape of an older Format/],
    ['ASK-AGENT.md', /\n- (T-\d+) \{requested-datetime: ([^}]*)\}\n    /, '\n- $1 | $2 | ', /ASK-AGENT\.md: "- T-\d+ \| \d{4}-\d\d-\d\d[^"]*" is in the shape of an older Format/],
    ['ASK-AGENT-LOG.md', /\n- (T-\d+) \{requested-datetime: ([^;]*); actioned-datetime: ([^}]*)\}\n  - request: /, '\n- $3 | $1 | queued $2 | ', /ASK-AGENT-LOG\.md: "- \d{4}-\d\d-\d\d \d\d:\d\d \| T-\d+ \| queued [^"]*" is in the shape of an older Format/],
  ]) {
    for (const [k, v] of Object.entries(pristine)) fs.writeFileSync(path.join(d, k), v);
    const had = read(d, f);
    plant(f, from, to);
    assert.notEqual(read(d, f), had, `the test plants something in ${f}: ${from}`);
    const c = run(d, ['check']);
    assert.equal(c.code, 1, `${f} ${to}: ${c.out}`);
    assert.ok(c.json.errors.some(e => said.test(e)), `${said}: ${c.json.errors.join(' | ')}`);
  }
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

test('the field changes Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(PRIORITY_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the field changes Migration previews and changes nothing; --write rewords the INBOX.md and IGNORED.md headers, keeping line endings; again, it changes nothing', () => {
  const d = folder();
  for (const f of Object.keys(NEW_HEADS_2)) fs.writeFileSync(path.join(d, f), withHead(read(d, f).replace(/\r\n/g, '\n'), NEW_HEADS_2[f]).replace(/\n/g, f === 'INBOX.md' ? '\r\n' : '\n'));
  const before = snapshot(d), p = migratePriority(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /Would change:\nINBOX\.md\n  header comment reworded\nIGNORED\.md\n  header comment reworded/);
  assert.deepEqual(snapshot(d), before);
  const w = migratePriority(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  // the headers as this Migration leaves them; a later one rewords them again
  const now = {
    'INBOX.md': NEW_HEADS_2['INBOX.md'].replace('a new person or a new email address,', 'a new person, a new email address or a Priority person,'),
    'IGNORED.md': NEW_HEADS_2['IGNORED.md'].replace('or person|<address>.', 'or person|<address>; a No to a Priority person is kept as priority|<P-id>, and pauses them for 28 days only.'),
  };
  for (const f of Object.keys(NEW_HEADS_2)) assert.equal(read(d, f).replace(/\r\n/g, '\n').split('\n')[1], now[f]);
  assert.doesNotMatch(read(d, 'INBOX.md'), /[^\r]\n/);
  assert.doesNotMatch(read(d, 'IGNORED.md'), /\r/);
  const after = snapshot(d), again = migratePriority(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

