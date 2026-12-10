// Tests for tools/discern.mjs: new, connect and config.toml. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-folders.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  REPO, BASE, FORMAT, upgraded, folder, read, folderInFormat, mine, app, runApp, appFile,
} from './discern-setup.mjs';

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

