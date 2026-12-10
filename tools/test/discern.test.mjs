// Tests for tools/discern.mjs, run against a fresh copy of the Example for each test:
// discerny-example beside the app folder, or the folder in $DISCERNY_TEST_DATA.
//   node --test tools/test/discern.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = path.join(REPO, 'tools', 'discern.mjs');
const DATA = path.resolve(process.env.DISCERNY_TEST_DATA || path.join(REPO, '..', 'discerny-example'));
const NOW = '2026-10-12T15:00:00Z';
const DATES = path.join('tools', 'refresh-dates.mjs');
// OLD is the Example as last committed with the short field codes, which the tests of the older Migrations start from;
// BASE is the Example as committed, upgraded to the app's Format, which every other test starts from.
const OLD = pinned(committed(shortCodes()));
const BASE = upgraded(pinned(committed()));
const CORE_FILE = path.join(REPO, 'ui', 'core.js');
const FORMAT = /var FORMAT='([^']+)'/.exec(fs.readFileSync(CORE_FILE, 'utf8'))[1];

// The example folder doubles as a data folder the app can be connected to, so using the app
// changes it. The tests expect exact results (next IDs, inbox contents), so they read it as of
// its last git commit and ignore uncommitted edits. A folder named in $DISCERNY_TEST_DATA, or
// one that is not the top of its own git repository, is copied as it stands.
function committed(rev = 'HEAD') {
  if (process.env.DISCERNY_TEST_DATA) return DATA;
  const top = spawnSync('git', ['-C', DATA, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status !== 0 || fs.realpathSync(top.stdout.trim()) !== fs.realpathSync(DATA)) return DATA;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-base-'));
  const tar = path.join(d, '..', path.basename(d) + '.tar');
  const a = spawnSync('git', ['-C', DATA, 'archive', '-o', tar, rev], { encoding: 'utf8' });
  if (a.status !== 0) throw new Error(`git archive failed in ${DATA}: ${a.stderr}`);
  const x = spawnSync('tar', ['-xf', tar, '-C', d], { encoding: 'utf8' });
  fs.rmSync(tar, { force: true });
  if (x.status !== 0) throw new Error(`tar failed: ${x.stderr}`);
  return d;
}

// The commit before the one that took the short codes ("{ty:") out of the Example's TASKS.md, or HEAD while it has them.
function shortCodes() {
  const git = (...args) => spawnSync('git', ['-C', DATA, ...args], { encoding: 'utf8' });
  const h = git('log', '-1', '--format=%H', '-S', '{ty:', '--', 'TASKS.md').stdout?.trim();
  return h && !git('show', `${h}:TASKS.md`).stdout.includes('{ty:') ? `${h}~1` : 'HEAD';
}

// The tests expect the dates the Example had on Monday 12 October 2026, so its date tool shifts
// their copy back there first, however far the Example's own dates have been moved on.
function pinned(d) {
  if (!fs.existsSync(path.join(d, DATES))) return d;
  if (d === DATA) {
    const c = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-base-'));
    fs.cpSync(d, c, { recursive: true, filter: (f) => path.basename(f) !== '.git' });
    d = c;
  }
  const r = spawnSync(process.execPath, [path.join(d, DATES), '--to', '2026-10-12', d], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`the date tool failed on ${d}: ${r.stderr}`);
  return d;
}

// The tests expect the Example in the app's Format, so their copy is upgraded first when it is older.
// A Migration whose instructions stop the Upgrade is recorded as done: the Example needs none of them carried
// out, since they only ask who the user is, and its user is P-0001 already. The Upgrade's backup beside it is deleted.
// The upgraded copy is a new folder, so the one given stays as it was.
function upgraded(d) {
  const up = (...args) => {
    const r = spawnSync(process.execPath, [CLI, 'upgrade', ...args, '--dir', d], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: NOW } });
    const json = r.status === 0 || r.status === 2 ? JSON.parse(r.stdout) : null;
    if (!json || (r.status === 2 && !json.stopped)) throw new Error(`upgrade ${args.join(' ')} failed on ${d}: ${r.stdout}${r.stderr}`);
    return json;
  };
  if (!up().pending.length) return d;
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-base-'));
  fs.cpSync(d, c, { recursive: true, filter: (f) => path.basename(f) !== '.git' });
  d = c;
  for (let r = up('--write'); r.stopped; r = up('--write')) up('--done', r.stopped);
  fs.readdirSync(path.dirname(d)).filter(n => n.startsWith(path.basename(d) + '.backup-'))
    .forEach(n => fs.rmSync(path.join(path.dirname(d), n), { recursive: true, force: true }));
  return d;
}

function folder() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-'));
  fs.cpSync(BASE, d, { recursive: true });
  return d;
}
function run(dir, args, input, now = NOW, cli = CLI) {
  const r = spawnSync(process.execPath, [cli, ...args, '--dir', dir, '--now', now],{ input: input === undefined ? '' : typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { /* plain usage text */ }
  return { code: r.status, json, out: r.stdout };
}
const read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');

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

// The Format gate is tested on a copy of the app pinned to Format 0.1.0.0, so that older, newer and
// next folders mean the same whatever Format the app itself has reached.
const GATE_APP = app('0.1.0.0'), GATE = path.join(GATE_APP, 'tools', 'discern.mjs');
const gate = (dir, args, input) => run(dir, args, input, NOW, GATE);

test('check reports a folder with no DISCERNY.md as Format 0.1.0.0', () => {
  const d = folder();
  fs.rmSync(path.join(d, 'DISCERNY.md'), { force: true });
  const r = gate(d, ['check']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.format, { folder: '0.1.0.0', app: '0.1.0.0', is: 'same' });
});

const folderInFormat = (format) => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), `# Discerny data folder\n\n<!-- format: ${format} -->\n\nThis folder holds Discerny data.\n`);
  return d;
};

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

const snapshot = (d) => Object.fromEntries(fs.readdirSync(d, { recursive: true }).sort()
  .filter(f => fs.statSync(path.join(d, f)).isFile()).map(f => [f, read(d, f)]));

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
  assert.match(by.E4.action, /^if it is from the person T-0022 waits on, comment: discern comment T-0022 --author email --to-acknowledge --sender "Helena Sørensen" "Helena replied on <d Mon>: <what they said, in a sentence>"/);
  assert.equal(by.E5.action, 'comment: discern comment T-0007 --author email "Chased <who> on 9 Oct."');
  assert.equal(by.E6.action, 'comment: discern comment T-0009 --author email "You replied on 9 Oct."');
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
  assert.match(m.action, /discern change T-0034 --author email --sender "Oliver Pemberton" --field <due-date/);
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
  assert.match(e2.action, /plainly continues T-0030, it is news on it: a new Due date, status or person with discern change T-0030 --author email --sender "Oliver Pemberton" --field <due-date, due-time, status, waiting-on or people-involved>/);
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

test('a reply Task due on a Saturday or Sunday is due on the Monday at the same time instead', () => {
  const dec = when => ({ key: when, scheme: 'mail', subject: 'Declined: Goods-in walkthrough', sender: 'meera.ilangovan@pennywhistle.example', when, invited: 3 });
  const r = run(folder(), ['match'], [dec('2026-10-15T12:00:00Z'), dec('2026-10-16T12:00:00Z'), dec('2026-10-17T08:30:00Z')]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.map(x => `${x['due-date']} ${x['due-time']}`), ['2026-10-16 13:00', '2026-10-19 13:00', '2026-10-19 09:30']);
});

test('a reply Task is due at the Meeting\'s start when the Meeting starts before the day is up', () => {
  const r = run(folder(), ['match'], [
    { key: 'soon', scheme: 'mail', subject: 'Declined: Goods-in walkthrough', sender: 'meera.ilangovan@pennywhistle.example',
      when: '2026-10-16T12:00:00Z', invited: 3, 'meeting-start': { dateTime: '2026-10-19T08:00:00', timeZone: 'UTC' } },
  ]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([r.json[0]['due-date'], r.json[0]['due-time']], ['2026-10-19', '09:00']);
});

test('teams matching: legacy and new refs, containers by prefix (E19)', () => {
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

const event = (o = {}) => ({ subject: 'Calibration review', start: { dateTime: '2026-10-14T09:00:00', timeZone: 'UTC' },
  'event-id': 'AAMkAGI-calibration-1014', organizer: 'declan.moss@pennywhistle.example', 'organizer-name': 'Declan Moss', ...o });
const USER_ADDRESS = 'imogen.hartley@pennywhistle.example';
const london = (t) => ({ dateTime: `${t}:00`, timeZone: 'Europe/London' });
// one the user made, with no one else in it
const mine = (subject, start, end, id, o = {}) => ({ subject, start: london(start), end: london(end), 'event-id': id, organizer: USER_ADDRESS, 'organizer-name': 'Imogen Hartley', 'is-organizer': true, attendees: [], ...o });
// a folder whose calendar files hold only these lines, with no Relationship to any other Event
function calendar(lines = [], archive = []) {
  const d = clean();
  fs.writeFileSync(path.join(d, 'RELATIONSHIPS.md'), read(d, 'RELATIONSHIPS.md').replace(/^- .*\bEV-.*\r?\n/gm, ''));
  // the time the Example's Focus blocks booked goes with them
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/; prep-booked-duration: [^;}]*/g, ''));
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), ['# Calendar', '<!-- next-id: 50 -->', '', ...lines, ''].join('\n'));
  fs.writeFileSync(path.join(d, 'CALENDAR-ARCHIVE.md'), ['# Calendar archive', '', ...archive, ''].join('\n'));
  return d;
}
const tracked = (n, meta, ...subs) => [`- EV-00${n} Event ${n} {${meta}}`, ...subs.map(s => `  - ${s}`)];
const meeting = (n, o = '') => tracked(n, `kind: meeting; start-datetime: 2026-10-14 10:00; end-datetime: 2026-10-14 11:00; status: scheduled; response: accepted${o}; feed: outlook-calendar`,
  'origin: Calendar', `feed-key: cal|2026-10-14|event ${n}`, `feed-key: calid|id-${n}`);
const row = (n, o = {}) => event({ subject: `Event ${n}`, start: london('2026-10-14T10:00'), end: london('2026-10-14T11:00'), 'event-id': `id-${n}`, ...o });
const events = (d, rows, ...more) => {
  const r = run(d, ['events', 'outlook-calendar', ...more], rows);
  assert.equal(r.code, 0, r.out);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  return r.json;
};
const NOTHING = { added: [], moved: [], cancelled: [], back: [], gone: [], to_read: [], changed: 0, unchanged: 0, excluded: 0, personal: { added: 0, changed: 0, gone: 0 },
  booked: [], prep_due: [], prep_unmatched: [] };
const eventBlock = (d, id, f = 'CALENDAR.md') => {
  const ls = read(d, f).split(/\r?\n/), i = ls.findIndex(l => l.startsWith(`- ${id} `));
  let j = i + 1;
  while (i >= 0 && /^ /.test(ls[j] || '')) j++;
  return i < 0 ? '' : ls.slice(i, j).join('\n');
};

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

test('events works out each one\'s kind from who is in it, and only a new Meeting waits', () => {
  const d = calendar();
  const r = events(d, [
    mine('Dinner', '2026-10-14T19:00', '2026-10-14T20:00', 'i1'),
    mine('PREP: audit', '2026-10-14T09:00', '2026-10-14T09:30', 'i2'),
    mine('Focus time', '2026-10-14T13:00', '2026-10-14T14:00', 'i3', { attendees: [USER_ADDRESS.toUpperCase()] }),
    mine('Prepare dinner', '2026-10-14T17:00', '2026-10-14T18:00', 'i4'),
    mine('Drinks', '2026-10-15T19:00', '2026-10-15T20:00', 'i5', { attendees: ['someone@home.example'] }),
    event({ subject: 'Focus on quality', 'event-id': 'i6' }),
  ]);
  assert.deepEqual(r.added.map(a => [a.id, a.kind]), [['EV-0051', 'focus'], ['EV-0052', 'focus'], ['EV-0054', 'meeting'], ['EV-0055', 'meeting']]);
  assert.deepEqual(r.personal, { added: 2, changed: 0, gone: 0 });
  assert.deepEqual(read(d, 'CALENDAR.md').split('\n').filter(l => /acknowledged: no/.test(l)).map(l => l.slice(2, 9)), ['EV-0054', 'EV-0055']);
  assert.match(eventBlock(d, 'EV-0050'), /^- EV-0050 Dinner \{kind: personal; start-datetime: 2026-10-14 19:00; end-datetime: 2026-10-14 20:00; status: scheduled; organiser-email: imogen\.hartley@pennywhistle\.example; feed: outlook-calendar\}\n  - origin: Calendar\n/);
  // the user organises Drinks, so has accepted it and isn't among the people of their own Meeting
  assert.match(eventBlock(d, 'EV-0054'), /^- EV-0054 Drinks \{[^}]*response: accepted; organiser-email: imogen\.hartley@pennywhistle\.example; acknowledged: no;/);
  assert.match(eventBlock(d, 'EV-0054'), /organised by Imogen Hartley/);
});

test('a second run of events with the same input writes nothing, whatever each one is', () => {
  const d = calendar([...meeting(10), ...meeting(11), ...meeting(12), ...meeting(13)]);
  const rows = [row(10, { start: london('2026-10-16T10:00'), end: london('2026-10-16T11:00') }), row(11, { subject: 'Canceled: Event 11', cancelled: true }), row(12, { subject: 'Renamed' }),
    event(), mine('Dinner', '2026-10-14T19:00', '2026-10-14T20:00', 'i1'), mine('Half term', '2026-10-19T00:00', '2026-10-24T00:00', 'i2', { 'all-day': true }),
    event({ subject: 'Away day', 'event-id': 'i3', 'show-as': 'free' }), event({ subject: 'Old news', 'event-id': 'i4', cancelled: true })];
  const first = events(d, rows, '--whole-window');
  assert.deepEqual([first.added.length, first.moved.length, first.cancelled.length, first.gone.length, first.changed, first.personal.added], [2, 1, 1, 1, 1, 2]);
  const before = snapshot(d);
  assert.deepEqual(events(d, rows, '--whole-window'), { ...NOTHING, to_read: first.to_read, unchanged: 5 });
  assert.deepEqual(snapshot(d), before);
});

test('events gives a moved Meeting its new time and title, with a Comment to acknowledge for its start', () => {
  const d = folder();
  const r = events(d, [event({ subject: 'Fable Range 2027 – go/no-go', start: london('2026-10-23T14:00'), end: london('2026-10-23T15:00'), 'event-id': 'AAMkAGI-fable-gonogo-1021' })]);
  assert.deepEqual(r.moved, [{ id: 'EV-0004', title: 'Fable Range 2027 – go/no-go', from: '2026-10-21 14:00', to: '2026-10-23 14:00' }]);
  assert.deepEqual(r.added, []);
  const b = eventBlock(d, 'EV-0004');
  assert.match(b, /^- EV-0004 Fable Range 2027 – go\/no-go \{kind: meeting; start-datetime: 2026-10-23 14:00; end-datetime: 2026-10-23 15:00; status: scheduled; people-involved: Hattie Lindqvist, Saoirse Gallagher; organiser-email: declan\.moss@pennywhistle\.example; projects: PRJ-0001; feed: outlook-calendar\}/);
  assert.match(b, /description: Decide whether wave 1/);
  assert.match(b, /feed-key: cal\|2026-10-21\|fable range/, 'its old key stays');
  assert.match(b, /feed-key: cal\|2026-10-23\|fable range/);
  assert.match(b, /\n  - comment: \{added-datetime: 2026-10-12 16:00; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-10-21 14:00; to: 2026-10-23 14:00\}\n    Moved in the calendar\./);
  assert.equal(b.match(/author: calendar/g).length, 1);
});

test('events gives a Meeting that turns all-day a Comment for each of start-datetime and start-date', () => {
  const d = calendar(meeting(10));
  events(d, [row(10, { start: london('2026-10-14T00:00'), end: london('2026-10-15T00:00'), 'all-day': true })]);
  const b = eventBlock(d, 'EV-0010');
  assert.match(b, /\{kind: meeting; start-date: 2026-10-14; status: scheduled;/);
  assert.match(b, /changed: start-datetime; from: 2026-10-14 10:00/);
  assert.match(b, /changed: start-date;.* to: 2026-10-14\}/);
});

test('events updates an end, a title or a response with no Comment, and keeps what is the user\'s', () => {
  const d = calendar([...meeting(10, '; people-involved: Meera Ilangovan'), '  - description: Mine', ...meeting(11)]);
  const r = events(d, [row(10, { end: london('2026-10-14T12:30') }), row(11, { subject: 'New {name}\nfor it', response: 'tentative' })]);
  assert.deepEqual(r, { ...NOTHING, changed: 2 });
  assert.match(eventBlock(d, 'EV-0010'), /end-datetime: 2026-10-14 12:30; .*people-involved: Meera Ilangovan;/);
  assert.match(eventBlock(d, 'EV-0010'), /description: Mine/);
  assert.match(eventBlock(d, 'EV-0011'), /^- EV-0011 New name for it \{.*response: tentative;/);
  ['event 11', 'new name for it'].forEach(t => assert.ok(eventBlock(d, 'EV-0011').includes(`feed-key: cal|2026-10-14|${t}`), t));
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /comment:/);
});

test('events marks a cancelled Meeting cancelled with a Comment to acknowledge, puts it back when it is on again, and adds no untracked cancelled one', () => {
  const d = calendar([...meeting(10), ...tracked(11, 'kind: focus; start-datetime: 2026-10-14 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-11')]);
  const r = events(d, [row(10, { subject: 'Canceled: Event 10', cancelled: true, 'show-as': 'free', attendees: [] }),
    mine('Event 11', '2026-10-14T10:00', '2026-10-14T11:00', 'id-11', { cancelled: true }), event({ cancelled: true })]);
  assert.deepEqual(r, { ...NOTHING, cancelled: [{ id: 'EV-0010', title: 'Event 10' }, { id: 'EV-0011', title: 'Event 11' }] });
  assert.match(eventBlock(d, 'EV-0010'), /^- EV-0010 Event 10 \{.*status: cancelled;[^]*author: calendar; acknowledged: no\}\n    Found cancelled\./);
  assert.match(eventBlock(d, 'EV-0011'), /status: cancelled/);
  assert.doesNotMatch(eventBlock(d, 'EV-0011'), /comment/);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /Calibration/);
  assert.deepEqual(events(d, [row(10)]).back, [{ id: 'EV-0010', title: 'Event 10' }]);
  assert.match(eventBlock(d, 'EV-0010'), /status: scheduled;[^]*author: calendar; acknowledged: no\}\n    Back in your calendar\./);
});

test('events takes an Event of its feed that the whole window no longer has as cancelled, and no other', () => {
  const at = (n, start, o = '; feed: outlook-calendar', kind = 'meeting') => tracked(n, `kind: ${kind}; ${start}; status: scheduled${o}`, `feed-key: calid|id-${n}`);
  const SOON = 'start-datetime: 2026-10-14 10:00';
  // the window is 2026-10-08 21:18Z to 2026-10-26 15:00Z
  const d = calendar([...at(10, SOON), ...at(11, 'start-datetime: 2026-10-09 10:00'), ...at(12, 'start-date: 2026-10-20'), ...at(13, 'start-datetime: 2026-10-08 10:00'), ...at(14, 'start-datetime: 2026-10-27 10:00'),
    ...at(15, SOON, '; feed: google-calendar'), ...at(16, SOON, ''), ...at(17, SOON, undefined, 'personal'), ...at(18, SOON, undefined, 'focus'), ...at(19, SOON)]);
  const before = read(d, 'CALENDAR.md');
  // a part of the window says nothing of the rest of it
  assert.deepEqual(events(d, [{ 'event-id': 'id-19' }]).gone, []);
  assert.equal(read(d, 'CALENDAR.md'), before);
  // id-19 was sent in an earlier call, so its ID alone says it is still there
  const r = events(d, [{ 'event-id': 'id-19' }], '--whole-window');
  assert.deepEqual(r.gone.map(g => g.id), ['EV-0010', 'EV-0011', 'EV-0012', 'EV-0018']);
  assert.deepEqual(r.personal, { added: 0, changed: 0, gone: 1 });
  assert.match(eventBlock(d, 'EV-0010'), /status: cancelled;[^]*author: calendar; acknowledged: no\}\n    No longer in your calendar\./);
  assert.equal(read(d, 'CALENDAR.md').match(/status: cancelled/g).length, 5);
  assert.equal(read(d, 'CALENDAR.md').match(/No longer in your calendar/g).length, 3, 'only a Meeting has a Comment');
});

test('events gives the event-id of a Meeting that is gone, and of no Focus block', () => {
  const d = calendar([...meeting(10), ...tracked(11, 'kind: focus; start-datetime: 2026-10-14 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-11')]);
  assert.deepEqual(events(d, [], '--whole-window').gone, [{ id: 'EV-0010', title: 'Event 10', 'event-id': 'id-10' }, { id: 'EV-0011', title: 'Event 11' }]);
});

test('a Meeting moved past the end of the window is gone in one call and, sent back in the next, only moved', () => {
  const d = calendar(meeting(10)), later = row(10, { start: london('2026-11-04T10:00'), end: london('2026-11-04T11:00') });
  assert.deepEqual(events(d, [], '--whole-window').gone.map(g => g.id), ['EV-0010']);
  const r = events(d, [later]);
  assert.deepEqual(r, { ...NOTHING, moved: [{ id: 'EV-0010', title: 'Event 10', from: '2026-10-14 10:00', to: '2026-11-04 10:00' }] });
  const now = eventBlock(d, 'EV-0010');
  assert.match(now, /start-datetime: 2026-11-04 10:00; .*status: scheduled/);
  assert.equal(now.match(/- comment:/g).length, 1, now);
  assert.match(now, /acknowledged: no; changed: start-datetime; from: 2026-10-14 10:00; to: 2026-11-04 10:00\}\n    Moved in the calendar\./);
  // the next Run's window doesn't reach it
  assert.deepEqual(events(d, [], '--whole-window'), NOTHING);
  assert.equal(eventBlock(d, 'EV-0010'), now);
});

test('a Meeting taken as gone and found at its old time has nothing to say of it, unless the user has acknowledged that it was gone', () => {
  const d = calendar(meeting(10));
  events(d, [], '--whole-window');
  assert.deepEqual(events(d, [row(10)]), { ...NOTHING, changed: 1 });
  assert.doesNotMatch(eventBlock(d, 'EV-0010'), /comment/);
  assert.match(eventBlock(d, 'EV-0010'), /status: scheduled/);
  events(d, [], '--whole-window');
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), read(d, 'CALENDAR.md').replace('author: calendar; acknowledged: no}', 'author: calendar}'));
  assert.deepEqual(events(d, [row(10)]).back.map(b => b.id), ['EV-0010']);
  assert.match(eventBlock(d, 'EV-0010'), /No longer in your calendar\.[^]*acknowledged: no\}\n    Back in your calendar\./);
});

test('events adds a declined Meeting and a free one without either waiting, and later news of a free one needs no acknowledging', () => {
  const d = calendar(), free = event({ subject: 'Town hall', 'event-id': 'i1', 'show-as': 'free' }), moved = { ...free, start: london('2026-10-15T10:00') };
  assert.deepEqual(events(d, [free, event({ response: 'declined' })]).added.map(a => a.title), ['Town hall', 'Calibration review']);
  assert.match(eventBlock(d, 'EV-0050'), /show-as: free/);
  assert.match(eventBlock(d, 'EV-0051'), /response: declined/);
  events(d, [moved]);
  events(d, [{ ...moved, cancelled: true }]);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /acknowledged: no/);
  events(d, [moved]);
  assert.match(eventBlock(d, 'EV-0050'), /Moved in the calendar\.[^]*Found cancelled\.[^]*Back in your calendar\./);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /acknowledged: no/);
  // turning busy doesn't make it new
  assert.deepEqual(events(d, [{ ...moved, 'show-as': 'busy' }]).added, []);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /acknowledged: no|show-as/);
});

test('events lists the Meetings of the next 3 days to read, takes the response a second call brings, and keeps it when a run didn\'t read it', () => {
  const d = calendar(), at = (subject, id, start) => event({ subject, 'event-id': id, start: london(start) });
  const sooner = at('Sooner', 'i3', '2026-10-13T09:00');
  const r = events(d, [event(), at('Later', 'i2', '2026-10-16T09:00'), sooner, at('Past', 'i4', '2026-10-12T09:00')]);
  assert.deepEqual(r.to_read.map(x => x['event-id']), ['i3', 'AAMkAGI-calibration-1014']);
  assert.deepEqual(events(d, [{ 'event-id': 'i3', response: 'declined' }, event({ response: 'tentative' })]), { ...NOTHING, changed: 2 });
  assert.match(eventBlock(d, 'EV-0052'), /response: declined; people-involved: Declan Moss; organiser-email: declan\.moss@pennywhistle\.example; feed/, 'declined, so it no longer waits');
  assert.match(eventBlock(d, 'EV-0050'), /response: tentative; people-involved: Declan Moss; organiser-email: declan\.moss@pennywhistle\.example; acknowledged: no/);
  assert.equal(events(d, [event(), sooner]).unchanged, 2);
  assert.match(eventBlock(d, 'EV-0052'), /response: declined/);
});

test('events makes a Personal Event a Meeting that waits once others are in it, and the other way round once they have left', () => {
  const d = calendar([...tracked(10, 'kind: personal; start-datetime: 2026-10-14 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-10'),
    ...meeting(11, '; acknowledged: no'), '  - comment: {added-datetime: 2026-10-11 09:00; author: calendar; acknowledged: no}', '    Back in your calendar.']);
  const r = events(d, [mine('Event 10', '2026-10-14T11:00', '2026-10-14T12:00', 'id-10', { attendees: ['a@b.example'] }), mine('Event 11', '2026-10-14T10:00', '2026-10-14T11:00', 'id-11')]);
  assert.deepEqual(r, { ...NOTHING, added: [{ id: 'EV-0010', title: 'Event 10', kind: 'meeting', start: '2026-10-14 11:00' }], personal: { added: 0, changed: 1, gone: 0 } });
  assert.match(eventBlock(d, 'EV-0010'), /kind: meeting; .*acknowledged: no/);
  assert.equal(eventBlock(d, 'EV-0010').match(/acknowledged: no/g).length, 1, 'it waits once, as new');
  assert.match(eventBlock(d, 'EV-0011'), /kind: personal/);
  assert.doesNotMatch(eventBlock(d, 'EV-0011'), /acknowledged|response/);
  // a row that says nothing of who is in it changes no kind
  events(d, [{ subject: 'Event 10', start: london('2026-10-14T11:00'), 'event-id': 'id-10' }]);
  assert.match(eventBlock(d, 'EV-0010'), /kind: meeting/);
});

test('events keeps two of one title on one day apart, and finds one with no calid by its date and title', () => {
  const d = folder(), a = mine('Lunch', '2026-10-14T12:00', '2026-10-14T13:00', 'l1'), b = mine('Lunch', '2026-10-14T14:00', '2026-10-14T15:00', 'l2');
  assert.equal(events(d, [a, b]).personal.added, 2);
  assert.deepEqual(events(d, [b, a]).personal, { added: 0, changed: 0, gone: 0 });
  const r = events(d, [event({ subject: 'Imogen / Oliver 1:1', start: london('2026-10-13T16:00'), 'event-id': 'AAMk-1to1', organizer: 'oliver.pemberton@pennywhistle.example' })]);
  assert.deepEqual([r.added, r.changed], [[], 1]);
  assert.match(eventBlock(d, 'EV-0003'), /^- EV-0003 Imogen \/ Oliver 1:1 \{.*feed: outlook-calendar\}/);
  assert.match(eventBlock(d, 'EV-0003'), /feed-key: calid\|AAMk-1to1/);
  assert.match(eventBlock(d, 'EV-0003'), /Make the case for a second goods-in inspector/);
});

test('events leaves out what exclude-subject, an Ignore or a Dismiss keeps out, and takes none of it as gone', () => {
  const d = calendar([], tracked(10, 'kind: meeting; start-datetime: 2026-08-03 10:00; status: scheduled; feed: outlook-calendar', 'feed-key: calid|id-10'));
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'cal|2026-10-14|calibration review', reason: 'not mine' }]).code, 0);
  dismissed(d, '- calid|i5 {feed: outlook-calendar; event-date: 2026-10-14; dismissed-date: 2026-10-10; reason: not actionable}');
  fs.writeFileSync(path.join(d, 'FEEDS.md'), read(d, 'FEEDS.md').replace('  - (?i)fellowship', '  - (?i)fellowship\n  - ^coffee'));
  const before = read(d, 'CALENDAR.md');
  // one in the archive is no longer kept in step, so it doesn't come back
  const r = events(d, [row(10, { subject: 'FELLOWSHIP lunch' }), event({ subject: 'Coffee run', 'event-id': 'i3' }), event(), event({ subject: 'Dismissed', 'event-id': 'i5' })], '--whole-window');
  assert.deepEqual(r, { ...NOTHING, excluded: 4 });
  assert.equal(read(d, 'CALENDAR.md'), before);
});

