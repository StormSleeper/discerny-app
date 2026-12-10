// Tests for tools/discern.mjs: upgrade. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-upgrade.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  folder, run, read, gate, folderInFormat, snapshot, runApp, script, failing, inFormat, NEWER, appWith, lone, beside,
  OPTIONAL, REQUIRED,
} from './discern-setup.mjs';

// A folder at the oldest Format an Upgrade can start from, which the made-up Migrations below bring up to date.
const FROM = '0.4.0.2', at = (d) => inFormat(d, FROM);

test('upgrade lists the pending Migrations and previews the next, and changes nothing', () => {
  const a = appWith({
    '0.4.0.2': { script: script('0.4.0.2') },
    '0.4.0.5': { script: script('0.4.0.5') },
    '0.5.0.1': { script: script('0.5.0.1'), instructions: '# Fill in urgency\n\nOptional: yes\n\nSet urgency on open Items.\n' },
    '0.5.0.4': { instructions: '# Split owners\n\nOptional: no\n\nSplit each owner.\n' },
  });
  const d = at(folder()), before = snapshot(d);
  const r = runApp(a, ['upgrade', '--dir', d]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.folder, FROM);
  assert.equal(r.json.app, '0.5.0.4');
  assert.deepEqual(r.json.pending, [
    { version: '0.4.0.5', script: true, instructions: null },
    { version: '0.5.0.1', script: true, instructions: 'optional' },
    { version: '0.5.0.4', script: false, instructions: 'required' },
  ]);
  assert.match(r.json.preview, /would add 0\.4\.0\.5 to MIGRATED\.txt/);
  assert.deepEqual(snapshot(d), before);
});

test('upgrade --write backs the folder up, runs the Migrations oldest first and records the newest; again, it does nothing', () => {
  const a = appWith({ '0.4.0.5': { script: script('0.4.0.5') }, '0.5.0.1': { script: script('0.5.0.1') }, '0.10.0.1': { script: script('0.10.0.1') } });
  const d = at(lone()), before = snapshot(d);
  const r = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(beside(d), ['mine', 'mine.backup-0.4.0.2']);
  assert.deepEqual(snapshot(path.join(path.dirname(d), 'mine.backup-0.4.0.2')), before);
  assert.equal(read(d, 'MIGRATED.txt'), '0.4.0.5\n0.5.0.1\n0.10.0.1\n');
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.10\.0\.1 -->/);
  assert.equal(runApp(a, ['check', '--dir', d]).code, 0);
  const again = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(again.code, 0, again.out);
  assert.deepEqual(again.json.pending, []);
  assert.deepEqual(beside(d), ['mine', 'mine.backup-0.4.0.2']);
  assert.equal(read(d, 'MIGRATED.txt'), '0.4.0.5\n0.5.0.1\n0.10.0.1\n');
});

test('upgrade --write never overwrites an existing backup', () => {
  const a = appWith({ '0.4.0.5': { script: script('0.4.0.5') } });
  const d = at(lone()), old = path.join(path.dirname(d), 'mine.backup-0.4.0.2');
  fs.mkdirSync(old);
  fs.writeFileSync(path.join(old, 'TASKS.md'), 'an older backup\n');
  assert.equal(runApp(a, ['upgrade', '--write', '--dir', d]).code, 0);
  assert.deepEqual(snapshot(old), { 'TASKS.md': 'an older backup\n' });
  assert.equal(read(d, 'MIGRATED.txt'), '0.4.0.5\n');
});

test('upgrade --write declines optional instructions and records them, and stops with exit 2 at required ones after their script', () => {
  const a = appWith({
    '0.4.0.5': { script: script('0.4.0.5') },
    '0.5.0.1': { script: script('0.5.0.1'), instructions: OPTIONAL },
    '0.5.0.4': { script: script('0.5.0.4'), instructions: REQUIRED },
    '0.6.0.1': { script: script('0.6.0.1') },
  });
  const d = at(lone());
  const r = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(r.code, 2, r.out);
  assert.deepEqual(r.json.declined, ['0.5.0.1']);
  assert.equal(r.json.stopped, '0.5.0.4');
  assert.match(r.json.next, /migrations\/0\.5\.0\.4\/INSTRUCTIONS\.md/);
  assert.match(r.json.next, /discern upgrade --done 0\.5\.0\.4/);
  assert.equal(read(d, 'MIGRATED.txt'), '0.4.0.5\n0.5.0.1\n0.5.0.4\n');
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.5\.0\.1 -->/);
});

