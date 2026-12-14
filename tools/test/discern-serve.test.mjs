// Tests for tools/discern.mjs: serve. Each test starts from a fresh copy of the Example (see discern-setup.mjs).
//   node --test tools/test/discern-serve.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  REPO, CLI, BASE, CORE_FILE, FORMAT, upgraded, folder, run, read, GATE_APP, GATE_FORMAT, OLDER, UNSUPPORTED, NEWER, folderInFormat, snapshot, app,
  runApp, appFile, beside, serve, raw, servesPageFiles, switchTo, LOG, m,
} from './discern-setup.mjs';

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
  for (const format of [OLDER, UNSUPPORTED, NEWER, 'next']) {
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
  const a = app(GATE_FORMAT), d = folderInFormat(GATE_FORMAT);
  assert.equal(runApp(a, ['connect', d]).code, 0);
  const { url, session } = await serve(t, null, { a });
  const toml = read(a, 'config.toml');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'discerny-empty-'));
  const none = await switchTo(url, empty);
  assert.equal(none.status, 400);
  assert.match(await none.text(), /has no TASKS\.md, so it is not a Discerny data folder/);
  for (const format of [OLDER, UNSUPPORTED, NEWER, 'next']) {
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