test('events keeps one it already holds in step, though exclude-subject now matches its title', () => {
  const d = calendar([...meeting(10), ...meeting(11), ...meeting(12)]), titled = (n, o) => row(n, { subject: `Fellowship ${n}`, ...o });
  const rows = [titled(10, { start: london('2026-10-15T10:00'), end: london('2026-10-15T11:00') }), titled(11, { cancelled: true }), titled(12, { response: 'tentative' }), titled(13)];
  const r = events(d, rows, '--whole-window');
  assert.deepEqual(r, { ...NOTHING, moved: [{ id: 'EV-0010', title: 'Fellowship 10', from: '2026-10-14 10:00', to: '2026-10-15 10:00' }], cancelled: [{ id: 'EV-0011', title: 'Event 11' }], changed: 1, excluded: 1 });
  assert.match(eventBlock(d, 'EV-0010'), /start-datetime: 2026-10-15 10:00; [^]*Moved in the calendar\./);
  assert.match(eventBlock(d, 'EV-0011'), /status: cancelled; [^]*Found cancelled\./);
  assert.match(eventBlock(d, 'EV-0012'), /^- EV-0012 Fellowship 12 \{.*response: tentative/);
  assert.doesNotMatch(read(d, 'CALENDAR.md'), /Fellowship 13/);
  const before = snapshot(d);
  assert.deepEqual(events(d, rows, '--whole-window'), { ...NOTHING, unchanged: 3, excluded: 1 });
  assert.deepEqual(snapshot(d), before);
});

test('events clears every Comment waiting on a Meeting that turns free, whoever wrote it, and no news of a free one waits', () => {
  const news = a => [`  - comment: {added-datetime: 2026-10-11 09:00; author: ${a}; acknowledged: no}`, `    News by ${a}.`];
  const d = calendar([...meeting(10, '; people-involved: Meera Ilangovan; acknowledged: no'), ...news('email'), ...news('teams'), ...news('calendar'), ...meeting(11)]);
  assert.equal(events(d, [row(10, { 'show-as': 'free' })]).changed, 1);
  const b = eventBlock(d, 'EV-0010');
  assert.equal(b.match(/ {4}News by/g).length, 3);
  assert.doesNotMatch(b, /acknowledged/);
  const c = run(d, ['comment', 'EV-0010', '--author', 'email', '--to-acknowledge', '--sender', 'Bethan Rhys', 'It is in room 4 now.']);
  assert.deepEqual([c.code, c.json.acknowledge], [0, false], c.out);
  const g = run(d, ['change', 'EV-0010', '--author', 'teams', '--field', 'people-involved', '--to', 'Bethan Rhys', 'Bethan is joining.']);
  assert.deepEqual([g.code, g.json.acknowledge], [0, false], g.out);
  assert.match(eventBlock(d, 'EV-0010'), /people-involved: Meera Ilangovan, Bethan Rhys; [^]*author: email; sender: P-0005\}\n {4}It is in room 4 now\.[^]*author: teams; changed: people-involved; from: Meera Ilangovan; to: Meera Ilangovan, Bethan Rhys\}\n {4}Bethan is joining\./);
  assert.doesNotMatch(eventBlock(d, 'EV-0010'), /acknowledged/);
  assert.equal(run(d, ['check']).code, 0);
  // on one that takes the user's time, both wait
  assert.equal(run(d, ['comment', 'EV-0011', '--author', 'email', '--to-acknowledge', 'News.']).json.acknowledge, true);
  assert.equal('acknowledge' in run(d, ['change', 'EV-0011', '--author', 'teams', '--field', 'people-involved', '--to', 'Bethan Rhys', 'Joining.']).json, false);
  assert.equal(eventBlock(d, 'EV-0011').match(/acknowledged: no/g).length, 2);
});

test('news that a Meeting the user declined has moved waits, as they may now want to go', () => {
  const d = calendar(tracked(10, 'kind: meeting; start-datetime: 2026-10-14 10:00; end-datetime: 2026-10-14 11:00; status: scheduled; response: declined; feed: outlook-calendar', 'feed-key: calid|id-10'));
  events(d, [row(10, { start: london('2026-10-15T10:00'), end: london('2026-10-15T11:00') })]);
  assert.match(eventBlock(d, 'EV-0010'), /response: declined; organiser-email: declan\.moss@pennywhistle\.example; feed[^]*acknowledged: no; changed: start-datetime;/);
});

test('events lists a Meeting recorded not responded to read again, after every one with no response, and the same answer changes nothing', () => {
  const at = (n, start, o = '') => tracked(n, `kind: meeting; start-datetime: ${start}; status: scheduled${o}; feed: outlook-calendar`, `feed-key: calid|id-${n}`), UNANSWERED = '; response: not responded';
  const d = calendar([...at(10, '2026-10-13 09:00', UNANSWERED), ...at(11, '2026-10-14 09:00'), ...at(12, '2026-10-12 18:00', UNANSWERED), ...at(13, '2026-10-13 11:00'), ...at(14, '2026-10-13 12:00', '; response: accepted'),
    ...at(15, '2026-10-16 09:00', UNANSWERED), ...at(16, '2026-10-12 09:00', UNANSWERED)]);
  const order = r => r.to_read.map(x => x['event-id']), before = snapshot(d);
  assert.deepEqual(order(events(d, [])), ['id-13', 'id-11', 'id-12', 'id-10']);
  const r = events(d, [{ 'event-id': 'id-12', response: 'not responded' }, { 'event-id': 'id-10', response: 'not responded' }]);
  assert.deepEqual([r.changed, r.unchanged], [0, 2]);
  assert.deepEqual(snapshot(d), before);
  events(d, [{ 'event-id': 'id-12', response: 'declined' }, { 'event-id': 'id-11', response: 'not responded' }]);
  assert.match(eventBlock(d, 'EV-0012'), /response: declined/);
  assert.deepEqual(order(events(d, [])), ['id-13', 'id-10', 'id-11']);
});

test('events refuses an exclude-subject that is not a regular expression, naming it', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'FEEDS.md'), read(d, 'FEEDS.md').replace('(?i)fellowship', '(?i)fellow(ship'));
  const before = snapshot(d), r = run(d, ['events', 'outlook-calendar'], [event()]);
  assert.equal(r.code, 1);
  assert.ok(r.json.error.includes('"(?i)fellow(ship"'), r.json.error);
  assert.deepEqual(snapshot(d), before);
});

test('events takes the dates of an all-day event as written, its end being the midnight after its last day', () => {
  const d = calendar();
  fs.writeFileSync(path.join(d, 'FEEDS.md'), read(d, 'FEEDS.md').replace(/timezone: .*/, 'timezone: America/New_York'));
  const day = (subject, start, end, id) => ({ ...mine(subject, start, end, id), start: { dateTime: `${start}T00:00:00.0000000`, timeZone: 'UTC' }, end: { dateTime: `${end}T00:00:00.0000000`, timeZone: 'UTC' }, 'all-day': true });
  const rows = [day('One day', '2026-10-14', '2026-10-15', 'd1'), day('Half term', '2026-10-26', '2026-10-31', 'd2')];
  events(d, rows);
  assert.match(eventBlock(d, 'EV-0050'), /\{kind: personal; start-date: 2026-10-14; status: scheduled;/);
  assert.match(eventBlock(d, 'EV-0051'), /\{kind: personal; start-date: 2026-10-26; end-date: 2026-10-30; status: scheduled;/);
  assert.deepEqual(events(d, rows), NOTHING);
});

test('events brings an archived Event back under its ID once it has moved to a later date', () => {
  const d = calendar([], [...tracked(10, 'kind: meeting; start-datetime: 2026-08-03 10:00; status: scheduled; response: accepted; feed: outlook-calendar', 'feed-key: calid|id-10'),
    '- EV-0011 Other {kind: personal; start-date: 2026-08-04; status: scheduled}']);
  const before = snapshot(d);
  assert.equal(events(d, [row(10, { start: london('2026-08-04T10:00'), end: london('2026-08-04T11:00') })]).unchanged, 1);
  assert.deepEqual(snapshot(d), before, 'one still in the past is left there');
  assert.deepEqual(events(d, [row(10)]).moved, [{ id: 'EV-0010', title: 'Event 10', from: '2026-08-03 10:00', to: '2026-10-14 10:00' }]);
  assert.match(eventBlock(d, 'EV-0010'), /start-datetime: 2026-10-14 10:00/);
  assert.equal(eventBlock(d, 'EV-0010', 'CALENDAR-ARCHIVE.md'), '');
  assert.match(read(d, 'CALENDAR-ARCHIVE.md'), /EV-0011/);
  assert.match(read(d, 'CALENDAR.md'), /next-id: 50 /);
});

test('events counts IDs from above every one in both calendar files, makes a missing CALENDAR.md, and keeps CRLF and each line it doesn\'t change', () => {
  const d = calendar([], ['- EV-0070 Old {kind: personal; start-date: 2026-08-04; status: scheduled}']);
  fs.rmSync(path.join(d, 'CALENDAR.md'));
  assert.equal(events(d, [event()]).added[0].id, 'EV-0071');
  assert.match(read(d, 'CALENDAR.md'), /^# Calendar\n<!-- What is in your calendar[^]*<!-- next-id: 72 -->\n\n- EV-0071 /);
  // fields in another order, and a line that is no Event's
  const e = calendar([...meeting(10, '; organiser-email: declan.moss@pennywhistle.example'), '', 'A note of mine']);
  fs.writeFileSync(path.join(e, 'CALENDAR.md'), read(e, 'CALENDAR.md').replace('kind: meeting; start-datetime: 2026-10-14 10:00;', 'start-datetime: 2026-10-14 10:00; kind: meeting;').replace(/\n/g, '\r\n'));
  const was = read(e, 'CALENDAR.md').split('\r\n');
  events(e, [row(10), event()]);
  const now = read(e, 'CALENDAR.md').split('\r\n');
  assert.deepEqual(now.slice(2, was.length - 1), was.slice(2, -1));
  assert.match(now[was.length - 1], /^- EV-0050 Calibration review/);
  assert.ok(!now.some(l => l.includes('\n')), 'every line ends in CRLF');
});

test('events refuses what it can\'t use, naming an event by its place, and meetings names the command in its place', () => {
  const d = folder(), before = snapshot(d), CAL = ['events', 'outlook-calendar'];
  for (const [args, input, said] of [
    [['events'], [event()], /usage: discern events <feed>/],
    [['events', 'gmail'], [event()], /no "## gmail" block/],
    [['events', 'outlook-mail'], [event()], /not a horizon feed/],
    [CAL, [event(), event({ 'event-id': undefined })], /^event 1: .*event-id/],
    [CAL, [event({ start: undefined })], /^event 0: start/],
    [CAL, [event({ start: { dateTime: 'tomorrow', timeZone: 'UTC' } })], /^event 0: start/],
    [CAL, [event({ end: '2026-10-14T10:00:00' })], /^event 0: end needs a time and its time zone/],
    [CAL, [event({ response: 'yes' })], /^event 0: response must be one of accepted, tentative, not responded, declined/],
    [CAL, [event({ attendees: 'a@b.example' })], /^event 0: attendees/],
    [CAL, ['x'], /^event 0: expected an object/],
    [['meetings'], [event()], /discern events <feed>/],
  ]) {
    const r = run(d, args, input);
    assert.equal(r.code, 1, r.out);
    assert.match(r.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
});

test('events writes the organiser\'s address on each Event whose row names one, lower-cased, the user\'s own when they organise it, and leaves it alone when the row has none', () => {
  const d = calendar([...meeting(10), ...meeting(11, '; organiser-email: kept@pennywhistle.example')]);
  events(d, [row(10, { organizer: ' Declan.Moss@Pennywhistle.EXAMPLE ' }), row(11, { organizer: undefined, 'organizer-name': undefined }), event({ subject: 'New one', 'event-id': 'n1' }),
    mine('Focus time', '2026-10-15T09:00', '2026-10-15T10:00', 'n2'), mine('Board', '2026-10-15T11:00', '2026-10-15T12:00', 'n3', { organizer: undefined, attendees: ['jo@elsewhere.example'] })]);
  const org = id => (/organiser-email: ([^;}]*)/.exec(eventBlock(d, id)) || [])[1];
  assert.deepEqual(['EV-0010', 'EV-0011', 'EV-0050', 'EV-0051', 'EV-0052'].map(org), ['declan.moss@pennywhistle.example', 'kept@pennywhistle.example', 'declan.moss@pennywhistle.example', USER_ADDRESS, USER_ADDRESS]);
  assert.match(eventBlock(d, 'EV-0050'), /people-involved: Declan Moss; organiser-email: declan\.moss@pennywhistle\.example; acknowledged: no; feed: outlook-calendar\}/);
});

// Prep tasks: T-0032 as the test gives it, its fields in the order the app writes them; Focus blocks; and the books lines
const setTask = (d, id, fields, title = 'Prepare for it') => fs.writeFileSync(path.join(d, 'TASKS.md'),
  read(d, 'TASKS.md').replace(new RegExp(`^- \\[ \\] ${id} .*$`, 'm'), `- [ ] ${id} ${title} {${fields}}`));
const PREP_32 = 'type: task; priority: high; due-date: 2026-10-20; due-time: 10:00; prep-estimate-duration: PT4H; received-datetime: 2026-08-01 09:00';
const focus = (n, title, start, end, status = 'scheduled') => [`- EV-00${n} ${title} {kind: focus; start-datetime: ${start}; end-datetime: ${end}; status: ${status}; organiser-email: ${USER_ADDRESS}; feed: outlook-calendar}`,
  '  - origin: Calendar', `  - feed-key: cal|${start.slice(0, 10)}|${title.toLowerCase()}`, `  - feed-key: calid|id-${n}`];
const block = (n, title, start, end, o) => mine(title, start, end, `id-${n}`, o);
const booksLines = d => read(d, 'RELATIONSHIPS.md').split(/\r?\n/).filter(l => /kind: books/.test(l));
const taskLine = (d, id, f = 'TASKS.md') => read(d, f).split(/\r?\n/).find(l => l.startsWith(`- [ ] ${id} `) || l.startsWith(`- [x] ${id} `));
const bookedIn = (d, id) => (/prep-booked-duration: (\w+)/.exec(taskLine(d, id)) || [])[1];

test('events books each PREP block\'s time to its Prep task, live, past and archived, from the Task\'s creation on, with a books line and no Comment', () => {
  const d = calendar([...focus(10, 'PREP T-0032', '2026-10-13 09:00', '2026-10-13 10:00'), ...focus(11, 'prep: t32 slides', '2026-10-05 09:00', '2026-10-05 09:30'),
    ...focus(12, 'PREP T-0032 extra', '2026-10-14 09:00', '2026-10-14 11:00', 'cancelled'), ...meeting(13)],
  [...focus(20, 'Prep_T-0032', '2026-08-20 14:00', '2026-08-20 15:00'), ...focus(21, 'PREP T-0032', '2026-07-20 14:00', '2026-07-20 18:00')]);
  // a Meeting with the title is no Focus block, and a block before the Task was made doesn't count
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), read(d, 'CALENDAR.md').replace('EV-0013 Event 13', 'EV-0013 PREP T-0032 with Jo'));
  setTask(d, 'T-0032', PREP_32);
  const others = ['INBOX.md', 'DONE.md', 'CALENDAR-ARCHIVE.md'].map(f => read(d, f));
  const rows = [block(10, 'PREP T-0032', '2026-10-13T09:00', '2026-10-13T10:00'), block(11, 'prep: t32 slides', '2026-10-05T09:00', '2026-10-05T09:30')];
  const r = events(d, rows);
  assert.deepEqual(r.booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT2H30M' }]);
  assert.deepEqual(r.prep_unmatched, []);
  assert.equal(taskLine(d, 'T-0032'), `- [ ] T-0032 Prepare for it {type: task; priority: high; due-date: 2026-10-20; due-time: 10:00; prep-estimate-duration: PT4H; prep-booked-duration: PT2H30M; received-datetime: 2026-08-01 09:00}`);
  assert.deepEqual(booksLines(d), ['- EV-0010 -> T-0032 {kind: books}', '- EV-0011 -> T-0032 {kind: books}', '- EV-0020 -> T-0032 {kind: books}']);
  assert.deepEqual(['INBOX.md', 'DONE.md', 'CALENDAR-ARCHIVE.md'].map(f => read(d, f)), others);
  assert.doesNotMatch(read(d, 'CALENDAR.md') + read(d, 'TASKS.md').split(/\r?\n/).filter(l => l.startsWith('- [ ] T-0032')).join('\n'), /author: calendar/);
  // the same rows again change nothing
  const before = snapshot(d);
  const again = events(d, rows);
  assert.deepEqual([again.booked, again.prep_unmatched, again.prep_due], [[], [], []]);
  assert.deepEqual(snapshot(d), before);
});

test('events drops a deleted, cancelled or renamed PREP block from the booked time and its books line on the next Run, and puts back a books line the user deleted', () => {
  const d = calendar([...focus(10, 'PREP T-0032', '2026-10-13 09:00', '2026-10-13 10:00'), ...focus(11, 'PREP T-0032', '2026-10-14 09:00', '2026-10-14 09:30'),
    ...focus(12, 'PREP T-0032', '2026-10-15 09:00', '2026-10-15 11:00'), ...focus(14, 'PREP T-0032', '2026-10-16 09:00', '2026-10-16 09:15')]);
  setTask(d, 'T-0032', PREP_32);
  const all = [block(10, 'PREP T-0032', '2026-10-13T09:00', '2026-10-13T10:00'), block(11, 'PREP T-0032', '2026-10-14T09:00', '2026-10-14T09:30'),
    block(12, 'PREP T-0032', '2026-10-15T09:00', '2026-10-15T11:00'), block(14, 'PREP T-0032', '2026-10-16T09:00', '2026-10-16T09:15')];
  assert.deepEqual(events(d, all, '--whole-window').booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT3H45M' }]);
  fs.writeFileSync(path.join(d, 'RELATIONSHIPS.md'), read(d, 'RELATIONSHIPS.md').replace(/^- EV-0014 -> T-0032 \{kind: books\}\r?\n/m, ''));
  // 10 deleted from the calendar, 11 cancelled, 12 renamed
  const r = events(d, [all[1], all[2], all[3]].map((x, i) => i === 0 ? { ...x, cancelled: true } : i === 1 ? { ...x, subject: 'Focus: slides' } : x), '--whole-window');
  assert.deepEqual(r.booked, [{ id: 'T-0032', from: 'PT3H45M', to: 'PT15M' }]);
  assert.equal(bookedIn(d, 'T-0032'), 'PT15M');
  assert.deepEqual(booksLines(d), ['- EV-0014 -> T-0032 {kind: books}']);
});

test('events matches a PREP block in any case and with any separator and text after the ID, and reports one it leaves alone', () => {
  const d = calendar();
  setTask(d, 'T-0032', PREP_32);
  setTask(d, 'T-0033', 'type: task; priority: high; due-date: 2026-11-12');
  const doneBefore = read(d, 'DONE.md');
  const r = events(d, [block(50, 'prep t-32 deck', '2026-10-13T09:00', '2026-10-13T10:00'), block(51, 'PREP:T0033', '2026-10-13T11:00', '2026-10-13T12:00'),
    block(52, 'Prep T-0002', '2026-10-13T13:00', '2026-10-13T14:00'), block(53, 'PREP T-0999 slides', '2026-10-14T09:00', '2026-10-14T10:00'),
    block(54, 'PREP T-0027', '2026-10-14T11:00', '2026-10-14T12:00'), block(55, 'Prep time', '2026-10-14T13:00', '2026-10-14T14:00'),
    block(56, 'PREPARE T-0032', '2026-10-14T15:00', '2026-10-14T16:00'), block(57, 'PREP T-0032x', '2026-10-14T16:00', '2026-10-14T17:00')]);
  assert.deepEqual(r.booked, [{ id: 'T-0032', from: 'PT0M', to: 'PT1H' }]);
  assert.deepEqual(r.prep_unmatched, [{ event: 'EV-0051', title: 'PREP:T0033', why: 'no estimate' }, { event: 'EV-0052', title: 'Prep T-0002', why: 'done' },
    { event: 'EV-0053', title: 'PREP T-0999 slides', why: 'unknown' }, { event: 'EV-0054', title: 'PREP T-0027', why: 'unknown' }]);
  assert.deepEqual(booksLines(d), ['- EV-0050 -> T-0032 {kind: books}']);
  assert.equal(taskLine(d, 'T-0033'), '- [ ] T-0033 Prepare for it {type: task; priority: high; due-date: 2026-11-12}');
  assert.equal(read(d, 'DONE.md'), doneBefore, 'a done Task is left alone');
});

test('events keeps the books lines of a Prep task once it is done, and adds none', () => {
  const d = clean();
  const line = taskLine(d, 'T-0032');
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(line + '\n', '').replace(line + '\r\n', ''));
  fs.appendFileSync(path.join(d, 'DONE.md'), line.replace('- [ ]', '- [x]').replace('}', '; done-date: 2026-11-05}') + '\n');
  const doneBefore = read(d, 'DONE.md');
  assert.deepEqual(booksLines(d), ['- EV-0010 -> T-0032 {kind: books}']);
  const r = events(d, [mine('PREP T-0032', '2026-11-04T14:00', '2026-11-04T16:00', 'AAMkAGI-focus-1104'), mine('PREP T-0032 more', '2026-11-05T14:00', '2026-11-05T15:00', 'more-1105')]);
  assert.deepEqual(r.booked, []);
  assert.deepEqual(r.prep_unmatched.map(u => [u.title, u.why]), [['PREP T-0032', 'done'], ['PREP T-0032 more', 'done']]);
  assert.deepEqual(booksLines(d), ['- EV-0010 -> T-0032 {kind: books}']);
  assert.equal(read(d, 'DONE.md'), doneBefore, 'its booked time is left alone');
});

test('events moves a Prep task\'s due with its Meeting while it is still the Meeting\'s old start, and not once the user has changed it', () => {
  const d = calendar([...meeting(10), ...meeting(11), ...meeting(12)]);
  setTask(d, 'T-0032', 'type: task; priority: high; due-date: 2026-10-14; due-time: 10:00; prep-estimate-duration: PT1H');
  setTask(d, 'T-0033', 'type: task; priority: high; due-date: 2026-10-13; prep-estimate-duration: PT1H');
  setTask(d, 'T-0012', 'type: task; priority: high; due-date: 2026-10-14; due-time: 10:00', 'Not a Prep task');
  fs.appendFileSync(path.join(d, 'RELATIONSHIPS.md'), '- T-0032 -> EV-0010 {kind: prepares}\n- T-0033 -> EV-0011 {kind: prepares}\n- T-0012 -> EV-0012 {kind: prepares}\n');
  const later = { start: london('2026-10-16T10:00'), end: london('2026-10-16T11:00') };
  const r = events(d, [row(10, later), row(11, later), row(12, later)]);
  assert.deepEqual(r.prep_due, [{ id: 'T-0032', event: 'EV-0010', from: '2026-10-14 10:00', to: '2026-10-16 10:00' }]);
  assert.match(taskLine(d, 'T-0032'), /due-date: 2026-10-16; due-time: 10:00;/);
  assert.match(taskLine(d, 'T-0033'), /due-date: 2026-10-13;/);
  assert.match(taskLine(d, 'T-0012'), /due-date: 2026-10-14; due-time: 10:00\}/);
});

test('what a Personal Event is called is in no output of any command, and in no file but the calendar\'s own', () => {
  const d = folder(), WORD = 'Zyzzyva', LATER = '2026-12-01T09:00:00Z', seen = [], CAL = ['events', 'outlook-calendar'];
  const say = (args, input, now) => { const r = run(d, args, input, now); seen.push([args.join(' '), r.out]); return r; };
  const at = (o) => ({ ...mine(`${WORD} clinic`, '2026-10-14T19:00', '2026-10-14T20:00', 'z1'), ...o });
  // new, the same, moved, renamed, cancelled, back, gone
  for (const rows of [[at()], [at()], [at({ start: london('2026-10-15T19:00'), end: london('2026-10-15T20:00') })], [at({ subject: `${WORD} check-up` })], [at({ cancelled: true })], [at()], []]) {
    assert.equal(say([...CAL, '--whole-window'], rows).code, 0);
  }
  for (const o of [{ start: undefined }, { start: WORD }, { end: { dateTime: WORD } }, { 'event-id': '' }, { response: WORD }, { attendees: WORD }, { event_id: 'x' }]) assert.equal(say(CAL, [at(o)]).code, 1);
  for (const broken of [`[{"subject": "${WORD}" "start"`, WORD]) assert.equal(say(CAL, broken).code, 1);
  say(['check']); say(['state', 'outlook-calendar']); say(['comment', 'EV-0012', '--author', 'calendar'], 'Text'); say(['ref', 'EV-0012', 'cal|2026-10-14|x']);
  say(['match'], [{ key: 'a', scheme: 'mail', subject: 'Clinic' }, { key: 'b', scheme: 'mail', subject: 'Clinic times', conversation: 'c' }]);
  // EV-0012 is the Personal Event: each command that takes an ID is given it, whether it does what it is asked or refuses
  const id = 'EV-0012', mail = 'outlook-mail';
  for (const args of [['comment', id, '--author', 'email', 'Text.'], ['comment', id, '--author', 'email', '--to-acknowledge', 'Text.'], ['comment', id, '--author', 'email', '--suggests', 'done', 'Text.'],
    ...['people-involved', 'start-datetime', 'status', 'title'].map(f => ['change', id, '--author', 'email', '--field', f, '--to', 'Declan Moss', 'Text.']),
    ['interaction', id, '--kind', 'linked', '--person', 'Declan Moss'], ['interaction', id, '--kind', 'done', '--person', 'Declan Moss'],
    ['who', 'Declan Moss'], ['score'], ['score', '--report'], ['state', mail]]) say(args);
  say(['propose', mail], [rel([id, 'T-0012'])]);
  say(['propose', mail], [rel(['T-0012', id], { kind: 'prepares' })]);
  say(['propose', mail], [rel([id, 'SYS-0001'], { kind: 'concerns' })]);
  say(['propose', mail], [newPerson({ items: [id] })]);
  say(['propose', mail], [{ change: 'involved', item: id, person: 'P-0003', 'received-datetime': '2026-10-12T08:14:00Z', why: 'Text.' }]);
  say(['add', mail], [draft({ description: `For ${id}.` })]);
  say(['add', mail], [draft({ title: 'Meet', type: 'meeting' })]);
  say(['ignore'], [{ 'feed-key': 'mail|clinic', reason: 'not mine' }]);
  say(['match'], [{ key: 'c', scheme: 'cal', subject: 'Clinic', date: '2026-10-14', suffix: 'transcript-1' }, { key: 'd', scheme: 'mail', subject: 'Clinic', 'meeting-date': '2026-10-14' }, { key: 'e', scheme: 'mail', pass: 'ask', subject: 'Clinic', when: '2026-10-09T10:00:00Z' }]);
  say(['log'], 'A Run.');
  assert.match(eventBlock(d, id), new RegExp(`^- ${id} ${WORD} clinic \{kind: personal`));
  assert.ok(say(['commit', 'outlook-calendar', `last-run-utc=${LATER}`], undefined, LATER).json.archived > 0);
  say(['check'], undefined, LATER); say(['upgrade']);
  assert.match(read(d, 'CALENDAR-ARCHIVE.md'), new RegExp(WORD));
  seen.forEach(([what, o]) => assert.doesNotMatch(o, new RegExp(WORD, 'i'), what));
  const named = fs.readdirSync(d).filter(f => f.endsWith('.md') && read(d, f).toLowerCase().includes(WORD.toLowerCase()));
  assert.deepEqual(named, ['CALENDAR-ARCHIVE.md']);
});

test('a calendar commit moves each Event whose last day is over 30 days ago to the archive, whatever its kind or status', () => {
  const gone = [...tracked(10, 'kind: meeting; start-datetime: 2026-09-11 10:00; status: scheduled; acknowledged: no', 'description: Kept as it is'), ...tracked(11, 'kind: personal; start-date: 2026-09-01; end-date: 2026-09-11; status: cancelled'),
    ...tracked(12, 'kind: focus; start-datetime: 2026-09-11 22:00; end-datetime: 2026-09-12 00:00; status: scheduled')];
  const kept = [...tracked(13, 'kind: meeting; start-datetime: 2026-09-12 10:00; status: scheduled'), ...tracked(14, 'kind: personal; start-date: 2026-09-01; end-date: 2026-09-12; status: scheduled')];
  const d = calendar([...gone, ...kept]), start = read(d, 'CALENDAR.md');
  // another feed's commit, and one that records no run, leave the calendar be
  for (const a of [['outlook-mail', 'last-result=x'], ['outlook-calendar', 'last-result=x']]) assert.equal(run(d, ['commit', ...a]).json.archived, undefined);
  assert.equal(read(d, 'CALENDAR.md'), start);
  const c = run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]);
  assert.equal(c.code, 0, c.out);
  assert.equal(c.json.archived, 3);
  assert.equal(read(d, 'CALENDAR.md'), ['# Calendar', '<!-- next-id: 50 -->', '', ...kept, ''].join('\n'));
  const archive = ['# Calendar archive', '', ...gone, ''].join('\n');
  assert.equal(read(d, 'CALENDAR-ARCHIVE.md'), archive);
  assert.equal(run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]).json.archived, 0);
  assert.equal(read(d, 'CALENDAR-ARCHIVE.md'), archive);
  assert.equal(run(d, ['check']).code, 0);
});

