// Tests for tools/discern.mjs: SETTINGS.toml. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-settings.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  REPO, CLI, BASE, CORE_FILE, committed, folder, run, read, mine, app, runApp, serve, noChanges, prio,
  SETTINGS_DEFAULTS, withSettings, settingProblems, m,
} from './discern-setup.mjs';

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

test('check passes working hours given as one range a day, and rejects an invalid range, naming the line and the day', () => {
  for (const text of ['[working-hours]\nmonday = "09:00-17:30"\nfriday = "09:00-16:00"\n', '[working-hours]\nsaturday = \'00:00-24:00\' # weekend shift\n']) {
    const c = run(withSettings(folder(), text), ['check']);
    assert.equal(c.code, 0, `${text}: ${c.out}`);
    assert.deepEqual(settingProblems(c.json.warnings), []);
  }
  for (const value of ['"17:30-09:00"', '"9-5"', '"09:00-12:00, 13:00-17:30"', '9']) {
    const c = run(withSettings(folder(), '# mine\n[working-hours]\nmonday = "09:00-17:30"\nfriday = ' + value + '\n'), ['check']);
    assert.equal(c.code, 1, `${value}: ${c.out}`);
    const said = settingProblems(c.json.errors);
    assert.equal(said.length, 1, c.out);
    assert.match(said[0], /^SETTINGS\.toml line 4: friday must be a range of hours in quotes/, said[0]);
  }
  const bare = run(withSettings(folder(), '# mine\n[working-hours]\nmonday = "09:00-17:30"\nfriday = 09:00-16:00\n'), ['check']);
  assert.equal(bare.code, 1, bare.out);
  assert.deepEqual(settingProblems(bare.json.errors), ['SETTINGS.toml line 4: friday is missing its quotes: write friday = "09:00-16:00". Until it has them, it uses the default, 09:00-17:30']);
  const none = run(withSettings(folder(), '[working-hours]\n'), ['check']);
  assert.equal(none.code, 1, none.out);
  assert.deepEqual(settingProblems(none.json.errors), ['SETTINGS.toml line 1: [working-hours] names no working day, so it uses the default, Monday to Friday 09:00-17:30']);
  const odd = run(withSettings(folder(), '[working-hours]\nmonday = "09:00-17:30"\nlunch = "12:00-13:00"\n'), ['check']);
  assert.equal(odd.code, 0, odd.out);
  assert.match(settingProblems(odd.json.warnings)[0], /^SETTINGS\.toml line 3: \[working-hours\] lunch is not a setting/);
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
  const hours = text.split(/^\[working-hours\]/m)[1].split(/^\[/m)[0];
  for (const day of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']) assert.match(hours, new RegExp(`^${day} = "09:00-17:30"`, 'm'), day);
  assert.doesNotMatch(hours, /^(saturday|sunday) =/m, 'the weekend is left out, so it is no working day');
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

test('the page and the helper get working hours only from the core\'s readSettings and workingHours, never from a reader of their own', () => {
  const helper = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(helper, /working-hours/, 'the helper never reads the table itself');
  assert.match(helper, /C\.workingHours\(settings\(\)\.values\)/);
  assert.match(helper, /function settings\(\) \{ return C\.readSettings\(read\(C\.SETTINGS_FILE\)\); \}/);
  for (const c of helper.matchAll(/C\.(isWorkday|workdaysFrom|repeatOf|prepAsked|bookedOf|snooze)\(([^)]*)\)/g)) assert.ok(c[2].split(',').length >= { isWorkday: 2, workdaysFrom: 3, repeatOf: 3, prepAsked: 6, bookedOf: 3, snooze: 4 }[c[1]], `the helper passes working hours to ${c[0]}`);
  for (const f of fs.readdirSync(path.join(REPO, 'ui')).filter(n => n.endsWith('.js') && n !== 'core.js')) {
    const s = fs.readFileSync(path.join(REPO, 'ui', f), 'utf8');
    assert.doesNotMatch(s, /working-hours/, `${f} never reads the table itself`);
    for (const c of s.matchAll(/\b(isWorkday|workdaysFrom|repeatOf|prepAsked|bookedOf|snooze)\(([^)]*)\)/g)) assert.ok(c[2].split(',').length >= { isWorkday: 2, workdaysFrom: 3, repeatOf: 3, prepAsked: 6, bookedOf: 3, snooze: 4 }[c[1]], `${f} passes working hours to ${c[0]}`);
  }
  assert.match(fs.readFileSync(path.join(REPO, 'ui', 'model.js'), 'utf8'), /workingHours\(SET\.values\)/, 'the page reads them from the settings it loaded');
});

test('the Example has SETTINGS.toml, with check passing and no warning about it', () => {
  const c = run(folder(), ['check']);
  assert.equal(c.code, 0, c.out);
  assert.deepEqual(settingProblems(c.json.warnings), []);
  assert.equal(fs.existsSync(path.join(BASE, 'SETTINGS.toml')), true);
  assert.doesNotMatch(read(BASE, 'IGNORED.md'), /28 days/);
});

