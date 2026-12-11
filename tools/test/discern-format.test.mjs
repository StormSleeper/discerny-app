// Tests for tools/discern.mjs: the Format gate, --version and check on the Example. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-format.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  REPO, CLI, CORE_FILE, FORMAT, DATA, committed, upgraded, folder, run, read, gate, folderInFormat, snapshot, event, calendar,
  events, draft, app, m, inFormat, lone, beside, GATE_FORMAT, OLDEST_FORMAT, OLDEST_RELEASE, OLDER, UNSUPPORTED, NEWER,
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

test('check reports a folder with no DISCERNY.md as older than any Format the app can Upgrade, and says to use Release v0.4.0.11 first', () => {
  const d = folder();
  fs.rmSync(path.join(d, 'DISCERNY.md'), { force: true });
  const r = gate(d, ['check']);
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(r.json.format, { folder: '0.1.0.0', app: GATE_FORMAT, is: 'unsupported' });
  assert.ok(r.json.errors.some(e => e.includes(OLDEST_RELEASE) && e.includes(OLDEST_FORMAT)), r.json.errors.join('\n'));
});

test('check reports a DISCERNY.md with no format comment as older than any Format the app can Upgrade', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), '# Discerny data folder\n\nThis folder holds Discerny data.\n');
  const r = gate(d, ['check']);
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(r.json.format, { folder: '0.1.0.0', app: GATE_FORMAT, is: 'unsupported' });
  assert.ok(r.json.errors.some(e => e.includes(OLDEST_RELEASE)), r.json.errors.join('\n'));
});

test('the app\'s Format version is its newest Migration: next if there is one unlanded, else 0.1.0.0 with none', () => {
  const dir = path.join(REPO, 'migrations');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => fs.statSync(path.join(dir, n)).isDirectory()) : [];
  const built = names.filter(n => /^\d+(\.\d+)*$/.test(n))
    .sort((a, b) => { const x = a.split('.'), y = b.split('.'); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (+x[i] || 0) - (+y[i] || 0); if (d) return d; } return 0; });
  const newest = names.includes('next') ? 'next' : built.length ? built[built.length - 1] : '0.1.0.0';
  assert.equal(run(folder(), ['check']).json.format.app, newest);
});

test('check fails on a folder in an older Format, one older than the app can Upgrade, a newer one, or next', () => {
  for (const [format, is] of [[OLDER, 'older'], [UNSUPPORTED, 'unsupported'], [NEWER, 'newer'], ['next', 'newer']]) {
    const r = gate(folderInFormat(format), ['check']);
    assert.equal(r.code, 1, `${format}: ${r.out}`);
    assert.equal(r.json.ok, false);
    assert.deepEqual(r.json.format, { folder: format, app: GATE_FORMAT, is });
    assert.ok(r.json.errors.some(e => e.includes(format)), `${format}: ${r.json.errors}`);
  }
});

test('state refuses a folder in an older Format with exit 2, says how to Upgrade, and writes nothing', () => {
  const d = folderInFormat(OLDER), before = snapshot(d);
  const r = gate(d, ['state', 'outlook-mail']);
  assert.equal(r.code, 2, r.out);
  assert.ok(r.json.error.includes(OLDER), r.json.error);
  assert.ok(r.json.error.includes(GATE_FORMAT), r.json.error);
  assert.match(r.json.error, /upgrade my Discerny folder/);
  assert.match(r.json.error, /discern upgrade/);
  assert.deepEqual(snapshot(d), before);
});

// A folder older than the oldest Format, at 0.3.0.8 or with no DISCERNY.md, as the app itself sees it.
const unsupported = () => {
  const at = inFormat(lone(), '0.3.0.8'), none = lone();
  fs.rmSync(path.join(none, 'DISCERNY.md'));
  return [['0.3.0.8', at, /Format 0\.3\.0\.8/], ['no DISCERNY.md', none, /no Format/]];
};

test('upgrade, check and state refuse a folder older than the oldest Format, naming its Format and Release v0.4.0.11, and write nothing', () => {
  for (const [what, d, names] of unsupported()) {
    const before = snapshot(d);
    for (const [args, code] of [[['upgrade'], 2], [['upgrade', '--write'], 2], [['upgrade', '--write', '--one'], 2], [['check'], 1], [['state', 'outlook-mail'], 2]]) {
      const r = run(d, args);
      assert.equal(r.code, code, `${args.join(' ')} on ${what}: ${r.out}`);
      const said = r.json.error || r.json.errors.join('\n');
      assert.match(said, names, `${args.join(' ')} on ${what}`);
      assert.ok(said.includes(OLDEST_RELEASE) && said.includes(OLDEST_FORMAT), `${args.join(' ')} on ${what}: ${said}`);
      assert.match(said, /first, then with this version/, `${args.join(' ')} on ${what}`);
      assert.ok(said.includes(`https://github.com/StormSleeper/discerny-app/releases/tag/${OLDEST_RELEASE}`), said);
      assert.doesNotMatch(said, /discern upgrade/, `${args.join(' ')} on ${what}`);
    }
    assert.equal(run(d, ['check']).json.format.is, 'unsupported', what);
    assert.deepEqual(snapshot(d), before, what);
    assert.deepEqual(beside(d), ['mine'], what);
  }
});