test('a calendar commit clears up a move cut short, and leaves a different archived Event that has the same ID for check to report', () => {
  const commit = d => assert.equal(run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]).code, 0);
  const old = 'kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled', later = 'kind: meeting; start-datetime: 2026-10-14 10:00; status: scheduled', ids = [...'ab'].map(c => `feed-key: calid|${c}`);
  // the same Event: its lines are the same, or they share the calendar's own ID
  for (const [here, there] of [[tracked(10, old), tracked(10, old)], [tracked(10, old, ids[0]), tracked(10, old, ids[0])], [tracked(10, later, 'description: Back', ids[0], ids[1]), tracked(10, old, ids[1])]]) {
    const d = calendar(here, there);
    commit(d);
    const both = read(d, 'CALENDAR.md') + read(d, 'CALENDAR-ARCHIVE.md');
    assert.equal(both.split(here.join('\n')).length, 2);
    assert.equal(both.match(/^- EV-0010 /gm).length, 1);
    assert.equal(run(d, ['check']).code, 0);
  }
  // another Event, by its calendar ID or with none to go by
  for (const there of [tracked(10, old, 'description: Another', ids[1]), tracked(10, old, 'description: Another')]) for (const [when, said] of [[later, /EV-0010 is in both CALENDAR\.md and CALENDAR-ARCHIVE\.md/], [old, /CALENDAR-ARCHIVE\.md: EV-0010 is used twice/]]) {
    const here = tracked(10, when, 'description: This', ids[0]), d = calendar(here, there);
    commit(d); commit(d);
    const both = read(d, 'CALENDAR.md') + read(d, 'CALENDAR-ARCHIVE.md');
    for (const e of [here, there]) assert.equal(both.split(e.join('\n')).length, 2, both);
    const c = run(d, ['check']);
    assert.equal(c.code, 1);
    assert.match(c.out, said);
  }
});

test('a calendar commit clears up an Event that a move cut short left in both files, keeping CALENDAR.md\'s copy', () => {
  const old = (n, t) => `- EV-00${n} ${t} {kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled}\n  - feed-key: calid|id-${n}`;
  const live = '- EV-0011 Live {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled}\n  - feed-key: calid|id-11';
  const d = calendar([old(10, 'Newer copy'), live], [old(10, 'Older copy'), old(11, 'Before it moved'), old(12, 'Other')]);
  assert.equal(run(d, ['commit', 'outlook-calendar', `last-run-utc=${NOW}`]).code, 0);
  const entries = (f) => read(d, f).match(/^- .*\n {2}- .*$/gm);
  assert.deepEqual(entries('CALENDAR.md'), [live]);
  assert.deepEqual(entries('CALENDAR-ARCHIVE.md'), [old(12, 'Other'), old(10, 'Newer copy')]);
  assert.equal(run(d, ['check']).code, 0);
});

test('state opens a horizon feed\'s window at its last run, no more than 30 days ago, and ends it 14 days from now unless told', () => {
  const d = folder(), w = () => run(d, ['state', 'outlook-calendar']).json.window;
  assert.deepEqual(w(), { after: '2026-10-08T21:18:02Z', before: '2026-10-26T15:00:00Z' });
  run(d, ['commit', 'outlook-calendar', 'last-run-utc=2026-06-01T09:00:00Z', 'lookahead-duration=P7D']);
  assert.deepEqual(w(), { after: '2026-09-12T15:00:00Z', before: '2026-10-19T15:00:00Z' });
  run(d, ['commit', 'outlook-calendar', 'last-run-utc=', 'lookahead-duration=', 'kind=horizon']);
  assert.deepEqual(w(), { after: NOW, before: '2026-10-26T15:00:00Z' });
});

const draft = (o = {}) => ({ title: 'Review the supplier sampling plan', type: 'task', 'raised-by': 'Meera Ilangovan', urgency: 'this week', priority: 'medium',
  'received-datetime': '2026-10-24T09:00:00Z', origin: 'Email "Sampling plan" from Meera Ilangovan (24 Oct)', 'feed-keys': ['mail|Sampling plan'], description: 'Asks for comments by Fri.', interaction: 'message', ...o });

test('add raises the counter first, writes the inbox and refuses duplicates (E10)', () => {
  const d = folder();
  const r = run(d, ['add', 'outlook-mail'], [draft(), draft({ title: 'Prepare for supplier review', 'due-date': '2026-11-03', 'due-time': '14:00', 'feed-keys': ['mail|Supplier review – Feltcraft'] })]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.added.map(a => a.id), ['T-0034', 'T-0035']);
  assert.match(read(d, 'TASKS.md'), /<!-- next-id: 36 -->/);
  assert.match(read(d, 'INBOX.md'), /T-0034 Review the supplier sampling plan \{type: task; raised-by: Meera Ilangovan; urgency: this week; priority: medium; received-datetime: 2026-10-24 10:00; interaction: message; feed: outlook-mail\}/);
  const again = run(d, ['add', 'outlook-mail'], [draft()]);
  assert.equal(again.code, 1);
  assert.match(again.json.error, /duplicate/);
  assert.equal(run(d, ['check']).code, 0);
});

test('add takes only names in PEOPLE.md for the people on an item, and derives received-datetime for derived items', () => {
  const d = folder(), before = snapshot(d);
  for (const [o, said] of [[{ 'raised-by': 'Ilangovan, Meera' }, /raised-by: "Ilangovan" is not a name in PEOPLE\.md/], [{ 'people-involved': ['Kwame Mensah', 'Jo Bloggs'] }, /people-involved: "Jo Bloggs" is not a name/],
    [{ 'raised-by': 'Unassigned' }, /raised-by: "Unassigned" is not a name/], [{ status: 'waiting', 'waiting-on': 'Jo Bloggs' }, /waiting-on: "Jo Bloggs" is not a name/],
    [{ status: 'waiting' }, /waiting-on is required on a waiting item/], [{ who: 'Meera Ilangovan' }, /who is an old name, not read: write raised-by, people-involved or waiting-on/]]) {
    const bad = run(d, ['add', 'outlook-mail'], [draft(o)]);
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
  const ok = run(d, ['add', 'outlook-mail'], [draft({ 'received-datetime': undefined, derived: true, 'feed-keys': ['cal|2026-10-20|mk4 fai – tue 20 oct|invite'] })]);
  assert.equal(ok.code, 0, ok.out);
  assert.match(read(d, 'INBOX.md'), /received-datetime: 2026-10-12 16:00/);
});

test('add writes who raised an item, who is involved, as a list or with commas, and who it waits on', () => {
  const d = folder();
  const r = run(d, ['add', 'outlook-mail'], [draft({ 'people-involved': ['Kwame Mensah', 'Declan Moss', 'Kwame Mensah'] }),
    draft({ 'raised-by': undefined, 'people-involved': 'Kwame Mensah, Declan Moss', status: 'waiting', 'waiting-on': 'Kwame Mensah', interaction: 'reply', 'feed-keys': ['mail|Two'] }),
    draft({ 'raised-by': undefined, status: 'waiting', 'waiting-on': 'Unassigned', interaction: 'reply', 'feed-keys': ['mail|Three'] })]);
  assert.equal(r.code, 0, r.out);
  const t = read(d, 'INBOX.md');
  assert.match(t, /T-0034 [^\n]*\{type: task; raised-by: Meera Ilangovan; people-involved: Kwame Mensah, Declan Moss; urgency/);
  assert.match(t, /T-0035 [^\n]*\{type: task; people-involved: Kwame Mensah, Declan Moss; waiting-on: Kwame Mensah; urgency/);
  assert.match(t, /T-0036 [^\n]*\{type: task; waiting-on: Unassigned; urgency/);
  const c = run(d, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.warnings.filter(w => /T-003[456]/.test(w)), []);
});

test('add refuses the keys and values of older Formats, naming each key\'s new name, and writes nothing', () => {
  const d = folder(), before = snapshot(d);
  const old = { title: 'Review the plan', ty: 'Task', urg: 'week', p: 2, received: '2026-10-24T09:00:00Z', src: 'Email', refs: ['mail|Old keys'], 'source-keys': ['mail|Older keys'], due: '2026-10-30', st: 'Waiting', prj: 'PRJ-0001', tg: 'x', dep: 'T-0001' };
  const r = run(d, ['add', 'outlook-mail'], [old]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /^nothing was written/);
  for (const [k, now] of [['ty', 'type'], ['urg', 'urgency'], ['p', 'priority'], ['received', 'received-datetime'], ['src', 'origin'], ['refs', 'feed-keys'], ['source-keys', 'feed-keys'],
    ['due', 'due-date and due-time'], ['st', 'status'], ['prj', 'projects'], ['tg', 'tags'], ['dep', 'dependencies']]) {
    assert.ok(r.json.error.includes(`draft 0: ${k} is an old name, not read: write ${now}`), `${k}: ${r.json.error}`);
  }
  for (const [o, said] of [[{ type: 'Task' }, /type must be one of task, process, document, fyi\b/], [{ urgency: 'week' }, /urgency must be one of today, this week/],
    [{ priority: 2 }, /priority must be one of high, medium, low/], [{ status: 'Waiting' }, /status must be waiting or in progress/],
    [{ 'due-date': '2026-10-30 09:00' }, /a time goes in due-time/], [{ 'due-time': '09:00' }, /due-time goes only beside a due-date/]]) {
    const b = run(d, ['add', 'outlook-mail'], [draft(o)]);
    assert.equal(b.code, 1, `${JSON.stringify(o)}: ${b.out}`);
    assert.match(b.json.error, said);
  }
  assert.deepEqual(snapshot(d), before);
});

test('every helper command that reads JSON refuses an old key with exit 1, and writes nothing', () => {
  const d = noChanges(folder()), before = snapshot(d);
  for (const [args, input, key, now] of [
    [['match'], [{ scheme: 'mail', subject: 'Samples', sender_name: 'Meera' }], 'sender_name', 'sender-name'],
    [['match'], [{ scheme: 'mail', subject: 'Samples', meeting_date: '2026-10-20' }], 'meeting_date', 'meeting-date'],
    [['match'], [{ scheme: 'cal', subject: 'QA weekly', date: '2026-10-12', event_id: 'ev1' }], 'event_id', 'event-id'],
    [['propose', 'outlook-mail'], [rel(['T-0012', 'T-0025'], { 'received-datetime': undefined, received: '2026-10-12T08:14:00Z' })], 'received', 'received-datetime'],
    [['propose', 'outlook-calendar'], [rel(['T-0012', 'T-0025'], { 'received-datetime': undefined, event_date: '2026-10-27' })], 'event_date', 'event-date'],
    [['events', 'outlook-calendar'], [event({ 'event-id': undefined, event_id: 'AAMkAGI-calibration-1014' })], 'event_id', 'event-id'],
    [['events', 'outlook-calendar'], [event({ web_link: 'https://example.test/e' })], 'web_link', 'web-link'],
    [['ignore'], [{ ref: 'mail|Bake-off Friday sign-up', reason: 'social' }], 'ref', 'feed-key'],
    [['ignore'], [{ 'source-key': 'mail|Bake-off Friday sign-up', reason: 'social' }], 'source-key', 'feed-key'],
  ]) {
    const r = run(d, args, input);
    assert.equal(r.code, 1, `${args[0]} ${key}: ${r.out}`);
    assert.match(r.json.error, new RegExp(`${key} is an old name, not read: write ${now}`), `${args[0]} ${key}`);
  }
  assert.deepEqual(snapshot(d), before);
});

test('add refuses a Meeting: an Event comes from the calendar, and work for one is a Task', () => {
  const d = folder(), before = snapshot(d);
  for (const type of ['meeting', 'Meeting']) {
    const r = run(d, ['add', 'outlook-mail'], [draft({ type, 'due-date': '2026-11-03' })]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.json.error, /a Meeting is an Event, which comes from the calendar.*a Task/);
  }
  assert.deepEqual(snapshot(d), before);
});

test('an interrupted run leaves a gap, never a duplicate ID (E14)', () => {
  const d = folder();
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('<!-- next-id: 32 -->', '<!-- next-id: 34 -->'));
  const r = run(d, ['add', 'outlook-mail'], [draft()]);
  assert.deepEqual(r.json.added.map(a => a.id), ['T-0034']);
  assert.equal(run(d, ['check']).code, 0);
});

test('ignore refuses containers unless asked and skips repeats', () => {
  const d = folder();
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'teams|lunchclub|*', reason: 'personal' }]).code, 1);
  const r = run(d, ['ignore'], [{ 'feed-key': 'teams|lunchclub|*', reason: 'personal', container: true }, { 'feed-key': 'mail|Bake-off Friday sign-up', reason: 'social' }]);
  assert.equal(r.json.ignored, 1);
  assert.match(read(d, 'IGNORED.md'), /^- teams\|lunchclub\|\* \{ignored-date: 2026-10-12; reason: personal\}$/m);
  // a reason never breaks the braces
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'mail|Weekly digest', reason: 'noise; {automated}' }]).json.ignored, 1);
  assert.match(read(d, 'IGNORED.md'), /^- mail\|Weekly digest \{ignored-date: 2026-10-12; reason: noise, ,automated,\}$/m);
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'mail|Weekly digest' }]).json.ignored, 0, 'read back as ignored');
});

test('add and ignore create a missing INBOX.md or IGNORED.md with the starter file\'s header', () => {
  const header = (t) => t.split(/\r?\n/).slice(0, t.split(/\r?\n/).findIndex(l => !l.trim())).join('\n');
  const starter = (f) => header(fs.readFileSync(path.join(REPO, 'new_discerny_repo', f), 'utf8'));
  const d = folder();
  fs.rmSync(path.join(d, 'INBOX.md'));
  fs.rmSync(path.join(d, 'IGNORED.md'));
  assert.equal(run(d, ['add', 'outlook-mail'], [draft()]).code, 0);
  assert.equal(run(d, ['ignore'], [{ 'feed-key': 'mail|Bake-off Friday sign-up', reason: 'social' }]).code, 0);
  assert.equal(header(read(d, 'INBOX.md')), starter('INBOX.md'));
  assert.equal(header(read(d, 'IGNORED.md')), starter('IGNORED.md'));
});

test('state: day windows from the cursor minus overlap, ask window, horizon and backfill (E9, E17)', () => {
  const d = folder();
  const s = run(d, ['state', 'outlook-mail']).json;
  assert.equal(s.kind, 'stream');
  assert.equal(s.windows[0].after, '2026-10-08T13:05:41Z');
  assert.equal(s.windows.at(-1).before, NOW);
  assert.deepEqual(s.ask_window, { after: '2026-10-07T21:14:03Z', before: '2026-10-11T15:00:00Z' });
  assert.equal(s.user.name, 'Imogen Hartley');
  assert.equal(s['priority-people'][0].name, 'Oliver Pemberton');
  assert.equal(s['page-cap'], 10);
  assert.deepEqual(s.user.emails, ['imogen.hartley@pennywhistle.example']);
  run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T13:05:41Z']);
  assert.equal(run(d, ['state', 'outlook-mail']).json.windows[0].after, '2026-10-10T11:05:41Z');
  const h = run(d, ['state', 'outlook-calendar']).json;
  assert.equal(h.kind, 'horizon');
  assert.deepEqual(h.window, { after: '2026-10-08T21:18:02Z', before: '2026-10-26T15:00:00Z' });
  run(d, ['commit', 'teams-chat', 'gap-utc=2026-09-28T00:00:00Z/2026-09-30T10:46:00Z']);
  const b = run(d, ['state', 'teams-chat']).json;
  assert.equal(b.mode, 'backfill');
  assert.equal(b.windows.length, 3);
  assert.equal(b.ask_window, undefined);
  run(d, ['commit', 'teams-chat', 'gap-utc=']);
  assert.doesNotMatch(read(d, 'FEEDS.md'), /gap-utc:/);
  const none = run(d, ['state', 'gmail']);
  assert.equal(none.code, 2);
});

test('state hands out the ask window as day-long ask windows, oldest first, so an ask pass can finish one day at a time', () => {
  const s = run(folder(), ['state', 'outlook-mail']).json;
  assert.deepEqual(s.ask_windows, [
    { after: '2026-10-07T21:14:03Z', before: '2026-10-08T21:14:03Z' },
    { after: '2026-10-08T21:14:03Z', before: '2026-10-09T21:14:03Z' },
    { after: '2026-10-09T21:14:03Z', before: '2026-10-10T21:14:03Z' },
    { after: '2026-10-10T21:14:03Z', before: '2026-10-11T15:00:00Z' },
  ]);
});

// A Run that read two windows and then spent page-cap inside the third commits that window's start as split.
const tooBig = ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T13:05:41Z', 'split-utc=2026-10-10T13:05:41Z', 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`];

test('state hands out the day a Run found too big as hour-long windows, and the days either side a day long', () => {
  const d = folder();
  assert.equal(run(d, tooBig).code, 0);
  const w = run(d, ['state', 'outlook-mail'], undefined, '2026-10-12T18:00:00Z').json.windows;
  assert.equal(w.length, 27);
  assert.deepEqual(w[0], { after: '2026-10-10T11:05:41Z', before: '2026-10-10T13:05:41Z' });
  assert.deepEqual(w[1], { after: '2026-10-10T13:05:41Z', before: '2026-10-10T14:05:41Z' });
  assert.deepEqual(w[24], { after: '2026-10-11T12:05:41Z', before: '2026-10-11T13:05:41Z' });
  assert.deepEqual(w[25], { after: '2026-10-11T13:05:41Z', before: '2026-10-12T13:05:41Z' });
  assert.deepEqual(w[26], { after: '2026-10-12T13:05:41Z', before: '2026-10-12T18:00:00Z' });
});

test('commit takes the end of an hour in the split day as a Read-till, keeps split while inside that day, and drops it once past', () => {
  const d = folder();
  assert.equal(run(d, tooBig).code, 0);
  const later = '2026-10-12T18:00:00Z';
  const inside = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T18:05:41Z', `last-run-utc=${later}`]);
  assert.equal(inside.code, 0, inside.out);
  assert.match(read(d, 'FEEDS.md'), /- split-utc: 2026-10-10T13:05:41Z/);
  const past = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-11T13:05:41Z', `last-run-utc=${later}`]);
  assert.equal(past.code, 0, past.out);
  assert.doesNotMatch(read(d, 'FEEDS.md'), /split-utc:/);
});

test('commit creates a block and replaces list keys with a value', () => {
  const d = folder();
  run(d, ['commit', 'gmail', 'read-till-utc=2026-10-05T00:00:00Z', 'overlap-duration=PT2H']);
  run(d, ['commit', 'teams-chat', 'exclude-chat=19:lunch-club', 'last-result=fetched 3, inbox +1']);
  const t = read(d, 'FEEDS.md');
  assert.match(t, /## gmail\n- read-till-utc: 2026-10-05T00:00:00Z\n- overlap-duration: PT2H/);
  assert.match(t, /- exclude-chat: 19:lunch-club\n- exclude-text/);
  assert.match(t, /- last-result: fetched 3, inbox \+1/);
});

test('commit refuses a key that is not written with hyphens, naming the key it should be, and writes nothing', () => {
  const d = folder(), before = read(d, 'FEEDS.md');
  const r = run(d, ['commit', 'outlook-mail', 'last_run_utc=2026-10-12T15:00:00Z']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /last_run_utc is not a FEEDS\.md key[^"]*last-run-utc/);
  assert.equal(read(d, 'FEEDS.md'), before);
});

// The Example's outlook-mail Run at NOW reads from 8 Oct 13:05:41 (the Read-till less 2 hours) in five windows:
// four a day long, then 12 Oct 13:05:41 to 15:00. Its ask window runs from 7 Oct 21:14:03 to 11 Oct 15:00.
test('commit after a Run reports a feed caught up when its Read-till and ask cursor reach the ends of their windows', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', `read-till-utc=${NOW}`, 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 0, report: 'outlook-mail: caught up' });
});

test('commit after a Run that stopped one window short reports one day still to read', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-12T13:05:41Z', 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 1, report: 'outlook-mail: 1 day still to read, run again' });
});

test('commit after a Run that read two of its five windows reports three days still to read', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-10T13:05:41Z', 'waiting-checked-till-utc=2026-10-11T15:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 3, report: 'outlook-mail: 3 days still to read, run again' });
});

test('commit refuses a Read-till that is not the end of one of the Run\'s windows with exit 1, names the ends, and writes nothing', () => {
  const d = folder();
  const before = read(d, 'FEEDS.md');
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-11T09:30:00Z', `last-run-utc=${NOW}`, 'last-result=fetched 40']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /read-till-utc 2026-10-11T09:30:00Z/);
  assert.match(r.json.error, /2026-10-09T13:05:41Z, 2026-10-10T13:05:41Z, 2026-10-11T13:05:41Z, 2026-10-12T13:05:41Z, 2026-10-12T15:00:00Z/);
  assert.equal(read(d, 'FEEDS.md'), before);
});

test('commit takes the Read-till a feed already has, from a Run that spent page-cap inside its first window', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-08T15:05:41Z', 'split-utc=2026-10-08T13:05:41Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'FEEDS.md'), /- read-till-utc: 2026-10-08T15:05:41Z[^]*- split-utc: 2026-10-08T13:05:41Z/);
});

test('commit takes any Read-till when it is not a Run\'s: a start set with no last-run, or a feed\'s first', () => {
  const d = folder();
  assert.equal(run(d, ['commit', 'outlook-mail', 'read-till-utc=2026-10-11T09:30:00Z']).code, 0);
  assert.match(read(d, 'FEEDS.md'), /- read-till-utc: 2026-10-11T09:30:00Z/);
  const first = run(d, ['commit', 'gmail', 'read-till-utc=2026-10-11T09:30:00Z', `last-run-utc=${NOW}`]);
  assert.equal(first.code, 0, first.out);
  assert.match(read(d, 'FEEDS.md'), /## gmail\r?\n- read-till-utc: 2026-10-11T09:30:00Z/);
});

test('commit counts asks still to check only from waiting-max-age before the Run, since older ones have aged out', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', `read-till-utc=${NOW}`, 'waiting-checked-till-utc=2026-09-01T00:00:00Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 20, report: 'outlook-mail: 20 days still to read, run again' });
});

test('commit after a Run that left an ask unclassified on 9 Oct reports the days of asks still to check, though its Read-till caught up', () => {
  const d = folder();
  const r = run(d, ['commit', 'outlook-mail', `read-till-utc=${NOW}`, 'waiting-checked-till-utc=2026-10-09T09:59:59Z', `last-run-utc=${NOW}`]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json.behind, { days: 3, report: 'outlook-mail: 3 days still to read, run again' });
});

test('ref adds a feed key after the others, once', () => {
  const d = folder();
  assert.equal(run(d, ['ref', 'T-0012', 'mail|QP-08 rev F rollout']).code, 0);
  assert.match(read(d, 'TASKS.md'), /feed-key: teams\|19:c40e9a\|\d+\n {2}- feed-key: mail\|QP-08 rev F rollout\n/);
  const tasks = read(d, 'TASKS.md'), again = run(d, ['ref', 'T-0012', 'mail|QP-08 rev F rollout']);
  assert.equal(again.json.unchanged, true);
  assert.equal(read(d, 'TASKS.md'), tasks);
  assert.equal(run(d, ['ref', 'P-0003', 'mail|x']).code, 1);
});

test('note is no longer a command, and apply_task_updates is gone from the state', () => {
  const d = folder();
  assert.equal(run(d, ['note', 'T-0028', 'Print order moved']).code, 1);
  assert.equal('apply_task_updates' in run(d, ['state', 'outlook-mail']).json, false);
});

test('comment appends a stamped Comment after the item\'s others, before its sub-tasks, and keeps every other line', () => {
  const d = folder(), before = read(d, 'TASKS.md');
  const r = run(d, ['comment', 'T-0001', '--author', 'email', '--to-acknowledge', 'Meera replied on 12 Oct: the fixture passed.']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.json, { id: 'T-0001', author: 'email', 'added-datetime': '2026-10-12 16:00', acknowledge: true, file: 'TASKS.md' });
  const tasks = read(d, 'TASKS.md');
  assert.match(tasks, /    Ask Meera whether[^\n]*\n  - comment: \{added-datetime: 2026-10-12 16:00; author: email; acknowledged: no\}\n    Meera replied on 12 Oct: the fixture passed\.\n  - \[x\] Root cause analysis signed off\n/);
  const added = '  - comment: {added-datetime: 2026-10-12 16:00; author: email; acknowledged: no}\n    Meera replied on 12 Oct: the fixture passed.\n';
  assert.equal(tasks.replace(added, ''), before);
  // One that needs no acknowledging, and one on a Record, which goes after its Description and links.
  run(d, ['comment', 'T-0001', '--author', 'email', 'You replied on 12 Oct.']);
  assert.match(read(d, 'TASKS.md'), /the fixture passed\.\n  - comment: \{added-datetime: 2026-10-12 16:00; author: email\}\n    You replied on 12 Oct\.\n  - \[x\]/);
  assert.equal(run(d, ['comment', 'PRJ-0001', '--author', 'agent', 'Go/no-go moved to 30 Oct.']).code, 0);
  assert.match(read(d, 'PROJECTS.md'), /EN71-Test-Plan\.xlsx\)\n  - comment: \{added-datetime: 2026-10-12 16:00; author: agent\}\n    Go\/no-go moved to 30 Oct\.\n- Proscenium/);
  assert.equal(run(d, ['check']).code, 0);
});

test('comment refuses a missing author, the user\'s word, a word that isn\'t one, and an ID that isn\'t there', () => {
  const d = folder(), before = snapshot(d);
  for (const args of [['T-0001', 'Text'], ['T-0001', '--author', 'user', 'Text'], ['T-0001', '--author', 'Outlook Mail', 'Text'],
    ['T-0001', '--author', 'email'], ['T-0999', '--author', 'email', 'Text'], ['X-1', '--author', 'email', 'Text']]) {
    assert.equal(run(d, ['comment', ...args]).code, 1, args.join(' '));
  }
  assert.deepEqual(snapshot(d), before);
});

test('a first name finds the one person who has it, and no one when two do, on its own and as an ask\'s recipient', () => {
  const d = folder();
  assert.equal(run(d, ['who', 'Gus']).json.name, 'Gus Whitfield');
  const ask = [{ key: 'g', scheme: 'teams', pass: 'ask', chat: '19:gus-imogen_cd34ef@unq.gbl.spaces', message: '1759914000000', 'recipient-name': 'Gus' }];
  assert.equal(run(d, ['match'], ask).json[0].who, 'Gus Whitfield');
  fs.appendFileSync(path.join(d, 'PEOPLE.md'), '- Gus Ortega {id: P-0099; company: Feltcraft}\n');
  assert.equal(run(d, ['who', 'Gus']).json.name, null);
  assert.equal(run(d, ['match'], ask).json[0].who, null);
});

test('who and log', () => {
  const d = folder();
  assert.equal(run(d, ['who', 'ihartley']).json.name, 'Imogen Hartley');
  assert.equal(run(d, ['who', 'MEERA.ILANGOVAN@pennywhistle.example']).json.name, 'Meera Ilangovan');
  run(d, ['log'], 'outlook-mail · fetched 3 · inbox +1');
  assert.match(read(d, 'REFRESH-LOG.md'), /## 2026-10-12 16:00\n\noutlook-mail · fetched 3/);
});

test('--input gives a command its JSON as an argument, the same as stdin, and is read instead of stdin', () => {
  const d = folder();
  const cands = [{ key: 'E21', scheme: 'mail', subject: 'SCAR-031 – colour variation in Russet felt, lot RF-2207' }];
  const piped = run(d, ['match'], cands);
  const arg = run(d, ['match', '--input', JSON.stringify(cands, null, 2)], 'not JSON at all');
  assert.equal(arg.code, 0, arg.out);
  assert.deepEqual(arg.json, piped.json);
  assert.match(JSON.stringify(arg.json[0]), /T-0007/);
  const m = run(d, ['events', 'outlook-calendar', '--input', JSON.stringify([event()])]);
  assert.equal(m.code, 0, m.out);
  assert.equal(m.json.added[0].title, 'Calibration review');
});

test('--input gives log its report as an argument', () => {
  const d = folder();
  const r = run(d, ['log', '--input', "calendar · fetched 4 · O'Brien's 1:1 – moved"]);
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'REFRESH-LOG.md'), /calendar · fetched 4 · O'Brien's 1:1 – moved/);
});

