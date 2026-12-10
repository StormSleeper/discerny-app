// Tests for tools/discern.mjs: upgrade and the first Migration. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-upgrade.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  OLD, FORMAT, folder, run, read, gate, folderInFormat, snapshot, mine, app, runApp, plain, script, failing,
  appWith, lone, beside, OPTIONAL, REQUIRED, FIRST, FIRST_SCRIPT, oldForms, migrate, m,
} from './discern-setup.mjs';

test('upgrade lists the pending Migrations and previews the next, and changes nothing', () => {
  const a = appWith({
    '0.1.0.0': { script: script('0.1.0.0') },
    '0.1.0.7': { script: script('0.1.0.7') },
    '0.2.0.1': { script: script('0.2.0.1'), instructions: '# Fill in urgency\n\nOptional: yes\n\nSet urg on open Items.\n' },
    '0.2.0.4': { instructions: '# Split owners\n\nOptional: no\n\nSplit each owner.\n' },
  });
  const d = plain(folder()), before = snapshot(d);
  const r = runApp(a, ['upgrade', '--dir', d]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.folder, '0.1.0.0');
  assert.equal(r.json.app, '0.2.0.4');
  assert.deepEqual(r.json.pending, [
    { version: '0.1.0.7', script: true, instructions: null },
    { version: '0.2.0.1', script: true, instructions: 'optional' },
    { version: '0.2.0.4', script: false, instructions: 'required' },
  ]);
  assert.match(r.json.preview, /would add 0\.1\.0\.7 to MIGRATED\.txt/);
  assert.deepEqual(snapshot(d), before);
});

test('upgrade --write backs the folder up, runs the Migrations oldest first and records the newest; again, it does nothing', () => {
  const a = appWith({ '0.1.0.7': { script: script('0.1.0.7') }, '0.2.0.1': { script: script('0.2.0.1') }, '0.10.0.1': { script: script('0.10.0.1') } });
  const d = plain(lone()), before = snapshot(d);
  const r = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(beside(d), ['mine', 'mine.backup-0.1.0.0']);
  assert.deepEqual(snapshot(path.join(path.dirname(d), 'mine.backup-0.1.0.0')), before);
  assert.equal(read(d, 'MIGRATED.txt'), '0.1.0.7\n0.2.0.1\n0.10.0.1\n');
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.10\.0\.1 -->/);
  assert.equal(runApp(a, ['check', '--dir', d]).code, 0);
  const again = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(again.code, 0, again.out);
  assert.deepEqual(again.json.pending, []);
  assert.deepEqual(beside(d), ['mine', 'mine.backup-0.1.0.0']);
  assert.equal(read(d, 'MIGRATED.txt'), '0.1.0.7\n0.2.0.1\n0.10.0.1\n');
});

test('upgrade --write never overwrites an existing backup', () => {
  const a = appWith({ '0.1.0.7': { script: script('0.1.0.7') } });
  const d = plain(lone()), old = path.join(path.dirname(d), 'mine.backup-0.1.0.0');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'TASKS.md'), 'an older backup\n');
  assert.equal(runApp(a, ['upgrade', '--write', '--dir', d]).code, 0);
  assert.deepEqual(snapshot(old), { 'TASKS.md': 'an older backup\n' });
  assert.equal(read(d, 'MIGRATED.txt'), '0.1.0.7\n');
});

test('upgrade --write declines optional instructions and records them, and stops with exit 2 at required ones after their script', () => {
  const a = appWith({
    '0.1.0.7': { script: script('0.1.0.7') },
    '0.2.0.1': { script: script('0.2.0.1'), instructions: OPTIONAL },
    '0.2.0.4': { script: script('0.2.0.4'), instructions: REQUIRED },
    '0.3.0.1': { script: script('0.3.0.1') },
  });
  const d = plain(lone());
  const r = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(r.code, 2, r.out);
  assert.deepEqual(r.json.declined, ['0.2.0.1']);
  assert.equal(r.json.stopped, '0.2.0.4');
  assert.match(r.json.next, /migrations\/0\.2\.0\.4\/INSTRUCTIONS\.md/);
  assert.match(r.json.next, /discern upgrade --done 0\.2\.0\.4/);
  assert.equal(read(d, 'MIGRATED.txt'), '0.1.0.7\n0.2.0.1\n0.2.0.4\n');
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.2\.0\.1 -->/);
});