test('check on the Example at Release v0.3.0.8 reports only that it is too old to Upgrade, not the old names an Upgrade would fix', (t) => {
  const d = committed('v0.3.0.8');
  if (d === DATA) return t.skip('the test data has no history');
  const before = snapshot(d), r = run(d, ['check']);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.json.format.is, 'unsupported');
  assert.equal(r.json.errors.length, 1, r.json.errors.join('\n'));
  assert.ok(r.json.errors[0].includes('Format 0.3.0.8') && r.json.errors[0].includes(OLDEST_RELEASE), r.json.errors[0]);
  assert.doesNotMatch(r.out, /discern upgrade/);
  assert.deepEqual(snapshot(d), before);
});

// DISCERNY.md files whose format comment is there but can't be read
const UNREADABLE = {
  unclosed: '# Discerny data folder\n\n<!-- format: 0.5.0.8\n\nThis folder holds Discerny data.\n',
  empty: '# Discerny data folder\n\n<!-- format: -->\n',
  'not a version': '# Discerny data folder\n\n<!-- format: banana -->\n',
  'no colon': '# Discerny data folder\n\n<!-- format 0.5.0.8 -->\n',
};

test('a DISCERNY.md whose format line can\'t be read is refused by check, upgrade and state, which say to fix that line, not to upgrade, and write nothing', () => {
  for (const [what, text] of Object.entries(UNREADABLE)) {
    const d = lone();
    fs.writeFileSync(path.join(d, 'DISCERNY.md'), text);
    const before = snapshot(d);
    for (const [args, code] of [[['check'], 1], [['upgrade'], 2], [['upgrade', '--write'], 2], [['upgrade', '--done', '0.5.0.1'], 2], [['state', 'outlook-mail'], 2]]) {
      const r = run(d, args), on = `${args.join(' ')} on ${what}`;
      assert.equal(r.code, code, `${on}: ${r.out}`);
      const said = r.json.error || r.json.errors.join('\n');
      if (args[0] === 'check') {
        assert.equal(r.json.errors.length, 1, `${on}: ${said}`);
        assert.equal(r.json.format.is, 'unreadable', on);
      }
      assert.match(said, /format line that can't be read/, on);
      assert.ok(said.includes('<!-- format: <version> -->'), `${on}: ${said}`);
      assert.match(said, /fix that line/, on);
      assert.doesNotMatch(said, /discern upgrade|upgrade my Discerny folder|v0\.4\.0\.11/, `${on}: ${said}`);
    }
    assert.deepEqual(snapshot(d), before, what);
    assert.deepEqual(beside(d), ['mine'], what);
  }
});

test('upgrade --done refuses a folder older than the oldest Format, and writes nothing', () => {
  const d = inFormat(lone(), '0.3.0.8'), before = snapshot(d);
  const r = run(d, ['upgrade', '--done', '0.5.0.1']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.json.error, /v0\.4\.0\.11/);
  assert.deepEqual(snapshot(d), before);
});

test('state refuses a folder in a newer Format with exit 2, says to get the newer app, and writes nothing', () => {
  const d = folderInFormat(NEWER), before = snapshot(d);
  const r = gate(d, ['state', 'outlook-mail']);
  assert.equal(r.code, 2, r.out);
  assert.ok(r.json.error.includes(NEWER), r.json.error);
  assert.ok(r.json.error.includes(GATE_FORMAT), r.json.error);
  assert.match(r.json.error, /newer app/i);
  assert.doesNotMatch(r.json.error, /upgrade/i);
  assert.deepEqual(snapshot(d), before);
});

test('state refuses a folder upgraded by an unreleased build (next) with exit 2, says to restore its backup, and writes nothing', () => {
  const d = folderInFormat('next'), before = snapshot(d);
  const r = gate(d, ['state', 'outlook-mail']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.json.error, /Format next/);
  assert.ok(r.json.error.includes(GATE_FORMAT), r.json.error);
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
  for (const format of [OLDER, UNSUPPORTED, NEWER, 'next']) {
    const d = folderInFormat(format), before = snapshot(d);
    for (const [args, input] of calls) {
      const r = gate(d, args, input);
      assert.equal(r.code, 2, `${args[0]} on ${format}: ${r.out}`);
      assert.ok(r.json.error.includes(`Format ${format}`), `${args[0]} on ${format}: ${r.json.error}`);
    }
    assert.deepEqual(snapshot(d), before, format);
  }
});

test('check, connect and --version still work on a folder in another Format', () => {
  for (const format of [OLDER, UNSUPPORTED, NEWER, 'next']) {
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

test('local refuses an impossible time as not a real date and time, never as one with no time zone', () => {
  const d = folder();
  for (const v of ['2026-12-31T25:00:00Z', '2026-12-31T23:60:00Z', '2026-12-31T24:00:00Z', '2026-12-31T10:00:00+25:00']) {
    const r = run(d, ['local', v]);
    assert.equal(r.code, 1, `${v}: ${r.out}`);
    assert.match(r.json.error, /is not a real date and time/, v);
    assert.doesNotMatch(r.json.error, /time zone/, v);
  }
  for (const v of ['2026-12-31 25:00', '2026-12-31T23:60']) {
    const r = run(d, ['local', v, '--zone', 'Europe/London']);
    assert.equal(r.code, 1, `${v}: ${r.out}`);
    assert.match(r.json.error, /is not a real date and time/, v);
  }
  const z = run(d, ['local'], [{ dateTime: '2026-12-31T25:00:00', timeZone: 'Europe/London' }]);
  assert.equal(z.code, 1, z.out);
  assert.match(z.json.error, /is not a real date and time/);
});