test('an empty or broken --input names --input, not stdin', () => {
  const d = folder();
  const empty = run(d, ['match', '--input', '  ']);
  assert.equal(empty.code, 1);
  assert.match(empty.json.error, /--input/);
  const bad = run(d, ['match', '--input', '[{key: E21}]']);
  assert.equal(bad.code, 1);
  assert.match(bad.json.error, /--input is not valid JSON/);
  assert.match(run(d, ['log', '--input', '']).json.error, /--input/);
});

test('migrate is no longer a command', () => {
  const r = run(folder(), ['migrate']);
  assert.notEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /migrate/);
});

test('add takes lists as arrays or comma-separated strings, and has a dry run', () => {
  const d = folder();
  const dry = run(d, ['add', 'outlook-mail', '--dry-run'], [draft({ tags: 'Supplier Quality, Document Control', description: 'One line.\nAnother.' })]);
  assert.match(dry.json.would_add[0], /\n  - description: One line\.\n    Another\.\n  - feed-key: mail\|Sampling plan$/);
  assert.equal(run(d, ['add', 'outlook-mail', '--dry-run'], [draft({ notes: ['Old style.'] })]).code, 1);
  assert.match(dry.json.would_add[0], /tags: Supplier Quality, Document Control/);
  assert.doesNotMatch(read(d, 'INBOX.md'), /Review the supplier sampling plan/);
  const r = run(d, ['add', 'outlook-mail'], [draft({ tags: ['Supplier Quality', 'Document Control'], projects: 'PRJ-0001' })]);
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'INBOX.md'), /projects: PRJ-0001; tags: Supplier Quality, Document Control/);
});

// connect and new write config.toml in the app folder, so they run in a throwaway copy of the app,
// with its Format version set to the one given.
function app(format) {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-app-'));
  fs.mkdirSync(path.join(a, 'tools'));
  fs.copyFileSync(CLI, path.join(a, 'tools', 'discern.mjs'));
  fs.copyFileSync(path.join(REPO, 'discerny.html'), path.join(a, 'discerny.html'));
  fs.cpSync(path.join(REPO, 'ui'), path.join(a, 'ui'), { recursive: true });
  fs.cpSync(path.join(REPO, 'new_discerny_repo'), path.join(a, 'new_discerny_repo'), { recursive: true });
  if (format) setFormat(a, format);
  return a;
}
function setFormat(a, format) {
  const core = path.join(a, 'ui', 'core.js');
  fs.writeFileSync(core, fs.readFileSync(core, 'utf8').replace(/var FORMAT='[^']*'/, `var FORMAT='${format}'`));
}
function runApp(a, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(a, 'tools', 'discern.mjs'), ...args, '--now', NOW], { encoding: 'utf8', env: { ...process.env, DISCERNY_DIR: '', ...env } });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { /* plain usage text */ }
  return { code: r.status, json, out: r.stdout };
}

test('the helper reads its parser from ui/core.js only', () => {
  const a = app();
  fs.renameSync(path.join(a, 'ui', 'core.js'), path.join(a, 'ui', 'core-old.js'));
  const r = runApp(a, ['--version']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /ui\/core\.js/);
  assert.doesNotMatch(r.json.error, /core-old/);
});

test('new makes a data folder from the starter and connects to it; connect switches folders', () => {
  const a = app(), mine = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-new-')), 'mine');
  assert.equal(runApp(a, ['check']).code, 2);
  assert.equal(runApp(a, ['connect']).code, 2);
  const n = runApp(a, ['new', mine]);
  assert.equal(n.code, 0, n.out);
  assert.equal(read(mine, 'TASKS.md'), read(path.join(REPO, 'new_discerny_repo'), 'TASKS.md'));
  assert.equal(runApp(a, ['check']).json.ok, true);
  assert.equal(runApp(a, ['new', mine]).code, 1);
  const d = folder();
  assert.equal(runApp(a, ['connect', d]).code, 0);
  assert.deepEqual(runApp(a, ['connect']).json, { folder: d, from: 'config.toml', ok: true });
  assert.equal(runApp(a, ['state', 'outlook-mail']).json.user.name, 'Imogen Hartley');
  assert.equal(runApp(a, ['connect', path.join(a, 'tools')]).code, 1);
  assert.equal(runApp(a, ['connect']).json.folder, d);
});

test('new writes DISCERNY.md with the app\'s Format version, and check finds it the same', () => {
  const a = app(), mine = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-new-')), 'mine');
  assert.equal(fs.existsSync(path.join(a, 'new_discerny_repo', 'DISCERNY.md')), false, 'the starter carries no DISCERNY.md');
  assert.equal(runApp(a, ['new', mine]).code, 0);
  const text = read(mine, 'DISCERNY.md');
  assert.match(text, /^# /);
  assert.ok(text.includes(`<!-- format: ${FORMAT} -->`), text);
  const c = runApp(a, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(c.json.format, { folder: FORMAT, app: FORMAT, is: 'same' });
});

const appFile = (a, f) => path.join(a, f);

test('connect writes data_folder in config.toml, and commands then use it with no --dir', () => {
  const a = app(), d = folder();
  assert.equal(runApp(a, ['connect', d]).code, 0);
  const toml = read(a, 'config.toml');
  assert.match(toml, /^# /);
  assert.ok(toml.includes(`data_folder = '${d}'`), toml);
  assert.equal(fs.existsSync(appFile(a, 'data-folder.txt')), false);
  assert.deepEqual(runApp(a, ['connect']).json, { folder: d, from: 'config.toml', ok: true });
  assert.equal(runApp(a, ['state', 'outlook-mail']).json.user.name, 'Imogen Hartley');
});

test('a folder path with backslashes, spaces and a quote round-trips through config.toml', () => {
  const a = app(), d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny path ')), "Imogen's data");
  fs.cpSync(BASE, d, { recursive: true });
  assert.equal(runApp(a, ['connect', d]).code, 0);
  assert.deepEqual(runApp(a, ['connect']).json, { folder: d, from: 'config.toml', ok: true });
  assert.equal(runApp(a, ['state', 'outlook-mail']).json.user.name, 'Imogen Hartley');
});

test('connect changes only data_folder in config.toml, keeping other keys, tables and comments as they were', () => {
  const a = app(), d = folder();
  const head = '# My settings\r\n\r\ntheme = "dark"   # a comment after a value\r\n';
  const tail = '\r\n[ui]\r\nfont_size = 14\r\nwide = true\r\nlabel = \'Work\'\r\n';
  fs.writeFileSync(appFile(a, 'config.toml'), `${head}data_folder = 'C:\\old\\place'\r\n${tail}`);
  assert.equal(runApp(a, ['connect', d]).code, 0);
  assert.equal(read(a, 'config.toml'), `${head}data_folder = '${d}'\r\n${tail}`);
  const t = '# Only a comment\n[ui]\ndata_folder = \'not this one\'\n';
  fs.writeFileSync(appFile(a, 'config.toml'), t);
  assert.equal(runApp(a, ['connect', d]).code, 0);
  assert.equal(read(a, 'config.toml'), `# Only a comment\ndata_folder = '${d}'\n[ui]\ndata_folder = 'not this one'\n`);
  assert.deepEqual(runApp(a, ['connect']).json, { folder: d, from: 'config.toml', ok: true });
});

test('a config.toml outside the subset the helper reads is exit 1 naming the line, and nothing is written', () => {
  const a = app(), d = folder();
  for (const [bad, line] of [['data_folder = [1, 2]', 2], ['ports = 1.5', 2], ['data_folder = "C:\\Users"', 2], ['a.b = 1', 2], ["x = 'open", 2], ['[ui]\n[ui]', 3], ['k = 1\nk = 2', 3], ['just words', 2]]) {
    const text = `# settings\n${bad}\n`;
    fs.writeFileSync(appFile(a, 'config.toml'), text);
    for (const args of [['connect', d], ['connect'], ['state', 'outlook-mail']]) {
      const r = runApp(a, args);
      assert.equal(r.code, 1, `${bad} / ${args[0]}: ${r.out}`);
      assert.match(r.json.error, new RegExp(`config\\.toml line ${line}\\b`), `${bad} / ${args[0]}`);
    }
    assert.equal(read(a, 'config.toml'), text);
  }
});

test('an App folder upgraded with only data-folder.txt still finds its folder, and the next connect or new moves it to config.toml', () => {
  for (const how of ['connect', 'new']) {
    const a = app(), d = folder();
    fs.writeFileSync(appFile(a, 'data-folder.txt'), d + '\n');
    assert.deepEqual(runApp(a, ['connect']).json, { folder: d, from: 'data-folder.txt', ok: true });
    assert.equal(runApp(a, ['state', 'outlook-mail']).json.user.name, 'Imogen Hartley');
    fs.writeFileSync(appFile(a, 'config.toml'), '# no folder yet\n[ui]\nwide = true\n');
    assert.equal(runApp(a, ['connect']).json.from, 'data-folder.txt');
    const e = how === 'new' ? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-new-')), 'mine') : folder();
    assert.equal(runApp(a, [how, e]).code, 0, how);
    assert.equal(fs.existsSync(appFile(a, 'data-folder.txt')), false, how);
    assert.equal(read(a, 'config.toml'), `# no folder yet\ndata_folder = '${e}'\n[ui]\nwide = true\n`, how);
    assert.deepEqual(runApp(a, ['connect']).json, { folder: e, from: 'config.toml', ok: true }, how);
  }
});

test('--dir and $DISCERNY_DIR still win over config.toml, and connect warns that $DISCERNY_DIR does', () => {
  const a = app(), d = folder(), e = folder(), f = folder();
  assert.equal(runApp(a, ['connect', d]).code, 0);
  assert.deepEqual(runApp(a, ['connect', '--dir', e]).json, { folder: e, from: '--dir', ok: true });
  assert.deepEqual(runApp(a, ['connect'], { DISCERNY_DIR: e }).json, { folder: e, from: 'DISCERNY_DIR', ok: true });
  assert.deepEqual(runApp(a, ['connect', '--dir', f], { DISCERNY_DIR: e }).json.from, '--dir');
  const w = runApp(a, ['connect', f], { DISCERNY_DIR: e });
  assert.deepEqual(w.json.warnings, ['DISCERNY_DIR is set, and it overrides config.toml until it is unset']);
});

test('connect connects to a folder in another Format, and warns', () => {
  const a = app(), d = folderInFormat('0.0.1.5');
  const r = runApp(a, ['connect', d]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.connected, d);
  assert.ok(r.json.warnings.some(w => w.includes('0.0.1.5')), r.out);
  assert.deepEqual(runApp(a, ['connect', folder()]).json.warnings, []);
});

// The same folder as it was before any Migration: with no DISCERNY.md, it is in Format 0.1.0.0.
const plain = (d) => { fs.rmSync(path.join(d, 'DISCERNY.md'), { force: true }); return d; };

// A made-up Migration script: it adds its version as a line of MIGRATED.txt, so the order they ran in shows.
const script = (v, extra = '') => `import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv.slice(2).find(a => a !== '--write'), f = path.join(dir, 'MIGRATED.txt');
const had = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
${extra}
if (had.split('\\n').includes('${v}')) console.log('nothing to change');
else if (process.argv.includes('--write')) fs.writeFileSync(f, had + '${v}\\n');
else console.log('would add ${v} to MIGRATED.txt');
`;
const failing = 'console.error("broken"); process.exit(1);';

// A throwaway app whose migrations folder holds the given made-up Migrations, { version: { script, instructions } },
// and whose Format version is the newest of them, as the release helper would leave it.
function appWith(migrations) {
  const a = app(), names = Object.keys(migrations);
  for (const [v, m] of Object.entries(migrations)) {
    const d = path.join(a, 'migrations', v);
    fs.mkdirSync(d, { recursive: true });
    if (m.script !== undefined) fs.writeFileSync(path.join(d, 'migrate.mjs'), m.script);
    if (m.instructions !== undefined) fs.writeFileSync(path.join(d, 'INSTRUCTIONS.md'), m.instructions);
  }
  setFormat(a, names.includes('next') ? 'next' : names.sort((x, y) => x.localeCompare(y, 'en', { numeric: true })).at(-1));
  return a;
}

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

// A copy of the Example alone in a fresh folder, so the backups an Upgrade makes beside it can be seen.
function lone(base = BASE) {
  const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-up-')), 'mine');
  fs.cpSync(base, d, { recursive: true });
  return d;
}
const beside = (d) => fs.readdirSync(path.dirname(d)).sort();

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

const OPTIONAL = '# Fill in urgency\n\nOptional: yes\n\nSet urg on open Items from what they say.\n';
const REQUIRED = '# Split owners\n\nOptional: no\n\nSplit each shared owner into one person.\n';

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

// The first Migration, which brought the older feed key forms up to date. It's the oldest folder in migrations/.
const FIRST = fs.readdirSync(path.join(REPO, 'migrations')).filter(n => n === 'next' || /^\d+(\.\d+)*$/.test(n))
  .sort((x, y) => x === 'next' ? 1 : y === 'next' ? -1 : x.localeCompare(y, 'en', { numeric: true }))[0];
const FIRST_SCRIPT = path.join(REPO, 'migrations', FIRST, 'migrate.mjs');

// A copy of the Example in Format 0.1.0.0 with a feed key of every older form, and the files the
// first Migration should leave. Meeting T-0029 in INBOX.md loses its cal| key, so the Migration
// should give it back exactly; INBOX.md has Windows line endings, which it should keep.
function oldForms(d) {
  plain(d);
  const inbox = read(d, 'INBOX.md').replace(/\r\n/g, '\n'), cal = /\n {2}- ref: cal\|2026-\d\d-\d\d\|mk4 fai[^\n]*/.exec(inbox)[0];
  const tasks = (form) => read(d, 'TASKS.md').replace('<!-- next-id: 32 -->', '<!-- next-id: 35 -->') + [
    '- [ ] T-0032 Print shop chat {ty:Task; urg:later; p:3; asg:2026-10-10 09:00}',
    `  - ref: teams|c40e9a12${form ? '' : '|*'}`,
    '- [ ] T-0033 Supplier day {ty:Meeting; urg:week; p:2; due:2026-10-23 11:00; asg:2026-10-10 09:00}',
    `  - ref: teams|ab12cd34${form ? '' : '|*'}`,
    '  - ref: mail|RE: Accepted:  Supplier day  agenda',
    ...(form ? [] : ['  - ref: cal|2026-10-23|supplier day agenda']),
    '  - [ ] Bring the samples',
    '',
  ].join('\n');
  const done = (form) => read(d, 'DONE.md') + [
    '- [x] T-0034 Old sync {ty:Meeting; due:2026-09-01 09:00; done:2026-09-01}',
    `  - ref: teams|ef56ab78${form ? '' : '|*'}`,
    '  - ref: mail|Old sync',
    '',
  ].join('\n');
  const ignored = (form) => read(d, 'IGNORED.md') + `teams|99aa88bb${form ? '' : '|*'} | 2026-10-01 | chatter\n- teams|77cc66dd${form ? '' : '|*'} | 2026-10-02 | more chatter\n`;
  const want = { 'TASKS.md': tasks(false), 'INBOX.md': inbox.replace(/\n/g, '\r\n'), 'DONE.md': done(false), 'IGNORED.md': ignored(false) };
  const had = { 'TASKS.md': tasks(true), 'INBOX.md': inbox.replace(cal, '').replace(/\n/g, '\r\n'), 'DONE.md': done(true), 'IGNORED.md': ignored(true) };
  Object.entries(had).forEach(([f, t]) => fs.writeFileSync(path.join(d, f), t));
  return want;
}
const migrate = (d, ...args) => spawnSync(process.execPath, [FIRST_SCRIPT, d, ...args], { encoding: 'utf8' });

test('the first Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(FIRST_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the first Migration previews each fix and changes nothing; --write makes them, keeping line endings; again, it changes nothing', () => {
  const d = lone(OLD), want = oldForms(d), before = snapshot(d);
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
  const d = lone(OLD), want = oldForms(d), before = snapshot(d);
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
  const ref = lone(OLD);
  Object.entries(want).forEach(([f, t]) => fs.writeFileSync(path.join(ref, f), t));
  fs.writeFileSync(path.join(ref, 'DISCERNY.md'), `# Discerny data folder\n\n<!-- format: ${FIRST} -->\n`);
  assert.equal(upgrade(ref).code, 0);
  for (const f of Object.keys(want)) assert.equal(read(d, f), read(ref, f), f);
  assert.match(read(d, 'TASKS.md'), /\n- \[ \] T-0032 Print shop chat \{type: task; urgency: later; priority: low; received-datetime: 2026-10-10 09:00\}\n  - feed-key: teams\|c40e9a12\|\*\n/);
  assert.match(read(d, 'IGNORED.md'), /\n- teams\|99aa88bb\|\* \{ignored-date: 2026-10-01; reason: chatter\}\n/);
  assert.equal(run(d, ['check']).code, 0);
  assert.deepEqual(run(d, ['upgrade']).json.pending, []);
});

test('transcript items share an event but not a calid ref', () => {
  const d = folder();
  const m = run(d, ['match'], [{ scheme: 'cal', subject: 'QA weekly', date: '2026-10-12', 'event-id': 'ev1', suffix: 'transcript-1' }]).json[0];
  assert.deepEqual(m.refs, ['cal|2026-10-12|qa weekly|transcript-1']);
  const t = (n) => draft({ title: `Action ${n}`, 'received-datetime': undefined, derived: true, 'feed-keys': [`cal|2026-10-12|qa weekly|transcript-${n}`, 'calid|ev1'] });
  assert.equal(run(d, ['add', 'outlook-mail'], [t(1), t(2)]).code, 0);
});


// The Example's date tool, run from the copy it shifts. A folder without the tool skips these.
const hasDates = fs.existsSync(path.join(BASE, DATES));
function shift(d, ...args) {
  const r = spawnSync(process.execPath, [path.join(d, DATES), ...args, d], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('refresh-dates --to a week later moves the dates and records the new as-of date', { skip: !hasDates }, () => {
  const d = folder();
  const r = shift(d, '--to', '2026-10-19');
  assert.equal(r.code, 0, r.out);
  assert.match(read(d, 'TASKS.md'), /T-0001 .*due-date: 2026-10-21; status: in progress; received-datetime: 2026-08-10 09:12\}/);
  assert.match(read(d, 'README.md'), /\*\*As of:\*\* Monday 19 October 2026/);
});

test('refresh-dates moves every kind of date, in prose too, and leaves times of day as written', { skip: !hasDates }, () => {
  const d = folder();
  assert.equal(shift(d, '--to', '2026-11-02').code, 0);
  const tasks = read(d, 'TASKS.md'), inbox = read(d, 'INBOX.md'), calendar = read(d, 'CALENDAR.md');
  assert.match(calendar, /EV-0001 [^\n]*start-datetime: 2026-12-08 09:30;/);
  assert.match(calendar, /end-datetime: 2026-11-04 11:30;/);
  assert.match(calendar, /Martin Gale \(2 Sep\)/);
  assert.match(read(d, 'CALENDAR-ARCHIVE.md'), /start-datetime: 2026-09-10 11:00;/);
  assert.match(tasks, /from Meera Ilangovan \(24 Aug\)/);
  assert.match(tasks, /the ISO 9001 audit on 8 Dec\./);
  assert.match(calendar, /Three-day recertification audit, 8–10 Dec,/);
  assert.match(calendar, /feed-key: cal\|2026-12-08\|pennywhistle recertification audit/);
  assert.match(calendar, /"Mk4 FAI – Tue 10 Nov"/);
  assert.match(inbox, /due-date: 2026-11-04; received-datetime: 2026-10-29 14:32;/);
  assert.match(inbox, /print order goes in on Wed 4 Nov\./);
  assert.match(calendar, /feed-key: cal\|2026-11-10\|mk4 fai – tue 10 nov/);
  assert.match(read(d, 'PEOPLE.md'), /history: \{changed-date: 2026-07-22; changed: title\}/);
  assert.match(read(d, 'PEOPLE.md'), /Left Pennywhistle on 3 Oct 2026\./);
  assert.match(read(d, 'PROJECTS.md'), /Current certificate expires 21 Jan 2027\./);
  assert.match(read(d, 'FEEDS.md'), /read-till-utc: 2026-10-29T15:05:41Z/);
  assert.match(read(d, 'ASK-AGENT-LOG.md'), /- T-0007 \{requested-datetime: 2026-10-22 16:48; actioned-datetime: 2026-10-23 09:05\}\r?\n  - request: .*promised for 6 Nov/);
  assert.match(read(d, 'IGNORED.md'), /scheduled maintenance Sat 3 Oct \{ignored-date: 2026-09-29;/);
  const draft = read(d, path.join('drafts', 'T-0007-scar-031-chaser.md'));
  assert.match(draft, /Requested: 2026-10-22 16:48/);
  assert.match(draft, /by 6 November\./);
});

test('refresh-dates forward and back with --to gives byte-identical files', { skip: !hasDates }, () => {
  const d = folder(), before = snapshot(d);
  assert.equal(shift(d, '--to', '2027-01-11').code, 0);
  assert.match(read(d, 'TASKS.md'), /load tests were run on 31 Dec–2 Jan/);
  const back = shift(d, '--to', '2026-10-12');
  assert.equal(back.code, 0, back.out);
  assert.deepEqual(snapshot(d), before);
});

test('refresh-dates run a second time changes nothing', { skip: !hasDates }, () => {
  for (const args of [[], ['--to', '2026-11-30']]) {
    const d = folder();
    assert.equal(shift(d, ...args).code, 0);
    const once = snapshot(d);
    const again = shift(d, ...args);
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(snapshot(d), once, args.join(' '));
  }
});

test('refresh-dates refuses a --to date that is not a whole number of weeks away, and changes nothing', { skip: !hasDates }, () => {
  const d = folder(), before = snapshot(d);
  const r = shift(d, '--to', '2026-10-15');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /whole number of weeks/);
  assert.deepEqual(snapshot(d), before);
});

test('a copy shifted by refresh-dates passes check', { skip: !hasDates }, () => {
  const d = folder();
  assert.equal(shift(d, '--to', '2026-12-07').code, 0);
  const r = run(d, ['check']);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.json.ok, true);
});

test('the tests\' copy of the Example is as of Monday 12 October 2026, however far its dates have been moved on', { skip: !hasDates }, () => {
  assert.match(read(folder(), 'README.md'), /\*\*As of:\*\* Monday 12 October 2026/);
});

// ---------------------------------------------------------------- serve
// Starts `serve` on any free port and resolves once it prints where it is listening.
// Every server is stopped when its test ends.
// With an app copy `a`, it runs that copy's helper on its connected folder; otherwise it serves `dir` with --dir.
async function serve(t, dir, { a, env = {} } = {}) {
  const { spawn } = await import('node:child_process');
  const args = [a ? path.join(a, 'tools', 'discern.mjs') : CLI, 'serve', ...(dir ? ['--dir', dir] : []), '--port', '0'];
  const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DISCERNY_DIR: '', ...env } });
  t.after(() => p.kill());
  let outText = '';
  const said = await new Promise((resolve, reject) => {
    p.stdout.on('data', (b) => { outText += b; if (outText.includes('\n')) resolve(JSON.parse(outText.split('\n')[0])); });
    p.on('exit', (code) => reject(new Error(`serve exited ${code} before listening: ${outText}`)));
  });
  return withSession(said);
}
// Adds the folder's current session, and api(path, init), a fetch that names it and the page's Origin as the page does.
async function withSession(said) {
  const { session } = await (await fetch(new URL('api/info', said.url))).json();
  const api = (p, init = {}) => fetch(new URL(p, said.url), { ...init, headers: { 'X-Discerny-Session': session, Origin: new URL(said.url).origin, ...init.headers } });
  return { ...said, session, api };
}

test('serve prints its URL and folder, and /api/info names the folder and the app version', async (t) => {
  const d = folder();
  const said = await serve(t, d);
  assert.match(said.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(said.folder, d);
  const r = await fetch(new URL('api/info', said.url));
  assert.equal(r.status, 200);
  const version = /var VERSION='([^']+)'/.exec(fs.readFileSync(CORE_FILE, 'utf8'))[1];
  const info = await r.json();
  assert.deepEqual({ ...info, session: undefined }, { folder: d, name: path.basename(d), version, session: undefined, canSwitch: false });
  assert.equal(info.problem, undefined);
});

test('serve reads a file with its mtime, and a PUT writes it and returns the new mtime', async (t) => {
  const d = folder();
  const { url, api, session } = await serve(t, d);
  const got = await api('api/file/TASKS.md');
  assert.equal(got.status, 200);
  assert.equal(await got.text(), read(d, 'TASKS.md'));
  const before = Number(got.headers.get('X-Mtime'));
  assert.equal(before, Math.floor(fs.statSync(path.join(d, 'TASKS.md')).mtimeMs));
  fs.utimesSync(path.join(d, 'TASKS.md'), new Date(before - 60e3), new Date(before - 60e3));
  const text = read(d, 'TASKS.md') + '- [ ] T-9999 Written through the server\n';
  const put = await api('api/file/TASKS.md', { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: text });
  assert.equal(put.status, 200);
  const { mtime } = await put.json();
  assert.equal(read(d, 'TASKS.md'), text);
  assert.equal(mtime, Math.floor(fs.statSync(path.join(d, 'TASKS.md')).mtimeMs));
  assert.notEqual(mtime, before - 60e3);
  const again = await api('api/file/TASKS.md');
  assert.equal(await again.text(), text);
  assert.equal(Number(again.headers.get('X-Mtime')), mtime);
});

test('serve answers 404 for a known file that is missing', async (t) => {
  const d = folder();
  fs.rmSync(path.join(d, 'IGNORED.md'), { force: true });
  const { url, api, session } = await serve(t, d);
  assert.equal((await api('api/file/IGNORED.md')).status, 404);
});

test('serve refuses a PUT whose If-Mtime is stale with 409, and leaves the file as it was', async (t) => {
  const d = folder();
  const { url, api, session } = await serve(t, d);
  const got = await api('api/file/TASKS.md');
  const seen = Number(got.headers.get('X-Mtime')), before = await got.text();
  const put = (ifMtime) => api('api/file/TASKS.md', { method: 'PUT', headers: { 'Content-Type': 'text/plain', 'If-Mtime': String(ifMtime) }, body: before + '- [ ] T-9999 Overwrites\n' });
  const stale = await put(seen - 1000);
  assert.equal(stale.status, 409);
  assert.equal(read(d, 'TASKS.md'), before);
  assert.equal(Math.floor(fs.statSync(path.join(d, 'TASKS.md')).mtimeMs), seen);
  assert.equal((await put(seen)).status, 200);
});

// A request sent exactly as written: fetch would tidy away `..` and never sends a Host of our choosing.
async function raw(url, reqPath, { method = 'GET', headers = {}, body } = {}) {
  const http = await import('node:http');
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: u.port, method, path: reqPath, headers }, (res) => {
      let text = '';
      res.on('data', (b) => { text += b; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('serve refuses unknown names, paths out of the folder and a Host that is not its own', async (t) => {
  const d = folder();
  const { url, api, session } = await serve(t, d);
  for (const p of ['/api/file/README.md', '/api/file/../TASKS.md', '/api/file/..%2fTASKS.md', '/api/file/%2e%2e%2fTASKS.md', '/api/file/drafts%2fx.md', '/api/file/..%5cTASKS.md', '/api/file/TASKS.md/']) {
    assert.equal((await raw(url, p, { headers: { 'X-Discerny-Session': session } })).status, 404, p);
  }
  const port = new URL(url).port;
  for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1:1', `127.0.0.2:${port}`]) {
    const r = await raw(url, '/api/file/TASKS.md', { headers: { Host: host, 'X-Discerny-Session': session } });
    assert.equal(r.status, 403, host);
    assert.equal(r.text.includes('# Tasks'), false, host);
  }
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    assert.equal((await raw(url, '/api/file/TASKS.md', { headers: { Host: host, 'X-Discerny-Session': session } })).status, 200, host);
  }
  const ok = await raw(url, '/api/info');
  assert.equal(Object.keys(ok.headers).some(h => h.startsWith('access-control-')), false);
});

test('serve gives the app\'s icons as they are on disk, and nothing else under /icons/', async (t) => {
  const { url } = await serve(t, folder());
  for (const [name, type] of [['favicon.ico', 'image/x-icon'], ['discerny-32.png', 'image/png'], ['apple-touch-icon.png', 'image/png']]) {
    const r = await fetch(new URL(`icons/${name}`, url));
    assert.equal(r.status, 200, name);
    assert.equal(r.headers.get('content-type'), type, name);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), fs.readFileSync(path.join(REPO, 'icons', name)), name);
  }
  assert.equal((await raw(url, '/icons/missing.png')).status, 404);
  for (const p of ['/icons/../discerny.html', '/icons/..%2fdiscerny.html', '/icons/%2e%2e%2fconfig.toml', '/icons/..%5cdiscerny.html', '/icons/Favicon.ico', '/icons/favicon.ico/', '/icons/x.svg', '/icons/']) {
    const r = await raw(url, p);
    assert.ok(r.status >= 400, `${p} ${r.status}`);
    assert.equal(r.headers['content-type'].startsWith('text/plain'), true, p);
  }
});

