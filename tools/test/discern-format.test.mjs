// Tests for tools/discern.mjs: the Format gate, --version and check on the Example. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-format.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  REPO, CLI, CORE_FILE, FORMAT, upgraded, folder, run, read, gate, folderInFormat, snapshot, event, calendar,
  events, draft, app, m,
} from './discern-setup.mjs';

test('--version prints the version from ui/core.js', () => {
  const r = spawnSync(process.execPath, [CLI, '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
  const m = /var VERSION='([^']+)'/.exec(fs.readFileSync(CORE_FILE, 'utf8'));
  assert.ok(m, 'ui/core.js declares VERSION');
  assert.equal(r.stdout.trim(), m[1]);
});

test('check passes on the Example', () => {
  const r = run(folder(), ['check']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.ok, true);
});

test('check finds the tests\' copy of the Example in the app\'s Format', () => {
  assert.deepEqual(run(folder(), ['check']).json.format, { folder: FORMAT, app: FORMAT, is: 'same' });
});

test('check reports a folder with no DISCERNY.md as Format 0.1.0.0', () => {
  const d = folder();
  fs.rmSync(path.join(d, 'DISCERNY.md'), { force: true });
  const r = gate(d, ['check']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.format, { folder: '0.1.0.0', app: '0.1.0.0', is: 'same' });
});

test('check reports a DISCERNY.md with no format comment as Format 0.1.0.0', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), '# Discerny data folder\n\nThis folder holds Discerny data.\n');
  const r = gate(d, ['check']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.format, { folder: '0.1.0.0', app: '0.1.0.0', is: 'same' });
});

test('the app\'s Format version is its newest Migration: next if there is one unlanded, else 0.1.0.0 with none', () => {
  const dir = path.join(REPO, 'migrations');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isDirectory()) : [];
  const built = names.filter(n => /^\d+(\.\d+)*$/.test(n))
    .sort((a, b) => { const x = a.split('.'), y = b.split('.'); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (+x[i] || 0) - (+y[i] || 0); if (d) return d; } return 0; });
  const newest = names.includes('next') ? 'next' : built.length ? built[built.length - 1] : '0.1.0.0';
  assert.equal(run(folder(), ['check']).json.format.app, newest);
});

test('check fails on a folder in an older or newer Format, or next', () => {
  for (const [format, is] of [['0.0.1.5', 'older'], ['0.2.0.1', 'newer'], ['next', 'newer']]) {
    const r = gate(folderInFormat(format), ['check']);
    assert.equal(r.code, 1, `${format}: ${r.out}`);
    assert.equal(r.json.ok, false);
    assert.deepEqual(r.json.format, { folder: format, app: '0.1.0.0', is });
    assert.ok(r.json.errors.some(e => e.includes(format)), `${format}: ${r.json.errors}`);
  }
});

test('state refuses a folder in an older Format with exit 2, says how to Upgrade, and writes nothing', () => {
  const d = folderInFormat('0.0.1.5'), before = snapshot(d);
  const r = gate(d, ['state', 'outlook-mail']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.json.error, /0\.0\.1\.5/);
  assert.match(r.json.error, /0\.1\.0\.0/);
  assert.match(r.json.error, /upgrade my Discerny folder/);
  assert.match(r.json.error, /discern upgrade/);
  assert.deepEqual(snapshot(d), before);
});

test('state refuses a folder in a newer Format with exit 2, says to get the newer app, and writes nothing', () => {
  const d = folderInFormat('0.2.0.1'), before = snapshot(d);
  const r = gate(d, ['state', 'outlook-mail']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.json.error, /0\.2\.0\.1/);
  assert.match(r.json.error, /0\.1\.0\.0/);
  assert.match(r.json.error, /newer app/i);
  assert.doesNotMatch(r.json.error, /upgrade/i);
  assert.deepEqual(snapshot(d), before);
});

test('state refuses a folder upgraded by an unreleased build (next) with exit 2, says to restore its backup, and writes nothing', () => {
  const d = folderInFormat('next'), before = snapshot(d);
  const r = gate(d, ['state', 'outlook-mail']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.json.error, /Format next/);
  assert.match(r.json.error, /0\.1\.0\.0/);
  assert.match(r.json.error, /backup/);
  assert.doesNotMatch(r.json.error, /newer app/i);
  assert.deepEqual(snapshot(d), before);
});

test('every feed skill command refuses a folder in another Format with exit 2, and writes nothing', () => {
  const calls = [
    [['match'], [{ scheme: 'mail', subject: 'Review' }]],
    [['who', 'ihartley']],
    [['local', '2026-10-24T09:00:00Z']],
    [['add', 'outlook-mail'], [draft()]],
    [['events', 'outlook-calendar'], [event()]],
    [['ignore'], [{ 'feed-key': 'mail|Bake-off Friday sign-up', reason: 'social' }]],
    [['comment', 'T-0028', '--author', 'email', 'Print order moved']],
    [['ref', 'T-0020', 'cal|2026-10-23|fable range 2027 – go/no-go']],
    [['commit', 'outlook-mail', 'read-till-utc=2026-10-10T13:05:41Z']],
    [['log'], 'outlook-mail · fetched 3'],
  ];
  for (const format of ['0.0.1.5', '0.2.0.1', 'next']) {
    const d = folderInFormat(format), before = snapshot(d);
    for (const [args, input] of calls) {
      const r = gate(d, args, input);
      assert.equal(r.code, 2, `${args[0]} on ${format}: ${r.out}`);
      assert.match(r.json.error, new RegExp(`Format ${format}`), `${args[0]} on ${format}`);
    }
    assert.deepEqual(snapshot(d), before, format);
  }
});

test('check, connect and --version still work on a folder in another Format', () => {
  for (const format of ['0.0.1.5', '0.2.0.1', 'next']) {
    const d = folderInFormat(format);
    const v = gate(d, ['--version']);
    assert.equal(v.code, 0, `--version on ${format}: ${v.out}`);
    const c = gate(d, ['connect']);
    assert.equal(c.code, 0, `connect on ${format}: ${c.out}`);
    assert.equal(c.json.ok, true);
    const k = gate(d, ['check']);
    assert.equal(k.code, 1, `check on ${format}: ${k.out}`);
    assert.equal(k.json.format.folder, format);
  }
});

test('local converts to the user time zone across the clock change (E7, E22)', () => {
  const d = folder();
  const r = run(d, ['local'], ['2026-10-24T09:00:00Z', '2026-10-26T09:00:00Z',
    { dateTime: '2026-10-26T09:00:00.0000000', timeZone: 'GMT Standard Time' },
    { dateTime: '2026-10-24T08:00:00', timeZone: 'UTC' },
    { dateTime: '2026-10-20T10:30:00', timeZone: 'Europe/London' }]);
  assert.deepEqual(r.json.map(x => x.local), ['2026-10-24 10:00', '2026-10-26 09:00', '2026-10-26 09:00', '2026-10-24 09:00', '2026-10-20 10:30']);
  assert.equal(r.json[4].instant, '2026-10-20T09:30:00Z');
});