test('upgrade --write stops with exit 1 at a failing script, names it, and keeps what is already recorded', () => {
  const a = appWith({ '0.1.0.7': { script: script('0.1.0.7') }, '0.2.0.1': { script: script('0.2.0.1', failing) }, '0.3.0.1': { script: script('0.3.0.1') } });
  const d = plain(lone());
  const r = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /migrations\/0\.2\.0\.1\/migrate\.mjs/);
  assert.match(r.json.error, /broken/);
  assert.equal(read(d, 'MIGRATED.txt'), '0.1.0.7\n');
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.1\.0\.7 -->/);
});

test('an Upgrade taken one Migration at a time with --one and --done ends as --write does, with a backup per step', () => {
  const a = appWith({ '0.1.0.7': { script: script('0.1.0.7') }, '0.2.0.1': { script: script('0.2.0.1'), instructions: OPTIONAL }, '0.3.0.1': { script: script('0.3.0.1') } });
  const whole = plain(lone());
  assert.equal(runApp(a, ['upgrade', '--write', '--dir', whole]).code, 0);
  const d = plain(lone());
  assert.equal(runApp(a, ['upgrade', '--write', '--one', '--dir', d]).code, 0);
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.1\.0\.7 -->/);
  const step = runApp(a, ['upgrade', '--write', '--one', '--dir', d]);
  assert.equal(step.code, 0, step.out);
  assert.match(step.json.next, /discern upgrade --done 0\.2\.0\.1/);
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.1\.0\.7 -->/);
  assert.equal(runApp(a, ['upgrade', '--done', '0.3.0.1', '--dir', d]).code, 1);
  assert.equal(runApp(a, ['upgrade', '--done', '0.2.0.1', '--dir', d]).code, 0);
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.2\.0\.1 -->/);
  assert.equal(runApp(a, ['upgrade', '--write', '--one', '--dir', d]).code, 0);
  assert.deepEqual(runApp(a, ['upgrade', '--dir', d]).json.pending, []);
  assert.deepEqual(snapshot(d), snapshot(whole));
  assert.deepEqual(beside(d), ['mine', 'mine.backup-0.1.0.0', 'mine.backup-0.1.0.7', 'mine.backup-0.2.0.1']);
});

test('upgrade --write runs next after every numbered Migration, and the folder then records next', () => {
  const a = appWith({ next: { script: script('next') }, '0.1.0.7': { script: script('0.1.0.7') }, '0.2.0.1': { script: script('0.2.0.1') } });
  const d = plain(lone());
  assert.deepEqual(runApp(a, ['upgrade', '--dir', d]).json.pending.map(m => m.version), ['0.1.0.7', '0.2.0.1', 'next']);
  assert.equal(runApp(a, ['upgrade', '--write', '--dir', d]).code, 0);
  assert.equal(read(d, 'MIGRATED.txt'), '0.1.0.7\n0.2.0.1\nnext\n');
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: next -->/);
  assert.equal(runApp(a, ['check', '--dir', d]).code, 0);
});

test('upgrade on a folder already in the app\'s Format says it is up to date, and --write changes nothing', () => {
  const d = lone(), before = snapshot(d);
  const r = run(d, ['upgrade']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.pending, []);
  assert.match(r.json.message, /up to date/);
  assert.equal(run(d, ['upgrade', '--write']).code, 0);
  assert.deepEqual(snapshot(d), before);
  assert.deepEqual(beside(d), ['mine']);
});

test('upgrade on a folder in a newer Format, or next, refuses with exit 2 and says what to do instead', () => {
  for (const [format, says] of [['0.2.0.1', /newer app/], ['next', /backup/]]) {
    const d = folderInFormat(format), before = snapshot(d);
    for (const args of [['upgrade'], ['upgrade', '--write']]) {
      const r = gate(d, args);
      assert.equal(r.code, 2, `${args} on ${format}: ${r.out}`);
      assert.match(r.json.error, says);
    }
    assert.deepEqual(snapshot(d), before);
  }
});