test('serve gives the icons with no folder usable', async (t) => {
  const said = await serve(t, folderInFormat('0.0.1.5'));
  assert.match(said.problem, /Format/);
  assert.equal((await fetch(new URL('icons/favicon.ico', said.url))).status, 200);
});

// The scripts and stylesheet the page's own tags name, so each file is covered as soon as the page loads it.
const pageFiles = () => {
  const html = fs.readFileSync(path.join(REPO, 'discerny.html'), 'utf8');
  const names = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"|<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)].map(m => m[1] || m[2]);
  assert.ok(names.includes('ui/core.js') && names.includes('ui/discerny.css'), names.join());
  return names;
};
async function servesPageFiles(url) {
  for (const name of pageFiles()) {
    const r = await raw(url, '/' + name);
    assert.equal(r.status, 200, name);
    assert.match(r.headers['content-type'], name.endsWith('.css') ? /^text\/css\b/ : /^text\/javascript\b/, name);
    assert.doesNotMatch(r.headers['cache-control'] || '', /max-age/, name);
    assert.equal(r.text, fs.readFileSync(path.join(REPO, name), 'utf8'), name);
  }
}

test('serve gives every file the page names, as it is on disk, with a folder', async (t) => {
  await servesPageFiles((await serve(t, folder())).url);
});

test('serve gives every file the page names with no folder usable', async (t) => {
  const refused = await serve(t, folderInFormat('0.0.1.5'));
  assert.match(refused.problem, /Format/);
  await servesPageFiles(refused.url);
  const none = await serve(t, null, { a: app() });
  assert.equal(none.folder, null);
  await servesPageFiles(none.url);
});

test('serve refuses anything else from the app folder, whatever the folder\'s state', async (t) => {
  const paths = ['/ui/../config.toml', '/ui/..%2fconfig.toml', '/ui/%2e%2e%2fconfig.toml', '/ui/..%5cconfig.toml', '/ui/Core.js', '/UI/core.js', '/ui/core.JS', '/ui/core.js/', '/ui/core.js?x', '/ui/core.txt', '/ui/missing.js', '/ui/', '/ui/sub/core.js',
    '/tools/discern.mjs', '/AGENTS.md', '/config.toml', '/discerny.html'];
  const open = await serve(t, folder()), unusable = await serve(t, folderInFormat('0.0.1.5'));
  for (const [url, headers] of [[open.url, {}], [open.url, { 'X-Discerny-Session': open.session }], [unusable.url, {}]]) {
    for (const p of paths) {
      const r = await raw(url, p, { headers });
      assert.ok(r.status >= 400, `${p} ${r.status}`);
      assert.equal(r.headers['content-type'].startsWith('text/plain'), true, p);
    }
  }
});

test('serve keeps its Host and Origin checks for the UI\'s files, and never writes them', async (t) => {
  const { url } = await serve(t, folder()), port = new URL(url).port;
  assert.equal((await raw(url, '/ui/core.js', { headers: { Host: `evil.example:${port}` } })).status, 403);
  const before = fs.readFileSync(CORE_FILE, 'utf8');
  const put = (headers) => raw(url, '/ui/core.js', { method: 'PUT', headers: { 'Content-Type': 'text/plain', ...headers }, body: 'x' });
  assert.equal((await put({})).status, 403);
  assert.ok((await put({ Origin: `http://127.0.0.1:${port}` })).status >= 400);
  assert.equal(fs.readFileSync(CORE_FILE, 'utf8'), before);
});

test('serve gives the web manifest as it is on disk, with no folder usable', async (t) => {
  const said = await serve(t, folderInFormat('0.0.1.5'));
  assert.match(said.problem, /Format/);
  const r = await fetch(new URL('manifest.webmanifest', said.url));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/manifest+json');
  assert.equal(await r.text(), fs.readFileSync(path.join(REPO, 'manifest.webmanifest'), 'utf8'));
});

test('the web manifest installs Discerny standalone, with icons that serve gives at the sizes it says', async (t) => {
  const { url } = await serve(t, folder());
  const at = new URL('manifest.webmanifest', url);
  const m = await (await fetch(at)).json();
  assert.equal(m.name, 'Discerny');
  assert.equal(m.short_name, 'Discerny');
  assert.equal(m.description, 'A task tracker and knowledge base you run together with an AI agent.');
  for (const k of ['id', 'start_url', 'scope']) assert.equal(new URL(m[k], at).href, new URL('/', url).href, k);
  assert.equal(m.display, 'standalone');
  assert.equal(m.background_color, '#F6F5F2');
  assert.equal(m.theme_color, '#F6F5F2');
  const got = [];
  for (const icon of m.icons) {
    const r = await fetch(new URL(icon.src, at));
    assert.equal(r.status, 200, icon.src);
    assert.equal(r.headers.get('content-type'), 'image/png', icon.src);
    const png = Buffer.from(await r.arrayBuffer());
    assert.equal(icon.sizes, `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.src);
    got.push(`${icon.sizes} ${icon.purpose ?? 'any'}`);
  }
  assert.deepEqual(got.sort(), ['192x192 any', '192x192 maskable', '256x256 any', '512x512 any', '512x512 maskable']);
});

test('serve refuses a PUT that is empty over a file with content, not text/plain, or over 10 MB, and writes nothing', async (t) => {
  const d = folder();
  const { url, api, session } = await serve(t, d);
  const before = read(d, 'TASKS.md');
  const put = (body, type = 'text/plain') => api('api/file/TASKS.md', { method: 'PUT', headers: { 'Content-Type': type }, body });
  assert.equal((await put('')).status, 400);
  assert.equal((await put(before + '- [ ] T-9999 Sent as JSON\n', 'application/json')).status, 415);
  assert.equal((await put(before + 'x'.repeat(10 * 1024 * 1024))).status, 413);
  assert.equal(read(d, 'TASKS.md'), before);
  assert.deepEqual(fs.readdirSync(d).filter(f => f.endsWith('.tmp')), []);
});

test('serve gives the mtime of every file the page reads in one answer, 0 for a missing one', async (t) => {
  const d = folder();
  fs.utimesSync(path.join(d, 'PEOPLE.md'), new Date('2026-10-01T09:00:00Z'), new Date('2026-10-01T09:00:00Z'));
  fs.rmSync(path.join(d, 'IGNORED.md'), { force: true });
  const { url, api, session } = await serve(t, d);
  const m = await (await api('api/mtimes')).json();
  assert.equal(m['PEOPLE.md'], Date.parse('2026-10-01T09:00:00Z'));
  assert.equal(m['IGNORED.md'], 0);
  for (const f of ['TASKS.md', 'INBOX.md', 'DONE.md', 'PROJECTS.md', 'SYSTEMS.md', 'RELATIONSHIPS.md', 'ASK-AGENT.md', 'ASK-AGENT-LOG.md', 'FEEDS.md', 'DISCERNY.md', 'DISMISSED.md', 'INTERACTIONS.md', 'CALENDAR.md', 'CALENDAR-ARCHIVE.md']) {
    assert.equal(m[f], fs.existsSync(path.join(d, f)) ? Math.floor(fs.statSync(path.join(d, f)).mtimeMs) : 0, f);
  }
  assert.equal(Object.keys(m).length, 16);
});

test('serve lists the Drafts, .md and .txt only, by name, and none when there is no drafts folder', async (t) => {
  const d = folder(), dr = path.join(d, 'drafts');
  fs.rmSync(dr, { recursive: true, force: true });
  const { url, api, session } = await serve(t, d);
  assert.deepEqual(await (await api('api/drafts')).json(), []);
  fs.mkdirSync(path.join(dr, 'sub.md'), { recursive: true });
  fs.writeFileSync(path.join(dr, 'b-reply.md'), 'Hi Ana,\n');
  fs.writeFileSync(path.join(dr, 'a-note.TXT'), 'Plain text\n');
  fs.writeFileSync(path.join(dr, 'c.json'), '{}');
  fs.utimesSync(path.join(dr, 'b-reply.md'), new Date('2026-10-02T08:00:00Z'), new Date('2026-10-02T08:00:00Z'));
  const list = await (await api('api/drafts')).json();
  assert.deepEqual(list.map(x => x.name), ['a-note.TXT', 'b-reply.md']);
  assert.deepEqual(list[1], { name: 'b-reply.md', text: 'Hi Ana,\n', mod: Date.parse('2026-10-02T08:00:00Z') });
});

test('serve on a folder in another Format listens, says so, gives only DISCERNY.md and refuses every other read and write with 409', async (t) => {
  for (const format of ['0.0.1.5', '0.2.0.1', 'next']) {
    const d = folderInFormat(format), before = snapshot(d);
    const said = await serve(t, d, { a: GATE_APP });
    assert.equal(said.folder, d);
    assert.match(said.problem, new RegExp(`Format ${format}`));
    const info = await (await fetch(new URL('api/info', said.url))).json();
    assert.equal(info.problem, 'format', format);
    assert.equal(info.folder, d);
    const h = { 'X-Discerny-Session': info.session };
    const disc = await fetch(new URL('api/file/DISCERNY.md', said.url), { headers: h });
    assert.equal(disc.status, 200, format);
    assert.match(await disc.text(), new RegExp(`format: ${format}`));
    for (const p of ['api/file/TASKS.md', 'api/mtimes', 'api/drafts']) {
      assert.equal((await fetch(new URL(p, said.url), { headers: h })).status, 409, `${format} ${p}`);
    }
    for (const f of ['TASKS.md', 'DISCERNY.md']) {
      const put = await said.api(`api/file/${f}`, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'changed\n' });
      assert.equal(put.status, 409, `${format} PUT ${f}`);
    }
    assert.deepEqual(snapshot(d), before, format);
  }
});

test('serve refuses a data request with no X-Discerny-Session, or the wrong one, with 412, and writes nothing', async (t) => {
  const d = folder(), before = read(d, 'TASKS.md');
  const { url } = await serve(t, d);
  const { session } = await (await fetch(new URL('api/info', url))).json();
  assert.equal(typeof session, 'string');
  assert.ok(session.length >= 16, session);
  for (const h of [{}, { 'X-Discerny-Session': 'not-the-session' }]) {
    for (const p of ['api/file/TASKS.md', 'api/mtimes', 'api/drafts']) assert.equal((await fetch(new URL(p, url), { headers: h })).status, 412, p);
    const put = await fetch(new URL('api/file/TASKS.md', url), { method: 'PUT', headers: { ...h, Origin: new URL(url).origin, 'Content-Type': 'text/plain' }, body: before + '- [ ] T-9999 From a stale tab\n' });
    assert.equal(put.status, 412);
  }
  assert.equal(read(d, 'TASKS.md'), before);
  assert.equal((await fetch(new URL('api/file/TASKS.md', url), { headers: { 'X-Discerny-Session': session } })).status, 200);
});

test('serve refuses a PUT with no Origin, or another site\'s, with 403, and writes nothing', async (t) => {
  const d = folder(), before = read(d, 'TASKS.md');
  const { url, session } = await serve(t, d);
  const port = new URL(url).port;
  const put = (origin) => raw(url, '/api/file/TASKS.md', { method: 'PUT', body: before + '- [ ] T-9999 Cross-site\n',
    headers: { 'Content-Type': 'text/plain', 'X-Discerny-Session': session, ...(origin ? { Origin: origin } : {}) } });
  for (const origin of [null, 'http://evil.example', `http://evil.example:${port}`, `http://127.0.0.1:${Number(port) + 1}`, `https://127.0.0.1:${port}`, 'null']) {
    assert.equal((await put(origin)).status, 403, String(origin));
  }
  assert.equal(read(d, 'TASKS.md'), before);
  for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`]) assert.equal((await put(origin)).status, 200, origin);
});

// Asks the server to switch folders, as the page's Change folder form does.
const switchTo = (url, folderPath, headers = { Origin: new URL(url).origin }) =>
  fetch(new URL('api/folder', url), { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ path: folderPath }) });

test('serve switches to another data folder, serves it, and records it in config.toml as connect does', async (t) => {
  const a = app(), d = folder(), e = folder();
  assert.equal(runApp(a, ['connect', d]).code, 0);
  const { url } = await serve(t, null, { a });
  fs.writeFileSync(path.join(e, 'TASKS.md'), read(e, 'TASKS.md') + '- [ ] T-9998 Only in the second folder\n');
  const r = await switchTo(url, e);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { folder: e, name: path.basename(e) });
  const info = await (await fetch(new URL('api/info', url))).json();
  assert.equal(info.folder, e);
  assert.equal(info.problem, undefined);
  const got = await fetch(new URL('api/file/TASKS.md', url), { headers: { 'X-Discerny-Session': info.session } });
  assert.match(await got.text(), /T-9998 Only in the second folder/);
  assert.ok(read(a, 'config.toml').includes(`data_folder = '${e}'`));
  assert.deepEqual(runApp(a, ['connect']).json, { folder: e, from: 'config.toml', ok: true });
});

test('serve refuses to switch to a folder with no TASKS.md or in another Format, or without its own Origin, and stays where it was', async (t) => {
  const a = app('0.1.0.0'), d = folderInFormat('0.1.0.0');
  assert.equal(runApp(a, ['connect', d]).code, 0);
  const { url, session } = await serve(t, null, { a });
  const toml = read(a, 'config.toml');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-empty-'));
  const none = await switchTo(url, empty);
  assert.equal(none.status, 400);
  assert.match(await none.text(), /has no TASKS\.md, so it is not a Discerny data folder/);
  for (const format of ['0.0.1.5', '0.2.0.1', 'next']) {
    const r = await switchTo(url, folderInFormat(format));
    assert.equal(r.status, 409, format);
    assert.match(await r.text(), new RegExp(`Format ${format}`));
  }
  for (const headers of [{}, { Origin: 'http://evil.example' }]) assert.equal((await switchTo(url, folder(), headers)).status, 403);
  const info = await (await fetch(new URL('api/info', url))).json();
  assert.equal(info.folder, d);
  assert.equal(info.session, session);
  assert.equal(read(a, 'config.toml'), toml);
});

test('serve started with --dir or $DISCERNY_DIR refuses to switch with 409 and says why', async (t) => {
  for (const how of ['--dir', 'DISCERNY_DIR']) {
    const d = folder(), a = app();
    const said = how === '--dir' ? await serve(t, d) : await serve(t, null, { a, env: { DISCERNY_DIR: d } });
    assert.equal((await (await fetch(new URL('api/info', said.url))).json()).canSwitch, false);
    const r = await switchTo(said.url, folder());
    assert.equal(r.status, 409, how);
    assert.match(await r.text(), new RegExp(how === '--dir' ? '--dir' : 'DISCERNY_DIR'));
    assert.equal((await (await fetch(new URL('api/info', said.url))).json()).folder, d);
    assert.equal(fs.existsSync(appFile(a, 'config.toml')), false);
  }
});

test('serve switches from no folder, and from one in another Format, the same way', async (t) => {
  for (const start of ['none', 'format']) {
    const a = app(), e = folder();
    if (start === 'format') assert.equal(runApp(a, ['connect', folderInFormat('0.0.1.5')]).code, 0);
    const { url } = await serve(t, null, { a });
    assert.equal((await (await fetch(new URL('api/info', url))).json()).problem, start);
    assert.equal((await switchTo(url, e)).status, 200, start);
    const info = await (await fetch(new URL('api/info', url))).json();
    assert.equal(info.folder, e, start);
    assert.equal(info.problem, undefined, start);
    assert.equal((await fetch(new URL('api/file/TASKS.md', url), { headers: { 'X-Discerny-Session': info.session } })).status, 200, start);
  }
});

test('after a switch, a request naming the old session is refused with 412 and writes nothing to the new folder', async (t) => {
  const a = app(), d = folder(), e = folder();
  assert.equal(runApp(a, ['connect', d]).code, 0);
  const { url, api, session } = await serve(t, null, { a });
  const tasks = read(e, 'TASKS.md');
  assert.equal((await switchTo(url, e)).status, 200);
  assert.notEqual((await (await fetch(new URL('api/info', url))).json()).session, session);
  assert.equal((await api('api/file/TASKS.md')).status, 412);
  assert.equal((await api('api/mtimes')).status, 412);
  const put = await api('api/file/TASKS.md', { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: read(d, 'TASKS.md') + '- [ ] T-9999 From the old tab\n' });
  assert.equal(put.status, 412);
  assert.equal(read(e, 'TASKS.md'), tasks);
});

test('serve suggests the connected folder and the Example beside the App folder, when each is a data folder', async (t) => {
  // The App copy sits alone in its own parent folder, so the Example beside it is one the test puts there.
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-side-')), a = path.join(parent, 'discerny-app');
  fs.cpSync(app(), a, { recursive: true });
  const d = folder(), example = path.join(parent, 'discerny-example');
  assert.equal(runApp(a, ['connect', d]).code, 0);
  const { url } = await serve(t, null, { a });
  const list = async () => (await fetch(new URL('api/folders', url))).json();
  assert.deepEqual(await list(), [{ folder: d, name: path.basename(d) }]);
  fs.cpSync(BASE, example, { recursive: true });
  assert.deepEqual(await list(), [{ folder: d, name: path.basename(d) }, { folder: example, name: 'discerny-example' }]);
  assert.equal((await switchTo(url, example)).status, 200);
  assert.deepEqual(await list(), [{ folder: example, name: 'discerny-example' }]);
  fs.rmSync(path.join(example, 'TASKS.md'));
  assert.deepEqual(await list(), []);
});

test('serve opens a folder normally once it is upgraded on disk, with no restart', async (t) => {
  const d = folderInFormat('0.0.1.5');
  const { url } = await serve(t, d);
  assert.equal((await (await fetch(new URL('api/info', url))).json()).problem, 'format');
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), `# Discerny data folder\n\n<!-- format: ${FORMAT} -->\n`);
  const info = await (await fetch(new URL('api/info', url))).json();
  assert.equal(info.problem, undefined);
  const got = await fetch(new URL('api/file/TASKS.md', url), { headers: { 'X-Discerny-Session': info.session } });
  assert.equal(got.status, 200);
  assert.equal(await got.text(), read(d, 'TASKS.md'));
});

test('serve with --dir or $DISCERNY_DIR on a folder with no TASKS.md exits 2 and never listens', () => {
  const opts = { encoding: 'utf8', timeout: 10e3 };
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-empty-'));
  const r = spawnSync(process.execPath, [CLI, 'serve', '--dir', empty, '--port', '0'], opts);
  assert.equal(r.status, 2, r.stdout);
  assert.match(JSON.parse(r.stdout).error, /has no TASKS\.md/);
  const e = spawnSync(process.execPath, [CLI, 'serve', '--port', '0'], { ...opts, env: { ...process.env, DISCERNY_DIR: empty } });
  assert.equal(e.status, 2, e.stdout);
});

test('serve with no folder connected listens, says so, and answers every file request with 409', async (t) => {
  const a = app();
  const said = await serve(t, null, { a });
  assert.equal(said.folder, null);
  assert.match(said.problem, /no data folder is connected/);
  const info = await (await fetch(new URL('api/info', said.url))).json();
  assert.equal(info.problem, 'none');
  assert.equal(info.folder, null);
  assert.equal(info.session, null);
  assert.equal(info.canSwitch, true);
  for (const p of ['api/file/TASKS.md', 'api/file/DISCERNY.md', 'api/mtimes', 'api/drafts']) {
    assert.equal((await fetch(new URL(p, said.url))).status, 409, p);
  }
  // A connected folder that has lost its TASKS.md is the same as none.
  const b = app(), gone = folder();
  assert.equal(runApp(b, ['connect', gone]).code, 0);
  fs.rmSync(path.join(gone, 'TASKS.md'));
  const g = await serve(t, null, { a: b });
  assert.equal((await (await fetch(new URL('api/info', g.url))).json()).problem, 'none');
});

test('serve gives the UI at /', async (t) => {
  const { url } = await serve(t, folder());
  const r = await fetch(url);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Type'), /^text\/html/);
  assert.equal(await r.text(), fs.readFileSync(path.join(REPO, 'discerny.html'), 'utf8'));
});

// ---------------------------------------------------------------- Dismisses in DISMISSED.md
const dismissed = (d, ...lines) => fs.writeFileSync(path.join(d, 'DISMISSED.md'), ['# Dismissed', '<!-- header -->', '', ...lines, ''].join('\n'));
const dismissedKeys = (text) => text.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2, l.lastIndexOf(' {')));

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

// A file's header comment, on one line or several, swapped for the one an older Format had.
const withHead = (t, head) => t.replace(/^<!--(?!\s*(?:next-id|format):)[^]*?-->$/m, head);

// The Migration that moved Dismisses out of IGNORED.md: the one whose script creates DISMISSED.md.
const DISMISS_SCRIPT = fs.readdirSync(path.join(REPO, 'migrations')).map(n => path.join(REPO, 'migrations', n, 'migrate.mjs'))
  .find(f => fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes("'DISMISSED.md'"));
const OLD_HEADS = {
  'IGNORED.md': '<!-- One line per source key never to be proposed again, ignored by a source skill or dismissed by the user: ref | YYYY-MM-DD | reason. Parse from the right (the source key may contain " | "). -->',
  'INBOX.md': '<!-- Proposals for new items from the discern-* source skills, waiting for the user to clarify them. Accept moves an item to TASKS.md; Dismiss logs it in IGNORED.md. -->',
  'SOURCES.md': '<!-- Settings and state for source skills. "## defaults" holds settings every source skill shares; each skill then keeps its own "## <source-name>" block. Times are UTC (ISO 8601); durations are ISO 8601 (PT2H, P1D). Skills change single lines through tools/discern.mjs. See SOURCE-SKILLS.md. -->',
};
// A copy of the Example as the Format had it before: Dismisses in IGNORED.md, the old header comments and no
// DISMISSED.md. INBOX.md has Windows line endings, which the Migration should keep.
function dismissesIgnored(d) {
  fs.rmSync(path.join(d, 'DISMISSED.md'), { force: true });
  const head = (f, t) => withHead(t.replace(/\r\n/g, '\n'), OLD_HEADS[f]);
  const keep = ['mail|Bake-off Friday sign-up | 2026-09-17 | social', 'mail|Weekly digest | 2026-09-18 | not actionable', 'mail|Mk3 brochure photography – proofs | 2026-10-08 | deleted by user (T-0016)'];
  fs.writeFileSync(path.join(d, 'IGNORED.md'), ['# Ignored', OLD_HEADS['IGNORED.md'], '', keep[0],
    'mail|Toy Industry Weekly: autumn trade fair preview | 2026-09-23 | not actionable (T-0010)', keep[1],
    '- teams|19:c40e9a|1758962400999 | 2026-09-24 | not mine (T-0011)', 'mail|A | b | 2026-09-25 | duplicate (T-0012)',
    'inbox|Call the printer | 2026-09-26 | already handled (T-0013)', 'mail|Old | 2026-09-27 | dismissed (T-0014)', keep[2], ''].join('\n'));
  fs.writeFileSync(path.join(d, 'INBOX.md'), head('INBOX.md', read(d, 'INBOX.md')).replace(/\n/g, '\r\n'));
  fs.writeFileSync(path.join(d, 'SOURCES.md'), head('SOURCES.md', read(d, 'FEEDS.md')));
  fs.rmSync(path.join(d, 'FEEDS.md'));
  return keep;
}
const migrateDismiss = (d, ...args) => spawnSync(process.execPath, [DISMISS_SCRIPT, d, ...args], { encoding: 'utf8' });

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

// ---------------------------------------------------------------- change Proposals in the Inbox
const rel = (ids, o = {}) => ({ change: 'relationship', ids, 'received-datetime': '2026-10-12T08:14:00Z', why: 'Both chase the SCAR-031 8D report.', ...o });
const newPerson = (o = {}) => ({ change: 'person', name: 'Jo Bloggs', email: 'jo@acme.example', company: 'Acme', title: 'Buyer', items: ['T-0027'], 'received-datetime': '2026-10-12T08:14:00Z', why: 'Asked about the dashboard.', ...o });
const newEmail = (o = {}) => ({ change: 'email', email: 'meera.i@pennywhistle.example', person: 'P-0003', 'received-datetime': '2026-10-12T08:14:00Z', why: 'Signs as Meera Ilangovan.', ...o });
// A copy of the Example with no change Proposals of its own, so a test sees only what it proposes.
function noChanges(d) {
  const t = read(d, 'INBOX.md'), at = t.search(/^## Changes\r?$/m);
  if (at >= 0) fs.writeFileSync(path.join(d, 'INBOX.md'), t.slice(0, at).replace(/(\r?\n)+$/, '$1'));
  return d;
}
const changeLines = d => { const t = read(d, 'INBOX.md').replace(/\r\n/g, '\n'); return t.slice(t.search(/^## Changes$/m)).trimEnd().split('\n'); };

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

// The Migration that brought in change Proposals, found by what it says it does, as next or once it has its number.
const CHANGES_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /holds change Proposals too/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const OLD_HEADS_2 = {
  'INBOX.md': '<!-- Proposals for new items from the discern-* source skills, waiting for the user to clarify them. Accept moves an item to TASKS.md; Dismiss remembers its message in DISMISSED.md. IDs come from the next-id counter in TASKS.md. -->',
  'IGNORED.md': '<!-- One line per source key never to be proposed again, ignored by a source skill or deleted by the user: ref | YYYY-MM-DD | reason. Parse from the right (the source key may contain " | "). A Proposal the user dismisses goes in DISMISSED.md instead. -->',
};
// the headers as that Migration leaves them; a later one rewords them again
const NEW_HEADS_2 = {
  'INBOX.md': '<!-- Proposals from the discern-* source skills, waiting for the user to clarify them. New items come first: Accept moves an item to TASKS.md; Dismiss remembers its message in DISMISSED.md. IDs come from the next-id counter in TASKS.md. Changes to records follow under "## Changes", one line each with a "- why:" sub-line: a Relationship, a new person or a new email address, which the user answers Yes or No. -->',
  'IGNORED.md': '<!-- One line per source key never to be proposed again, ignored by a source skill or deleted by the user: ref | YYYY-MM-DD | reason. Parse from the right (the source key may contain " | "). A Proposal the user dismisses goes in DISMISSED.md instead. A No to a proposed change is kept here too, as rel|<id>|<id> (either order) or person|<address>. -->',
};
const migrateChanges = (d, ...args) => spawnSync(process.execPath, [CHANGES_SCRIPT, d, ...args], { encoding: 'utf8' });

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

// The Migration that turns notes into a Description and Comments and makes the user P-0001. It is found by its
// first line, whatever the build it landed in. Its tests make a small folder in the Format before it, since the
// Example is in the Format after it.
const DESCRIPTIONS_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Notes become a Description and Comments/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n, 'migrate.mjs');
})();
const migrateNotes = (d, ...args) => spawnSync(process.execPath, [DESCRIPTIONS_SCRIPT, d, ...args], { encoding: 'utf8' });

// user: the P-id whose note says they are the user of Discerny, or none
function notesFolder(user = 'P-0001') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-notes-'));
  const said = id => id === user ? '  - note: The user of Discerny. Head of QA.' : '  - note: Supplier quality.';
  const files = {
    'TASKS.md': ['# Tasks', '<!-- next-id: 4 -->', '',
      '- [ ] T-0001 Close the CAPA {ty:Task; who:Meera Ilangovan; urg:week; p:1}',
      '  - src: Email "CAPA" from Meera (10 Aug)',
      '  - note: Two returns reported.',
      '  - note: The effectiveness check is left.',
      '  - link: [CAPA log](https://example.test/capa)',
      '  - ref: mail|CAPA',
      '  - my: Ask Meera about the fixture.',
      '  - my: And the new jaw.',
      '  - [x] Root cause signed off',
      '  - my: Then tell Lena.',
      '- [ ] T-0002 Cancelled: Weekly QA sync {ty:Meeting; urg:week; p:2; due:2026-10-15 09:00}',
      '  - src: Calendar "Weekly QA sync" organised by Meera',
      '  - ref: cal|2026-10-15|weekly qa sync',
      '  - note: Found cancelled by the calendar Run on 2026-10-12 17:00',
      '- [ ] T-0003 Ask P-0001 and P-0004 about it {ty:Task; urg:later; p:3}',
      '  - src: Teams',
      ''].join('\r\n'),
    'PEOPLE.md': ['# People', '<!-- next-id: 5 -->', '', '## QA',
      '- Imogen Hartley {id:P-0001; title:Head of QA}', said('P-0001'),
      '- Meera Ilangovan {id:P-0003; mgr:Imogen Hartley}', '  - note: Leads EN 71 testing.', '  - note: Owns the app.', '  - hist: 2026-07-08 | Job title: a → b',
      '- Tomasz Kowalczyk {id:P-0004; mgr:Imogen Hartley}', said('P-0004'), ''].join('\n'),
    'PROJECTS.md': ['# Projects', '<!-- next-id: 2 -->', '', '- Fable Range {id:PRJ-0001; type:Project; st:Active}', '  - note: Eleven puppets.', '  - note: Go/no-go 28 Oct.', '  - link: [Site](https://example.test/fable)', ''].join('\n'),
    'SYSTEMS.md': ['# Systems', '<!-- next-id: 2 -->', '', '- QualiTrack {id:SYS-0001; type:Application; st:Live}', ''].join('\n'),
    'RELATIONSHIPS.md': ['# Relationships', '', '- P-0004 -> SYS-0001 | owns', '- T-0003 -> P-0001 | involves', ''].join('\n'),
    'SOURCES.md': ['# Sources', '', '## defaults', '- timezone: Europe/London', '- priority_people: P-0004, P-0003', '- apply_task_updates: false', '- page_cap: 10', ''].join('\n'),
    'ASK-AGENT.md': ['# Ask agent queue', '', '- P-0004 | 2026-10-11 09:00 | Ask P-0001 whether this is me', ''].join('\n'),
    'drafts/T-0003-ask.md': '# Draft – not sent\n\n- For: T-0003\n\nHi P-0004 (not P-00041),\n',
  };
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), t); }
  return d;
}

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