test('upgrade --write stops with exit 1 at a failing script, names it, and keeps what is already recorded', () => {
  const a = appWith({ '0.4.0.5': { script: script('0.4.0.5') }, '0.5.0.1': { script: script('0.5.0.1', failing) }, '0.6.0.1': { script: script('0.6.0.1') } });
  const d = at(lone());
  const r = runApp(a, ['upgrade', '--write', '--dir', d]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /migrations\/0\.5\.0\.1\/migrate\.mjs/);
  assert.match(r.json.error, /broken/);
  assert.equal(read(d, 'MIGRATED.txt'), '0.4.0.5\n');
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.4\.0\.5 -->/);
});

test('an Upgrade taken one Migration at a time with --one and --done ends as --write does, with a backup per step', () => {
  const a = appWith({ '0.4.0.5': { script: script('0.4.0.5') }, '0.5.0.1': { script: script('0.5.0.1'), instructions: OPTIONAL }, '0.6.0.1': { script: script('0.6.0.1') } });
  const whole = at(lone());
  assert.equal(runApp(a, ['upgrade', '--write', '--dir', whole]).code, 0);
  const d = at(lone());
  assert.equal(runApp(a, ['upgrade', '--write', '--one', '--dir', d]).code, 0);
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.4\.0\.5 -->/);
  const step = runApp(a, ['upgrade', '--write', '--one', '--dir', d]);
  assert.equal(step.code, 0, step.out);
  assert.match(step.json.next, /discern upgrade --done 0\.5\.0\.1/);
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.4\.0\.5 -->/);
  assert.equal(runApp(a, ['upgrade', '--done', '0.6.0.1', '--dir', d]).code, 1);
  assert.equal(runApp(a, ['upgrade', '--done', '0.5.0.1', '--dir', d]).code, 0);
  assert.match(read(d, 'DISCERNY.md'), /<!-- format: 0\.5\.0\.1 -->/);
  assert.equal(runApp(a, ['upgrade', '--write', '--one', '--dir', d]).code, 0);
  assert.deepEqual(runApp(a, ['upgrade', '--dir', d]).json.pending, []);
  assert.deepEqual(snapshot(d), snapshot(whole));
  assert.deepEqual(beside(d), ['mine', 'mine.backup-0.4.0.2', 'mine.backup-0.4.0.5', 'mine.backup-0.5.0.1']);
});

test('upgrade --write runs next after every numbered Migration, and the folder then records next', () => {
  const a = appWith({ next: { script: script('next') }, '0.4.0.5': { script: script('0.4.0.5') }, '0.5.0.1': { script: script('0.5.0.1') } });
  const d = at(lone());
  assert.deepEqual(runApp(a, ['upgrade', '--dir', d]).json.pending.map(m => m.version), ['0.4.0.5', '0.5.0.1', 'next']);
  assert.equal(runApp(a, ['upgrade', '--write', '--dir', d]).code, 0);
  assert.equal(read(d, 'MIGRATED.txt'), '0.4.0.5\n0.5.0.1\nnext\n');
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
  for (const [format, says] of [[NEWER, /newer app/], ['next', /backup/]]) {
    const d = folderInFormat(format), before = snapshot(d);
    for (const args of [['upgrade'], ['upgrade', '--write']]) {
      const r = gate(d, args);
      assert.equal(r.code, 2, `${args} on ${format}: ${r.out}`);
      assert.match(r.json.error, says);
    }
    assert.deepEqual(snapshot(d), before);
  }
});