test('the first Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(FIRST_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the first Migration previews each fix and changes nothing; --write makes them, keeping line endings; again, it changes nothing', () => {
  const d = lone(OLD()), want = oldForms(d), before = snapshot(d);
  const p = migrate(d);
  assert.equal(p.status, 0, p.stderr);
  assert.deepEqual(snapshot(d), before);
  for (const said of ['TASKS.md', 'T-0032: teams|c40e9a12 becomes teams|c40e9a12|*', 'T-0033: gains cal|2026-10-23|supplier day agenda',
    'INBOX.md', 'T-0029: gains cal|', 'DONE.md', 'T-0034: teams|ef56ab78 becomes', 'IGNORED.md', 'teams|99aa88bb becomes teams|99aa88bb|*', 'teams|77cc66dd becomes']) {
    assert.ok(p.stdout.includes(said), `preview lacks "${said}":\n${p.stdout}`);
  }
  assert.doesNotMatch(p.stdout, /T-0034: gains/);
  const w = migrate(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  for (const [f, t] of Object.entries(want)) assert.equal(read(d, f), t, f);
  const after = snapshot(d), again = migrate(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('the first Migration finds nothing to change in the Example, and fails on a folder with no TASKS.md', () => {
  const d = folder(), before = snapshot(d), r = migrate(d, '--write');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), before);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-empty-'));
  const e = migrate(empty);
  assert.equal(e.status, 1);
  assert.match(e.stderr, /TASKS\.md/);
});

test('upgrade previews the first Migration on a folder with the older feed key forms; --write applies it and records the Format; again, nothing is pending', () => {
  const d = lone(OLD()), want = oldForms(d), before = snapshot(d);
  const r = run(d, ['upgrade']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.folder, '0.1.0.0');
  assert.equal(r.json.pending[0].version, FIRST);
  assert.match(r.json.preview, /T-0033: gains cal\|2026-10-23\|supplier day agenda/);
  assert.match(r.json.preview, /teams\|c40e9a12 becomes teams\|c40e9a12\|\*/);
  assert.deepEqual(snapshot(d), before);
  // A later Migration's required instructions stop the Upgrade; this folder's user is P-0001 already, so they need nothing.
  const upgrade = (x) => {
    let w = run(x, ['upgrade', '--write']);
    for (; w.code === 2 && w.json.stopped; w = run(x, ['upgrade', '--write'])) assert.equal(run(x, ['upgrade', '--done', w.json.stopped]).code, 0);
    return w;
  };
  const w = upgrade(d);
  assert.equal(w.code, 0, w.out);
  assert.ok(read(d, 'DISCERNY.md').includes(`<!-- format: ${FORMAT} -->`));
  // Each --write that finds Migrations pending backs the folder up first, so a Migration after a stop adds a backup of its own.
  assert.deepEqual(beside(d).slice(0, 2), ['mine', 'mine.backup-0.1.0.0']);
  assert.ok(beside(d).slice(2).every(n => n.startsWith('mine.backup-')), beside(d).join(', '));
  // The later Migrations rewrite these files too, so they are as the same folder would be upgraded from what the first Migration leaves.
  const ref = lone(OLD());
  Object.entries(want).forEach(([f, t]) => fs.writeFileSync(path.join(ref, f), t));
  fs.writeFileSync(path.join(ref, 'DISCERNY.md'), `# Discerny data folder\n\n<!-- format: ${FIRST} -->\n`);
  assert.equal(upgrade(ref).code, 0);
  for (const f of Object.keys(want)) assert.equal(read(d, f), read(ref, f), f);
  assert.match(read(d, 'TASKS.md'), /\n- \[ \] T-0032 Print shop chat \{type: task; urgency: later; priority: low; received-datetime: 2026-10-10 09:00\}\n  - feed-key: teams\|c40e9a12\|\*\n/);
  assert.match(read(d, 'IGNORED.md'), /\n- teams\|99aa88bb\|\* \{ignored-date: 2026-10-01; reason: chatter\}\n/);
  assert.equal(run(d, ['check']).code, 0);
  assert.deepEqual(run(d, ['upgrade']).json.pending, []);
});