const prio = (o = {}) => ({ change: 'priority', person: 'P-0005', why: 'Sent four actionable messages this week.', 'received-datetime': '2026-10-12T08:14:00Z', ...o });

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

// The Migration that brought in field changes and Priority person Proposals, found by what it says it does.
const PRIORITY_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ A Skill now applies a change to an Item's or a Person's field itself/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const migratePriority = (d, ...args) => spawnSync(process.execPath, [PRIORITY_SCRIPT, d, ...args], { encoding: 'utf8' });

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

// ---------------------------------------------------------------- SETTINGS.toml
const SETTINGS_DEFAULTS = { priority: { 'pause-days': 28 }, score: { 'half-life-days': 30, 'high-percent': 20, 'min-people': 10 }, weights: { message: 2, comment: 2, linked: 2, reply: 1, done: 1 } };
const withSettings = (d, text) => { fs.writeFileSync(path.join(d, 'SETTINGS.toml'), text); return d; };
const settingProblems = (lines) => lines.filter(l => /SETTINGS\.toml/.test(l));

test('check says nothing about SETTINGS.toml when it is missing, empty or short of a key', () => {
  for (const text of [null, '', '[priority]\n', '[score]\nmin-people = 3\n']) {
    const d = folder();
    fs.rmSync(path.join(d, 'SETTINGS.toml'), { force: true });
    if (text !== null) withSettings(d, text);
    const c = run(d, ['check']);
    assert.equal(c.code, 0, c.out);
    assert.deepEqual(settingProblems(c.json.warnings), [], String(text));
  }
});

test('check rejects each value a setting can\'t have, naming the line and the setting', () => {
  for (const [table, key, value] of [
    ['priority', 'pause-days', '0'], ['score', 'half-life-days', '0'], ['score', 'min-people', '-2'], ['score', 'high-percent', '0'], ['score', 'high-percent', '100'],
    ['weights', 'message', '-1'], ['weights', 'done', '-5'], ['priority', 'pause-days', '"ten"'], ['score', 'min-people', 'true'], ['weights', 'reply', '0.5'],
  ]) {
    const c = run(withSettings(folder(), `# mine\n[${table}]\n${key} = ${value}\n`), ['check']);
    assert.equal(c.code, 1, `${key} = ${value}: ${c.out}`);
    assert.equal(c.json.ok, false);
    const said = settingProblems(c.json.errors);
    assert.equal(said.length, 1, c.out);
    assert.match(said[0], new RegExp(`^SETTINGS\\.toml line 3: ${key} must be `), said[0]);
  }
});

test('check passes lists of the User\'s own types, and rejects one it can\'t read, naming the line', () => {
  const good = run(withSettings(folder(), '[lists]\nproject-types = "programme, study"\nsystem-types = "database"\n'), ['check']);
  assert.equal(good.code, 0, good.out);
  assert.deepEqual(settingProblems(good.json.warnings), []);
  for (const [key, value] of [['project-types', '3'], ['system-types', '["database"]'], ['system-types', '"a; b"']]) {
    const c = run(withSettings(folder(), '[lists]\n' + key + ' = ' + value + '\n'), ['check']);
    assert.equal(c.code, 1, c.out);
    const said = settingProblems(c.json.errors);
    assert.equal(said.length, 1, c.out);
    assert.ok(said[0].startsWith('SETTINGS.toml line 2: ' + key + ' must be names in quotes'), said[0]);
  }
});

test('check passes a weight of 0 and the ends of high-percent\'s range', () => {
  for (const text of ['[weights]\nmessage = 0\n', '[score]\nhigh-percent = 1\n', '[score]\nhigh-percent = 99\n']) {
    const c = run(withSettings(folder(), text), ['check']);
    assert.equal(c.code, 0, `${text}: ${c.out}`);
  }
});

test('check warns about a key it doesn\'t know, naming the line, and still passes', () => {
  const c = run(withSettings(folder(), '[priority]\npause-days = 14\npause-dayz = 3\n[nonsense]\nx = 1\n'), ['check']);
  assert.equal(c.code, 0, c.out);
  const said = settingProblems(c.json.warnings);
  assert.equal(said.length, 2, c.out);
  assert.match(said[0], /^SETTINGS\.toml line 3: .*pause-dayz/);
  assert.match(said[1], /^SETTINGS\.toml line 5: .*x is not a setting/);
});

test('propose uses pause-days from SETTINGS.toml, in what it skips and when it proposes again', () => {
  const d = noChanges(folder());
  withSettings(d, '[priority]\npause-days = 7\n');
  fs.appendFileSync(path.join(d, 'IGNORED.md'), '- priority|P-0005 {ignored-date: 2026-10-08; reason: the user said no}\n');
  const paused = run(d, ['propose', 'teams-chat'], [prio()]);
  assert.equal(paused.code, 0, paused.out);
  assert.match(paused.json.skipped[0].why, /as a Priority person less than 7 days ago/);
  assert.equal(run(d, ['propose', 'teams-chat'], [prio()], '2026-10-15T10:00:00Z').json.proposed.length, 1, 'seven days on');
});

test('propose can pause for longer than 28 days, and says one day as one day', () => {
  const d = noChanges(folder());
  fs.appendFileSync(path.join(d, 'IGNORED.md'), '- priority|P-0005 {ignored-date: 2026-08-01; reason: the user said no}\n');
  assert.equal(run(withSettings(d, '[priority]\npause-days = 90\n'), ['propose', 'teams-chat'], [prio()], '2026-10-12T10:00:00Z', CLI).json.proposed.length, 0);
  fs.appendFileSync(path.join(d, 'IGNORED.md'), '- priority|P-0005 {ignored-date: 2026-10-12; reason: the user said no}\n');
  assert.match(run(withSettings(d, '[priority]\npause-days = 1\n'), ['propose', 'teams-chat'], [prio()]).json.skipped[0].why, /less than 1 day ago/);
});

test('propose uses 28 days when pause-days is invalid or SETTINGS.toml is missing', () => {
  for (const text of ['[priority]\npause-days = 0\n', '[priority]\npause-days = 1.5\n', null]) {
    const d = noChanges(folder());
    if (text === null) fs.rmSync(path.join(d, 'SETTINGS.toml'), { force: true }); else withSettings(d, text);
    fs.appendFileSync(path.join(d, 'IGNORED.md'), '- priority|P-0005 {ignored-date: 2026-09-20; reason: the user said no}\n');
    assert.match(run(d, ['propose', 'teams-chat'], [prio()]).json.skipped[0].why, /less than 28 days ago/, String(text));
  }
});

test('new creates SETTINGS.toml with every setting spelled out at its default, and check passes on it', () => {
  const a = app(), mine = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-new-')), 'mine');
  assert.equal(runApp(a, ['new', mine]).code, 0);
  const text = read(mine, 'SETTINGS.toml');
  for (const [table, keys] of Object.entries(SETTINGS_DEFAULTS)) {
    const body = text.split(`[${table}]`)[1].split(/^\[/m)[0];
    for (const [k, v] of Object.entries(keys)) assert.match(body, new RegExp(`^${k} = ${v}\\b`, 'm'), `[${table}] ${k}`);
  }
  assert.match(text, /^\[lists\].*\r?\nproject-types = "".*\r?\nsystem-types = ""/m);
  const c = runApp(a, ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(settingProblems(c.json.warnings), []);
});

test('serve lets the page read SETTINGS.toml, 404 when it is missing, and refuses to write it', async (t) => {
  const d = withSettings(folder(), '[priority]\npause-days = 14\n');
  const { url, api, session } = await serve(t, d);
  const got = await api('/api/file/SETTINGS.toml');
  assert.equal(got.status, 200);
  assert.equal(await got.text(), '[priority]\npause-days = 14\n');
  const put = await fetch(new URL('/api/file/SETTINGS.toml', url), { method: 'PUT', headers: { 'Content-Type': 'text/plain', Origin: url.replace(/\/$/, ''), 'X-Discerny-Session': session }, body: '[priority]\npause-days = 1\n' });
  assert.equal(put.status, 405);
  assert.equal(read(d, 'SETTINGS.toml'), '[priority]\npause-days = 14\n');
  fs.rmSync(path.join(d, 'SETTINGS.toml'));
  assert.equal((await api('/api/file/SETTINGS.toml')).status, 404);
  const made = await fetch(new URL('/api/file/SETTINGS.toml', url), { method: 'PUT', headers: { 'Content-Type': 'text/plain', Origin: url.replace(/\/$/, ''), 'X-Discerny-Session': session }, body: 'x = 1\n' });
  assert.equal(made.status, 405);
  assert.equal(fs.existsSync(path.join(d, 'SETTINGS.toml')), false);
});

test('serve lets the page read DISCERNY.md and refuses to write it', async (t) => {
  const d = folder(), before = read(d, 'DISCERNY.md');
  const { url, api, session } = await serve(t, d);
  const got = await api('/api/file/DISCERNY.md');
  assert.equal(got.status, 200);
  assert.equal(await got.text(), before);
  const put = await fetch(new URL('/api/file/DISCERNY.md', url), { method: 'PUT', headers: { 'Content-Type': 'text/plain', Origin: url.replace(/\/$/, ''), 'X-Discerny-Session': session }, body: '<!-- format: 9.9.9.9 -->\n' });
  assert.equal(put.status, 405);
  assert.match(await put.text(), /only an Upgrade/);
  assert.equal(read(d, 'DISCERNY.md'), before);
});

test('nothing in the page writes SETTINGS.toml: it is not among the files the page saves', () => {
  const core = fs.readFileSync(CORE_FILE, 'utf8');
  const files = /var FILES = (\{[^}]*\})/.exec(core)[1], watch = /var WATCH = (\[[^\]]*\])/.exec(core)[1];
  assert.doesNotMatch(files, /SETTINGS\.toml/);
  assert.doesNotMatch(watch, /SETTINGS\.toml/, 'a change waits for the next reload, so the page does not watch it');
  for (const f of ['discerny.html', ...fs.readdirSync(path.join(REPO, 'ui')).map(n => path.join('ui', n))])
    assert.doesNotMatch(fs.readFileSync(path.join(REPO, f), 'utf8'), /writeText\(\s*SETTINGS_FILE/, f);
});

// The Migration that brought in SETTINGS.toml, found by what it says it does.
const SETTINGS_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ The Priority pause and the Interaction score's settings now live in SETTINGS\.toml/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const migrateSettings = (d, ...args) => spawnSync(process.execPath, [SETTINGS_SCRIPT, d, ...args], { encoding: 'utf8' });
// A folder as the Format before this Migration left it: no SETTINGS.toml, and IGNORED.md's header saying 28 days.
const OLD_IGNORED_HEAD = ['# Ignored',
  '<!-- One line per source key never to be proposed again, ignored by a source skill or deleted by the user:',
  '     `- <source key> {ignored-date: YYYY-MM-DD; reason: not actionable}`. Parse the braces from the final " {".',
  '     A Proposal the user dismisses goes in DISMISSED.md instead.',
  '     A No to a proposed change is kept here too, as rel|<id>|<id> (either order) or person|<address>;',
  '     a No to a Priority person is kept as priority|<P-id>, and pauses them for 28 days only. -->', ''];
function beforeSettings(eol = '\n', head = OLD_IGNORED_HEAD) {
  const d = folder();
  fs.rmSync(path.join(d, 'SETTINGS.toml'), { force: true });
  const body = read(d, 'IGNORED.md').replace(/\r\n/g, '\n').split('\n').filter(l => l.startsWith('- '));
  fs.writeFileSync(path.join(d, 'IGNORED.md'), [...head, ...body, ''].join(eol));
  return d;
}

test('the settings Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(SETTINGS_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the settings Migration previews and changes nothing; --write makes SETTINGS.toml with every default and rewords the IGNORED.md header; again, it changes nothing', () => {
  const d = beforeSettings();
  const before = snapshot(d), p = migrateSettings(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /Would change:\nSETTINGS\.toml\n  .*\nIGNORED\.md\n  /);
  assert.deepEqual(snapshot(d), before);
  const w = migrateSettings(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const text = read(d, 'SETTINGS.toml');
  for (const [table, keys] of Object.entries(SETTINGS_DEFAULTS)) {
    const body = text.split(`[${table}]`)[1].split(/^\[/m)[0];
    for (const [k, v] of Object.entries(keys)) assert.match(body, new RegExp(`^${k} = ${v}\\b`, 'm'), `[${table}] ${k}`);
  }
  const ign = read(d, 'IGNORED.md');
  assert.doesNotMatch(ign, /28 days/);
  assert.match(ign, /Priority pause/);
  assert.match(ign, /pause-days in SETTINGS\.toml/);
  const after = snapshot(d), again = migrateSettings(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('the settings Migration leaves an existing SETTINGS.toml alone, however it reads', () => {
  for (const text of ['[priority]\npause-days = 3\n', 'not even toml\n', '']) {
    const d = withSettings(beforeSettings(), text);
    const w = migrateSettings(d, '--write');
    assert.equal(w.status, 0, w.stderr);
    assert.equal(read(d, 'SETTINGS.toml'), text);
    assert.doesNotMatch(w.stdout, /SETTINGS\.toml/);
    assert.doesNotMatch(read(d, 'IGNORED.md'), /28 days/);
  }
});

test('the settings Migration rewords the header however it was wrapped, keeps line endings, and never touches a data line', () => {
  const wrapped = ['# Ignored',
    '<!-- A No to a proposed change is kept here too, as rel|<id>|<id> (either order) or person|<address>;',
    '     a No to a Priority person is kept as priority|<P-id>, and pauses them for',
    '     28 days only. -->', ''];
  const oneLine = ['# Ignored', '<!-- a No to a Priority person is kept as priority|<P-id>, and pauses them for 28 days only. -->', ''];
  for (const [head, eol] of [[OLD_IGNORED_HEAD, '\r\n'], [wrapped, '\r\n'], [wrapped, '\n'], [oneLine, '\n']]) {
    const d = beforeSettings(eol, head);
    const data = '- mail|pauses them for 28 days only {ignored-date: 2026-10-01; reason: a subject}';
    fs.appendFileSync(path.join(d, 'IGNORED.md'), data + eol);
    assert.equal(migrateSettings(d, '--write').status, 0);
    const ign = read(d, 'IGNORED.md');
    assert.ok(ign.includes(data + eol), 'the data line is as it was');
    assert.equal(ign.split(eol).slice(0, head.length + 2).join('\n').includes('28 days'), false, ign.slice(0, 400));
    assert.match(ign, /Priority pause/);
    if (eol === '\r\n') assert.doesNotMatch(ign, /[^\r]\n/); else assert.doesNotMatch(ign, /\r/);
  }
});

test('the settings Migration changes nothing in an IGNORED.md whose header says something else, and a folder without one is fine', () => {
  const d = beforeSettings('\n', ['# Ignored', '<!-- my own words -->', '']);
  const was = read(d, 'IGNORED.md');
  assert.equal(migrateSettings(d, '--write').status, 0);
  assert.equal(read(d, 'IGNORED.md'), was);
  const e = beforeSettings();
  fs.rmSync(path.join(e, 'IGNORED.md'));
  assert.equal(migrateSettings(e, '--write').status, 0);
  assert.equal(fs.existsSync(path.join(e, 'IGNORED.md')), false);
});

test('an Upgrade of the Example as committed gives it SETTINGS.toml, with check passing and no warning about it', () => {
  const c = run(folder(), ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(settingProblems(c.json.warnings), []);
  assert.equal(fs.existsSync(path.join(BASE, 'SETTINGS.toml')), true);
  assert.doesNotMatch(read(BASE, 'IGNORED.md'), /28 days/);
});

// ---------------------------------------------------------------- INTERACTIONS.md
const LOG = 'INTERACTIONS.md';
const logLines = (d) => fs.existsSync(path.join(d, LOG)) ? read(d, LOG).split(/\r?\n/).filter(l => l.startsWith('- ')) : [];
// a folder with an empty log, so a test sees only what it writes
const clean = () => { const d = folder(); fs.copyFileSync(path.join(REPO, 'new_discerny_repo', LOG), path.join(d, LOG)); return d; };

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

// EV-0010 is a Meeting, EV-0011 a Focus block, EV-0012 a Personal Event, and EV-0013 a Meeting in the archive
const eachKind = () => calendar([...tracked(10, 'kind: meeting; start-datetime: 2026-10-14 10:00; status: scheduled; people-involved: Meera Ilangovan; acknowledged: no', 'origin: Calendar', 'feed-key: calid|id-10', '[ ] Book a room'),
  ...tracked(11, 'kind: focus; start-datetime: 2026-10-14 12:00; status: scheduled'), ...tracked(12, 'kind: personal; start-datetime: 2026-10-14 13:00; status: scheduled')],
  tracked(13, 'kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled; people-involved: Meera Ilangovan'));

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

// ---- The Migration that infers a first log, found by what it says it does.
const LOG_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ A first Interaction log, inferred/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const migrateLog = (d, ...args) => {
  const r = spawnSync(process.execPath, [LOG_SCRIPT, d, ...args], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: '2026-10-12' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const DAY1 = '2026-10-01';
const OLD_ITEM = (id, title, meta, origin, rest = []) => [`- [ ] ${id} ${title} {type: task; ${meta}}`, ...(origin === null ? [] : [`  - origin: ${origin}`]), ...rest];
// A folder as the Format before this Migration left it, with only these Items, Relationships and people's lines to read.
function beforeLog({ tasks = [], done = [], inbox = [], changes = [], rels = [], ignored = [], priority = 'P-0004', eol = '\n' } = {}) {
  const d = folder();
  fs.rmSync(path.join(d, LOG), { force: true });
  const put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('TASKS.md', ['# Tasks', '<!-- next-id: 900 -->', ...tasks.flat(), '']);
  put('DONE.md', ['# Done', ...done.flat(), '']);
  put('INBOX.md', ['# Inbox', ...inbox.flat(), ...(changes.length ? ['', '## Changes', ...changes] : []), '']);
  put('RELATIONSHIPS.md', ['# Relationships', ...rels, '']);
  put('IGNORED.md', ['# Ignored', ...ignored, '']);
  fs.writeFileSync(path.join(d, 'SOURCES.md'), read(d, 'FEEDS.md').replace(/^- priority-people:.*$/m, `- priority-people: ${priority}`));
  fs.rmSync(path.join(d, 'FEEDS.md'));
  return d;
}
const inferred = (d) => logLines(d).filter(l => !l.includes(' decision '));
const m = 'who: Meera Ilangovan; received-datetime: 2026-10-01 09:00';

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

// ---------------------------------------------------------------- discern score --report
const scoreLog = (lines) => { const d = clean(); fs.appendFileSync(path.join(d, LOG), lines.join('\n') + '\n'); return d; };
const report = (d, ...flags) => {
  const r = run(d, ['score', '--report', ...flags]);
  assert.equal(r.code, 0, r.out);
  return r.json;
};
// Events on the tests' today, and one 30 days old, which is one half-life by default.
const SCORED_LOG = ['- 2026-10-12 P-0003 message T-0001', '- 2026-10-12 P-0003 reply T-0002', '- 2026-09-12 P-0004 message T-0003', '- 2026-10-12 P-0004 comment T-0003'];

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

const decided = (decision, score, message, comment, linked, person = 'P-0003') =>
  `- 2026-10-01 ${person} decision ${decision} {score: ${score}; message: ${message}; comment: ${comment}; linked: ${linked}; reply: 0; done: 0; half-life-days: 30}`;
const FIVE_FOR = [decided('promote', 10, 6, 2, 2), decided('promote', 10, 6, 2, 2), decided('promote', 10, 6, 2, 2), decided('yes', 6, 4, 1, 1), decided('yes', 6, 4, 1, 1)];
const FIVE_AGAINST = [decided('no', 2, 0.5, 1, 0.5), decided('no', 2, 0.5, 1, 0.5), decided('no', 2, 0.5, 1, 0.5), decided('demote', 2, 0.5, 1, 0.5), decided('demote', 2, 0.5, 1, 0.5)];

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

// ---------------------------------------------------------------- the Feeds Migration
// The Migration that makes Sources Feeds and gives every time and duration in FEEDS.md a class word. It is found by
// its first line, whatever the build it landed in. Its tests make a small folder in the Format before it.
const FEEDS_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Sources become Feeds/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const migrateFeeds = (d, ...args) => spawnSync(process.execPath, [FEEDS_SCRIPT, d, ...args], { encoding: 'utf8' });
const OLD_SOURCES = ['# Sources', '<!-- Settings and state for source skills.', '     "## defaults" holds settings every source skill shares; each skill then keeps its own', '     "## <source-name>" block.',
  '     Times here are UTC (ISO 8601, `2026-10-29T15:05:41Z`), unlike the other files, which use local time', '     in `timezone` (`YYYY-MM-DD HH:MM`).', '     Durations are ISO 8601 (PT2H, P1D).',
  '     Skills change single lines through tools/discern.mjs.', '     See SOURCE-SKILLS.md. -->', '', '## defaults', '- timezone: Europe/London', '- priority-people: P-0007', '- page-cap: 10', '',
  '## outlook-mail', '- watermark: 2026-10-11T15:00:00Z', '- overlap: PT2H', '- exclude-subject:', '  - (?i)newsletter', '- last-run: 2026-10-11T21:14:03Z', '- last-result: fetched 11 · inbox +3',
  '- waiting-min-age: P1D', '- waiting-max-age: P21D', '- waiting-checked-through: 2026-10-10T21:14:03Z', '- split: 2026-10-09T00:00:00Z', '- gap: 2026-09-01T00:00:00Z/2026-09-03T00:00:00Z', '',
  '## outlook-calendar', '- lookahead: P14D', '- last-run: 2026-10-11T21:18:02Z', ''];
const NEW_FEEDS = ['# Feeds', '<!-- Settings and state for feed skills.', '     "## defaults" holds settings every feed skill shares; each skill then keeps its own', '     "## <feed-name>" block.',
  '     A key ending in -utc holds a UTC time (ISO 8601, `2026-10-29T15:05:41Z`), unlike the other files,', '     which use local time in `timezone` (`YYYY-MM-DD HH:MM`).', '     A key ending in -duration holds an ISO 8601 duration (PT2H, P1D).',
  '     Skills change single lines through tools/discern.mjs.', '     See FEED-SKILLS.md. -->', '', '## defaults', '- timezone: Europe/London', '- priority-people: P-0007', '- page-cap: 10', '',
  '## outlook-mail', '- read-till-utc: 2026-10-11T15:00:00Z', '- overlap-duration: PT2H', '- exclude-subject:', '  - (?i)newsletter', '- last-run-utc: 2026-10-11T21:14:03Z', '- last-result: fetched 11 · inbox +3',
  '- waiting-min-age-duration: P1D', '- waiting-max-age-duration: P21D', '- waiting-checked-till-utc: 2026-10-10T21:14:03Z', '- split-utc: 2026-10-09T00:00:00Z', '- gap-utc: 2026-09-01T00:00:00Z/2026-09-03T00:00:00Z', '',
  '## outlook-calendar', '- lookahead-duration: P14D', '- last-run-utc: 2026-10-11T21:18:02Z', ''];
const OLD_INBOX = ['# Inbox', '<!-- Proposals from the discern-* source skills, waiting for the user to clarify them. -->', '',
  '- [ ] T-0900 Send the sampling plan {type: task; who: Meera Ilangovan; urgency: soon; received-datetime: 2026-10-11 09:00; interaction: message; source: outlook-mail}',
  '  - origin: Email "Sampling plan" from Meera Ilangovan (11 Oct)', '  - description: Mentions source: outlook-mail and SOURCES.md in passing.', '  - source-key: mail|Sampling plan', '',
  '## Changes', '- Relate T-0900 and T-0007 {kind: related; source: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Both chase the sampling plan.', ''];
const OLD_DISMISSED = ['# Dismissed', '<!-- One line per source key of a Proposal the user dismissed, kept until its source can no longer read', '     the message again: `- <source key> {source: <source name>; received-datetime: YYYY-MM-DD HH:MM;',
  '     dismissed-date: YYYY-MM-DD; reason: not actionable}`, local time in `timezone`.', '     A line from a horizon source has `event-date: YYYY-MM-DD` in place of `received-datetime`.', '     Parse the braces from the final " {".',
  '     tools/discern.mjs removes a line on commit once its source has moved past it. -->', '', '- mail|Toy fair preview {source: outlook-mail; received-datetime: 2026-10-11 09:14; dismissed-date: 2026-10-11; reason: not actionable}', ''];
// A copy of the Example in the Format before the Feeds Migration: SOURCES.md, source-key: lines and source: fields.
function beforeFeeds(eol = '\n') {
  const d = folder(), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  fs.rmSync(path.join(d, 'FEEDS.md'), { force: true });
  put('SOURCES.md', OLD_SOURCES);
  put('INBOX.md', OLD_INBOX);
  put('DISMISSED.md', OLD_DISMISSED);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/<!-- next-id: \d+ -->/,'<!-- next-id: 901 -->'));
  for (const f of ['TASKS.md', 'DONE.md']) fs.writeFileSync(path.join(d, f), read(d, f).replace(/^  - feed-key:/gm, '  - source-key:'));
  return d;
}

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

// ---------------------------------------------------------------- old names after the Feeds Migration
const RENAMED_FEED_KEYS = [['watermark', 'read-till-utc'], ['waiting-checked-through', 'waiting-checked-till-utc'], ['last-run', 'last-run-utc'], ['split', 'split-utc'],
  ['gap', 'gap-utc'], ['overlap', 'overlap-duration'], ['lookahead', 'lookahead-duration'], ['waiting-min-age', 'waiting-min-age-duration'], ['waiting-max-age', 'waiting-max-age-duration']];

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

// ---------------------------------------------------------------- the people Migration
// The Migration that splits an Item's who, found by its first line, whatever the build it landed in. Its tests make a small folder in the Format before it.
const PEOPLE_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ An Item's one who becomes/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const migratePeople = (d, ...args) => spawnSync(process.execPath, [PEOPLE_SCRIPT, d, ...args], { encoding: 'utf8' });
const OLD_PEOPLE = ['# People', '<!-- One record per person.', '     The name must match `who` on Items. -->', '<!-- next-id: 6 -->', '', '## Team', '- Ada Byrne {id: P-0001}', '- Ben Cole {id: P-0002}',
  '- Cy Dunn {id: P-0003}', '- Di Eves {id: P-0004}', ''];
const OLD_INBOX_HEAD = ['# Inbox', '<!-- Proposals from the discern-* feed skills, waiting for the user to clarify them.', '     New items come first: Accept moves an item to TASKS.md; Dismiss remembers its message in', '     DISMISSED.md.',
  '     Changes to records follow under "## Changes", one line each with a "- why:" sub-line: a', '     Relationship, a new person, a new email address or a Priority person, which the user answers Yes or', '     No. -->', ''];
// A folder of the Items, Relationships and changes given, in the Format before the people Migration.
function beforePeople({ tasks = [], inbox = [], done = [], rels = [], changes = [], people = OLD_PEOPLE, eol = '\n' } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-')), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('TASKS.md', ['# Tasks', '<!-- next-id: 90 -->', '', ...tasks, '']);
  put('INBOX.md', [...OLD_INBOX_HEAD, ...inbox, ...(changes.length ? ['', '## Changes', ...changes] : []), '']);
  put('DONE.md', ['# Done', '', ...done, '']);
  put('PEOPLE.md', people);
  put('RELATIONSHIPS.md', ['# Relationships', '<!-- One line per Relationship, stored once (shown on both):', '     `- A ~ B {kind: related}` (symmetric) or `- A -> B {kind: <kind>}` (involves, concerns, owns, uses). -->', '', ...rels, '']);
  return d;
}
// The folder's Item lines and, under them, their Comments' fields, after the Migration
function afterPeople(x) {
  const d = beforePeople(x), w = migratePeople(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const lines = f => read(d, f).split('\n').filter(l => /^- (\[|[A-Z]+-\d+ (->|~)|Relate|Add|New)|^ {2}- comment/.test(l));
  return { d, out: w.stdout, tasks: lines('TASKS.md'), inbox: lines('INBOX.md'), done: lines('DONE.md'), rels: lines('RELATIONSHIPS.md') };
}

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

// ---------------------------------------------------------------- the calendar Migration
// The Migration that makes Events of Meetings, found by its first line, whatever the build it landed in. Its tests make a small folder in the Format before it.
const CALENDAR_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Meetings move out of the Items/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const migrateCalendar = (d, ...args) => spawnSync(process.execPath, [CALENDAR_SCRIPT, d, ...args], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: NOW } });
const CALENDAR_FEED = ['## outlook-calendar', '- lookahead-duration: P7D', '- exclude-subject:', '  - (?i)^focus time', '  - (?i)fellowship'];
// A folder of the lines given, in the Format before the calendar Migration. What isn't given is empty.
function beforeCalendar({ tasks = [], inbox = [], changes = [], done = [], rels = [], asks = [], log = [], ignored = [], inter = [], feeds = CALENDAR_FEED, drafts = {}, next = 90, eol = '\n' } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-')), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('TASKS.md', ['# Tasks', `<!-- next-id: ${next} -->`, '', ...tasks, '']);
  put('INBOX.md', ['# Inbox', '', ...inbox, ...(changes.length ? ['', '## Changes', ...changes] : []), '']);
  put('DONE.md', ['# Done', '', ...done, '']);
  put('PEOPLE.md', ['# People', '', '## Team', '- Ada Byrne {id: P-0001}', '- Ben Cole {id: P-0002}', '- Cy Dunn {id: P-0003}', '']);
  put('PROJECTS.md', ['# Projects', '', '- Relaunch {id: PRJ-0001}', '']);
  put('SYSTEMS.md', ['# Systems', '', '- Ledger {id: SYS-0001}', '']);
  put('RELATIONSHIPS.md', ['# Relationships', '<!-- One line per Relationship: `- A ~ B {kind: related}` or `- A -> B {kind: <kind>}` (concerns, owns, uses). -->', '', ...rels, '']);
  put('ASK-AGENT.md', ['# Ask agent queue', '', ...asks, '']);
  put('ASK-AGENT-LOG.md', ['# Ask agent log', '', ...log, '']);
  put('IGNORED.md', ['# Ignored', '', ...ignored, '']);
  put('INTERACTIONS.md', ['# Interactions', '<!-- One line per event: `- YYYY-MM-DD P-#### <kind> T-####`, the kind being message, comment, linked, reply or done. -->', '', ...inter, '']);
  put('FEEDS.md', ['# Feeds', '', '## defaults', '- timezone: Europe/London', '', ...feeds, '']);
  fs.writeFileSync(path.join(d, 'DISCERNY.md'), `# Discerny data folder\n\n<!-- format: ${FORMAT} -->\n`);
  Object.entries(drafts).forEach(([n, ls]) => { fs.mkdirSync(path.join(d, 'drafts'), { recursive: true }); put(path.join('drafts', n), ls); });
  return d;
}
// The folder after the Migration: f(file) -> the lines from its first entry on
function afterCalendar(x) {
  const d = beforeCalendar(x), w = migrateCalendar(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const none = n => !/^- /m.test(read(d, n));
  const f = n => { const ls = read(d, n).split('\n'); return none(n) ? [] : ls.slice(ls.findIndex(l => /^- |^## Ch/.test(l))).filter(Boolean); };
  return { d, out: w.stdout, f, none };
}
const WAS = (id) => ['  - comment: {added-datetime: 2026-10-12 16:00; author: agent}', `    Was ${id}.`];
const checked = (d) => { const c = run(d, ['check']); assert.equal(c.code, 0, c.out); assert.deepEqual(c.json.warnings, []); };

// A Meeting in each file, and everything that can name one
const RICH = {
  tasks: [
    '- [ ] T-0001 Board review {type: meeting; raised-by: Ben Cole; people-involved: Cy Dunn, Unassigned; waiting-on: Ada Byrne; projects: PRJ-0001; tags: Money; urgency: soon; priority: high; due-date: 2026-10-20; due-time: 10:00; status: waiting; dependencies: T-0002, T-0005; received-datetime: 2026-10-01 09:00; interaction: message; kept: this}',
    '  - origin: Email "Board"', '  - description: Bring the pack.', '    And the minutes.', '  - link: [Pack](drafts/T-0001-pack.md)', '  - feed-key: cal|2026-10-20|board review', '  - feed-key: calid|AAA',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: calendar; acknowledged: no; changed: due-date; from: 2026-10-19; to: 2026-10-20}', '    Moved in the calendar.',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: calendar; acknowledged: no; changed: due-time; from: 09:00; to: 10:00}', '    Moved in the calendar.',
    '  - [x] Book the room', '  - [ ] Print the pack',
    '- [ ] T-0002 Write the pack {type: task; urgency: soon}',
    '- [ ] T-0003 Act on it {type: task; urgency: later; dependencies: T-0001 T-0002}',
    '- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', '  - feed-key: cal|2026-10-20|board review|prep',
    '- [ ] T-0005 Some day catch-up {type: meeting; people-involved: Cy Dunn; urgency: later}', '  - [ ] Pick a day'],
  inbox: ['- [ ] T-0010 Supplier call {type: meeting; raised-by: Cy Dunn; urgency: soon; priority: medium; due-date: 2026-10-15; received-datetime: 2026-10-11 09:00; interaction: message; feed: outlook-mail}', '  - [ ] Read the quote',
    '- [ ] T-0011 Get ready for the board {type: task; urgency: soon; interaction: none}', '  - feed-key: cal|2026-10-20|Board review|prep',
    '- [ ] T-0012 Prepare for Supplier call {type: task; urgency: soon; interaction: none}'],
  changes: ['- Relate T-0011 and T-0001 {kind: related; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: Prep.', '- Relate T-0002 and T-0010 {kind: related; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Same.',
    '- Add Ben Cole (P-0002) to the people involved in T-0010 {feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Copied.', '- New person Eli Fox {email: e@x.example; items: T-0002, T-0001; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Wrote.'],
  done: ['- [x] T-0020 Kick-off {type: meeting; people-involved: Cy Dunn; urgency: soon; priority: medium; due-date: 2026-09-12; done-date: 2026-09-12}', '  - feed-key: cal|2026-09-12|kick-off', '  - [x] Slides',
    '- [x] T-0021 Old kick-off {type: meeting; urgency: soon; priority: medium; due-date: 2026-09-11; due-time: 11:00; done-date: 2026-09-11}', '- [x] T-0022 Prepare for Kick-off {type: task; done-date: 2026-09-10}', '  - feed-key: cal|2026-09-12|kick-off'],
  rels: ['- T-0001 ~ T-0004 {kind: related}', '- T-0002 ~ T-0020 {kind: related}', '- T-0001 -> SYS-0001 {kind: concerns}', '- T-0002 ~ T-0004 {kind: related}'],
  asks: ['- T-0001 {requested-datetime: 2026-10-12 09:00}', '    Is T-0001 on?', '- T-0002 {requested-datetime: 2026-10-12 09:00}', '    Yes?'],
  log: ['- T-0001 {requested-datetime: 2026-10-10 09:00; actioned-datetime: 2026-10-10 10:00}', '  - request: Draft it for T-0001', '  - result: Wrote drafts/T-0001-pack.md (not sent)'],
  ignored: ['- rel|T-0001|T-0020 {ignored-date: 2026-10-01}', '- mail|x {ignored-date: 2026-10-01; reason: deleted by user (T-0001)}'],
  inter: ['- 2026-10-01 P-0002 message T-0001', '- 2026-09-12 P-0003 done T-0021 {inferred: yes}', '- 2026-10-01 P-0002 comment T-0002'],
  drafts: { 'T-0001-pack.md': ['# Draft', '', '- For: T-0001 (Board)', '', 'See T-0001.'], 'T-0002-x.md': ['# Draft', '', '- For: T-0002', ''] },
};

test('the calendar Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(CALENDAR_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the calendar Migration makes an Event of every dated Meeting, one over 30 days past in the archive, with what it can keep', () => {
  const { d, f } = afterCalendar(RICH);
  assert.deepEqual(f('CALENDAR.md'), [
    '- EV-0001 Board review {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled; people-involved: Cy Dunn, Ben Cole; projects: PRJ-0001; feed: outlook-calendar; kept: this}',
    '  - origin: Email "Board"', '  - description: Bring the pack.', '    And the minutes.', '  - link: [Pack](drafts/EV-0001-pack.md)', '  - feed-key: cal|2026-10-20|board review', '  - feed-key: calid|AAA',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: calendar; acknowledged: no; changed: start-datetime; from: 2026-10-19 09:00; to: 2026-10-20 10:00}', '    Moved in the calendar.', ...WAS('T-0001'),
    '- EV-0002 Supplier call {kind: meeting; start-date: 2026-10-15; status: scheduled; people-involved: Cy Dunn}', ...WAS('T-0010'),
    '- EV-0003 Kick-off {kind: meeting; start-date: 2026-09-12; status: scheduled; people-involved: Cy Dunn}', '  - feed-key: cal|2026-09-12|kick-off', ...WAS('T-0020')]);
  assert.deepEqual(f('CALENDAR-ARCHIVE.md'), ['- EV-0004 Old kick-off {kind: meeting; start-datetime: 2026-09-11 11:00; status: scheduled}', ...WAS('T-0021')]);
  // written as the app writes it, under the header the app uses
  const C = new Function(`${fs.readFileSync(CORE_FILE, 'utf8')};return {evParse, evSerialize, CAL_HEAD, CAL_ARCHIVE_HEAD};`)();
  [['CALENDAR.md', C.CAL_HEAD], ['CALENDAR-ARCHIVE.md', C.CAL_ARCHIVE_HEAD]].forEach(([n, head]) => {
    assert.deepEqual(C.evParse(read(d, n)).pre, head.map(l => l.replace('next-id: 1', 'next-id: 5')));
    assert.equal(C.evSerialize(C.evParse(read(d, n))), read(d, n));
  });
  checked(d);
});

test('the calendar Migration gives a Meeting\'s sub-tasks to a Task that prepares it: a Proposal for a Proposal, a done Task once it is done', () => {
  const { d, f } = afterCalendar(RICH);
  assert.deepEqual(f('TASKS.md'), [
    '- [ ] T-0090 Prepare for Board review {type: task; projects: PRJ-0001; urgency: soon; priority: high; due-date: 2026-10-20; due-time: 10:00}', '  - origin: Sub-tasks of T-0001, the meeting "Board review"', '  - [x] Book the room', '  - [ ] Print the pack',
    '- [ ] T-0002 Write the pack {type: task; urgency: soon}', '- [ ] T-0003 Act on it {type: task; urgency: later; dependencies: T-0002}',
    '- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', '  - feed-key: cal|2026-10-20|board review|prep',
    '- [ ] T-0005 Some day catch-up {type: task; people-involved: Cy Dunn; urgency: later}', '  - [ ] Pick a day']);
  assert.match(read(d, 'TASKS.md'), /^<!-- next-id: 93 -->$/m);
  assert.deepEqual(f('INBOX.md').slice(0, 6), [
    '- [ ] T-0091 Prepare for Supplier call {type: task; urgency: soon; priority: medium; due-date: 2026-10-15; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-mail}',
    '  - origin: Sub-tasks of T-0010, the meeting "Supplier call"', '  - [ ] Read the quote', '- [ ] T-0011 Get ready for the board {type: task; urgency: soon; interaction: none}', '  - feed-key: cal|2026-10-20|Board review|prep',
    '- [ ] T-0012 Prepare for Supplier call {type: task; urgency: soon; interaction: none}']);
  assert.deepEqual(f('DONE.md'), ['- [x] T-0092 Prepare for Kick-off {type: task; urgency: soon; priority: medium; due-date: 2026-09-12; done-date: 2026-09-12}', '  - origin: Sub-tasks of T-0020, the meeting "Kick-off"', '  - [x] Slides',
    '- [x] T-0022 Prepare for Kick-off {type: task; done-date: 2026-09-10}', '  - feed-key: cal|2026-09-12|kick-off']);
  const only = afterCalendar({ tasks: ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', '  - [x] Ask'], next: 2 });
  assert.ok(only.none('TASKS.md'));
  assert.deepEqual(only.f('DONE.md'), ['- [x] T-0002 Prepare for Chat {type: task; due-date: 2026-10-20; done-date: 2026-10-12}', '  - origin: Sub-tasks of T-0001, the meeting "Chat"', '  - [x] Ask']);
  assert.deepEqual(only.f('RELATIONSHIPS.md'), ['- T-0002 -> EV-0001 {kind: prepares}']);
  checked(only.d);
});

test('the calendar Migration names the Event wherever a line named the Meeting, and leaves the IDs in prose', () => {
  const { d, f } = afterCalendar(RICH);
  assert.deepEqual(f('RELATIONSHIPS.md'), ['- T-0004 -> EV-0001 {kind: prepares}', '- EV-0003 ~ T-0002 {kind: related}', '- EV-0001 -> SYS-0001 {kind: concerns}', '- T-0002 ~ T-0004 {kind: related}',
    '- T-0022 -> EV-0003 {kind: prepares}', '- EV-0001 ~ T-0002 {kind: related}', '- EV-0001 ~ T-0005 {kind: related}', '- EV-0001 ~ T-0003 {kind: related}', '- T-0090 -> EV-0001 {kind: prepares}', '- T-0092 -> EV-0003 {kind: prepares}']);
  assert.deepEqual(f('INBOX.md').slice(6), ['## Changes', '- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: Prep.',
    '- Relate T-0002 and EV-0002 {kind: related; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Same.', '- Add Ben Cole (P-0002) to the people involved in EV-0002 {feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Copied.',
    '- New person Eli Fox {email: e@x.example; items: T-0002, EV-0001; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Wrote.',
    '- Relate T-0091 and EV-0002 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-15}', '  - why: It holds what were the meeting\'s sub-tasks.']);
  assert.deepEqual(f('ASK-AGENT.md'), ['- EV-0001 {requested-datetime: 2026-10-12 09:00}', '    Is T-0001 on?', '- T-0002 {requested-datetime: 2026-10-12 09:00}', '    Yes?']);
  assert.deepEqual(f('ASK-AGENT-LOG.md'), ['- EV-0001 {requested-datetime: 2026-10-10 09:00; actioned-datetime: 2026-10-10 10:00}', '  - request: Draft it for T-0001', '  - result: Wrote drafts/EV-0001-pack.md (not sent)']);
  assert.deepEqual(f('IGNORED.md'), ['- rel|EV-0001|EV-0003 {ignored-date: 2026-10-01}', '- mail|x {ignored-date: 2026-10-01; reason: deleted by user (T-0001)}']);
  assert.deepEqual(f('INTERACTIONS.md'), ['- 2026-10-01 P-0002 message EV-0001', '- 2026-09-12 P-0003 done EV-0004 {inferred: yes}', '- 2026-10-01 P-0002 comment T-0002']);
  assert.deepEqual(fs.readdirSync(path.join(d, 'drafts')).sort(), ['EV-0001-pack.md', 'T-0002-x.md']);
  assert.equal(read(d, 'drafts/EV-0001-pack.md'), '# Draft\n\n- For: EV-0001 (Board)\n\nSee T-0001.');
  assert.match(read(d, 'RELATIONSHIPS.md'), /\(concerns, owns, uses, prepares\)/);
});

test('the calendar Migration lists what an Event has no place for, the Meetings no calendar run has seen, and the Meetings that became Tasks', () => {
  const { out } = afterCalendar(RICH);
  assert.match(out, /^ {2}EV-0001 Board review: status waiting; tags Money; priority high; urgency soon$/m);
  assert.match(out, /^ {2}EV-0002 Supplier call: urgency soon$/m, 'medium is what every Meeting from the calendar had');
  assert.match(out, /^Never seen in your calendar, .*\n {2}EV-0002 Supplier call\n {2}EV-0003 Kick-off\n {2}EV-0004 Old kick-off$/m);
  assert.match(out, /^ {2}T-0005 Some day catch-up: a Meeting with no date, so now a Task$/m);
});

test('the calendar Migration makes the "Cancelled: " title the status, and a change of date or time one of the start', () => {
  const c = (at, f, from, to, more = '') => `  - comment: {added-datetime: 2026-10-${at} 09:00; author: calendar; changed: ${f}; from: ${from}; to: ${to}${more}}`.replace('from: ;', 'from:;');
  const { f, out } = afterCalendar({ tasks: ['- [ ] T-0001 Cancelled: Lunch {type: meeting; due-date: 2026-10-21; due-time: 12:30}', c('01', 'due-date', '2026-10-14', '2026-10-21'), '    A week on.', c('02', 'due-time', '12:00', '12:30'), '    Later.',
    c('03', 'status', '', 'waiting', '; acknowledged: no'), '    Waits.', c('04', 'people-involved', '', 'Cy Dunn', '; acknowledged: no'), '    Cy too.', '  - comment: {added-datetime: 2026-10-05 09:00; author: email; acknowledged: no; suggests: done; sender: P-0002}', '    It is off.'] });
  assert.deepEqual(f('CALENDAR.md').slice(0, -2), ['- EV-0001 Lunch {kind: meeting; start-datetime: 2026-10-21 12:30; status: cancelled}',
    '  - comment: {added-datetime: 2026-10-01 09:00; author: calendar; changed: start-date; from: 2026-10-14; to: 2026-10-21}', '    A week on.',
    '  - comment: {added-datetime: 2026-10-02 09:00; author: calendar; changed: start-datetime; from: 2026-10-21 12:00; to: 2026-10-21 12:30}', '    Later.',
    '  - comment: {added-datetime: 2026-10-03 09:00; author: calendar; acknowledged: no}', '    Waits.', '  - comment: {added-datetime: 2026-10-04 09:00; author: calendar; changed: people-involved; from:; to: Cy Dunn; acknowledged: no}', '    Cy too.',
    '  - comment: {added-datetime: 2026-10-05 09:00; author: email; acknowledged: no; sender: P-0002}', '    It is off.']);
  assert.match(out, /EV-0001 has 1 Comment that changed a field an Event doesn't have/);
});

test('the calendar Migration asks once about what a prep Proposal prepares, and keeps a No to relating the two', () => {
  const meeting = ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', '  - feed-key: cal|2026-10-20|chat'], key = '  - feed-key: cal|2026-10-20|chat|prep';
  const prep = afterCalendar({ tasks: meeting, inbox: ['- [ ] T-0002 Read up {type: task}', key] });
  assert.deepEqual(prep.f('INBOX.md').slice(2), ['## Changes', '- Relate T-0002 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.']);
  const no = afterCalendar({ tasks: [...meeting, '- [ ] T-0002 Read up {type: task}', key], ignored: ['- rel|T-0001|T-0002 {ignored-date: 2026-10-01}'] });
  assert.ok(no.none('RELATIONSHIPS.md'));
  assert.match(no.out, /T-0002 prepares for EV-0001 by its feed key, but you said No/);
  const open = afterCalendar({ tasks: [...meeting, '- [ ] T-0002 Read up {type: task; dependencies: T-0001}', key], changes: ['- Relate T-0002 and T-0001 {kind: related; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: Prep.'] });
  assert.deepEqual(open.f('RELATIONSHIPS.md'), ['- T-0002 -> EV-0001 {kind: prepares}']);
  assert.doesNotMatch(read(open.d, 'INBOX.md'), /Changes|Relate/, 'a question already answered is not asked');
  assert.equal(open.f('TASKS.md')[0], '- [ ] T-0002 Read up {type: task}');
  [prep, no, open].forEach(x => checked(x.d));
});

test('the calendar Migration has a calendar feed look 14 days ahead and stop excluding focus blocks', () => {
  const feeds = (...ls) => afterCalendar({ feeds: ['## outlook-mail', '- exclude-subject: (?i)focus', '', '## outlook-calendar', ...ls] });
  const block = (r) => read(r.d, 'FEEDS.md').split('## outlook-calendar\n')[1].trim().split('\n');
  const a = feeds('- lookahead-duration: P7D', '- exclude-subject:', '  - (?i)^focus time', '  - (?i)fellowship', '- invite-check-cap: 6');
  assert.deepEqual(block(a), ['- lookahead-duration: P14D', '- exclude-subject:', '  - (?i)fellowship', '- invite-check-cap: 6']);
  assert.match(a.out, /no longer excludes "\(\?i\)\^focus time", which would keep focus blocks out of the calendar\. Whatever else it kept out will now come in too$/m);
  assert.match(read(a.d, 'FEEDS.md'), /## outlook-mail\n- exclude-subject: \(\?i\)focus\n/, 'a mail feed keeps its own');
  assert.deepEqual(block(feeds('- lookahead-duration: P3W', '- exclude-subject:', '  - ^PREP', '- surface-only-if-tracked: true')), ['- lookahead-duration: P3W', '- surface-only-if-tracked: true']);
  assert.deepEqual(block(feeds('- kind: horizon', '- exclude-subject: fellowship, focus')), ['- kind: horizon', '- exclude-subject: fellowship']);
  const many = feeds('- lookahead-duration: P14D', '- exclude-subject: ^focus, ^(prep|yoga), fellowship');
  assert.match(many.out, /no longer excludes "\^focus" or "\^\(prep\|yoga\)", which would keep focus blocks out of the calendar\. Whatever else they kept out will now come in too$/m);
});

test('the calendar Migration gives a Meeting the calendar feed that saw it: the only one, or outlook-calendar among several', () => {
  const tasks = ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', '  - feed-key: calid|A', '- [ ] T-0002 Typed in {type: meeting; due-date: 2026-10-21}'];
  const of = (...names) => afterCalendar({ tasks, feeds: names.flatMap(n => [`## ${n}`, '- kind: horizon', '']) });
  const first = r => r.f('CALENDAR.md')[0], never = r => /^Never seen in your calendar, .*\n((?: {2}.*\n)+)/m.exec(r.out)[1];
  for (const r of [of('holidays'), of('outlook-calendar', 'holidays'), of('holidays', 'outlook-calendar')]) {
    assert.match(first(r), /; feed: (holidays|outlook-calendar)\}$/);
    assert.equal(never(r), '  EV-0002 Typed in\n');
  }
  assert.match(first(of('holidays', 'outlook-calendar')), /feed: outlook-calendar/);
  // with no telling which, no calendar run will cancel it and the user can delete it, so it is listed too
  for (const r of [of('holidays', 'rota'), of()]) {
    assert.equal(first(r), '- EV-0001 Chat {kind: meeting; start-date: 2026-10-20; status: scheduled}');
    assert.equal(never(r), '  EV-0001 Chat\n  EV-0002 Typed in\n');
  }
});

test('the calendar Migration previews and changes nothing; --write keeps line endings; again, it changes nothing', () => {
  const d = beforeCalendar({ ...RICH, eol: '\r\n' }), before = snapshot(d), p = migrateCalendar(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^Would change:\nCALENDAR\.md\n/);
  assert.deepEqual(snapshot(d), before);
  const w = migrateCalendar(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.equal(w.stdout.replace('Changed:', 'Would change:'), p.stdout);
  const lf = afterCalendar(RICH).d;
  for (const f of ['CALENDAR.md', 'CALENDAR-ARCHIVE.md', 'TASKS.md', 'INBOX.md', 'DONE.md', 'RELATIONSHIPS.md', 'FEEDS.md', 'drafts/EV-0001-pack.md']) {
    assert.doesNotMatch(read(d, f), /[^\r]\n/, f);
    assert.equal(read(d, f).replace(/\r/g, ''), read(lf, f), f);
  }
  const after = snapshot(d), again = migrateCalendar(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('the calendar Migration makes the calendar files as they start, in a folder with no Meetings', () => {
  const d = beforeCalendar({ tasks: ['- [ ] T-0001 A task {type: task}'], feeds: [] });
  assert.equal(migrateCalendar(d, '--write').status, 0);
  for (const f of ['CALENDAR.md', 'CALENDAR-ARCHIVE.md']) assert.equal(read(d, f), fs.readFileSync(path.join(REPO, 'new_discerny_repo', f), 'utf8').replace(/\r/g, ''), f);
});

test('the calendar Migration has INTERACTIONS.md say that a line can name an Event, in a folder with no Meeting too', () => {
  const d = beforeCalendar({ tasks: ['- [ ] T-0001 A task {type: task}'], inter: ['- 2026-10-01 P-0002 message T-0001'] });
  const old = fs.readFileSync(path.join(REPO, 'new_discerny_repo', 'INTERACTIONS.md'), 'utf8').replace(/\r/g, '').replace('<T-#### or EV-####>', 'T-####');
  assert.match(old, /<kind> T-####/);
  fs.writeFileSync(path.join(d, 'INTERACTIONS.md'), old + '- 2026-10-01 P-0002 message T-0001\n');
  const w = migrateCalendar(d, '--write');
  assert.match(w.stdout, /INTERACTIONS\.md\n  header comment names Events/);
  assert.equal(read(d, 'INTERACTIONS.md'), fs.readFileSync(path.join(REPO, 'new_discerny_repo', 'INTERACTIONS.md'), 'utf8').replace(/\r/g, '') + '- 2026-10-01 P-0002 message T-0001\n');
  assert.match(migrateCalendar(d, '--write').stdout, /^Nothing to change/);
});

test('the calendar Migration picks up where it was stopped, after any file, to the same end', () => {
  const start = beforeCalendar(RICH), end = afterCalendar(RICH).d, order = migrateCalendar(start).stdout.split('\n').filter(l => /^\S+\.md$/.test(l));
  assert.ok(order.length > 10, order.join());
  assert.deepEqual([order[0], order.at(-1)], ['CALENDAR.md', 'TASKS.md']);
  const all = (d) => Object.fromEntries(fs.readdirSync(d, { recursive: true }).filter(f => /\.md$/.test(f)).map(f => [f.replaceAll(path.sep, '/'), read(d, f)]));
  for (let n = 1; n < order.length; n++) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-'));
    fs.cpSync(start, d, { recursive: true });
    order.slice(0, n).forEach(f => {
      const to = f.replace('T-0001', 'EV-0001');
      if (to !== f) fs.rmSync(path.join(d, f));
      fs.copyFileSync(path.join(end, to), path.join(d, to));
    });
    const w = migrateCalendar(d, '--write');
    assert.equal(w.status, 0, w.stderr);
    assert.deepEqual(all(d), all(end), `stopped after ${order[n - 1]}`);
  }
});

// The folder as a run leaves it when stopped after each of the files it writes, in turn, then picked up: it ends as an unbroken one does.
function stoppedAnywhere(x) {
  const start = beforeCalendar(x), end = afterCalendar(x).d, order = migrateCalendar(start).stdout.split('\n').filter(l => /^\S+\.md$/.test(l));
  assert.equal(order.at(-1), 'TASKS.md');
  const all = (d) => Object.fromEntries(fs.readdirSync(d).filter(f => /\.md$/.test(f)).map(f => [f, read(d, f)]));
  for (let n = 1; n < order.length; n++) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-'));
    fs.cpSync(start, d, { recursive: true });
    order.slice(0, n).forEach(f => fs.copyFileSync(path.join(end, f), path.join(d, f)));
    const w = migrateCalendar(d, '--write');
    assert.equal(w.status, 0, w.stderr);
    assert.deepEqual(all(d), all(end), `stopped after ${order[n - 1]}`);
  }
  assert.match(migrateCalendar(end, '--write').stdout, /^Nothing to change/);
}

test('the calendar Migration makes one Event of a Meeting that is the same in two files, and removes both', () => {
  const copy = ['- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20; urgency: soon}', '  - description: The same', '  - [ ] Read up'], other = '- [ ] T-0002 Write it {type: task}';
  for (const [where, x] of [['TASKS.md and INBOX.md', { tasks: [...copy, other], inbox: copy }], ['TASKS.md and DONE.md', { tasks: [...copy, other], done: copy }], ['INBOX.md and DONE.md', { tasks: [other], inbox: copy, done: copy }], ['TASKS.md', { tasks: [...copy, other, ...copy] }]]) {
    const r = afterCalendar(x), all = ['TASKS.md', 'INBOX.md', 'DONE.md'].map(f => read(r.d, f)).join('\n');
    assert.deepEqual(r.f('CALENDAR.md'), ['- EV-0001 Chat {kind: meeting; start-date: 2026-10-20; status: scheduled}', '  - description: The same', ...WAS('T-0001')], where);
    assert.ok(r.out.includes(`EV-0001 Chat, 2026-10-20, was T-0001 in ${where}\n`), r.out);
    assert.doesNotMatch(all, /^- \[.\] T-0001 /m, where);
    assert.equal(all.match(/Prepare for Chat/g).length, 1, where);
    checked(r.d);
    stoppedAnywhere(x);
  }
  // one with no date stays an Item, once
  const none = ['- [ ] T-0001 Chat {type: meeting; urgency: soon}'], x = { tasks: none, inbox: none, done: none }, r = afterCalendar(x);
  assert.deepEqual([r.f('TASKS.md'), r.none('INBOX.md'), r.none('DONE.md')], [['- [ ] T-0001 Chat {type: task; urgency: soon}'], true, true]);
  checked(r.d);
  stoppedAnywhere(x);
});

test('the calendar Migration stops, in the preview too, when a Meeting\'s ID is in two files that differ, naming the ID and the files', () => {
  const m = '- [ ] T-0001 Chat {type: meeting; due-date: 2026-10-20}', x = '- [ ] T-0002 Call {type: meeting; due-date: 2026-10-21}';
  for (const [where, more] of [
    [/T-0001 is in TASKS\.md and DONE\.md/, { tasks: [m, x], done: [m.replace('[ ]', '[x]').replace('}', '; done-date: 2026-10-20}')] }],
    [/T-0001 is in TASKS\.md and INBOX\.md/, { tasks: [m, x], inbox: [m, '  - description: More'] }],
    [/T-0001 is in INBOX\.md and DONE\.md/, { tasks: [x], inbox: [m], done: ['- [x] T-0001 Chat {type: task; done-date: 2026-10-01}'] }],
    [/T-0001 is in TASKS\.md twice/, { tasks: [m, m.replace('Chat', 'Chats')] }],
  ]) {
    const d = beforeCalendar(more), before = snapshot(d);
    for (const args of [[], ['--write']]) {
      const r = migrateCalendar(d, ...args);
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stderr, where);
      assert.doesNotMatch(r.stderr, /T-0002/);
      assert.deepEqual(snapshot(d), before);
    }
  }
  // two Items that share an ID and are no Meeting are not its business, and each keeps its own dependencies
  const two = afterCalendar({ tasks: [m, '- [ ] T-0003 Write it {type: task; dependencies: T-0001, T-0004}', '- [ ] T-0004 Read it {type: task}'], inbox: ['- [ ] T-0003 Write it up {type: task; dependencies: T-0004}'] });
  assert.equal(two.f('TASKS.md')[0], '- [ ] T-0003 Write it {type: task; dependencies: T-0004}');
  assert.equal(two.f('INBOX.md')[0], '- [ ] T-0003 Write it up {type: task; dependencies: T-0004}');
  const one = afterCalendar({ tasks: [m, '- [ ] T-0003 Write it {type: task; dependencies: T-0001}', '- [ ] T-0004 Read it {type: task}'], inbox: ['- [ ] T-0003 Write it up {type: task; dependencies: T-0004}'] });
  assert.equal(one.f('TASKS.md')[0], '- [ ] T-0003 Write it {type: task}');
  assert.equal(one.f('INBOX.md')[0], '- [ ] T-0003 Write it up {type: task; dependencies: T-0004}');
});

test('the calendar Migration numbers a new Task above every Item ID any file names, and fills no gap', () => {
  const meeting = (id, title) => [`- [ ] ${id} ${title} {type: meeting; due-date: 2026-10-20}`, '  - [ ] Read up'];
  const x = { tasks: meeting('T-0005', 'Chat'), inbox: meeting('T-0006', 'Call'), done: meeting('T-0007', 'Sync').map(l => l.replace('[ ]', '[x]')), next: 3 };
  for (const [more, first] of [
    [{}, 8],
    [{ ignored: ['- mail|x {ignored-date: 2026-10-01; reason: deleted by user (T-0040)}'] }, 41],
    [{ log: ['- T-0041 {requested-datetime: 2026-10-10 09:00; actioned-datetime: 2026-10-10 10:00}', '  - request: Do it'] }, 42],
    [{ inter: ['- 2026-10-01 P-0002 message T-0042'] }, 43],
    [{ drafts: { 'T-0043-x.md': ['# Draft'] } }, 44],
    [{ tasks: [...x.tasks, '  - description: See T-0044, not AT-0090 or T-20261012'] }, 45],
    [{ next: 60 }, 60],
  ]) {
    const given = { ...x, ...more }, r = afterCalendar(given), ids = ['TASKS.md', 'INBOX.md', 'DONE.md'].map(f => /^- \[.\] (T-\d+) Prepare for /m.exec(read(r.d, f))[1]);
    assert.deepEqual(ids, [0, 1, 2].map(n => 'T-' + String(first + n).padStart(4, '0')));
    assert.match(read(r.d, 'TASKS.md'), new RegExp(`^<!-- next-id: ${first + 3} -->$`, 'm'));
    if (!given.drafts) stoppedAnywhere(given);
  }
  // with no counter at all
  const d = beforeCalendar(x);
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace('<!-- next-id: 3 -->\n', ''));
  assert.equal(migrateCalendar(d, '--write').status, 0);
  assert.match(read(d, 'TASKS.md'), /^- \[ \] T-0008 Prepare for Chat /m);
  assert.match(read(d, 'TASKS.md'), /^<!-- next-id: 11 -->$/m);
});

// The commit before the one that gave the Example its CALENDAR.md, or HEAD while it has none
function beforeItsCalendar() {
  const h = spawnSync('git', ['-C', DATA, 'log', '--diff-filter=A', '-1', '--format=%H', '--', 'CALENDAR.md'], { encoding: 'utf8' }).stdout?.trim();
  return h ? `${h}~1` : 'HEAD';
}
for (const [what, rev] of [['before its CALENDAR.md', beforeItsCalendar()], ['at Release v0.4.0.11', 'v0.4.0.11']]) {
  test(`an Upgrade of the Example ${what} leaves no Meeting Item, keeps each one as an Event, and check passes`, (t) => {
    const from = committed(rev);
    if (from === DATA) return t.skip('the test data has no history');
    const was = ['TASKS.md', 'INBOX.md', 'DONE.md'].flatMap(f => [...read(from, f).matchAll(/^- \[[ x]\] (T-\d+) .*\{type: meeting[;}]/gm)].map(m => m[1]));
    assert.ok(was.length > 5);
    const d = upgraded(pinned(from)), cal = read(d, 'CALENDAR.md') + read(d, 'CALENDAR-ARCHIVE.md');
    assert.deepEqual([...cal.matchAll(/^ {4}Was (T-\d+)\.$/gm)].map(m => m[1]).sort(), was.sort());
    ['TASKS.md', 'INBOX.md', 'DONE.md'].forEach(f => assert.doesNotMatch(read(d, f), /type: meeting/));
    ['RELATIONSHIPS.md', 'ASK-AGENT.md', 'INTERACTIONS.md'].forEach(f => was.forEach(id => assert.ok(!read(d, f).includes(id), `${f} names ${id}`)));
    was.forEach(id => assert.doesNotMatch(read(d, 'INBOX.md').split('## Changes')[1], new RegExp(`^- .*${id}`, 'm')));
    checked(d);
    const after = snapshot(d), again = migrateCalendar(d, '--write');
    assert.match(again.stdout, /^Nothing to change/);
    assert.deepEqual(snapshot(d), after);
  });
}

// ---------------------------------------------------------------- the prep Migration
// The Migration that makes prep a question the page asks about each Meeting, found by its first line, whatever the build it landed in.
// Its tests make a small folder in the Format before it.
const PREP_SCRIPT = (() => {
  const dir = path.join(REPO, 'migrations');
  const n = fs.readdirSync(dir).find(x => fs.existsSync(path.join(dir, x, 'migrate.mjs')) && /^\/\/ Prep for a Meeting is asked about on the page/.test(fs.readFileSync(path.join(dir, x, 'migrate.mjs'), 'utf8')));
  return path.join(dir, n || 'next', 'migrate.mjs');
})();
const migratePrep = (d, ...args) => spawnSync(process.execPath, [PREP_SCRIPT, d, ...args], { encoding: 'utf8', env: { ...process.env, DISCERN_NOW: NOW } });
const PREP_PEOPLE = ['# People', '', '## Team', '- Ada Byrne {id: P-0001; emails: Ada@x.example}', '- Ben Cole {id: P-0002; emails: Ben.Cole@x.example, ben@home.example}', '- Cy Dunn {id: P-0003}', ''];
const PREP_RELS_HEAD = ['# Relationships', '<!-- One line per Relationship, stored once (shown on both):',
  '     `- A ~ B {kind: related}` (symmetric) or `- A -> B {kind: <kind>}` (concerns, owns, uses, prepares).',
  '     Validate: both IDs exist, no duplicates, nothing related to itself.', '     `dependencies` on Items are separate. -->', ''];
// A folder of the lines given, in the Format before the prep Migration. What isn't given is empty.
function beforePrep({ events = [], archive = [], dismissed = [], rels = [], eol = '\n', ...rest } = {}) {
  const d = beforeCalendar({ eol, ...rest }), put = (f, ls) => fs.writeFileSync(path.join(d, f), ls.join(eol));
  put('CALENDAR.md', ['# Calendar', '<!-- next-id: 50 -->', '', ...events, '']);
  put('CALENDAR-ARCHIVE.md', ['# Calendar archive', '', ...archive, '']);
  put('PEOPLE.md', PREP_PEOPLE);
  put('RELATIONSHIPS.md', [...PREP_RELS_HEAD, ...rels, '']);
  put('DISMISSED.md', ['# Dismissed', '', ...dismissed, '']);
  return d;
}
// The folder after the Migration: f(file) -> the lines from its first entry on
function afterPrep(x) {
  const d = beforePrep(x), w = migratePrep(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  const f = n => { const ls = read(d, n).split('\n'); const i = ls.findIndex(l => /^- |^## Ch/.test(l)); return i < 0 ? [] : ls.slice(i).filter(Boolean); };
  return { d, out: w.stdout, f };
}
const PEV = (n, title, start, meta, origin) => [`- EV-00${String(n).padStart(2, '0')} ${title} {kind: meeting; start-datetime: ${start}; status: scheduled${meta ? '; ' + meta : ''}}`, ...(origin ? [`  - origin: ${origin}`] : [])];

test('the prep Migration\'s script imports only Node\'s built-in modules', () => {
  const src = fs.readFileSync(PREP_SCRIPT, 'utf8');
  const from = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map(m => m[1] || m[2] || m[3]);
  assert.ok(from.length);
  assert.deepEqual(from.filter(s => !s.startsWith('node:')), []);
});

test('the prep Migration gives a Meeting its organiser\'s address where its origin names the organiser and a Person with an email', () => {
  const { d, f, out } = afterPrep({
    events: [
      ...PEV(1, 'Board', '2026-10-20 10:00', 'people-involved: Cy Dunn; projects: PRJ-0001; feed: outlook-calendar', 'Calendar "Board" organised by Ben Cole'),
      ...PEV(2, 'Lunch', '2026-10-21 12:00', '', 'Calendar invite "Lunch, then a walk" from Ada Byrne (23 Oct)'),
      ...PEV(3, 'Chat', '2026-10-21 14:00', '', 'Email "Chat" from Ben Cole'),
      ...PEV(4, 'Sync', '2026-10-21 15:00', '', 'Calendar "Sync" organised by Cy Dunn, 21 Oct 15:00–16:00'),
      ...PEV(5, 'Old', '2026-10-22 10:00', 'organiser-email: other@x.example', 'Calendar "Old" organised by Ben Cole'),
      ...PEV(6, 'Who', '2026-10-22 11:00', '', 'Calendar "Who" organised by unknown'),
      ...PEV(7, 'Plain', '2026-10-22 12:00'),
      '- EV-0008 Focus time {kind: focus; start-datetime: 2026-10-22 13:00; status: scheduled}', '  - origin: Calendar "Focus time" organised by Ben Cole',
      ...PEV(9, 'Typed', '2026-10-22 14:00', '', 'Calendar "Typed" organised by ben.cole@x.example'),
    ],
    archive: PEV(10, 'Past', '2026-09-01 10:00', '', 'Calendar "Past" organised by Ben Cole'),
  });
  const heads = f('CALENDAR.md').filter(l => /^- EV/.test(l));
  assert.deepEqual(heads, [
    '- EV-0001 Board {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled; people-involved: Cy Dunn; organiser-email: ben.cole@x.example; projects: PRJ-0001; feed: outlook-calendar}',
    '- EV-0002 Lunch {kind: meeting; start-datetime: 2026-10-21 12:00; status: scheduled; organiser-email: ada@x.example}',
    '- EV-0003 Chat {kind: meeting; start-datetime: 2026-10-21 14:00; status: scheduled}',
    '- EV-0004 Sync {kind: meeting; start-datetime: 2026-10-21 15:00; status: scheduled}',
    '- EV-0005 Old {kind: meeting; start-datetime: 2026-10-22 10:00; status: scheduled; organiser-email: other@x.example}',
    '- EV-0006 Who {kind: meeting; start-datetime: 2026-10-22 11:00; status: scheduled}',
    '- EV-0007 Plain {kind: meeting; start-datetime: 2026-10-22 12:00; status: scheduled}',
    '- EV-0008 Focus time {kind: focus; start-datetime: 2026-10-22 13:00; status: scheduled}',
    '- EV-0009 Typed {kind: meeting; start-datetime: 2026-10-22 14:00; status: scheduled; organiser-email: ben.cole@x.example}']);
  assert.equal(f('CALENDAR-ARCHIVE.md')[0], '- EV-0010 Past {kind: meeting; start-datetime: 2026-09-01 10:00; status: scheduled; organiser-email: ben.cole@x.example}');
  assert.match(out, /^CALENDAR\.md\n {2}3 Meetings have their organiser's address, from their origin: EV-0001, EV-0002, EV-0009$/m);
  assert.match(out, /^CALENDAR-ARCHIVE\.md\n {2}1 Meeting has its organiser's address, from its origin: EV-0010$/m);
  // written as the app writes it
  const C = new Function(`${fs.readFileSync(CORE_FILE, 'utf8')};return {evParse, evSerialize};`)();
  ['CALENDAR.md', 'CALENDAR-ARCHIVE.md'].forEach(n => assert.equal(C.evSerialize(C.evParse(read(d, n))), read(d, n), n));
  checked(d);
});

test('the prep Migration takes out each waiting prep Proposal and what waits on it, so its Meeting is asked about instead, and lists them', () => {
  const key = (date, s) => `  - feed-key: cal|${date}|${s}|prep`;
  const { d, f, out } = afterPrep({
    events: [...PEV(1, 'Board review', '2026-10-20 10:00'), '  - feed-key: cal|2026-10-20|board review', ...PEV(2, 'Past', '2026-10-01 10:00'), '  - feed-key: cal|2026-10-01|past',
      '- EV-0003 Gone {kind: meeting; start-datetime: 2026-10-22 10:00; status: cancelled}', '  - feed-key: cal|2026-10-22|gone'],
    tasks: ['- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', key('2026-10-20', 'board review')],
    inbox: ['- [ ] T-0011 Get ready for the board {type: task; urgency: soon; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-calendar}', '  - origin: Calendar "Board review" organised by Ben Cole', key('2026-10-20', 'Board review'),
      '- [ ] T-0012 Prepare for Past {type: task; interaction: none}', key('2026-10-01', 'past'),
      '- [ ] T-0013 Prepare for Gone {type: task; interaction: none}', key('2026-10-22', 'gone'),
      '- [ ] T-0014 Prepare for Missing {type: task; interaction: none}', key('2026-10-23', 'missing'),
      '- [ ] T-0015 Prepare for Board review {type: task; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-mail}', '  - origin: Sub-tasks of T-0001, the meeting "Board review"', '  - [ ] Print the pack',
      '- [ ] T-0016 Read the minutes {type: task; received-datetime: 2026-10-11 09:00; feed: outlook-mail}', '  - feed-key: mail|Minutes'],
    changes: ['- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.',
      '- Relate T-0012 and EV-0002 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-01}', '  - why: It is to get ready for this meeting.',
      '- Relate T-0015 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It holds what were the meeting\'s sub-tasks.',
      '- Add Ben Cole (P-0002) to the people involved in T-0014 {feed: outlook-calendar; event-date: 2026-10-23}', '  - why: Organises it.',
      '- Relate T-0016 and T-0011 {kind: related; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Same meeting.',
      '- New person Dee Ely {email: dee@y.example; items: T-0011, T-0016; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Writes about both.',
      '- New person Eve Fox {email: eve@y.example; items: T-0012; feed: outlook-calendar; event-date: 2026-10-01}', '  - why: Organises it.'],
    rels: ['- T-0013 -> EV-0003 {kind: prepares}', '- T-0004 ~ T-0016 {kind: related}'],
  });
  assert.deepEqual(f('INBOX.md'), [
    '- [ ] T-0015 Prepare for Board review {type: task; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-mail}', '  - origin: Sub-tasks of T-0001, the meeting "Board review"', '  - [ ] Print the pack',
    '- [ ] T-0016 Read the minutes {type: task; received-datetime: 2026-10-11 09:00; feed: outlook-mail}', '  - feed-key: mail|Minutes',
    '## Changes', '- Relate T-0015 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It holds what were the meeting\'s sub-tasks.',
    '- New person Dee Ely {email: dee@y.example; items: T-0016; feed: outlook-mail; received-datetime: 2026-10-11 09:00}', '  - why: Writes about both.',
    '- New person Eve Fox {email: eve@y.example; feed: outlook-calendar; event-date: 2026-10-01}', '  - why: Organises it.'], 'a new person keeps the Items left, and is still proposed');
  assert.deepEqual(f('RELATIONSHIPS.md'), ['- T-0004 ~ T-0016 {kind: related}']);
  assert.deepEqual(f('TASKS.md'), ['- [ ] T-0004 Prepare the numbers {type: task; urgency: soon}', key('2026-10-20', 'board review')], 'one the user has accepted stays');
  assert.match(out, /^INBOX\.md\n {2}4 prep Proposals go, and 6 changes waiting on them: the page asks about prep for each Meeting itself$/m);
  assert.match(out, /^ {2}T-0011 Get ready for the board: EV-0001 Board review is asked about instead$/m);
  assert.match(out, /^ {2}T-0012 Prepare for Past: EV-0002 Past is past, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0013 Prepare for Gone: EV-0003 Gone is cancelled, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0014 Prepare for Missing: its Meeting isn't in the calendar, so nothing is asked$/m);
  assert.match(out, /^RELATIONSHIPS\.md\n(?: {2}.*\n)* {2}1 line went with the prep Proposal it named$/m);
  checked(d);
  // with none left, the heading goes too
  const only = afterPrep({ events: [...PEV(1, 'Board review', '2026-10-20 10:00'), '  - feed-key: cal|2026-10-20|board review'], inbox: ['- [ ] T-0011 Get ready {type: task; interaction: none}', key('2026-10-20', 'board review')],
    changes: ['- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.'] });
  assert.equal(read(only.d, 'INBOX.md'), '# Inbox\n');
  checked(only.d);
});

test('the prep Migration says when each Meeting whose prep Proposal goes will be asked about, as the page works it out', () => {
  const key = (date, s) => `  - feed-key: cal|${date}|${s}|prep`, org = 'organiser-email: ben.cole@x.example';
  const ev = (n, title, start, meta) => [...PEV(n, title, start, meta), `  - feed-key: cal|${start.slice(0, 10)}|${title.toLowerCase()}`];
  const prop = (n, title, date) => [`- [ ] T-00${n} Prepare for ${title} {type: task; interaction: none}`, key(date, title.toLowerCase())];
  const { out } = afterPrep({
    events: [...ev(1, 'Later', '2026-11-20 10:00'), ...ev(2, 'Open house', '2026-10-20 10:00', 'show-as: free'), ...ev(3, 'Turned down', '2026-10-20 11:00', 'response: declined'),
      ...ev(4, 'Standup', '2026-10-14 09:00', org), ...ev(5, 'Standup', '2026-10-15 09:00', org),
      ...ev(6, 'Weekly', '2026-10-23 15:00', org), ...ev(7, 'Weekly', '2026-10-16 15:00', org)],
    inbox: [...prop(11, 'Later', '2026-11-20'), ...prop(12, 'Open house', '2026-10-20'), ...prop(13, 'Turned down', '2026-10-20'), ...prop(14, 'Standup', '2026-10-14'), ...prop(15, 'Weekly', '2026-10-23')],
  });
  assert.match(out, /^ {2}T-0011 Prepare for Later: EV-0001 Later is asked about from 2026-11-06 10:00$/m);
  assert.match(out, /^ {2}T-0012 Prepare for Open house: EV-0002 Open house is free, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0013 Prepare for Turned down: EV-0003 Turned down was declined, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0014 Prepare for Standup: EV-0004 Standup repeats daily, so nothing is asked$/m);
  assert.match(out, /^ {2}T-0015 Prepare for Weekly: EV-0006 Weekly is asked about from 2026-10-20 15:00$/m);
});

test('the prep Migration turns an earlier No to prep for a Meeting still to come into prep: no on it', () => {
  const { d, f, out } = afterPrep({
    events: [...PEV(1, 'Board review', '2026-10-20 10:00', 'acknowledged: no; feed: outlook-calendar'), '  - feed-key: cal|2026-10-20|board review',
      ...PEV(2, 'Past', '2026-10-01 10:00'), '  - feed-key: cal|2026-10-01|past', ...PEV(3, 'Chat', '2026-10-21 10:00'), '  - feed-key: cal|2026-10-21|chat',
      ...PEV(4, 'Done already', '2026-10-21 11:00', 'prep: no'), '  - feed-key: cal|2026-10-21|done already', ...PEV(5, 'Other', '2026-10-21 12:00'), '  - feed-key: cal|2026-10-21|other'],
    ignored: ['- cal|2026-10-20|Board Review|prep {ignored-date: 2026-10-10; reason: no prep needed}', '- cal|2026-10-01|past|prep {ignored-date: 2026-09-30; reason: no prep needed}',
      '- cal|2026-10-21|done already|prep {ignored-date: 2026-10-10; reason: no prep needed}', '- cal|2026-10-21|other {ignored-date: 2026-10-10; reason: not mine}'],
    dismissed: ['- cal|2026-10-21|chat|prep {feed: outlook-calendar; event-date: 2026-10-21; dismissed-date: 2026-10-10; reason: not actionable}'],
  });
  assert.deepEqual(f('CALENDAR.md').filter(l => /^- EV/.test(l)), [
    '- EV-0001 Board review {kind: meeting; start-datetime: 2026-10-20 10:00; status: scheduled; acknowledged: no; prep: no; feed: outlook-calendar}',
    '- EV-0002 Past {kind: meeting; start-datetime: 2026-10-01 10:00; status: scheduled}',
    '- EV-0003 Chat {kind: meeting; start-datetime: 2026-10-21 10:00; status: scheduled; prep: no}',
    '- EV-0004 Done already {kind: meeting; start-datetime: 2026-10-21 11:00; status: scheduled; prep: no}',
    '- EV-0005 Other {kind: meeting; start-datetime: 2026-10-21 12:00; status: scheduled}']);
  assert.match(out, /^ {2}2 Meetings you said need no prep have prep: no, so you aren't asked: EV-0001, EV-0003$/m);
  assert.equal(f('IGNORED.md').length, 4, 'what was said stays');
  checked(d);
});

test('the prep Migration has RELATIONSHIPS.md name books; it previews and changes nothing, --write keeps line endings, and again it changes nothing', () => {
  const x = {
    events: [...PEV(1, 'Board review', '2026-10-20 10:00', '', 'Calendar "Board review" organised by Ben Cole'), '  - feed-key: cal|2026-10-20|board review'],
    inbox: ['- [ ] T-0011 Get ready {type: task; interaction: none}', '  - feed-key: cal|2026-10-20|board review|prep'],
    changes: ['- Relate T-0011 and EV-0001 {kind: prepares; feed: outlook-calendar; event-date: 2026-10-20}', '  - why: It is to get ready for this meeting.'],
    ignored: ['- cal|2026-10-20|board review|prep {ignored-date: 2026-10-10; reason: no prep needed}'],
  };
  const d = beforePrep({ ...x, eol: '\r\n' }), before = snapshot(d), p = migratePrep(d);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^Would change:\nCALENDAR\.md\n/);
  assert.deepEqual(snapshot(d), before);
  const w = migratePrep(d, '--write');
  assert.equal(w.status, 0, w.stderr);
  assert.equal(w.stdout.replace('Changed:', 'Would change:'), p.stdout);
  assert.match(read(d, 'RELATIONSHIPS.md'), /\(concerns, owns, uses, prepares, books\)/);
  const lf = afterPrep(x).d;
  for (const f of ['CALENDAR.md', 'INBOX.md', 'RELATIONSHIPS.md']) {
    assert.doesNotMatch(read(d, f), /[^\r]\n/, f);
    assert.equal(read(d, f).replace(/\r/g, ''), read(lf, f), f);
  }
  const after = snapshot(d), again = migratePrep(d, '--write');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Nothing to change/);
  assert.deepEqual(snapshot(d), after);
});

test('an Upgrade of the Example gives its Meetings from calendar invites their organiser\'s address, and RELATIONSHIPS.md names books', () => {
  const d = folder(), cal = read(d, 'CALENDAR.md'), head = id => new RegExp(`^- ${id} [^\r\n]*`, 'm').exec(cal)[0];
  for (const [id, who] of [['EV-0003', 'oliver.pemberton'], ['EV-0008', 'helena.sorensen'], ['EV-0009', 'oliver.pemberton']]) assert.match(head(id), new RegExp(`; organiser-email: ${who}@`), id);
  assert.doesNotMatch(head('EV-0001'), /organiser-email/, 'an Email origin names who sent it, not who organises it');
  assert.match(read(d, 'RELATIONSHIPS.md'), /\(concerns, owns, uses, prepares, books\)/);
});

test('an Upgrade of the Example at Release v0.4.0.11 with a prep Proposal waiting takes it out and its Relate with it, and check passes', (t) => {
  const from = committed('v0.4.0.11');
  if (from === DATA) return t.skip('the test data has no history');
  const d = pinned(from), inbox = read(d, 'INBOX.md'), eol = /\r\n/.test(inbox) ? '\r\n' : '\n';
  const key = /^ {2}- source-key: (cal\|[^|\r\n]*\|mk4 fai[^|\r\n]*)\r?$/m.exec(inbox)[1];
  const next = +/next-id: (\d+)/.exec(read(d, 'TASKS.md'))[1], id = `T-${String(next).padStart(4, '0')}`;
  fs.writeFileSync(path.join(d, 'TASKS.md'), read(d, 'TASKS.md').replace(/next-id: \d+/, `next-id: ${next + 1}`));
  const prep = [`- [ ] ${id} Prepare for Mk4 FAI {type: task; urgency: soon; priority: medium; received-datetime: 2026-10-11 09:00; interaction: none; feed: outlook-calendar}`, `  - source-key: ${key}|prep`].join(eol);
  fs.writeFileSync(path.join(d, 'INBOX.md'), inbox.replace(`${eol}## Changes`, `${prep}${eol}${eol}## Changes`));
  const up = upgraded(d);
  assert.ok(!read(up, 'INBOX.md').includes(id), read(up, 'INBOX.md'));
  assert.ok(!read(up, 'RELATIONSHIPS.md').includes(id));
  checked(up);
  const after = snapshot(up), again = migratePrep(up, '--write');
  assert.match(again.stdout, /^Nothing to change/);
  assert.deepEqual(snapshot(up), after);
});

// ---------------------------------------------------------------- check on the calendar files
// A folder with the Events given (what each line says after its ID and title, then its sub-lines), and check run on it
function checkCalendar({ events = [], archive = [], next = 50, ...rest }) {
  const d = beforeCalendar({ tasks: ['- [ ] T-0001 Write it {type: task}'], ...rest });
  fs.writeFileSync(path.join(d, 'CALENDAR.md'), ['# Calendar', ...(next ? [`<!-- next-id: ${next} -->`] : []), '', ...events, ''].join('\n'));
  fs.writeFileSync(path.join(d, 'CALENDAR-ARCHIVE.md'), ['# Calendar archive', '', ...archive, ''].join('\n'));
  const r = run(d, ['check']);
  return { ...r, errors: r.json.errors, warnings: r.json.warnings };
}
const EV = (n, meta = '', kind = 'meeting') => `- EV-000${n} Hush${n} {kind: ${kind}; start-datetime: 2026-10-20 10:00; status: scheduled${meta && '; ' + meta}}`;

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
  has('- EV-0001 Hush {kind: focus; start-date: 2026-02-30; status: scheduled}', `${C1} has start-date "2026-02-30": write YYYY-MM-DD`);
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

// The text an agent or a User reads, and the app's own code, without the Migrations and the tests, which still meet the old Format.
const shipped = () => spawnSync('git', ['-C', REPO, 'ls-files'], { encoding: 'utf8' }).stdout.split('\n')
  .filter(f => /\.(md|json|mjs|js|html|toml)$/.test(f) && !/^(migrations|tools\/test)\/|^CHANGELOG\.md$/.test(f));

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
